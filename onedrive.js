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
  const metadata = await fetch("https://graph.microsoft.com/v1.0/me/drive/root:/" + pad, {
    headers: { Authorization: "Bearer " + token },
    credentials: "omit", redirect: "error", cache: "no-store",
  });
  if (metadata.status === 404) {
    throw new Error("Trainerbestand ontbreekt in OneDrive. Kies in de Windows-versie ‘Trainerbestand in OneDrive bijwerken’ en wacht op synchronisatie.");
  }
  if (!metadata.ok) throw new Error("OneDrive kon het trainerbestand niet openen (HTTP " + metadata.status + ").");
  const item = await metadata.json();
  const adres = item["@microsoft.graph.downloadUrl"];
  if (!item.file || item.remoteItem || !Number.isSafeInteger(item.size) || item.size < 1 ||
      item.size > 64 * 1024 * 1024 || typeof adres !== "string" || !URL.canParse(adres)) {
    throw new Error("OneDrive gaf geen geldig trainerbestand terug.");
  }
  const url = new URL(adres);
  // OneDrive Personal uses several Microsoft storage domains for signed downloads.
  if (url.protocol !== "https:" || url.port || url.username || url.password ||
      !/(^|\.)(1drv\.com|onedrive\.com|sharepoint\.com|onedrive\.live\.com|storage\.live\.com|livefilestore\.com|storage\.msn\.com)$/.test(url.hostname)) {
    throw new Error("OneDrive gaf geen geldige downloadlocatie terug.");
  }
  const bestand = await fetch(url, { credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
  if (!bestand.ok) throw new Error("Het trainerbestand kon niet worden gedownload. Probeer het opnieuw.");
  return bestand;
}
