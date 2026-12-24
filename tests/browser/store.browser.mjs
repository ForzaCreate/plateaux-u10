// store.js dans de vrais onglets, sur un faux Firebase : npm run test:browser
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { applyConfig } from "../../js/state.js";
import { launchBrowser, serveApp, until } from "./browser.mjs";
import { createFakeFirebase, setNetwork } from "./fake-firebase.mjs";

const clubs = [
  { name: "Noisy-le-Grand", teams: 2, color: "#0072cf" },
  { name: "Neuilly", teams: 2, color: "#b91c1c" },
  { name: "Champs", teams: 1, color: "#facc15" },
];
const config = { clubs, terrains: 2, sameClub: false };
const allDoubles = { ...config, clubs: clubs.map((club) => ({ ...club, teams: 2 })) };
const N1_M1 = "c0t1-c1t1";
const C_N1 = "c2t1-c0t1"; // devient c0t1-c2t1 quand Champs passe à deux équipes
const N1_C = "c0t1-c2t1";

let browser;
let app;
let firebase;

before(async () => {
  browser = await launchBrowser();
  app = await serveApp({ "vide.html": "<!doctype html><title>test</title>" });
  firebase = createFakeFirebase(browser);
});
after(async () => {
  await browser.close();
  app.close();
});

// Charge store.js dans une page vide et suit un plateau.
async function boot(page, plateauId) {
  await page.goto(`${app.url}vide.html`);
  return page.evaluate(async (id) => {
    window.store = await import("/plateaux/js/store.js");
    window.state = await import("/plateaux/js/state.js");
    window.rejected = [];
    store.onRejected((refusal) => rejected.push(refusal));
    window.reloadNeeded = 0;
    store.onReloadNeeded(() => (window.reloadNeeded += 1));
    window.info = await store.initStore();
    store.watchPlateau(id, (plateau) => (window.plateau = plateau));
    return info;
  }, plateauId);
}

const create = (page, id, setup = config) =>
  page.evaluate(([id, setup]) => store.createPlateau(state.newPlateau(setup, info.uid, id, Date.now())), [id, setup]);

const bump = (page, id, times = 1, { side = "a", fixture = N1_M1 } = {}) =>
  page.evaluate(
    ([id, times, side, fixture]) => Promise.all(Array.from({ length: times }, () => store.bump(id, fixture, "h1", side, 1, "Paul"))),
    [id, times, side, fixture],
  );
const markDone = (page, id, done = true) => page.evaluate(([id, done]) => store.markDone(id, "c0t1-c1t1", "h1", done, "Paul"), [id, done]);
const saveConfig = (page, id, setup) => page.evaluate(([id, setup]) => store.saveConfig(id, setup), [id, setup]);

// « 3-1 », suivi de V si la mi-temps est validée.
const score = (page, fixture = N1_M1) =>
  page.evaluate((fixture) => {
    const half = window.plateau?.scores[fixture]?.h1;
    return half ? `${half.a}-${half.b}${half.done ? "V" : ""}` : null;
  }, fixture);
const queueLength = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("saisie:")).length);
const reasons = (page) => page.evaluate(() => rejected.map(({ reason }) => reason).join("|"));

async function phones(id, ...names) {
  const devices = await Promise.all(names.map((name) => firebase.phone(`${name}-${id}`)));
  for (const [index, { page }] of devices.entries()) {
    await boot(page, id);
    if (index === 0) await create(page, id);
  }
  for (const { page } of devices) await until(() => page.evaluate(() => Boolean(window.plateau)), true, "plateau reçu");
  return devices;
}

test("mode local : deux onglets se suivent, le verrou et la mise en place sont protégés", async () => {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const [a, b] = [await context.newPage(), await context.newPage()];
  const { uid, online } = await boot(a, "p");
  assert.equal(online, false);
  await boot(b, "p");
  await create(a, "p");
  await bump(a, "p", 3);
  await until(() => score(b), "3-0");
  await bump(b, "p", 1, { side: "b" });
  await markDone(a, "p");
  await until(() => score(b), "3-1V");
  await saveConfig(a, "p", allDoubles);
  await until(() => b.evaluate(() => plateau.config.fixtures.length), 12);
  assert.equal((await boot(a, "p")).uid, uid);
  assert.equal(await score(a), "3-1V");
  // Une autre personne
  await a.evaluate(() => localStorage.setItem("uid-local", "autre"));
  await boot(a, "p");
  await assert.rejects(bump(a, "p"), /validée par Paul/);
  await assert.rejects(saveConfig(a, "p", config), /Seul le créateur/);
});

test("saisies simultanées : aucun essai perdu", async () => {
  const devices = await phones("simultane", "camille", "lea", "paul");
  const [camille, lea, paul] = devices.map(({ page }) => page);
  await Promise.all([bump(lea, "simultane", 10), bump(paul, "simultane", 10), bump(camille, "simultane", 5, { side: "b" })]);
  for (const page of [camille, lea, paul]) await until(() => score(page), "20-5");
});

