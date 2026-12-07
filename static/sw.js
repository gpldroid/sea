"use strict";

const VERSION = "sea-pwa-v5";
const SHELL_CACHE = VERSION + "-shell";
const ASSET_CACHE = VERSION + "-assets";
const BASE = new URL("./", self.registration.scope);
const CORE_URLS = [
  new URL("./", BASE).href,
  new URL("./manifest.json", BASE).href,
  new URL("./favicon.svg", BASE).href,
  new URL("./images/pwa-icon.svg", BASE).href,
  new URL("./css/style.css", BASE).href,
  new URL("./css/dashboard.css", BASE).href,
  new URL("./css/navigator.css", BASE).href,
  new URL("./css/app-shell.css", BASE).href,
  new URL("./css/app-nav.css", BASE).href,
  new URL("./js/map-init.js", BASE).href,
  new URL("./js/wind-particles.js", BASE).href,
  new URL("./js/weather-marine.js", BASE).href,
  new URL("./js/vessels-digitraffic.js", BASE).href,
  new URL("./js/search-alerts.js", BASE).href,
  new URL("./js/navigator-pages.js", BASE).href,
  new URL("./map/", BASE).href,
  new URL("./vessels/", BASE).href,
  new URL("./vessel-details/", BASE).href,
  new URL("./weather/", BASE).href,
  new URL("./alerts/", BASE).href,
  new URL("./analytics/", BASE).href,
  new URL("./settings/", BASE).href,
  new URL("./ports/", BASE).href
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(CORE_URLS);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith("sea-pwa-") && name !== SHELL_CACHE && name !== ASSET_CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function networkFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    const home = await cache.match(new URL("./", BASE).href);
    if (home) return home;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok && response.type === "basic") cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request));
    return;
  }

  const isStatic = /\.(?:css|js|svg|png|webp|jpg|jpeg|woff2?)$/i.test(url.pathname);
  if (isStatic) event.respondWith(cacheFirst(request));
});
