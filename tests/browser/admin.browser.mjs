// Mode administrateur, sur un faux Firebase : npm run test:browser
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newPlateau } from "../../js/state.js";
import { SIZES, answer, assertFits, launchBrowser, pause, serveApp, shot, until } from "./browser.mjs";
import { createFakeFirebase, setNetwork } from "./fake-firebase.mjs";

const CODE = "code-de-test"; // inventé pour les tests
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.now();
const BLOCKED = /pas encore activé sur ce projet : les règles Firebase sont à mettre à jour \(voir README/;
const rulesOf = (file) => JSON.parse(readFileSync(new URL(`../rules/${file}`, import.meta.url))).rules;

let browser;
let app;
const logs = []; // tout ce que les pages écrivent dans la console

before(async () => {
  browser = await launchBrowser();
  app = await serveApp();
});
after(async () => {
  await browser.close();
  app.close();
});

function plateau(id, { days = 0, owner = "u-camille", names = ["Neuilly", "Champs"], done = 0 } = {}) {
  const clubs = ["Noisy-le-Grand", ...names].map((name, index) => ({ name, teams: [2, 2, 1][index], color: ["#0072cf", "#b91c1c", "#facc15"][index] }));
  const next = newPlateau({ clubs, terrains: 2, sameClub: false }, owner, id, NOW - days * DAY);
  for (const { id: fixture } of next.config.fixtures.slice(0, done)) {
    next.scores[fixture] = { h1: { a: 1, b: 0, done: true, by: "Paul", at: 1, uid: "u-paul", doneBy: "Paul" } };
  }
  return next;
}

// code : null si le propriétaire n'en a pas créé. Le téléphone a déjà un prénom.
async function setup({ code = CODE, plateaux = [], rules, viewport = SIZES[1] } = {}) {
  const firebase = createFakeFirebase(browser, { rules });
  firebase.write("admin/code", code);
  for (const item of plateaux) firebase.write(`plateaux/${item.id}`, item);
  return { firebase, ...(await openPhone(firebase, "chef", viewport)) };
}

async function openPhone(firebase, name, viewport = SIZES[1]) {
  const phone = await firebase.phone(name, { viewport, hasTouch: true });
  await phone.context.addInitScript(() => localStorage.setItem("prenom", "Camille"));
  phone.page.on("console", (message) => logs.push(message.text()));
  return { phone, page: phone.page };
}

async function openAdmin(page) {
  await page.goto(app.url);
  await page.click("text=Administration");
}

async function login(page, code = CODE) {
  await page.waitForSelector("#admin-form");
  await pause(page);
  await page.fill("#admin-code", code);
  await page.keyboard.press("Enter");
}

async function enter(page) {
  await openAdmin(page);
  await login(page);
  await page.waitForSelector("#admin-list");
  await pause(page);
}

const flat = (text) => text.replace(/\s+/g, " ").trim();
const textOf = async (page, selector) => flat(await page.locator(selector).innerText());
const rows = async (page) => (await page.locator(".plateau-list li").allInnerTexts()).map(flat);
const count = (page) => page.locator(".plateau-list li").count();
const removeButton = (page, id) => page.locator(`[data-action=adminDelete][data-id="${id}"]`);
const formatDay = (days) => new Date(NOW - days * DAY).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });

