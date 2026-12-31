const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.resolve(__dirname, '../..');

function drive(fetch) {
  const context = vm.createContext({ URL, fetch });
  vm.runInContext(fs.readFileSync(path.join(root, 'onedrive.js'), 'utf8'), context);
  return context;
}

const downloadUrl = 'https://my.microsoftpersonalcontent.com/test-bestand';
const driveItem = { id: 'test-item', name: 'test.json', file: {}, size: 12 };

test('haalt een ontbrekend downloadadres via volledige bestandsmetadata op', async () => {
  const aanvragen = [];
  const bestand = { ok: true, json: async () => ({ geladen: true }) };
  const context = drive(async (url, opties) => {
    aanvragen.push({ url, opties });
    if (url.origin === 'https://graph.microsoft.com') {
      // OneDrive kan de downloadannotatie weglaten zodra $select wordt gebruikt.
      return { ok: true, json: async () => url.searchParams.has('$select')
        ? { id: driveItem.id } : { ...driveItem, '@microsoft.graph.downloadUrl': downloadUrl } };
    }
    return bestand;
  });
  context.item = driveItem;
  const antwoord = await vm.runInContext('downloadOneDrive("test-token", item, 1024)', context);
  assert.equal(antwoord, bestand);
  assert.equal(aanvragen.length, 2);
  assert.equal(aanvragen[0].url.pathname, '/v1.0/me/drive/items/test-item');
  assert.equal(aanvragen[0].opties.headers.Authorization, 'Bearer test-token');
  assert.equal(aanvragen[0].opties.redirect, 'error');
  assert.equal(aanvragen[1].url.href, downloadUrl);
  assert.equal(aanvragen[1].opties.headers?.Authorization, undefined);
  assert.equal(aanvragen[1].opties.credentials, 'omit');
  assert.equal(aanvragen[1].opties.referrerPolicy, 'no-referrer');
});

test('gedeelde resultaten houden hun downloadadres over meerdere pagina’s', async () => {
  let pagina = 0;
  let downloads = 0;
  const context = drive(async (url, opties) => {
    if (url.origin !== 'https://graph.microsoft.com') {
      downloads++;
      assert.equal(opties.headers?.Authorization, undefined);
      return { ok: true };
    }
    assert.match(url.pathname, /\/children$/);
    pagina++;
    const item = { ...driveItem, id: 'test-' + pagina };
    if (!url.searchParams.has('$select')) item['@microsoft.graph.downloadUrl'] = downloadUrl;
    return { ok: true, json: async () => ({ value: [item],
      ...(pagina === 1 ? { '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/drive/root:/pogingen:/children?$skiptoken=test' } : {}) }) };
  });
  await vm.runInContext('(async () => { for await (const item of gedeeldePogingBestanden("test-token")) await downloadOneDrive("test-token", item, 1024); })()', context);
  assert.equal(pagina, 2);
  assert.equal(downloads, 2);
});

test('weigert onveilige downloadadressen, ook uit vernieuwde metadata', async () => {
  for (const adres of ['https://example.test/data', 'http://my.microsoftpersonalcontent.com/data',
    'https://user:pass@my.microsoftpersonalcontent.com/data', 'https://my.microsoftpersonalcontent.com:444/data',
    'https://my.microsoftpersonalcontent.com.example.test/data', undefined]) {
    let aanvragen = 0;
    const context = drive(async url => {
      aanvragen++;
      assert.equal(url.origin, 'https://graph.microsoft.com');
      return { ok: true, json: async () => ({ '@microsoft.graph.downloadUrl': adres }) };
    });
    context.item = driveItem;
    await assert.rejects(vm.runInContext('downloadOneDrive("test-token", item, 1024)', context), /downloadadres|downloadhost/);
    assert.equal(aanvragen, 1);
  }
});

