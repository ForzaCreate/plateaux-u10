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
  await create(a, "p2");
  await a.evaluate(() => store.deletePlateau("p2"));
  await until(() => b.evaluate(() => store.isDeleted("p2")), true);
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
    clubs: ["Noisy-le-Grand", "Neuilly", "Champs"],
    keys: [null, null, null],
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

// --- Club 4 (Torcy) retiré pendant une coupure : Meaux (club 5) prend sa place ---

const withFive = (fourth, fifth) => [
  ...clubs,
  { name: fourth, teams: 1, color: "#7e22ce", key: "k4" },
  { name: fifth, teams: 1, color: "#111827", key: "k5" },
];
const fiveClubs = withFive("Torcy", "Meaux");
// survivor : nom du club 5 une fois à la place du club 4.
const withoutFourth = (five, survivor = five[4].name) => ({
  ...config,
  clubs: [...five.slice(0, 3), { ...five[4], name: survivor }],
  previous: { clubs: five, origins: [0, 1, 2, 4] },
});
const withoutTorcy = withoutFourth(fiveClubs);
const enter = (page, id, fixture, tries) =>
  page.evaluate(
    async ([id, fixture, tries]) => {
      for (let count = 0; count < tries; count += 1) await store.bump(id, fixture, "h1", "a", 1, "Paul");
      await store.markDone(id, fixture, "h1", true, "Paul");
    },
    [id, fixture, tries],
  );

for (const [index, [label, five, setup, reloaded]] of [
  ["sans rechargement", fiveClubs, withoutTorcy, false],
  ["avec rechargement", fiveClubs, withoutTorcy, true],
  // Le survivant reprend le nom par défaut du club retiré.
  ["clubs 4 et 5 sans nom", withFive("Club 4", "Club 5"), withoutFourth(withFive("Club 4", "Club 5"), "Club 4"), false],
  ["club 5 seul sans nom", withFive("Torcy", "Club 5"), withoutFourth(withFive("Torcy", "Club 5"), "Club 4"), false],
].entries()) {
  test(`club 4 retiré pendant une coupure, ${label} : chaque saisie reste à son club`, async () => {
    const id = `retrait${index}`;
    const [camille, paul] = [await firebase.phone(`camille-${id}`), await firebase.phone(`paul-${id}`)].map(({ page }) => page);
    await boot(camille, id);
    await create(camille, id, { ...config, clubs: five });
    await boot(paul, id);
    await until(() => paul.evaluate(() => Boolean(window.plateau)), true);
    await setNetwork(paul, false);
    await enter(paul, id, "c3t1-c0t1", 3); // club 4, 3-0
    await enter(paul, id, "c4t1-c0t1", 2); // club 5, 2-0
    await saveConfig(camille, id, setup);
    if (reloaded) await boot(paul, id);
    else await setNetwork(paul, true);
    await until(() => queueLength(paul), 0);
    const { scores } = firebase.get(`plateaux/${id}`);
    assert.deepEqual(Object.keys(scores), ["c3t1-c0t1"]);
    assert.deepEqual([scores["c3t1-c0t1"].h1.a, scores["c3t1-c0t1"].h1.b, scores["c3t1-c0t1"].h1.done], [2, 0, true]);
    // Les quatre saisies du club 4, et elles seules, sont annoncées comme refusées.
    const refusals = await paul.evaluate(() => rejected);
    assert.equal(refusals.length, 4);
    for (const { fixtureId, clubs: names, reason } of refusals) {
      assert.deepEqual([fixtureId, names[3], reason], ["c3t1-c0t1", five[3].name, "Cette mi-temps ne fait plus partie du plateau."]);
    }
  });
}

// --- Suppression ---

const remove = (page, id) => page.evaluate((id) => store.deletePlateau(id), id);
const forget = (page, id) => page.evaluate((id) => store.forgetPlateau(id), id);
const isDeleted = (page, id) => page.evaluate((id) => store.isDeleted(id), id);
const listed = (page) => page.evaluate(() => store.myPlateaux().map(({ id }) => id).join());