for (const viewport of SIZES) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`administrer : mot de passe, liste, suppressions, sortie, ${size}`, async () => {
    const { firebase, page } = await setup({
      viewport,
      plateaux: [
        plateau("vieux", { days: 95, owner: "u-chef" }),
        plateau("recent", { days: 2, done: 1 }),
        plateau("moyen", { days: 40, names: ["Rugby Club de Champs-sur-Marne", "Bry"], done: 3 }),
        plateau("mien", { days: 5, owner: "u-chef" }),
        plateau("autre", { days: 12 }),
      ],
    });
    firebase.db.plateaux.abime = { ...plateau("abime", { days: 8 }), config: "zzz" }; // en contournant les règles
    firebase.db.plateaux.sansdate = "zzz";
    await page.goto(app.url);
    await page.waitForSelector(".hero");
    await assertFits(page);
    await page.locator(".admin-link").scrollIntoViewIfNeeded();
    await shot(page, `accueil-${size}`);
    await page.click("text=Administration");
    await page.waitForSelector("#admin-form");
    assert.deepEqual(
      await page.locator("#admin-code").evaluate((input) => [input.type, input.autocomplete]),
      ["password", "off"],
    );
    await assertFits(page);
    await shot(page, `mot-de-passe-${size}`);

    await pause(page);
    await page.click("#admin-form button");
    assert.equal(await page.innerText("#admin-error"), "Entrez le mot de passe.");
    await login(page, "mauvais-code");
    await page.waitForSelector("text=Accès refusé.");
    assert.match(await page.innerText("#admin-error"), /pas le bon mot de passe.*aucun mot de passe n’a encore été créé/);
    assert.equal(await page.inputValue("#admin-code"), "");
    assert.equal(await page.evaluate(() => document.activeElement.id), "admin-code");
    await assertFits(page);
    await shot(page, `refuse-${size}`);
    assert.equal(firebase.get("admins"), null);

    await login(page);
    await page.waitForSelector("#admin-list");
    assert.equal(firebase.get("admins/u-chef"), CODE);
    assert.equal(await textOf(page, ".admin-head .hint"), "7 plateaux enregistrés");
    const list = await rows(page);
    assert.deepEqual(list.map((row) => row.match(/\d\d\/\d\d/)?.[0]), [...[2, 5, 8, 12, 40, 95].map((days) => formatDay(days).slice(0, 5)), undefined]);
    assert.match(list[0], /Noisy-le-Grand, Neuilly, Champs Créé à \d+ h \d\d 1 mi-temps validée sur 14 Supprimer/);
    assert.match(list[4], /Champs-sur-Marne, Bry .* 3 mi-temps validées sur 14/);
    assert.match(list[2], /Plateau illisible Créé à \d+ h \d\d Supprimer/);
    assert.match(list[6], /^– ?Plateau illisible Date de création inconnue Supprimer/);
    assert.deepEqual(list.map((row) => row.includes("Créé sur ce téléphone")), [false, true, false, false, false, true, false]);
    assert.equal(await page.locator("a.plateau-link").count(), 5, "un plateau illisible ne s'ouvre pas");
    await assertFits(page);
    await shot(page, `liste-${size}`, true);

    // Le mot de passe n'est nulle part sur le téléphone.
    assert.equal(await page.evaluate((code) => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(code) || document.documentElement.outerHTML.includes(code) || location.href.includes(code), CODE), false);

    // Un éducateur a le plateau ouvert pendant que l'administrateur le supprime.
    const { page: paul } = await openPhone(firebase, "paul", viewport);
    await paul.goto(`${app.url}#/p/recent`);
    await paul.waitForSelector(".matches");
    await pause(page);
    await removeButton(page, "recent").click();
    assert.match(await textOf(page, "#dialog"), new RegExp(`Plateau du ${formatDay(2)} – Noisy-le-Grand, Neuilly, Champs, créé à .* Tous ses scores seront effacés, pour tout le monde`));
    assert.equal(await page.evaluate(() => document.activeElement.value), "cancel");
    await page.locator("#dialog [value=confirm]").evaluate((button) => button.click()); // aussitôt : ignoré
    assert.equal(await page.locator("#dialog[open]").count(), 1);
    await assertFits(page);
    await shot(page, `supprimer-${size}`);
    await answer(page, "cancel");
    assert.ok(firebase.get("plateaux/recent"));
    await removeButton(page, "recent").click();
    await answer(page, "confirm");
    await page.waitForSelector("text=Plateau supprimé.");
    assert.equal(firebase.get("plateaux/recent"), null);
    assert.equal(await count(page), 6);
    await paul.waitForSelector("h1:text-is('Ce plateau a été supprimé')");

    for (const id of ["abime", "sansdate"]) {
      await pause(page);
      await removeButton(page, id).click();
      assert.match(await textOf(page, "#dialog"), /Plateau illisible/);
      await answer(page, "confirm");
      await until(() => firebase.get(`plateaux/${id}`), null);
    }

    await until(() => count(page), 4);
    await pause(page);
    await page.click("#delete-old");
    assert.match(await textOf(page, "#dialog"), new RegExp(`^Supprimer 2 plateaux \\? 2 plateaux ont été créés il y a plus de 30 jours, dont 1 créé sur ce téléphone\\. Le plus ancien date du ${formatDay(95)}, le plus récent du ${formatDay(40)}\\. Tous leurs scores seront effacés, pour tout le monde\\..* Supprimer les 2 plateaux Annuler$`));
    await assertFits(page);
    await shot(page, `trente-jours-${size}`);
    await answer(page, "confirm");
    await page.waitForSelector("text=2 plateaux supprimés.");
    assert.deepEqual(Object.keys(firebase.get("plateaux")).sort(), ["autre", "mien"]);
    assert.equal(await textOf(page, "#nothing-old"), "Aucun plateau créé il y a plus de 30 jours.");
    await assertFits(page);
    await shot(page, `apres-${size}`);

    await pause(page);
    await page.click("#leave-admin");
    await page.waitForSelector(".hero");
    await page.waitForSelector("text=Ce téléphone n’est plus administrateur.");
    assert.equal(firebase.get("admins"), null);
    assert.equal(await page.locator(".plateau-link").count(), 0, "la liste de ce téléphone n'a pas changé");
    await pause(page);
    await page.click(".admin-link");
    await page.waitForSelector("#admin-form");
    assert.deepEqual(firebase.errors, []);
  });
}

