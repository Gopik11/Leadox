"use strict";

const CACHE = "leadox-app-shell-v1";
const SHELL = ["/", "/style.css", "/app.js", "/pwa.js", "/manifest.webmanifest",
  "/icons/icon-180.png", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) { return cache.addAll(SHELL); }));
});

self.addEventListener("activate", function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (key) { return key.indexOf("leadox-app-shell-") === 0 && key !== CACHE; })
      .map(function (key) { return caches.delete(key); }));
  }));
});

self.addEventListener("fetch", function (event) {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.search || !SHELL.includes(url.pathname)) return;
  event.respondWith(fetch(request).then(async function (response) {
    if (response.ok && response.type === "basic") {
      try {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone());
      } catch (error) {
        console.error("LeadOx shell cache update failed:", error);
      }
    }
    return response;
  }).catch(async function () {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    return cached || new Response("LeadOx is offline. Connect to load the app.", { status: 503, headers: { "Content-Type": "text/plain" } });
  }));
});