test("supprimer : réservé au créateur ; disparaît du serveur et des téléphones qui suivent le plateau", async () => {
  const id = "suppression";
  const [camille, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  await bump(lea, id);
  await markDone(lea, id);
  await assert.rejects(remove(lea, id), /Seul l’organisateur/);
  assert.ok(firebase.get(`plateaux/${id}`));
  await remove(camille, id);
  assert.equal(firebase.get(`plateaux/${id}`), null);
  await until(() => lea.evaluate(() => window.plateau), null);
  for (const page of [camille, lea]) {
    assert.equal(await isDeleted(page, id), true);
    assert.equal(await listed(page), "");
    assert.deepEqual(await page.evaluate(() => rejected), [], "aucune saisie en attente : rien à annoncer");
  }
  await remove(camille, id); // redemandé après une réponse perdue : sans effet
  // Le lien rouvert plus tard, même sans réseau, dit encore que le plateau est supprimé.
  await boot(lea, id);
  await setNetwork(lea, false);
  await lea.evaluate((id) => store.watchPlateau(id, (plateau) => (window.later = plateau)), id);
  assert.equal(await lea.evaluate(() => window.later), null);
  assert.equal(await isDeleted(lea, id), true);
});

test("supprimer un plateau aux données abîmées : refusé, jamais annoncé comme supprimé", async () => {
  const id = "suppressionabimee";
  const [camille] = (await phones(id, "camille")).map(({ page }) => page);
  // Abîmé sur le serveur entre la lecture de la liste et la suppression.
  await boot(camille, "-");
  firebase.db.plateaux[id] = { ...firebase.get(`plateaux/${id}`), config: "zzz" }; // en contournant les règles
  await assert.rejects(remove(camille, id), /données de ce plateau sont abîmées/);
  await assert.rejects(remove(camille, id), /données de ce plateau sont abîmées/); // connu ici, cette fois
  assert.equal(await isDeleted(camille, id), false);
  assert.ok(firebase.get(`plateaux/${id}`));
});

test("supprimer sans réseau : refusé, rien ne bouge", async () => {
  const id = "suppressionhorsligne";
  const [camille] = (await phones(id, "camille")).map(({ page }) => page);
  await setNetwork(camille, false);
  await assert.rejects(remove(camille, id), /Pas de connexion/);
  assert.equal(await listed(camille), id);
  await setNetwork(camille, true);
  await camille.waitForTimeout(300);
  assert.ok(firebase.get(`plateaux/${id}`), "la suppression refusée ne part pas au retour du réseau");
});

for (const reloaded of [false, true]) {
  test(`supprimé pendant une coupure, ${reloaded ? "avec" : "sans"} rechargement : les saisies en attente sont écartées et annoncées une fois`, async () => {
    const [id, other] = [`supprimecoupure${reloaded}`, `autre${reloaded}`];
    const [camille, paul] = (await phones(id, "camille", "paul")).map(({ page }) => page);
    await create(paul, other);
    await setNetwork(paul, false);
    await bump(paul, id, 3);
    await markDone(paul, id);
    await bump(paul, other, 2);
    await remove(camille, id);
    if (reloaded) await boot(paul, other); // au redémarrage, un autre plateau est ouvert
    else await setNetwork(paul, true);
    await until(() => queueLength(paul), 0);
    await until(() => firebase.get(`plateaux/${other}/scores/${N1_M1}/h1/a`), 2); // les autres saisies partent
    assert.equal(firebase.get(`plateaux/${id}`), null);
    const refusals = await paul.evaluate(() => rejected);
    assert.equal(refusals.length, 1);
    assert.equal(refusals[0].plateauId, id);
    assert.match(refusals[0].deletedPlateau, /^Plateau du .* – Noisy-le-Grand, Neuilly, Champs$/);
    assert.equal(await isDeleted(paul, id), true);
    assert.equal(await listed(paul), other);
  });
}

test("supprimé pendant l'envoi d'une saisie : annoncé une fois, jamais recréé", async () => {
  const id = "supprimeenvoi";
  const [, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  firebase.beforeNextScore = () => firebase.write(`plateaux/${id}`, null);
  await bump(lea, id, 3);
  await until(() => queueLength(lea), 0);
  await lea.waitForTimeout(300);
  assert.equal(await lea.evaluate(() => rejected.length), 1);
  assert.equal(firebase.get(`plateaux/${id}`), null);
});

test("supprimer avec ses propres saisies en attente : elles partent avec le plateau, sans message", async () => {
  const id = "supprimefile";
  const [camille] = (await phones(id, "camille")).map(({ page }) => page);
  await camille.evaluate(() => (window.__breakTransactions = (path) => path.includes("/scores/")));
  await bump(camille, id, 2);
  assert.equal(await queueLength(camille), 2);
  await remove(camille, id);
  assert.equal(await queueLength(camille), 0);
  assert.deepEqual(await camille.evaluate(() => rejected), []);
});

test("retirer de sa liste : sans effet sur le serveur, le lien le fait revenir ; pas tant qu'une saisie attend", async () => {
  const id = "oubli";
  const [, lea] = (await phones(id, "camille", "lea")).map(({ page }) => page);
  await boot(lea, "-"); // le plateau n'est plus à l'écran
  await setNetwork(lea, false);
  await bump(lea, id);
  await assert.rejects(forget(lea, id), /pas encore envoyées/);
  await setNetwork(lea, true);
  await until(() => queueLength(lea), 0);
  await forget(lea, id);
  assert.equal(await listed(lea), "");
  assert.equal(await isDeleted(lea, id), false);
  assert.equal(firebase.get(`plateaux/${id}/scores/${N1_M1}/h1/a`), 1);
  await boot(lea, id);
  await until(() => listed(lea), id);
});

test("clubs changés dans un autre onglet pendant la modification : refus, rien n'est écrasé", async () => {
  const id = "conflit";
  const { page } = await firebase.phone(`camille-${id}`);
  await boot(page, id);
  await create(page, id, { ...config, clubs: fiveClubs });
  await saveConfig(page, id, withoutTorcy);
  await saveConfig(page, id, withoutTorcy); // renvoyé après une réponse perdue : sans effet
  const before = firebase.get(`plateaux/${id}`);
  const stale = { ...config, clubs: fiveClubs.slice(0, 4), previous: { clubs: fiveClubs, origins: [0, 1, 2, 3] } };
  await assert.rejects(saveConfig(page, id, stale), /Rechargez la page/);
  assert.deepEqual(firebase.get(`plateaux/${id}`), before);
});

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

test("connexion anonyme non activée dans Firebase : le message le dit", async () => {
  for (const code of ["auth/admin-restricted-operation", "auth/operation-not-allowed", "auth/configuration-not-found"]) {
    const phone = await firebase.phone("refusee");
    phone.signInError = code;
    await assert.rejects(boot(phone.page, "inconnu"), /activez la méthode « Anonyme »/, code);
  }
  const phone = await firebase.phone("reseau");
  phone.signInError = "auth/network-request-failed";
  await assert.rejects(boot(phone.page, "inconnu"), /vérifiez le réseau/);
});

test("plateau inconnu, et premier lancement sans réseau", async () => {
  const nina = await firebase.phone("nina");
  await boot(nina.page, "inconnu");
  await until(() => nina.page.evaluate(() => window.plateau), null);
  assert.equal(await nina.page.evaluate(() => store.isDeleted("inconnu")), false);
  const olga = await firebase.phone("olga");
  olga.sdkDown = true;
  await assert.rejects(boot(olga.page, "inconnu"), /Connexion impossible/);
});

test("aucune erreur JavaScript pendant ces scénarios", () => assert.deepEqual(firebase.errors, []));