test("mi-temps validée : seuls le validateur et le créateur la modifient", async () => {
  const id = "verrou";
  const [camille, lea, paul] = (await phones(id, "camille", "lea", "paul")).map(({ page }) => page);
  await bump(lea, id);
  await markDone(lea, id);
  await until(() => score(paul), "1-0V");
  await assert.rejects(bump(paul, id), /validée par Paul/);
  await bump(camille, id);
  await until(() => score(lea), "2-0V");
  await markDone(lea, id, false);
  await until(() => score(paul), "2-0");
  await assert.rejects(saveConfig(paul, id, allDoubles), /Seul le créateur/);
});

test("coupure, rechargement sans SDK et rencontre inversée : la saisie repart au bon endroit", async () => {
  const id = "coupure";
  const [camille, lea] = await phones(id, "camille", "lea");
  await setNetwork(lea.page, false);
  await bump(lea.page, id, 3, { fixture: C_N1 });
  assert.equal(await queueLength(lea.page), 3);
  lea.sdkDown = true;
  assert.equal((await boot(lea.page, id)).online, false);
  assert.equal(await score(lea.page, C_N1), "3-0", "visible après rechargement");
  await saveConfig(camille.page, id, allDoubles);
  lea.sdkDown = false;
  await boot(lea.page, id);
  await until(() => score(camille.page, N1_C), "0-3");
  await until(() => queueLength(lea.page), 0);
});

test("ouverte sans réseau, l'appli se connecte à son retour sans rechargement", async () => {
  const id = "reconnexion";
  const [camille, lea] = await phones(id, "camille", "lea");
  lea.sdkDown = true;
  assert.equal((await boot(lea.page, id)).online, false);
  await bump(lea.page, id);
  lea.sdkDown = false;
  await until(() => score(camille.page), "1-0"); // nouvel essai après 5 s
});

test("réseau revenu mais connexion toujours impossible : l'appli demande de recharger", async () => {
  const id = "recharger";
  const [, lea] = await phones(id, "camille", "lea");
  lea.sdkDown = true; // comme Safari, qui n'essaie même plus de charger le SDK
  await boot(lea.page, id);
  const asked = () => lea.page.evaluate(() => reloadNeeded);
  await lea.page.waitForTimeout(6_000); // un nouvel essai a échoué : rien à dire tant que le réseau n'est pas revenu
  assert.equal(await asked(), 0);
  await lea.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await until(asked, 1);
  lea.sdkDown = false;
  await lea.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await until(() => lea.page.evaluate(() => new Promise((resolve) => store.onConnection(resolve))), true, "reconnecté");
  assert.equal(await asked(), 1);
});

test("téléphone connu, réseau trop faible : le miroir s'affiche après 2 s", async () => {
  const id = "lent";
  const [, lea] = await phones(id, "camille", "lea");
  lea.sdkSilent = true;
  const start = Date.now();
  assert.equal((await boot(lea.page, id)).online, false);
  assert.ok(Date.now() - start < 4_000, `${Date.now() - start} ms`);
  assert.equal(await lea.page.evaluate(() => plateau.id), id);
});

test("mémoire du téléphone pleine : les scores des autres s'affichent toujours", async () => {
  const id = "memoire";
  const [camille, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  await lea.evaluate(() => {
    const { setItem } = Storage.prototype;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("plateau:")) throw new DOMException("plein", "QuotaExceededError");
      setItem.call(this, key, value);
    };
    window.restoreStorage = () => (Storage.prototype.setItem = setItem);
  });
  await bump(camille, id, 2);
  await until(() => score(lea), "2-0");
  await bump(lea, id, 1, { side: "b" }); // la saisie s'appuie sur la dernière valeur du serveur
  await until(() => score(camille), "2-1");
  await until(() => score(lea), "2-1");
  assert.equal(await queueLength(lea), 0);
  await lea.evaluate(() => restoreStorage());
  await bump(camille, id);
  await until(() => score(lea), "3-1");
  assert.equal(await lea.evaluate((key) => JSON.parse(localStorage.getItem(key)).scores["c0t1-c1t1"].h1.a, `plateau:${id}`), 3);
});

