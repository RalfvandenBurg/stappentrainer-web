"use strict";

const ONEDRIVE_BESTAND = "Schaken/04-Training/Stappenmethode/stappentrainer-web.json";
const ONEDRIVE_RESULTATEN = "Schaken/04-Training/Trainingssessies/Stappentrainer";
const GRAPH_DRIVE = "https://graph.microsoft.com/v1.0/me/drive";
const ONEDRIVE_RECHTEN = ["https://graph.microsoft.com/Files.ReadWrite"];
const DOWNLOAD_VELD = "@microsoft.graph.downloadUrl";

function drivePad(pad) {
  return GRAPH_DRIVE + "/root:/" + pad.split("/").map(encodeURIComponent).join("/");
}

function graphVerzoek(token, adres, opties = {}) {
  const url = new URL(adres);
  if (url.origin !== "https://graph.microsoft.com" || url.username || url.password) {
    throw new Error("Microsoft Graph gaf een ongeldig vervolgadres terug.");
  }
  return fetch(url, {
    ...opties, credentials: "omit", redirect: "error", cache: "no-store",
    headers: { ...opties.headers, Authorization: "Bearer " + token },
  });
}

async function startOneDrive() {
  const script = document.createElement("script");
  script.src = "../schaakrepertoire-viewer/viewer/msal-browser.min.js";
  await new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = () => reject(new Error("Microsoft-aanmelding is niet beschikbaar. Probeer het online opnieuw."));
    document.head.append(script);
  });
  const auth = new msal.PublicClientApplication({
    auth: {
      clientId: "263408d6-99db-44f5-995c-80ec8740ed8d",
      authority: "https://login.microsoftonline.com/consumers",
      redirectUri: new URL("../schaakrepertoire-viewer/index.html", location.href).href,
    },
    cache: { cacheLocation: "sessionStorage" },
  });
  await auth.initialize();
  return auth;
}

async function verbindOneDrive(auth) {
  return auth.loginPopup({ scopes: ONEDRIVE_RECHTEN, prompt: "select_account" });
}

async function haalTrainerbestand(token) {
  const metadata = await graphVerzoek(token, drivePad(ONEDRIVE_BESTAND));
  if (metadata.status === 404) {
    throw new Error("Trainerbestand ontbreekt in OneDrive. Kies in de Windows-versie ‘Trainerbestand in OneDrive bijwerken’ en wacht op synchronisatie.");
  }
  if (!metadata.ok) throw new Error("OneDrive kon het trainerbestand niet openen (HTTP " + metadata.status + ").");
  return downloadOneDrive(token, await metadata.json(), 64 * 1024 * 1024);
}

async function downloadOneDrive(token, item, maximaleGrootte) {
  if (!item.file || item.remoteItem || !Number.isSafeInteger(item.size) ||
      item.size < 1 || item.size > maximaleGrootte) {
    throw new Error("OneDrive gaf een ongeldig bestand terug.");
  }
  let adres = item[DOWNLOAD_VELD];
  if (!adres && typeof item.id === "string" && item.id && item.id !== "." && item.id !== "..") {
    const viaId = new URL(GRAPH_DRIVE + "/items/" + encodeURIComponent(item.id));
    viaId.searchParams.set("$select", "id," + DOWNLOAD_VELD);
    const antwoord = await graphVerzoek(token, viaId);
    if (!antwoord.ok) throw new Error("OneDrive kon het downloadadres niet ophalen (HTTP " + antwoord.status + ").");
    adres = (await antwoord.json())[DOWNLOAD_VELD];
  }
  if (typeof adres !== "string" || !URL.canParse(adres)) {
    throw new Error("Microsoft Graph gaf geen downloadadres voor het bestand.");
  }
  const url = new URL(adres);
  if (url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new Error("Microsoft Graph gaf een downloadadres met een ongeldig protocol, poortnummer of aanmeldgegevens.");
  }
  // OneDrive Personal uses several Microsoft storage domains for signed downloads.
  if (url.hostname !== "my.microsoftpersonalcontent.com" &&
      !/(^|\.)(1drv\.com|onedrive\.com|sharepoint\.com|onedrive\.live\.com|storage\.live\.com|livefilestore\.com|storage\.msn\.com)$/.test(url.hostname)) {
    throw new Error("De OneDrive-downloadhost wordt niet herkend (" + url.hostname + ").");
  }
  let bestand;
  try {
    bestand = await fetch(url, { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
  } catch {
    throw new Error("De browser kon de OneDrive-downloadhost niet bereiken (" + url.hostname + ").");
  }
  if (!bestand.ok) throw new Error("OneDrive weigerde de download (HTTP " + bestand.status + ").");
  return bestand;
}

async function leesWindowsResultaten(token) {
  const antwoord = await graphVerzoek(token, drivePad(ONEDRIVE_RESULTATEN + "/resultaten.json"));
  if (antwoord.status === 404) return [];
  if (!antwoord.ok) throw new Error("Windows-resultaten ophalen is mislukt (HTTP " + antwoord.status + ").");
  const archief = await (await downloadOneDrive(token, await antwoord.json(), 64 * 1024 * 1024)).json();
  if (archief?.versie !== 1 || !Array.isArray(archief.pogingen)) {
    throw new Error("Het resultatenbestand uit de Windows-versie is ongeldig.");
  }
  return archief.pogingen;
}

async function* gedeeldePogingBestanden(token) {
  let vervolg = drivePad(ONEDRIVE_RESULTATEN + "/pogingen") + ":/children?$select=id,name,size,file,remoteItem";
  while (vervolg) {
    const antwoord = await graphVerzoek(token, vervolg);
    if (antwoord.status === 404) return;
    if (!antwoord.ok) throw new Error("Gedeelde resultaten ophalen is mislukt (HTTP " + antwoord.status + ").");
    const pagina = await antwoord.json();
    yield* pagina.value;
    vervolg = pagina["@odata.nextLink"];
  }
}

async function maakPogingenmap(token) {
  // Schaken/04-Training bestaat al als bron van het geladen trainerbestand.
  const delen = [...ONEDRIVE_RESULTATEN.split("/"), "pogingen"];
  for (let index = 2; index < delen.length; index++) {
    const ouder = delen.slice(0, index).join("/");
    const antwoord = await graphVerzoek(token, drivePad(ouder) + ":/children", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: delen[index], folder: {}, "@microsoft.graph.conflictBehavior": "fail" }),
    });
    if (!antwoord.ok && antwoord.status !== 409) {
      throw new Error("OneDrive kon de resultatenmap ‘" + delen[index] + "’ niet openen of aanmaken (HTTP " + antwoord.status + ").");
    }
  }
}

async function uploadPoging(token, poging) {
  const antwoord = await graphVerzoek(token, drivePad(ONEDRIVE_RESULTATEN + "/pogingen/" + poging.id + ".json") + ":/content", {
    method: "PUT",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
    body: JSON.stringify(poging),
  });
  if (!antwoord.ok) throw new Error("Een resultaat kon niet naar OneDrive (HTTP " + antwoord.status + ").");
}
