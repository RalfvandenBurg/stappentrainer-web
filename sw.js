"use strict";

const CACHE = "stappentrainer-schil-v10";
const BESTANDEN = [
  "./index.html", "./app.js", "./browser.js", "./onedrive.js?v=8", "./stijl.css",
  "./chessground.brown.css", "./chessground.cburnett.css", "./manifest.webmanifest",
  "./icon.svg", "./icon-192.png", "./icon-512.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(BESTANDEN)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((sleutels) => Promise.all(sleutels
    .filter((sleutel) => sleutel.startsWith("stappentrainer-schil-") && sleutel !== CACHE)
    .map((sleutel) => caches.delete(sleutel)))));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== self.location.origin ||
      !url.href.startsWith(self.registration.scope)) return;

  const offlinePad = event.request.mode === "navigate" ? "./index.html" :
    BESTANDEN.find((pad) => new URL(pad, self.registration.scope).href === url.href);
  if (!offlinePad) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    try {
      const antwoord = await fetch(event.request);
      if (antwoord.ok) await cache.put(offlinePad, antwoord.clone());
      return antwoord;
    } catch {
      return (await cache.match(offlinePad)) || Response.error();
    }
  }));
});