for (const file of ["regles-avant-duree.json", "regles-avant-administration.json"]) {
  test(`règles pas encore recollées, ${file} : l'écran le dit, le reste de l'appli ne change pas`, async () => {
    const { firebase, page } = await setup({ rules: rulesOf(file), plateaux: [plateau("p")] });
    await openAdmin(page);
    await page.waitForSelector("#admin-blocked");
    assert.match(await page.innerText("#admin-blocked"), BLOCKED);
    assert.equal(await page.locator("#admin-form, .plateau-list").count(), 0);
    await assertFits(page);
    await shot(page, "regles-360x600");
    // Créer, saisir et supprimer comme avant.
    await page.goto(`${app.url}#/nouveau`);
    await page.waitForSelector("#setup");
    await pause(page);
    await page.fill("#name-1", "Neuilly");
    await page.fill("#name-2", "Champs");
    await page.click("[type=submit]");
    await page.waitForSelector(".matches");
    const id = page.url().split("/").at(-2);
    await pause(page);
    await page.locator(".match-link").first().click();
    await pause(page);
    await page.click("#step-a1");
    await until(() => Object.keys(firebase.get(`plateaux/${id}/scores`) ?? {}).length, 1);
    await page.goto(app.url);
    await page.click(".plateau-remove");
    await answer(page, "confirm");
    await until(() => firebase.get(`plateaux/${id}`), null);
    // Règles recollées : « Réessayer » suffit.
    firebase.rules = undefined;
    await pause(page);
    await page.click(".admin-link");
    await login(page);
    await page.waitForSelector("#admin-list");
    assert.deepEqual(firebase.errors, []);
  });
}

test("liste : un plateau en match sec compte des matchs, un aller-retour des mi-temps", async () => {
  const matchSec = (item) => ({
    ...item,
    config: { ...item.config, fixtures: item.config.fixtures.map((fixture) => ({ ...fixture, mode: "half1" })) },
  });
  const { page, firebase } = await setup({
    plateaux: [matchSec(plateau("un", { days: 1, done: 1 })), matchSec(plateau("deux", { days: 2, done: 2 })), plateau("trois", { days: 3, done: 2 })],
  });
  await enter(page);
  const list = await rows(page);
  assert.match(list[0], /1 match validé sur 8/);
  assert.match(list[1], /2 matchs validés sur 8/);
  assert.match(list[2], /2 mi-temps validées sur 14/);
  assert.deepEqual(firebase.errors, []);
});

test("aucun mot de passe dans Firebase : refus, et le message l'envisage", async () => {
  const { page } = await setup({ code: null });
  await openAdmin(page);
  await login(page);
  await page.waitForSelector("text=aucun mot de passe n’a encore été créé dans Firebase");
});

for (const [label, code, typed] of [["un nombre", 1234, "1234"], ["un nombre, zéro du début perdu", 123, "0123"], ["un texte de chiffres", "0123", "0123"]]) {
  test(`mot de passe en chiffres, enregistré par la console comme ${label} : accepté, et l'accès reste`, async () => {
    const { firebase, page } = await setup({ code, plateaux: [plateau("p")] });
    await openAdmin(page);
    await login(page, "9999");
    await page.waitForSelector("text=Accès refusé.");
    await login(page, typed);
    await page.waitForSelector("#admin-list");
    assert.equal(firebase.get("admins/u-chef"), code);
    await page.reload();
    await page.waitForSelector("#admin-list");
    await pause(page);
    await removeButton(page, "p").click();
    await answer(page, "confirm");
    await until(() => firebase.get("plateaux/p"), null);
    assert.deepEqual(firebase.errors, []);
  });
}

