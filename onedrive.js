"use strict";

const ONEDRIVE_BESTAND = "Schaken/04-Training/Stappenmethode/stappentrainer-web.json";
const ONEDRIVE_LEZEN = ["https://graph.microsoft.com/Files.Read"];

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

async function oneDriveToken(auth) {
  const sessie = await auth.loginPopup({ scopes: ONEDRIVE_LEZEN, prompt: "select_account" });
  return sessie.accessToken;
}

async function haalTrainerbestand(token) {
  const pad = ONEDRIVE_BESTAND.split("/").map(encodeURIComponent).join("/");
  const graph = "https://graph.microsoft.com/v1.0/me/drive";
  const downloadVeld = "@microsoft.graph.downloadUrl";
  const graphOpties = {
    headers: { Authorization: "Bearer " + token },
    credentials: "omit", redirect: "error", cache: "no-store",
  };
  const metadata = await fetch(graph + "/root:/" + pad, graphOpties);
  if (metadata.status === 404) {
    throw new Error("Trainerbestand ontbreekt in OneDrive. Kies in de Windows-versie ‘Trainerbestand in OneDrive bijwerken’ en wacht op synchronisatie.");
  }
  if (!metadata.ok) throw new Error("OneDrive kon het trainerbestand niet openen (HTTP " + metadata.status + ").");
  const item = await metadata.json();
  if (!item.file || item.remoteItem || !Number.isSafeInteger(item.size) ||
      item.size < 1 || item.size > 64 * 1024 * 1024) {
    throw new Error("OneDrive gaf geen geldig trainerbestand terug.");
  }
  let adres = item[downloadVeld];
  if (!adres && typeof item.id === "string" && item.id && item.id !== "." && item.id !== "..") {
    // Sommige OneDrive-accounts leveren de downloadannotatie alleen bij een aanvraag op ID.
    const viaId = new URL(graph + "/items/" + encodeURIComponent(item.id));
    viaId.searchParams.set("$select", "id," + downloadVeld);
    const antwoord = await fetch(viaId, graphOpties);
    if (!antwoord.ok) throw new Error("OneDrive kon het downloadadres niet ophalen (HTTP " + antwoord.status + ").");
    adres = (await antwoord.json())[downloadVeld];
  }
  if (typeof adres !== "string" || !URL.canParse(adres)) {
    throw new Error("Microsoft Graph gaf geen downloadadres voor het trainerbestand.");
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
