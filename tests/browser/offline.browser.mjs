// Service worker : ouverture sans réseau et mises à jour. npm run test:browser
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launchBrowser, serveApp, until } from "./browser.mjs";

let browser;
before(async () => (browser = await launchBrowser()));
after(() => browser.close());

const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

async function firstVisit(url) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto(url);
  await page.waitForSelector(".hero");
  await until(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true, "service worker actif");
  return { context, page };
}

test("chargée une fois, l'appli se rouvre et fonctionne sans réseau", async () => {
  const app = await serveApp();
  const { page } = await firstVisit(app.url);
  assert.equal(await page.locator(".toast").count(), 0, "pas d'annonce de mise à jour à la première visite");
  app.close(); // plus de serveur du tout
  await page.goto(`${app.url}?fbclid=x#/nouveau`);
  await page.waitForSelector("#setup");
  await page.fill("#name-1", "Neuilly");
  await page.click("[type=submit]");
  await page.fill("#first-name", "Camille");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(700);
  await page.click(".match-link >> nth=0");
  await page.waitForTimeout(700);
  await page.click("#step-a1");
  await page.reload();
  await page.waitForSelector(".counters");
  assert.equal(await page.locator(".score").first().innerText(), "1");
  assert.ok(await page.evaluate(() => document.fonts.ready.then(() => document.fonts.check("800 20px 'Barlow Condensed'"))));
  await page.waitForTimeout(700);
  await page.click("#back >> nth=0");
  await page.waitForTimeout(700);
  await page.click("#tabs a[href$=partage]");
  await page.waitForSelector("text=Ce plateau reste sur ce téléphone.");
  assert.ok(await page.evaluate(() => fetch("js/vendor/qrcode-generator.js").then(({ ok }) => ok)), "QR code disponible");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}hors-ligne-partage-390x844.png` });
});

test("nouvelle version : annoncée, puis servie au rechargement ; anciens caches effacés", async () => {
  const files = {};
  const app = await serveApp(files);
  const { page } = await firstVisit(app.url);
  await page.evaluate(() => caches.open("autre-site"));
  files["js/screens/home.js"] = source("js/screens/home.js").replace("Mes plateaux", "Mes tournois");
  files["sw.js"] = source("sw.js").replace(/const VERSION = "[^"]*"/, 'const VERSION = "suivante"');
  await page.reload();
  await page.waitForSelector("text=Nouvelle version disponible, rechargez.");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}nouvelle-version-390x844.png` });
  await page.click("[data-action=reload]");
  await page.waitForSelector("text=Mes tournois");
  assert.deepEqual((await page.evaluate(() => caches.keys())).sort(), ["autre-site", "plateaux-u10-suivante"]);
  app.close();
});

test("page restée ouverte : la mise à jour est cherchée à son retour au premier plan, et le logo suit", async () => {
  const files = {};
  const app = await serveApp(files);
  const { page } = await firstVisit(app.url);
  files["assets/logo.png"] = readFileSync(new URL("../../assets/icons/icon-192.png", import.meta.url));
  files["sw.js"] = source("sw.js").replace(/const VERSION = "[^"]*"/, 'const VERSION = "suivante"');
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForSelector("text=Nouvelle version disponible, rechargez.");
  const hasLogo = () => page.evaluate(async () => Boolean(await (await caches.open("plateaux-u10-suivante")).match("assets/logo.png")));
  assert.equal(await hasLogo(), true);
  app.close();
});

test("configuration Firebase et logo : pris en compte sans changer de version", async () => {
  const files = {};
  const app = await serveApp(files);
  const { page } = await firstVisit(app.url);
  files["js/firebase-config.js"] = "export default null; globalThis.configLue = true;";
  files["assets/logo.png"] = readFileSync(new URL("../../assets/icons/icon-192.png", import.meta.url));
  await page.evaluate(() => sessionStorage.clear()); // comme une nouvelle ouverture
  await page.reload();
  await page.waitForSelector("#brand-mark img");
  assert.equal(await page.evaluate(() => globalThis.configLue), true);
  app.close();
  await page.reload();
  await page.waitForSelector("#brand-mark img");
  assert.equal(await page.evaluate(() => globalThis.configLue), true, "gardée pour l'ouverture sans réseau");
});

