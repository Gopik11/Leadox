"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const publicDir = path.join(__dirname, "..", "public");

test("manifest icons exist at their declared sizes and service worker caches only the public shell", async function () {
  const manifest = JSON.parse(fs.readFileSync(path.join(publicDir, "manifest.webmanifest"), "utf8"));
  for (const icon of manifest.icons) {
    const bytes = fs.readFileSync(path.join(publicDir, icon.src.slice(1)));
    const size = Number(icon.sizes.split("x")[0]);
    assert.equal(bytes.readUInt32BE(16), size);
    assert.equal(bytes.readUInt32BE(20), size);
  }
  const listeners = {};
  let precached;
  const cached = { cached: true };
  const cache = { addAll: async function (items) { precached = items; }, put: async function () {},
    match: async function () { return cached; } };
  const context = vm.createContext({
    URL: URL, Response: Response,
    self: { location: { origin: "https://example.test" }, addEventListener: function (name, fn) { listeners[name] = fn; } },
    caches: { open: async function () { return cache; } },
    fetch: async function () { throw new Error("offline"); }
  });
  vm.runInContext(fs.readFileSync(path.join(publicDir, "sw.js"), "utf8"), context);
  let waiting;
  listeners.install({ waitUntil: function (promise) { waiting = promise; } });
  await waiting;
  assert.ok(precached.includes("/app.js"));
  for (const icon of manifest.icons) assert.ok(precached.includes(icon.src));
  assert.equal(precached.some(function (url) { return url.startsWith("/api/"); }), false);
  let response;
  function fetchEvent(url, method) {
    response = undefined;
    listeners.fetch({ request: { url: "https://example.test" + url, method: method || "GET" },
      respondWith: function (value) { response = value; }, waitUntil: function () {} });
  }
  fetchEvent("/api/me");
  assert.equal(response, undefined);
  fetchEvent("/api/leads", "POST");
  assert.equal(response, undefined);
  fetchEvent("/app.js?other=1");
  assert.equal(response, undefined);
  fetchEvent("/app.js");
  assert.equal(await response, cached);
});

test("installation guidance and offline status reflect browser capabilities", async function () {
  const elements = {};
  ["pwa-install", "pwa-install-message", "pwa-install-button", "pwa-install-dismiss", "pwa-status"].forEach(function (id) {
    elements[id] = { hidden: true, textContent: "", addEventListener: function (name, fn) { this[name] = fn; } };
  });
  const listeners = {};
  const navigator = { userAgent: "iPhone", platform: "iPhone", onLine: true };
  const context = vm.createContext({
    navigator: navigator,
    document: { getElementById: function (id) { return elements[id]; } },
    window: { isSecureContext: false, matchMedia: function () { return { matches: false }; },
      addEventListener: function (name, fn) { listeners[name] = fn; } },
    console: console
  });
  vm.runInContext(fs.readFileSync(path.join(publicDir, "pwa.js"), "utf8"), context);
  assert.equal(elements["pwa-install"].hidden, false);
  assert.match(elements["pwa-install-message"].textContent, /Share.*Add to Home Screen/);
  navigator.onLine = false;
  listeners.offline();
  assert.equal(elements["pwa-status"].hidden, false);
  assert.match(elements["pwa-status"].textContent, /reconnect/i);
  navigator.onLine = true;
  listeners.online();
  assert.equal(elements["pwa-status"].hidden, true);
  let prompted = false;
  listeners.beforeinstallprompt({ preventDefault: function () {}, prompt: async function () { prompted = true; }, userChoice: Promise.resolve({ outcome: "accepted" }) });
  assert.equal(elements["pwa-install-button"].hidden, false);
  await elements["pwa-install-button"].click();
  assert.equal(prompted, true);
  listeners.appinstalled();
  assert.equal(elements["pwa-install"].hidden, true);
});