test("99 essais au plus : la touche + suivante ne bloque pas la file", async () => {
  const id = "maximum";
  const [camille, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  firebase.write(`plateaux/${id}/scores/${N1_M1}/h1`, { a: 99, b: 0, done: false, by: "Paul", at: 1 });
  await until(() => score(lea), "99-0");
  await bump(lea, id);
  await bump(lea, id, 1, { side: "b" });
  await until(() => score(camille), "99-1");
  assert.equal(await reasons(lea), "");
});

test("validée par un autre pendant la coupure : refus annoncé avec son motif", async () => {
  const id = "refus";
  const [, lea, paul] = (await phones(id, "camille", "lea", "paul")).map(({ page }) => page);
  await setNetwork(paul, false);
  await bump(paul, id, 2);
  await markDone(lea, id);
  await setNetwork(paul, true);
  await until(() => queueLength(paul), 0);
  await until(() => score(paul), "0-0V");
  const refusals = await paul.evaluate(() => rejected);
  assert.equal(refusals.length, 2);
  assert.deepEqual(refusals[0], {
    plateauId: id,
    fixtureId: N1_M1,
    half: "h1",
    reason: "Mi-temps validée par Paul : seuls Paul et le créateur du plateau peuvent la modifier.",
    doneBy: "Paul",
  });
});

test("réponse du serveur perdue puis rechargement : pas de doublon", async () => {
  const id = "accuse";
  const [camille, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  firebase.loseNextReply = true;
  bump(lea, id, 2).catch(() => {}); // interrompue par le rechargement
  await until(() => score(camille), "1-0");
  await boot(lea, id);
  await until(() => queueLength(lea), 0);
  await until(() => score(camille), "2-0");
});

test("deux onglets du même téléphone partagent la file", async () => {
  const id = "onglets";
  const [camille, lea] = await phones(id, "camille", "lea");
  const second = await lea.open();
  await boot(second, id);
  await setNetwork(lea.page, false);
  await setNetwork(second, false);
  await bump(lea.page, id, 4);
  await bump(second, id, 4);
  await until(() => score(second), "8-0");
  await Promise.all([setNetwork(lea.page, true), setNetwork(second, true)]);
  await until(() => queueLength(second), 0);
  await until(() => score(camille.page), "8-0");
});

const withoutMatch = { change: (setup) => ({ ...setup, fixtures: setup.fixtures.filter(({ id }) => id !== C_N1) }), scores: {}, refusals: 2 };
const flipped = { change: () => allDoubles, scores: { [N1_C]: "0-2" }, refusals: 0 };

for (const [label, { change, scores, refusals }, offline] of [
  ["rencontre inversée pendant la coupure", flipped, true],
  ["rencontre supprimée pendant la coupure", withoutMatch, true],
  ["rencontre inversée pendant l'envoi", flipped, false],
  ["rencontre supprimée pendant l'envoi", withoutMatch, false],
]) {
  test(`${label}, sans rechargement`, async () => {
    const id = label.replace(/\W/g, "");
    const [, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
    const save = () => {
      const current = firebase.get(`plateaux/${id}`);
      firebase.write(`plateaux/${id}`, applyConfig({ scores: {}, ...current }, change(current.config)));
    };
    if (offline) {
      await setNetwork(lea, false);
      save();
    } else {
      firebase.beforeNextScore = save;
    }
    await bump(lea, id, 2, { fixture: C_N1 }).catch(() => {}); // refus attendu si la rencontre est supprimée
    if (offline) await setNetwork(lea, true);
    await until(() => queueLength(lea), 0);
    await until(() => lea.evaluate(() => rejected.length), refusals);
    const saved = Object.entries(firebase.get(`plateaux/${id}`).scores ?? {}).map(([key, { h1 }]) => [key, `${h1.a}-${h1.b}`]);
    assert.deepEqual(Object.fromEntries(saved), scores);
  });
}

test("une saisie que le serveur ne peut pas enregistrer est écartée, les suivantes partent", async () => {
  const id = "bloquee";
  const [camille, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  await lea.evaluate(() => (window.__breakTransactions = (path) => path.includes("c0t1-c1t1")));
  await bump(lea, id);
  await bump(lea, id, 1, { fixture: C_N1 });
  assert.equal(await queueLength(lea), 2);
  await until(() => queueLength(lea), 0, "file vidée"); // 2 délais de 5 s
  await until(() => score(camille, C_N1), "1-0");
  assert.equal(await reasons(lea), "L’envoi a échoué plusieurs fois.");
});

test("une saisie malformée déjà en file est retirée au démarrage", async () => {
  const id = "malformee";
  const [camille, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  await setNetwork(lea, false);
  await bump(lea, id);
  await lea.evaluate((plateauId) => {
    localStorage.setItem("saisie:x", JSON.stringify({ type: "bump", key: "x", plateauId, fixtureId: "c0t1-c1t1", half: "h1", side: "z", delta: 1, at: 1 }));
    localStorage.setItem("saisie:y", "{abîmé");
  }, id);
  await boot(lea, id);
  await until(() => queueLength(lea), 0);
  await until(() => score(camille), "1-0");
  assert.equal(await reasons(lea), "Saisie incomplète : rechargez la page, puis recommencez.");
});

test("un écran en erreur n'arrête pas l'envoi", async () => {
  const id = "ecran";
  const [camille, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  await lea.evaluate((plateauId) => {
    let calls = 0;
    store.watchPlateau(plateauId, () => {
      calls += 1;
      if (calls > 1) throw new Error("écran cassé");
    });
  }, id);
  await bump(lea, id, 3);
  await until(() => score(camille), "3-0");
  assert.equal(await queueLength(lea), 0);
});

test("plateau inconnu, et premier lancement sans réseau", async () => {
  const nina = await firebase.phone("nina");
  await boot(nina.page, "inconnu");
  await until(() => nina.page.evaluate(() => window.plateau), null);
  const olga = await firebase.phone("olga");
  olga.sdkDown = true;
  await assert.rejects(boot(olga.page, "inconnu"), /Connexion impossible/);
});

test("aucune erreur JavaScript pendant ces scénarios", () => assert.deepEqual(firebase.errors, []));
