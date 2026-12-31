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