test("mot de passe trop long : l'écran le dit au lieu de le couper", async () => {
  const { firebase, page } = await setup({ code: "x".repeat(64) });
  await openAdmin(page);
  await page.waitForSelector("#admin-form");
  await pause(page);
  await page.focus("#admin-code");
  await page.keyboard.insertText("x".repeat(65)); // comme un collage : maxlength couperait
  await page.keyboard.press("Enter");
  await page.waitForSelector("text=Ce mot de passe est trop long");
  assert.match(await page.innerText("#admin-error"), /64 caractères au plus.* 65/);
  await assertFits(page);
  await shot(page, "trop-long-360x600");
  assert.equal(firebase.get("admins"), null);
  await login(page, "x".repeat(64));
  await page.waitForSelector("#admin-list");
  assert.deepEqual(firebase.errors, []);
});

test("suppression groupée : la confirmation compte les siens et les illisibles, jamais les dates futures ou inconnues", async () => {
  const { firebase, page } = await setup({
    plateaux: [plateau("a", { days: 40, owner: "u-chef" }), plateau("b", { days: 50, owner: "u-chef" }), plateau("c", { days: 60 }), plateau("futur", { days: -400 })],
  });
  firebase.db.plateaux.abime = { ...plateau("abime", { days: 70 }), config: "zzz" }; // en contournant les règles
  firebase.db.plateaux.sansdate = "zzz";
  await enter(page);
  await page.click("#delete-old");
  assert.match(await textOf(page, "#dialog"), /4 plateaux ont été créés il y a plus de 30 jours, dont 2 créés sur ce téléphone et 1 illisible\. Le plus ancien/);
  await assertFits(page);
  await shot(page, "trente-jours-details-360x600");
  await answer(page, "confirm");
  await page.waitForSelector("text=4 plateaux supprimés.");
  assert.deepEqual(Object.keys(firebase.get("plateaux")).sort(), ["futur", "sansdate"]);
  assert.deepEqual(firebase.errors, []);
});

test("mot de passe changé : l'ancien accès tombe, pendant la visite comme à la suivante", async () => {
  const { firebase, page } = await setup({ plateaux: [plateau("p"), plateau("q")] });
  await enter(page);
  firebase.write("admin/code", "autre-code");
  await removeButton(page, "p").click();
  await answer(page, "confirm");
  await page.waitForSelector("text=le mot de passe a sans doute été changé");
  await page.waitForSelector("#admin-form");
  assert.equal(await page.locator(".plateau-list").count(), 0);
  assert.ok(firebase.get("plateaux/p"));
  await page.reload();
  await login(page, CODE);
  await page.waitForSelector("text=Accès refusé.");
  await login(page, "autre-code");
  await page.waitForSelector("#admin-list");
  await page.reload(); // l'accès reste
  await page.waitForSelector("#admin-list");
  assert.equal(await count(page), 2);
  assert.deepEqual(firebase.errors, []);
});

test("sans réseau : rien ne part, la liste reste, et « Réessayer » reprend", async () => {
  const { firebase, phone, page } = await setup({ plateaux: [plateau("p"), plateau("q", { days: 50 })] });
  await enter(page);
  await setNetwork(page, false);
  await removeButton(page, "p").click();
  await answer(page, "confirm");
  await page.waitForSelector("text=La suppression n’a pas abouti. Pas de connexion");
  await page.click("text=Actualiser");
  assert.equal(await count(page), 2);
  await pause(page);
  await page.click("#leave-admin");
  await page.waitForSelector("text=Ce téléphone est toujours administrateur. Pas de connexion");
  await setNetwork(page, true);
  await page.waitForTimeout(300);
  assert.ok(firebase.get("plateaux/p"), "rien ne part au retour du réseau");
  assert.equal(firebase.get("admins/u-chef"), CODE);

  firebase.write("plateaux/r", plateau("r", { days: 1 }));
  await page.click("text=Actualiser");
  await until(() => count(page), 3);

  phone.sdkDown = true;
  await page.reload();
  await page.waitForSelector("#admin-blocked");
  assert.match(await page.innerText("#admin-blocked"), /Pas de connexion/);
  phone.sdkDown = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForSelector("#offline", { state: "hidden" });
  await until(async () => {
    if (await page.locator("#admin-blocked").count()) await page.click("text=Réessayer");
    return page.locator("#admin-list").count();
  }, 1);
  assert.deepEqual(firebase.errors, []);
});

