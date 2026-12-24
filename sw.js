// Service worker : l'appli s'ouvre sans réseau.
//
// Mises à jour : VERSION est l'empreinte des fichiers de SHELL (commande « npm run version »,
// vérifiée par « npm test »). Quand elle change, le navigateur installe la nouvelle version à la
// visite suivante, efface l'ancienne et la page propose de recharger. Après une modification à la
// main, sans Node, mettre n'importe quelle autre valeur suffit.

const VERSION = "ea108612be7e";

const PREFIX = "plateaux-u10-";
const CACHE = PREFIX + VERSION;

// Fichiers de l'appli, enregistrés d'un bloc et servis depuis le téléphone.
const SHELL = [
  "./",
  "manifest.webmanifest",
  "css/fonts.css",
  "css/style.css",
  "js/app.js",
  "js/fixtures.js",
  "js/standings.js",
  "js/state.js",
  "js/store.js",
  "js/ui-helpers.js",
  "js/screens/classement.js",
  "js/screens/common.js",
  "js/screens/home.js",
  "js/screens/matchs.js",
  "js/screens/partage.js",
  "js/screens/resultats.js",
  "js/screens/saisie.js",
  "js/screens/setup.js",
  "js/vendor/qrcode-generator.js",
  "assets/fonts/barlow-condensed-latin-700.woff2",
  "assets/fonts/barlow-condensed-latin-800.woff2",
  "assets/fonts/barlow-condensed-latin-ext-700.woff2",
  "assets/fonts/barlow-condensed-latin-ext-800.woff2",
  "assets/fonts/inter-latin-400.woff2",
  "assets/fonts/inter-latin-600.woff2",
  "assets/fonts/inter-latin-ext-400.woff2",
  "assets/fonts/inter-latin-ext-600.woff2",
  "assets/icons/apple-touch-icon.png",
  "assets/icons/favicon.png",
  "assets/icons/icon-192.png",
  "assets/icons/icon-512.png",
];

// Fichiers que l'on ajoute ou modifie sans toucher au reste (configuration Firebase, logo) :
// pris sur le réseau d'abord, dans le téléphone à défaut.
const EDITABLE = ["js/firebase-config.js", "assets/logo.png"];
const NETWORK_DELAY = 3_000;

// SDK Firebase, aux adresses exactes que charge js/store.js (vérifié par « npm test »). Seule exception
// aux requêtes vers d'autres sites, jamais interceptées. Sans lui dans le téléphone, une appli ouverte
// hors connexion sur iPhone ne se connecterait plus sans être rechargée (voir keepConnecting, store.js).
// L'adresse contient la version : le contenu ne change jamais.
const SDK_FILES = [
  "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js",
  "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js",
  "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js",
];
const SDK_DELAY = 10_000;

const toUrl = (path) => new URL(path, self.registration.scope).href;

self.addEventListener("install", (event) => {
  self.skipWaiting(); // sans risque : une page ouverte a déjà chargé tous ses modules
  const files = [...SHELL, "js/firebase-config.js"].map((path) => new Request(toUrl(path), { cache: "reload" }));
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      await cache.addAll(files);
      await cache.add(toUrl("assets/logo.png")).catch(() => {}); // facultatif : absent tant qu'il n'est pas ajouté
      // Facultatif aussi : s'il manque, il sera enregistré à sa première utilisation.
      const sdk = Promise.allSettled(SDK_FILES.map((url) => sdkFile(cache, url)));
      await Promise.race([sdk, new Promise((resolve) => setTimeout(resolve, SDK_DELAY))]);
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(removeOldCaches().then(() => self.clients.claim()));
});

// D'autres sites peuvent partager la même adresse (compte.github.io) : on ne touche qu'à nos caches.
async function removeOldCaches() {
  const names = await caches.keys();
  await Promise.all(names.filter((name) => name.startsWith(PREFIX) && name !== CACHE).map((name) => caches.delete(name)));
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method === "GET" && SDK_FILES.includes(url.href)) {
    event.respondWith(caches.open(CACHE).then((cache) => sdkFile(cache, url.href)));
    return;
  }
  // La base de données et tout autre site : jamais interceptés.
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  const path = url.origin + url.pathname; // sans les « ?… » ajoutés par certaines messageries
  if (EDITABLE.map(toUrl).includes(path)) event.respondWith(networkFirst(event, path));
  else if (path === toUrl("index.html")) event.respondWith(cacheFirst(request, toUrl("./")));
  else if (SHELL.map(toUrl).includes(path)) event.respondWith(cacheFirst(request, path));
});

async function cacheFirst(request, path) {
  const cache = await caches.open(CACHE);
  return (await cache.match(path)) ?? fetch(request);
}

// Un fichier du SDK : dans le téléphone (même dans le cache d'une version précédente), sinon sur le réseau.
async function sdkFile(cache, url) {
  const saved = await cache.match(url, { ignoreVary: true });
  if (saved) return saved;
  const response = (await caches.match(url, { ignoreVary: true })) ?? (await fetch(url));
  if (response.ok) await cache.put(url, response.clone()).catch(() => {}); // téléphone plein : servi quand même
  return response;
}

async function networkFirst(event, path) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(path);
  const fresh = fetch(path, { cache: "no-cache" }).then(async (response) => {
    if (response.ok) await cache.put(path, response.clone());
    return response;
  });
  event.waitUntil(fresh.catch(() => {})); // même tardive, la réponse sert à la prochaine ouverture
  if (!cached) return fresh;
  const late = new Promise((resolve) => setTimeout(resolve, NETWORK_DELAY));
  const response = await Promise.race([fresh.catch(() => null), late]);
  return response?.ok ? response : cached;
}