test('maakt ontbrekende resultatenmappen vanaf de bestaande trainingsmap aan', async () => {
  const folders = new Set(['Schaken/04-Training']);
  const gemaakt = [];
  const context = drive(async (url, opties) => {
    const ouder = decodeURIComponent(url.pathname.split('/root:/')[1].replace(/:\/children$/, ''));
    const naam = JSON.parse(opties.body).name;
    if (!folders.has(ouder)) return { ok: false, status: 404 };
    const nieuw = ouder + '/' + naam;
    if (folders.has(nieuw)) return { ok: false, status: 409 };
    folders.add(nieuw);
    gemaakt.push(nieuw);
    return { ok: true, status: 201 };
  });
  await vm.runInContext('maakPogingenmap("test-token")', context);
  assert.deepEqual(gemaakt, [
    'Schaken/04-Training/Trainingssessies',
    'Schaken/04-Training/Trainingssessies/Stappentrainer',
    'Schaken/04-Training/Trainingssessies/Stappentrainer/pogingen',
  ]);
  await vm.runInContext('maakPogingenmap("test-token")', context);
  assert.equal(gemaakt.length, 3);
});

test('bewaart de concrete HTTP-fout en stopt bij ontbrekende schrijfrechten', async () => {
  let aanvragen = 0;
  const context = drive(async () => { aanvragen++; return { ok: false, status: 403 }; });
  await assert.rejects(vm.runInContext('maakPogingenmap("test-token")', context), /Trainingssessies.*HTTP 403/);
  assert.equal(aanvragen, 1);
});

test('automatische synchronisatie controleert het gekoppelde account vóór token en upload', async () => {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, { value: '', dataset: {}, addEventListener() {}, replaceChildren() {} });
    return nodes.get(id);
  };
  let tokens = 0;
  let uploads = 0;
  const context = vm.createContext({
    browserVersie: true, URL, location: {href:'https://example.test/'},
    document: { getElementById: node, querySelectorAll: () => [], addEventListener() {} },
    localStorage: { getItem: () => null }, navigator: { onLine: true },
    window: { addEventListener() {} }, setInterval() {},
    ONEDRIVE_RECHTEN: ['Files.ReadWrite'],
    startOneDrive: async () => ({ getActiveAccount: () => ({homeAccountId:'ander-account'}),
      acquireTokenSilent: async () => { tokens++; return {accessToken:'test-token'}; } }),
    controleerSyncAccount: async () => { throw new Error('Ander OneDrive-account'); },
    syncPogingen: async () => { uploads++; }, browserApi: async () => [],
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), context);
  await new Promise(resolve => setImmediate(resolve));
  await vm.runInContext('synchroniseerOneDrive()', context);
  assert.equal(tokens, 0);
  assert.equal(uploads, 0);
  assert.match(node('onedrive-status').textContent, /Ander OneDrive-account/);
});

test('gecachet account bindt een ongekoppelde browser niet automatisch', async () => {
  const context = vm.createContext({ location: {protocol:'https:'} });
  vm.runInContext(fs.readFileSync(path.join(root, 'browser.js'), 'utf8'), context);
  vm.runInContext(`let koppeling;
    browserOpslag = async (actie) => {
      const verzoek = {result:koppeling};
      const winkel = {get:()=>verzoek,add:waarde=>{koppeling=waarde;}};
      actie(winkel);
      verzoek.onsuccess?.();
      return verzoek.result;
    };`, context);
  await assert.rejects(vm.runInContext('controleerSyncAccount({homeAccountId:"cache-account"},false)',context), /Laad uit OneDrive/);
  assert.equal(vm.runInContext('koppeling',context),undefined);
  await vm.runInContext('controleerSyncAccount({homeAccountId:"gekozen-account"})',context);
  assert.equal(vm.runInContext('koppeling',context),'gekozen-account');
  await assert.rejects(vm.runInContext('controleerSyncAccount({homeAccountId:"cache-account"},false)',context), /ander OneDrive-account/);
  assert.equal(vm.runInContext('koppeling',context),'gekozen-account');
});