// Appli avec Firebase, dont le SDK vient d'un autre petit serveur à la place de gstatic.com.
const GSTATIC = "https://www.gstatic.com/firebasejs/10.14.1/";
const SDK_STUBS = {
  "firebase-app.js": "export const initializeApp = (config) => config;",
  "firebase-auth.js": "export const getAuth = () => ({ authStateReady: async () => {}, currentUser: { uid: 'u-1' } }); export const signInAnonymously = null;",
  "firebase-database.js": `
    export const getDatabase = () => ({});
    export const ref = (_, path) => path;
    export const onValue = (path, cb) => { if (path === ".info/connected") { window.sdkConnected = true; cb({ val: () => true }); } return () => {}; };`,
};

async function serveWithSdk(t, sdkFiles) {
  const sdk = await serveApp(sdkFiles);
  const relocated = (path) => source(path).replaceAll(GSTATIC, sdk.url).replaceAll(GSTATIC.slice(0, -1), sdk.url.slice(0, -1));
  const app = await serveApp({
    "js/firebase-config.js": "export default { projectId: 'test' };",
    "js/store.js": relocated("js/store.js"),
    "sw.js": relocated("sw.js"),
  });
  t.after(() => [app, sdk].forEach((server) => server.close())); // même si le test échoue
  return { app, sdk };
}

const connected = (page) => page.evaluate(() => Boolean(window.sdkConnected));
const savedSdk = (page, sdk) =>
  page.evaluate(
    async (url) => (await Promise.all(["app", "auth", "database"].map((name) => caches.match(`${url}firebase-${name}.js`)))).filter(Boolean).length,
    sdk.url,
  );

test("ouverte sans réseau, l'appli charge Firebase depuis le téléphone", async (t) => {
  const { app, sdk } = await serveWithSdk(t, SDK_STUBS);
  const { page } = await firstVisit(app.url);
  assert.equal(await savedSdk(page, sdk), 3);
  app.close();
  sdk.close();
  await page.reload();
  await page.waitForSelector(".hero");
  await until(() => connected(page), true, "SDK chargé sans réseau");
});

test("SDK Firebase injoignable à l'installation : l'appli s'installe, et le garde dès qu'il répond", async (t) => {
  const sdkFiles = { ...SDK_STUBS };
  const { app, sdk } = await serveWithSdk(t, sdkFiles);
  const context = await browser.newContext();
  const page = await context.newPage();
  for (const name of Object.keys(sdkFiles)) delete sdkFiles[name]; // 404
  await page.goto(app.url);
  await until(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true, "service worker actif");
  assert.equal(await savedSdk(page, sdk), 0);
  Object.assign(sdkFiles, SDK_STUBS);
  await page.reload();
  await until(() => connected(page), true);
  await until(() => savedSdk(page, sdk), 3);
});

test("nouvelle version sans accès au SDK : il est repris de la version précédente", async (t) => {
  const { app, sdk } = await serveWithSdk(t, SDK_STUBS);
  const { page } = await firstVisit(app.url);
  sdk.close();
  app.files["sw.js"] = app.files["sw.js"].replace(/const VERSION = "[^"]*"/, 'const VERSION = "suivante"');
  await page.reload();
  await page.waitForSelector("text=Nouvelle version disponible, rechargez.");
  await until(() => page.evaluate(async () => String(await caches.keys())), "plateaux-u10-suivante");
  assert.equal(await savedSdk(page, sdk), 3);
});

test("vers un autre site, seuls les trois fichiers du SDK Firebase passent par le service worker", async (t) => {
  const { app, sdk } = await serveWithSdk(t, { ...SDK_STUBS, "firebase-firestore.js": "" });
  const { page } = await firstVisit(app.url);
  const seen = [];
  page.on("response", (response) => seen.push([response.url(), response.fromServiceWorker()]));
  const wanted = [
    [`${sdk.url}css/style.css`, false],
    [`${sdk.url}firebase-firestore.js`, false],
    [`${sdk.url}firebase-app.js?retry=1`, false],
    [`${sdk.url}firebase-app.js`, true],
    [`${sdk.url}firebase-auth.js`, true],
    [`${sdk.url}firebase-database.js`, true],
    [`${app.url}css/style.css`, true],
  ];
  for (const [url] of wanted) await page.evaluate((url) => fetch(url).then((response) => response.text()), url);
  assert.deepEqual(seen, wanted);
});