test("suppression groupée : un échec n'arrête pas les autres, et le compte est juste", async () => {
  const { firebase, page } = await setup({ plateaux: [40, 50, 60].map((days) => plateau(`p${days}`, { days })) });
  await enter(page);
  await page.evaluate(() => (window.__breakTransactions = (path) => path === "plateaux/p50"));
  await page.click("#delete-old");
  await answer(page, "confirm");
  await page.waitForSelector("text=2 plateaux supprimés. 1 n’a pas pu l’être.");
  assert.deepEqual(Object.keys(firebase.get("plateaux")), ["p50"]);
  assert.equal(await count(page), 1);
  // Réponse du serveur perdue : le plateau est bien supprimé, l'écran le dit après avoir relu la liste.
  await page.evaluate(() => (window.__breakTransactions = undefined));
  await pause(page);
  await page.click("#delete-old");
  assert.match(await textOf(page, "#dialog"), /^Supprimer 1 plateau \? Un seul plateau a été créé il y a plus de 30 jours, le [\d/]+\. Tous ses scores/);
  firebase.loseNextReply = true;
  await answer(page, "confirm");
  await page.locator(".toast p", { hasText: /^Plateau supprimé\.$/ }).waitFor({ timeout: 15_000 });
  assert.equal(await textOf(page, ".admin-head .hint"), "Aucun plateau enregistré");
  assert.deepEqual(firebase.errors, []);
});

test("ouvrir un plateau de la liste : l'administrateur y est un éducateur comme les autres", async () => {
  const { firebase, page } = await setup({ plateaux: [plateau("p", { done: 1 })] });
  await enter(page);
  await page.click("a.plateau-link");
  await page.waitForSelector(".matches");
  await page.click(".menu summary");
  assert.equal(await page.locator(".menu-items").innerText(), "Changer de prénom");
  await page.goBack();
  await page.waitForSelector("#admin-list");
  assert.equal(await count(page), 1);
  assert.deepEqual(firebase.errors, []);
});

test("plateaux piégés : la liste s'affiche, rien ne s'exécute, chacun se supprime", async () => {
  const { firebase, page } = await setup({ plateaux: [plateau("p")] });
  const attack = `<img src=x onerror="window.pwned=1">`;
  const [named, date] = [plateau("nom"), plateau("date")];
  named.config.clubs[1].name = `<img src=x onerror=pwned=1>`;
  date.createdAt = -8e15;
  Object.assign(firebase.db.plateaux, {
    nom: named,
    date,
    [`"><b>'id' &`]: { createdAt: 8e15, owner: attack, config: attack },
    infini: { ...plateau("infini"), createdAt: 1e300 },
    texte: { createdAt: attack },
    12: true,
  });
  await enter(page);
  assert.equal(await count(page), 7);
  await assertFits(page);
  for (let left = 6; left >= 0; left -= 1) {
    await page.locator("[data-action=adminDelete]").last().click();
    await answer(page, "confirm");
    await until(() => count(page), left);
    await pause(page);
  }
  assert.equal(firebase.get("plateaux"), null);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.deepEqual(firebase.errors, []);
});

test("sans Firebase : pas de lien ; l'adresse directe explique qu'il n'y a rien à administrer", async () => {
  const context = await browser.newContext({ viewport: SIZES[1] });
  const page = await context.newPage();
  await page.goto(app.url);
  await page.waitForSelector(".hero");
  assert.equal(await page.locator(".admin-link").count(), 0);
  await page.goto(`${app.url}#/admin`);
  await page.waitForSelector("text=Il n’y a rien à administrer");
  await assertFits(page);
  await context.close();
});

test("le mot de passe n'apparaît jamais dans la console", () => {
  assert.ok(logs.length > 0);
  assert.equal(logs.filter((text) => /code-de-test|mauvais-code|autre-code/.test(text)).length, 0);
});
