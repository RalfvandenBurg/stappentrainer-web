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
    const bereik = IDBKeyRange.bound("poging:", "poging;", false, true);
    const pogingen = await browserOpslag((winkel) => winkel.getAll(bereik));
    return pogingen.sort((eerste, tweede) => tweede.einde.localeCompare(eerste.einde));
  }
  throw new Error("Pagina niet gevonden.");
}
