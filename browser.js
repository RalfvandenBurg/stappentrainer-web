"use strict";

const browserVersie = location.protocol === "https:";

function openBrowserOpslag() {
  return new Promise((resolve, reject) => {
    const verzoek = indexedDB.open("stappentrainer-v1", 1);
    verzoek.onupgradeneeded = () => verzoek.result.createObjectStore("gegevens");
    verzoek.onsuccess = () => resolve(verzoek.result);
    verzoek.onerror = () => reject(verzoek.error);
  });
}

async function browserOpslag(actie, modus = "readonly") {
  const database = await openBrowserOpslag();
  try {
    return await new Promise((resolve, reject) => {
      const transactie = database.transaction("gegevens", modus);
      const verzoek = actie(transactie.objectStore("gegevens"));
      transactie.oncomplete = () => resolve(verzoek.result);
      transactie.onabort = () => reject(transactie.error);
    });
  } finally {
    database.close();
  }
}

function normaliseerZet(tekst) {
  return tekst.trim().replaceAll("×", "x").replaceAll("−", "-")
    .replace(/^\d+\s*\.{1,3}\s*/, "").replace(/[!?]+$/, "").replace(/\s+/g, "")
    .replace(/^[pltdkqrbn](?=[a-h]|x)/, (letter) => /[bd]/.test(letter) ? letter : letter.toUpperCase())
    .replace(/^[0oO]-[0oO](-[0oO])?/, (rokade) => rokade.toUpperCase().replaceAll("0", "O"))
    .replace(/^([a-h][1-8])-([a-h][1-8])/, "$1$2").replace(/[+#]$/, "");
}

function vindZet(zetten, antwoord) {
  const tekst = normaliseerZet(antwoord);
  const stukletters = { N: "P", B: "L", R: "T", Q: "D" };
  if (tekst === "O-O" || tekst === "O-O-O") {
    return Object.keys(zetten).find((uci) => normaliseerZet(zetten[uci].notatie) === tekst);
  }
  const gelezen = /^([KPLTDNBRQ])?([a-h])?([1-8])?[-x]?([a-h][1-8])(?:=?([PLTDNBRQpltdnbrq]))?$/.exec(tekst);
  if (!gelezen) return undefined;
  const [, stuk, lijn, rij, doel, promotie] = gelezen;
  const gevraagdStuk = stukletters[stuk] || stuk;
  const promotieletter = promotie?.toUpperCase();
  const gevraagdPromotie = ({ P: "n", L: "b", T: "r", D: "q" })[stukletters[promotieletter] || promotieletter] || "";
  const legaal = Object.entries(zetten).filter(([uci, zet]) => {
    if (zet.notatie.startsWith("O-O") && (stuk || !lijn || !rij)) return false;
    const zetstuk = /^[KPLTD]/.exec(zet.notatie)?.[0] || "";
    return uci.slice(2, 4) === doel && uci.slice(4) === gevraagdPromotie &&
      (!lijn || uci[0] === lijn) && (!rij || uci[1] === rij) &&
      (gevraagdStuk ? zetstuk === gevraagdStuk : (lijn && rij) || !zetstuk) &&
      (gevraagdStuk || (lijn && rij) || !lijn || lijn !== doel[0] || !tekst.includes("x"));
  });
  return legaal.length === 1 ? legaal[0][0] : undefined;
}

function beoordeelBlad(blad, poging) {
  const regels = blad.opgaven.filter((opgave) => !poging.vakken || poging.vakken.includes(opgave.vak)).map((opgave) => {
    const { vak, fen, bron, oplossingen, zetten } = opgave;
    const antwoord = (poging.antwoorden[vak] ?? "").trim();
    const zet = antwoord && oplossingen.length ? vindZet(zetten, antwoord) : undefined;
    let status = "open";
    if (oplossingen.length) {
      status = antwoord ? (oplossingen.some((model) => model.uci === zet) ? "goed" : "fout") : "overgeslagen";
    }
    const timer = poging.tijden?.[vak];
    const duur = timer ? timer.millis / 1000 : null;
    return { vak, fen, antwoord, status, bron, oplossingen, duur, ongeldigeZet: status === "fout" && !zet };
  });
  return {
    id: poging.id, blad: blad.id, boek: blad.boek, nummer: blad.nummer, titel: blad.titel, thema: blad.thema,
    begin: poging.begin, einde: new Date(poging.einde).toISOString(), duur: Math.floor((poging.einde - poging.begin) / 1000), regels,
  };
}

function isObject(waarde) {
  return waarde !== null && typeof waarde === "object" && !Array.isArray(waarde);
}

function geldigBlad(blad) {
  if (!blad || typeof blad.id !== "string" || !blad.id || typeof blad.boek !== "string" ||
      !Number.isInteger(blad.nummer) || typeof blad.titel !== "string" || typeof blad.thema !== "string" ||
      typeof blad.revisie !== "string" || !/^[0-9a-f]{64}$/.test(blad.revisie) ||
      !Number.isInteger(blad.nakijkbaar) || !Array.isArray(blad.opgaven) || !blad.opgaven.length) return false;

  const vakken = new Set();
  return blad.opgaven.every((opgave) => {
    if (!opgave || !Number.isInteger(opgave.vak) || vakken.has(opgave.vak) ||
        (opgave.fen !== null && typeof opgave.fen !== "string") ||
        !Array.isArray(opgave.aanloop) || !opgave.aanloop.every((zet) => typeof zet === "string") ||
        !isObject(opgave.zetten) || !Array.isArray(opgave.oplossingen)) return false;
    vakken.add(opgave.vak);
    return Object.entries(opgave.zetten).every(([uci, zet]) =>
      /^[a-h][1-8][a-h][1-8][nbrq]?$/.test(uci) && typeof zet?.notatie === "string" && typeof zet?.fen === "string") &&
      opgave.oplossingen.every((model) =>
        typeof model?.uci === "string" && Object.hasOwn(opgave.zetten, model.uci) &&
        typeof model.zet === "string" && typeof model.variant === "string" && typeof model.uitleg === "string");
  });
}

let browserCatalogus;
async function importeerTrainerbestand(bestand) {
  const catalogus = JSON.parse(await bestand.text());
  if (catalogus?.versie !== 1 || !Array.isArray(catalogus.bladen) || !catalogus.bladen.length ||
      !catalogus.bladen.every(geldigBlad) ||
      new Set(catalogus.bladen.map((blad) => blad.id)).size !== catalogus.bladen.length ||
      (catalogus.excel !== null && (!Array.isArray(catalogus.excel) ||
        !catalogus.excel.every((regel) => typeof regel?.boek === "string" && isObject(regel.zetten) &&
          ["pagina", "titel", "score", "tijd", "datum"].every((veld) =>
            typeof regel[veld] === "string" || typeof regel[veld] === "number") &&
          Object.values(regel.zetten).every((zet) => typeof zet === "string" || typeof zet === "number"))))) {
    throw new Error("Dit is geen geldig exportbestand van de Stappentrainer.");
  }
  await browserOpslag((winkel) => winkel.put(catalogus, "catalogus"), "readwrite");
  browserCatalogus = catalogus;
}

async function browserApi(pad, opties) {
  const url = new URL(pad, location.origin);
  browserCatalogus ??= await browserOpslag((winkel) => winkel.get("catalogus"));
  const bladen = browserCatalogus?.bladen ?? [];
  if (url.pathname === "/api/bladen") {
    return bladen.map(({ opgaven, ...blad }) => ({ ...blad, aantal: opgaven.length, vakken: opgaven.map((opgave) => opgave.vak) }));
  }
  if (url.pathname === "/api/blad") {
    const blad = bladen.find((item) => item.id === url.searchParams.get("id"));
    if (!blad) throw new Error("Oefenblad niet gevonden. Importeer het bijbehorende trainerbestand.");
    return blad;
  }
  if (url.pathname === "/api/excel") {
    if (!browserCatalogus?.excel) throw new Error("Er is nog geen Excel-archief geïmporteerd.");
    return browserCatalogus.excel;
  }
  if (url.pathname === "/api/pogingen" && opties?.method === "POST") {
    const poging = JSON.parse(opties.body);
    const blad = bladen.find((item) => item.id === poging.blad);
    if (!blad) throw new Error("Oefenblad niet gevonden.");
    const resultaat = beoordeelBlad(blad, poging);
    const sleutel = "poging:" + resultaat.id;
    try {
      await browserOpslag((winkel) => winkel.add(resultaat, sleutel), "readwrite");
    } catch (fout) {
      if (fout?.name !== "ConstraintError") throw fout;
      return browserOpslag((winkel) => winkel.get(sleutel));
    }
    return resultaat;
  }
  if (url.pathname === "/api/pogingen") {
    const [gedeeld, lokaal] = await Promise.all([opgeslagenPogingen("gedeeld"), opgeslagenPogingen("poging")]);
    const uniek = new Map([...gedeeld, ...lokaal].map((poging) => [poging.id, poging]));
    return [...uniek.values()].sort((eerste, tweede) => Date.parse(tweede.einde) - Date.parse(eerste.einde));
  }
  throw new Error("Pagina niet gevonden.");
}

const POGING_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function opgeslagenPogingen(soort) {
  const bereik = IDBKeyRange.bound(soort + ":", soort + ";", false, true);
  return browserOpslag((winkel) => winkel.getAll(bereik));
}

function geldigePoging(poging) {
  return isObject(poging) && typeof poging.id === "string" && POGING_ID.test(poging.id) &&
    ["blad", "boek", "titel", "thema", "einde"].every((veld) => typeof poging[veld] === "string") &&
    Number.isFinite(Date.parse(poging.einde)) && Number.isInteger(poging.nummer) &&
    Number.isFinite(poging.duur) && poging.duur >= 0 &&
    (poging.begin === undefined || Number.isSafeInteger(poging.begin)) &&
    Array.isArray(poging.regels) && poging.regels.length > 0 && poging.regels.length <= 64 &&
    poging.regels.every((regel) => isObject(regel) && Number.isInteger(regel.vak) &&
      typeof regel.antwoord === "string" && regel.antwoord.length <= 160 &&
      ["goed", "fout", "open", "overgeslagen"].includes(regel.status) &&
      (regel.fen == null || typeof regel.fen === "string") &&
      (regel.bron == null || typeof regel.bron === "string") &&
      (regel.duur == null || Number.isFinite(regel.duur) && regel.duur >= 0) &&
      Array.isArray(regel.oplossingen) && regel.oplossingen.every((model) =>
        isObject(model) && typeof model.zet === "string" &&
        (model.variant == null || typeof model.variant === "string") &&
        (model.uitleg == null || typeof model.uitleg === "string")));
}

async function controleerSyncAccount(account, koppelen = true) {
  const metAccount = await browserOpslag((winkel) => {
    const verzoek = winkel.get("sync-account");
    verzoek.onsuccess = () => {
      if (!verzoek.result && koppelen) winkel.add(account.homeAccountId, "sync-account");
    };
    return verzoek;
  }, "readwrite");
  if (!metAccount && !koppelen) {
    throw new Error("Kies ‘Laad uit OneDrive’ om je account te verbinden.");
  }
  if (metAccount && metAccount !== account.homeAccountId) {
    throw new Error("Deze browser is voor de Stappentrainer al gekoppeld aan een ander OneDrive-account.");
  }
}

async function syncPogingen(token, alleenVersturen) {
  const lokaal = await opgeslagenPogingen("poging");
  const verzonden = new Set(await browserOpslag((winkel) =>
    winkel.getAllKeys(IDBKeyRange.bound("verzonden:", "verzonden;", false, true))));
  const teVersturen = lokaal.filter((poging) => geldigePoging(poging) && !verzonden.has("verzonden:" + poging.id));
  if (teVersturen.length) {
    await maakPogingenmap(token);
    for (const poging of teVersturen) {
      await uploadPoging(token, poging);
      await browserOpslag((winkel) => winkel.put(true, "verzonden:" + poging.id), "readwrite");
    }
  }
  if (alleenVersturen) return;

  const bekend = new Set([...lokaal, ...await opgeslagenPogingen("gedeeld")].map((poging) => poging.id));
  const bewaarGedeeld = async (poging) => {
    await browserOpslag((winkel) => winkel.put(poging, "gedeeld:" + poging.id), "readwrite");
    bekend.add(poging.id);
  };
  for (const poging of await leesWindowsResultaten(token)) {
    if (geldigePoging(poging) && !bekend.has(poging.id)) await bewaarGedeeld(poging);
  }
  for await (const item of gedeeldePogingBestanden(token)) {
    const id = typeof item.name === "string" && item.name.endsWith(".json") && item.name.slice(0, -5);
    if (!id || !POGING_ID.test(id) || bekend.has(id) || !item.file || item.remoteItem ||
        !Number.isSafeInteger(item.size) || item.size < 1 || item.size > 1024 * 1024) continue;
    const bestand = await downloadOneDrive(token, item, 1024 * 1024);
    let poging;
    try {
      poging = await bestand.json();
    } catch (fout) {
      if (!(fout instanceof SyntaxError)) throw fout;
      continue;
    }
    if (geldigePoging(poging) && poging.id === id) await bewaarGedeeld(poging);
  }
}
