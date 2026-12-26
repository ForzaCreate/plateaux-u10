// 2 clubs, 3 terrains, ordre des rencontres et rencontres par niveau, dans l'appli : npm run test:browser
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildTeams, generateFixtures } from "../../js/fixtures.js";
import { SIZES, answer, assertFits, launchBrowser, pause, serveApp, shot, until } from "./browser.mjs";
import { createFakeFirebase, setNetwork } from "./fake-firebase.mjs";

let browser;
let app;
const errors = [];
const { rules: OLD_RULES } = JSON.parse(readFileSync(new URL("../rules/regles-avant-deux-clubs.json", import.meta.url)));

before(async () => {
  browser = await launchBrowser();
  app = await serveApp();
});
after(async () => {
  await browser.close();
  app.close();
});

async function newPhone(options) {
  const context = await browser.newContext({ deviceScaleFactor: 2, hasTouch: true, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  page.on("pageerror", (error) => errors.push(error.message));
  return page;
}

const text = async (page, selector) => (await page.innerText(selector)).replace(/\s+/g, " ").trim();
const texts = (page, selector) => page.locator(selector).evaluateAll((all) => all.map((element) => element.innerText.replace(/\s+/g, " ").trim()));
const idOf = (page) => page.url().split("/").at(-2);
const orderOf = (page) => page.locator(".fixture [id$=-off]").evaluateAll((all) => all.map(({ id }) => id.slice(5, -4)));
const sizeName = ({ width, height }) => `${width}x${height}`;

async function openNew(page) {
  await page.goto(`${app.url}#/nouveau`);
  await page.waitForSelector("#setup");
  await pause(page);
}

async function openSetup(page, id) {
  await page.goto(`${app.url}#/p/${id}/setup`);
  await page.waitForSelector("#setup");
  await pause(page);
}

async function launch(page, firstName = "Camille") {
  await page.click("[type=submit]");
  await page.fill("#first-name", firstName);
  await page.keyboard.press("Enter");
  await page.waitForSelector(".matches");
}

async function enterScore(page, id, a, b) {
  await pause(page);
  await page.click(`#match-${id}`);
  await page.waitForSelector(".counters");
  await pause(page);
  for (let count = 0; count < a; count += 1) await page.click("#step-a1");
  for (let count = 0; count < b; count += 1) await page.click("#step-b1");
  await page.click("#validate");
  await pause(page);
  await page.click("#back >> nth=1");
  await page.waitForSelector(".matches");
}

async function tab(page, name, selector) {
  await pause(page);
  await page.click(`#tabs a[href$="/${name}"]`);
  await page.waitForSelector(selector);
}

// Un plateau déjà enregistré sur ce téléphone, dont l'utilisateur est l'organisateur.
async function savePlateau(page, sizes, { terrains = 2, matchSec = false, fixtures } = {}) {
  await page.goto(app.url);
  await page.waitForSelector(".hero");
  const clubs = ["Noisy-le-Grand", "Neuilly", "Champs", "Torcy"].slice(0, sizes.length).map((name, i) => ({ name, teams: sizes[i], color: ["#0072cf", "#c01122", "#f2c200", "#a000d7"][i] }));
  const proposed = generateFixtures(buildTeams(clubs), { sameClub: false, matchSec, terrains });
  await page.evaluate(
    (plateau) => {
      localStorage.setItem("prenom", "Camille");
      localStorage.setItem("plateau:essai", JSON.stringify({ ...plateau, owner: localStorage.getItem("uid-local") }));
    },
    { id: "essai", createdAt: Date.now(), config: { clubs, terrains, sameClub: false, fixtures: fixtures?.(proposed) ?? proposed }, scores: {} },
  );
  return "essai";
}
for (const viewport of SIZES) {
  const size = sizeName(viewport);

  test(`2 clubs à deux équipes : de la mise en place au récapitulatif, ${size}`, async () => {
    const page = await newPhone({ viewport, permissions: ["clipboard-read", "clipboard-write"] });
    await openNew(page);
    assert.equal(await page.locator(".club").count(), 3, "trois clubs proposés");
    assert.deepEqual(await page.locator("[data-action=removeClub]").evaluateAll((all) => all.map(({ id }) => id)), ["remove-club-1", "remove-club-2"]);
    await page.fill("#name-1", "Neuilly");
    await page.click("#teams-1-2");
    await page.dblclick("#remove-club-2"); // touche doublée : un seul club retiré
    await pause(page);
    assert.equal(await page.locator(".club").count(), 2);
    assert.equal(await page.locator("[data-action=removeClub]").count(), 0, "deux clubs au moins");
    assert.equal(await page.locator("#add-club").count(), 1);
    assert.equal(await text(page, ".rotation-count"), "3 rotations par série");
    await assertFits(page);
    await page.evaluate(() => { document.activeElement.blur(); window.scrollTo(0, 0); });
    await shot(page, `2-clubs-mise-en-place-${size}`, true);

    await launch(page);
    assert.match(await text(page, ".plateau-title"), /^Plateau du [\d/]+ – Noisy-le-Grand, Neuilly$/i);
    assert.equal(await page.locator(".rotation").count(), 6);
    assert.equal(await page.locator(".resting").count(), 0, "personne au repos");
    await assertFits(page);
    await shot(page, `2-clubs-matchs-${size}`, true);

    await enterScore(page, "c0t1-c1t1-h1", 2, 1);
    await enterScore(page, "c0t1-c1t1-h2", 1, 0);
    await enterScore(page, "c0t2-c1t2-h1", 1, 1);
    await enterScore(page, "c0t2-c1t2-h2", 0, 1);
    await tab(page, "classement", ".standings");
    assert.deepEqual(await texts(page, "[data-scope=firsts] tbody tr"), ["1 Noisy-le-Grand 1 3 1 1 0 0 3 1 +2", "2 Neuilly 1 0 1 0 0 1 1 3 −2"]);
    assert.equal(await page.locator("[data-scope=all] tbody tr").count(), 4);
    assert.match(await text(page, ".standing-head >> nth=1"), /Le match est terminé\./);
    await assertFits(page);
    await shot(page, `2-clubs-classement-${size}`, true);

    await tab(page, "resultats", ".results");
    assert.equal(await page.locator(".sheet").count(), 6);
    await assertFits(page);
    await pause(page);
    await page.click("#copy-recap");
    await page.waitForSelector("text=Récapitulatif copié");
    const recap = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(recap, /^Plateau du \d\d\/\d\d\/\d{4} – Noisy-le-Grand, Neuilly\n/);
    assert.match(recap, /Classement « Équipes 1 »\nLe match est terminé\.\n1er Noisy-le-Grand 1 : 3 pts/);
    await page.emulateMedia({ media: "print" });
    assert.equal(await page.locator(".print-standings table").count(), 4);
    assert.equal((await page.pdf({ preferCSSPageSize: true })).toString("latin1").match(/\/Type\s*\/Page\b/g).length, 1);
    await page.context().close();
  });

  test(`2+2+1 en match sec : 4 rotations sur 2 terrains, ${size}`, async () => {
    const page = await newPhone({ viewport });
    await openNew(page);
    await page.fill("#name-1", "Neuilly");
    await page.click("#teams-1-2");
    await page.fill("#name-2", "Champs");
    assert.equal(await text(page, ".rotation-count"), "4 rotations par série");
    await page.click("#format-match-sec");
    assert.equal(await text(page, ".rotation-count"), "4 rotations");
    assert.equal(await page.locator(".rotation").count(), 4);
    assert.equal(await page.locator(".match-free").count(), 0);
    await assertFits(page);
    await page.locator("#preview").evaluate((element) => element.scrollIntoView({ block: "start" }));
    await shot(page, `2-2-1-match-sec-${size}`);
    await page.click("#terrains-1");
    assert.equal(await text(page, ".rotation-count"), "8 rotations");
    await launch(page);
    assert.equal(await page.locator(".rotation").count(), 8);
    await page.context().close();
  });

  test(`3 terrains : mise en place, matchs empilés, ${size}`, async () => {
    const page = await newPhone({ viewport });
    await openNew(page);
    assert.equal(await page.getAttribute("#terrains-2", "aria-pressed"), "true", "deux terrains par défaut");
    await page.fill("#name-1", "Neuilly-Plaisance");
    await page.click("#teams-1-2");
    await page.fill("#name-2", "Champs");
    await page.click("#teams-2-2");
    await page.click("#add-club");
    await pause(page);
    await page.fill("#name-3", "Torcy");
    await page.click("#terrains-3");
    await page.selectOption("#half-minutes", "7");
    assert.equal(await text(page, ".rotation-count"), "6 rotations par série");
    assert.match(await text(page, "#duration"), /\(12 rotations de 7 min/);
    await assertFits(page);
    await page.locator("#duration").evaluate((element) => element.scrollIntoView({ block: "end" }));
    await shot(page, `3-terrains-mise-en-place-${size}`);
    await page.locator("#preview").evaluate((element) => element.scrollIntoView({ block: "start" }));
    await shot(page, `3-terrains-apercu-${size}`);
    await launch(page);
    const current = await texts(page, ".rotation.is-current .match-head span:first-child");
    assert.deepEqual(current, ["Terrain 1", "Terrain 2", "Terrain 3"]);
    assert.equal(await page.locator(".match-free").count(), 0, "18 rencontres en 6 rotations : trois à la fois");
    // Rien ne se chevauche, chaque nom se lit en entier ou presque.
    const cut = await page.locator(".team-name").evaluateAll((names) => names.filter((name) => name.scrollWidth > name.clientWidth + 1).map((name) => name.textContent));
    assert.deepEqual([...new Set(cut)], []);
    await assertFits(page);
    await shot(page, `3-terrains-matchs-${size}`, true);
    for (const pitch of [1, 2, 3]) {
      await pause(page);
      await page.click(`.rotation.is-current .match-link >> nth=${pitch - 1}`);
      await page.waitForSelector(".counters");
      assert.match(await text(page, ".scoring-head"), new RegExp(`Rotation 1, terrain ${pitch}\\b`, "i"));
      await assertFits(page);
      if (pitch === 3) await shot(page, `3-terrains-saisie-${size}`);
      await pause(page);
      await page.click("#back >> nth=0");
      await page.waitForSelector(".matches");
    }
    await tab(page, "resultats", ".results");
    await assertFits(page);
    await page.context().close();
  });
}

for (const viewport of [...SIZES, { width: 1040, height: 900 }]) {
  test(`terrain libre de la rotation en cours : aligné sur les autres terrains, ${sizeName(viewport)}`, async () => {
    const page = await newPhone({ viewport });
    await openNew(page);
    await page.fill("#name-1", "Neuilly");
    await page.click("#teams-1-2");
    await page.click("#remove-club-2");
    await pause(page);
    await page.click("#terrains-3");
    await launch(page);
    const lefts = await page.locator(".is-current :is(.match-head span:first-child, .match-free)").evaluateAll((all) =>
      all.map((element) => {
        const range = document.createRange();
        range.selectNodeContents(element); // la place du texte, marges comprises
        return Math.round(range.getBoundingClientRect().left);
      }),
    );
    assert.equal(lefts.length, 3);
    assert.deepEqual([...new Set(lefts)], [lefts[0]], `Terrain 1, 2 et 3 : ${lefts}`);
    await assertFits(page);
    await shot(page, `terrain-libre-${sizeName(viewport)}`);
    await page.context().close();
  });
}

test("règles Firebase d'avant : 2 clubs et 3 terrains refusés, l'écran dit pourquoi et rien n'est enregistré", async () => {
  const firebase = createFakeFirebase(browser, { rules: OLD_RULES });
  const { page } = await firebase.phone("camille", { viewport: SIZES[1] });
  const reason = (what) => `Firebase a refusé ce plateau ${what} : rien n’est enregistré. Ses règles sont sans doute à mettre à jour (voir README, « Passage à 2 clubs et à 3 terrains »).`;
  await openNew(page);
  await page.fill("#name-1", "Neuilly");
  await page.click("#remove-club-2");
  await pause(page);
  await page.selectOption("#half-minutes", "7"); // un second essai part sans la durée : refusé aussi
  await page.click("[type=submit]");
  await until(() => text(page, "#setup-error"), reason("à 2 clubs"));
  await assertFits(page);
  await shot(page, "2-clubs-regles-anciennes-360x600");
  assert.equal(firebase.get("plateaux"), null);
  await page.click("#terrains-3");
  await page.click("[type=submit]");
  await until(() => text(page, "#setup-error"), reason("à 2 clubs et sur 3 terrains"));

  // Trois clubs et deux terrains passent, puis passer à 2 clubs est refusé : le plateau ne bouge pas.
  await page.click("#terrains-2");
  await page.click("#add-club");
  await pause(page);
  await page.fill("#name-2", "Champs");
  await launch(page);
  const id = idOf(page);
  const before = JSON.stringify(firebase.get(`plateaux/${id}`));
  await openSetup(page, id);
  await page.click("#remove-club-1");
  await pause(page);
  await page.click("[type=submit]");
  await until(() => text(page, "#setup-error"), reason("à 2 clubs"));
  assert.equal(JSON.stringify(firebase.get(`plateaux/${id}`)), before);
  // Règles recollées : le même bouton enregistre.
  firebase.rules = undefined;
  await page.click("[type=submit]");
  await page.waitForSelector(".matches");
  assert.deepEqual(firebase.get(`plateaux/${id}/config/clubs`).map(({ name }) => name), ["Noisy-le-Grand", "Champs"]);
  assert.deepEqual(firebase.errors, []);
});

test("club 2 retiré de trois, avec des scores et une saisie hors ligne : tout suit le bon club", async () => {
  const firebase = createFakeFirebase(browser);
  const [{ page }, paul] = [await firebase.phone("camille"), await firebase.phone("paul", { viewport: SIZES[1] })];
  await openNew(page);
  await page.fill("#name-1", "Neuilly");
  await page.fill("#name-2", "Champs");
  await launch(page);
  const id = idOf(page);
  const keys = () => firebase.get(`plateaux/${id}/config/clubs`).map(({ key }) => key);
  assert.deepEqual(keys(), ["c0", "c1", "c2"], "écrits dès la création, pour les téléphones pas encore à jour");
  await paul.page.goto(`${app.url}#/p/${id}`);
  await paul.page.fill("#first-name", "Paul");
  await paul.page.keyboard.press("Enter");
  await paul.page.waitForSelector(".matches");
  await enterScore(paul.page, "c1t1-c0t1-h1", 5, 0); // Neuilly, qui sera retiré
  await enterScore(paul.page, "c2t1-c0t1-h1", 1, 3); // Champs, qui prendra sa place
  await setNetwork(paul.page, false);
  await enterScore(paul.page, "c2t1-c0t1-h2", 2, 0);
  await enterScore(paul.page, "c1t1-c0t1-h2", 4, 0);

  await openSetup(page, id);
  await page.click("#remove-club-1");
  await pause(page);
  assert.equal(await page.inputValue("#name-1"), "Champs");
  await page.click("[type=submit]");
  assert.deepEqual(await texts(page, ".lost-scores li"), ["Neuilly – Noisy-le-Grand 1 1re mi-temps, score 5 – 0"]);
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
  assert.deepEqual(keys(), ["c0", "c2"]);
  await setNetwork(paul.page, true);
  await paul.page.waitForSelector(".toast");
  assert.match(await text(paul.page, ".toast p"), /^Votre saisie sur Neuilly \(club retiré\) – Noisy-le-Grand 1 \(2e mi-temps\) n’a pas été enregistrée/);
  const scores = Object.entries(firebase.get(`plateaux/${id}/scores`)).flatMap(([match, halves]) => Object.entries(halves).map(([half, { a, b }]) => `${match} ${half} ${a}-${b}`));
  assert.deepEqual(scores.sort(), ["c1t1-c0t1 h1 1-3", "c1t1-c0t1 h2 2-0"]);
  assert.deepEqual(firebase.errors, []);
});

test("rencontre supprimée d'un nouveau plateau : les autres se rangent en moins de rotations ; un ordre à la main reste", async () => {
  const page = await newPhone({ viewport: SIZES[0] });
  await openNew(page);
  await page.click("#teams-1-2");
  await page.click("#adjust-summary");
  for (const id of ["c2t1-c0t2", "c2t1-c1t2", "c2t1-c0t1"]) await page.click(`#mode-${id}-off`);
  assert.equal(await text(page, ".rotation-count"), "3 rotations par série", "cinq rencontres, trois rotations");
  assert.deepEqual((await orderOf(page)).slice(-3).sort(), ["c2t1-c0t1", "c2t1-c0t2", "c2t1-c1t2"], "supprimées en fin de liste");
  await page.click("#mode-c2t1-c1t2-full");
  await page.click("#mode-c2t1-c1t2-half");
  assert.match(await text(page, ".fixture:has(#mode-c2t1-c1t2-half) .fixture-note"), /Deuxième série/, "la demie reprend sa série");

  const [first, second] = await orderOf(page);
  await page.click(`#down-${first}`);
  const moved = await orderOf(page);
  assert.deepEqual(moved.slice(0, 2), [second, first]);
  await page.click("#mode-c0t1-c1t1-off");
  assert.deepEqual(await orderOf(page), moved, "ordre choisi à la main");
  await page.click("#reset");
  assert.equal(await page.locator("#reset").count(), 0);
  assert.equal(await text(page, ".rotation-count"), "4 rotations par série");
  await page.context().close();
});

// L'ordre que l'appli proposait en match sec pour 2 + 2 + 1 : cinq rotations, quatre suffisent.
const OLD_ORDER = ["c0t1-c1t1", "c2t1-c0t1", "c2t1-c1t1", "c0t2-c1t2", "c0t2-c1t1", "c0t1-c1t2", "c2t1-c0t2", "c2t1-c1t2"];

test("plateau enregistré : son ordre ne change pas tout seul, l'écran dit ce que gagnerait l'ordre proposé", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  const fixtures = (list) => OLD_ORDER.map((id) => list.find((fixture) => fixture.id === id));
  const id = await savePlateau(page, [2, 2, 1], { matchSec: true, fixtures });
  await openSetup(page, id);
  assert.equal(await text(page, ".rotation-count"), "5 rotations");
  assert.match(await text(page, "#preview"), /Dans un autre ordre, ces rencontres demandent 1 rotation de moins au total\./);
  for (const button of ["#terrains-3", "#terrains-1", "#terrains-2", "#format-aller-retour", "#format-match-sec"]) {
    await page.click(button);
    assert.deepEqual(await orderOf(page), OLD_ORDER, button);
  }
  await assertFits(page);
  await page.locator("#preview").evaluate((element) => element.scrollIntoView({ block: "start" }));
  await shot(page, "ordre-garde-360x600");
  // Réordonner garde les suppressions, contrairement à « Revenir à l'ordre proposé ».
  await page.click("#adjust-summary");
  for (const match of ["c0t1-c1t1", "c2t1-c1t2"]) await page.click(`#mode-${match}-off`);
  assert.equal(await text(page, ".rotation-count"), "4 rotations");
  assert.deepEqual(await orderOf(page), OLD_ORDER);
  await page.locator("#preview").evaluate((element) => element.scrollIntoView({ block: "start" }));
  await assertFits(page);
  await shot(page, "reordonner-360x600");
  await page.click("#reorder");
  assert.equal(await text(page, ".rotation-count"), "3 rotations");
  assert.equal(await page.locator("#reorder").count(), 0);
  assert.equal(await page.locator(".fixture[data-mode=off]").count(), 2);
  await page.click("#reset");
  assert.equal(await text(page, ".rotation-count"), "4 rotations");
  await page.context().close();
});

// 2 + 2 + 2 + 1 tel que l'appli du 24 décembre 2026 l'enregistrait : tout en « Complet », 9 rotations par série.
const OLD_FOUR_CLUBS =
  "c0t1-c1t1 c3t1-c2t1 c0t1-c2t1 c3t1-c1t1 c3t1-c0t1 c1t1-c2t1 c0t2-c1t2 c0t2-c2t2 c1t2-c2t2 c3t1-c0t2 c0t1-c1t2 c1t1-c2t2 c0t2-c2t1 c3t1-c1t2 c0t1-c2t2 c0t2-c1t1 c1t2-c2t1 c3t1-c2t2".split(" ");
const saveOldFourClubs = (page) =>
  savePlateau(page, [2, 2, 2, 1], { fixtures: (list) => OLD_FOUR_CLUBS.map((id) => ({ ...list.find((fixture) => fixture.id === id), mode: "full" })) });

test("plateau de la version précédente jamais ajusté : ses équipes changent, l'ordre suit, sans parler d'ajustements perdus", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await openSetup(page, await saveOldFourClubs(page));
  const status = () => page.locator(".actionbar [role=status]").allInnerTexts();
  const isShortest = async (count) => {
    assert.match(await text(page, ".rotation-count"), new RegExp(`^${count} rotations`));
    assert.equal(await page.locator("#reorder").count(), 0);
    assert.equal(await page.locator("#reset").count(), 0, "rien d'ajusté à la main");
  };
  await page.click("#add-club");
  await pause(page);
  assert.doesNotMatch((await status()).join(), /ajustements/);
  await isShortest(13);
  await page.click("#remove-club-4");
  await pause(page);
  assert.equal((await status()).join(), "");
  await page.click("#same-club");
  assert.equal((await status()).join(), "");
  await isShortest(11);
  await page.click("#same-club");
  await isShortest(9);

  await openSetup(page, "essai");
  await page.reload();
  await page.waitForSelector("#setup");
  await pause(page);
  await page.click("#remove-club-1");
  await pause(page);
  assert.match((await status()).join(), /^2\smatchs déjà prévus se jouent maintenant en une seule mi-temps/);
  await isShortest(4);
  await page.context().close();
});

test("plateau de la version précédente : essayer le match sec puis revenir le rend tel qu'il était", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await openSetup(page, await saveOldFourClubs(page));
  await page.click("#format-match-sec");
  await page.click("#format-aller-retour");
  assert.deepEqual(await orderOf(page), OLD_FOUR_CLUBS);
  assert.equal(await page.locator(".fixture:not([data-mode=full])").count(), 0, "aucune demie nouvelle");
  assert.equal(await page.locator(".actionbar [role=status]").count(), 0);
  await page.context().close();
});

test("2+2+1 enregistré en match sec, puis en aller-retour : les demies proposées sont annoncées", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await openSetup(page, await savePlateau(page, [2, 2, 1], { matchSec: true }));
  await page.click("#format-aller-retour");
  assert.equal(await page.locator(".fixture[data-mode=half]").count(), 2);
  assert.match(await text(page, ".actionbar [role=status]"), /une seule mi-temps contre chaque équipe 2/);
  await assertFits(page);
  await page.context().close();
});

test("plateau 2+1+1 d'une version précédente, avec des demies et sans match entre équipes du club : gardé tel quel", async () => {
  const page = await newPhone({ viewport: SIZES[0] });
  const halves = { "c1t1-c0t2": "half1", "c2t1-c0t2": "half2" };
  const old = (list) => list.filter(({ id }) => id !== "c0t1-c0t2").map((fixture) => ({ ...fixture, mode: halves[fixture.id] ?? "full" }));
  const count = (selector) => page.locator(selector).count();
  const open = async () => {
    await openSetup(page, await savePlateau(page, [2, 1, 1], { fixtures: old }));
    await page.reload();
    await page.waitForSelector("#setup");
    await pause(page);
  };
  const shape = async () => [await count(".fixture"), await count(".fixture[data-mode=half]")];
  const status = async () => (await texts(page, ".actionbar [role=status]")).join(" ");
  // Ces demies viennent de l'ancienne règle, pas de l'organisateur : elles suivent la règle d'aujourd'hui.
  await open();
  await page.click("#teams-1-2");
  assert.deepEqual(await shape(), [8, 2]);
  await page.click("#teams-2-2");
  assert.deepEqual(await shape(), [12, 0]);
  await open();
  await page.click("#remove-club-2");
  await pause(page);
  assert.deepEqual(await shape(), [3, 0]);
  assert.doesNotMatch(await status(), /ajustements/);
  await open();
  await page.click("#pairing-par-niveau");
  assert.doesNotMatch(await status(), /ajustements/);
  await page.click("#pairing-toutes");
  assert.deepEqual(await shape(), [5, 2], "revenir aussitôt rend le plateau tel qu'il était");
  await open();
  const order = await orderOf(page);
  await page.click("#format-match-sec");
  assert.equal(await status(), "");
  await page.click("#format-aller-retour");
  assert.deepEqual([await shape(), await orderOf(page), await status()], [[5, 2], order, ""]);
  // Un « Complet » remis à la main reste, lui, un choix.
  await page.click("#adjust-summary");
  await page.click("#mode-c2t1-c0t2-full");
  await page.click("#mode-c2t1-c0t2-half");
  assert.equal(await text(page, ".fixture:has(#mode-c2t1-c0t2-half) .fixture-note"), "Deuxième série seulement", "la demie revient dans sa série");
  await page.click("#mode-c1t1-c0t2-full");
  await page.click("#teams-2-2");
  assert.equal(await page.getAttribute("#mode-c1t1-c0t2-full", "aria-pressed"), "true");
  await open();
  assert.equal(await count("#everyone-meets"), 0, "ce plateau n'a pas de match entre équipes du club");
  assert.deepEqual([await count(".fixture"), await count(".fixture[data-mode=half]")], [5, 2], "rien ne change à l'ouverture");
  assert.equal(await count(".actionbar [role=status]"), 0);
  await page.click("#adjust-summary");
  await page.click("#reset");
  assert.deepEqual([await count(".fixture"), await count(".fixture[data-mode=full]")], [6, 6], "la proposition d'aujourd'hui, à la demande");
  await page.context().close();
});

test("plateau d'aujourd'hui, une rencontre réduite à la main contre une équipe 2 : ce choix reste quand les équipes changent", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  const reduce = (list) => list.map((fixture) => (fixture.id === "c3t1-c0t2" ? { ...fixture, mode: "half1" } : fixture));
  await openSetup(page, await savePlateau(page, [2, 2, 2, 1], { fixtures: reduce }));
  await page.click("#add-club");
  await pause(page);
  assert.equal(await page.getAttribute("#mode-c3t1-c0t2-half", "aria-pressed"), "true");
  assert.equal(await page.locator(".fixture[data-mode=half]").count(), 1);
  await page.context().close();
});

test("jusqu'à 4 équipes, tout le monde se rencontre : l'écran le dit ; à 5, l'option du club revient", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await openNew(page);
  const count = (selector) => page.locator(selector).count();
  assert.deepEqual([await count("#everyone-meets"), await count("#same-club"), await count(".fixture"), await count(".fixture[data-mode=full]")], [1, 0, 6, 6]);
  assert.equal(await text(page, ".rotation-count"), "3 rotations par série");
  await assertFits(page);
  await page.locator("#everyone-meets").evaluate((element) => element.scrollIntoView({ block: "center" }));
  await shot(page, "tout-le-monde-360x600");
  await page.click("#teams-1-2");
  assert.deepEqual([await count("#everyone-meets"), await count("#same-club"), await count(".fixture"), await count(".fixture[data-mode=half]")], [0, 1, 8, 2]);
  await page.click("#same-club");
  assert.deepEqual([await count(".fixture"), await count(".fixture[data-mode=full]")], [10, 10]);
  await page.click("#same-club");
  await page.click("#teams-2-2");
  assert.deepEqual([await count(".fixture"), await count(".fixture[data-mode=full]")], [12, 12]);
  await page.context().close();
});

// --- Durée des matchs ---

const statusOf = async (page) => (await texts(page, ".actionbar [role=status]")).join(" ");
const modeOf = (page, match) => page.locator(`.fixture:has(#mode-${match}-off)`).getAttribute("data-mode");

test("« Une mi-temps » choisie à la main revient après un passage par le match sec, même si une équipe change entre-temps", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await openNew(page);
  await fillTeams(page, [2, 2, 1]);
  await page.click("#adjust-summary");
  await page.click("#mode-c0t1-c1t1-half");
  await page.click("#format-match-sec");
  assert.match(await statusOf(page), /^Les durées choisies à la main ne reviennent avec « Aller-retour » que si vous n’enregistrez pas/);
  await assertFits(page);
  await page.click("#format-aller-retour");
  assert.equal(await modeOf(page, "c0t1-c1t1"), "half");
  assert.equal(await statusOf(page), "");
  await page.click("#format-match-sec");
  await page.click("#remove-club-1");
  await pause(page);
  await page.click("#format-aller-retour");
  assert.equal(await modeOf(page, "c1t1-c0t1"), "full", "la durée du match du club retiré ne passe pas à un autre");
  await page.click("#mode-c1t1-c0t2-half");
  await page.click("#format-match-sec");
  await page.click("#terrains-1");
  await page.click("#add-club");
  await pause(page);
  await page.click("#format-aller-retour");
  assert.equal(await modeOf(page, "c1t1-c0t2"), "half");
  await page.context().close();
});

test("plateau enregistré, équipes changées : l'écran dit combien de matchs changent de durée", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  const open = async (sizes, options) => {
    await savePlateau(page, sizes, options);
    await openSetup(page, "essai");
    await page.reload();
    await page.waitForSelector("#setup");
    await pause(page);
  };
  await open([2, 1, 1]);
  await page.click("#teams-1-2");
  assert.match(await statusOf(page), /^1 match déjà prévu se joue maintenant en une seule mi-temps/);
  await assertFits(page);
  await page.click("#teams-1-1");
  assert.equal(await statusOf(page), "", "comme le plateau enregistré");

  await open([2, 2, 1]);
  await page.click("#teams-1-1");
  assert.match(await statusOf(page), /^1 match déjà prévu se joue maintenant en «\s?Complet\s?», sur ses deux mi-temps\.$/);

  await open([2, 2, 2], { fixtures: (list) => list.map((fixture) => ({ ...fixture, mode: "full" })) });
  await page.click("#teams-2-1");
  assert.match(await statusOf(page), /2 matchs déjà prévus se jouent maintenant en une seule mi-temps/);
  await page.context().close();
});

test("matchs commencés dont la durée change : la confirmation nomme les scores qui ne comptent plus, puis ceux qui reviennent", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await savePlateau(page, [2, 1, 1]);
  await page.goto(`${app.url}#/p/essai/matchs`);
  await page.waitForSelector(".matches");
  await enterScore(page, "c2t1-c0t2-h1", 2, 0);
  await enterScore(page, "c2t1-c0t2-h2", 0, 1);
  await openSetup(page, "essai");
  await page.click("#teams-1-2");
  await page.click("[type=submit]");
  await page.waitForSelector("#dialog[open]");
  assert.deepEqual(await texts(page, ".lost-scores li"), ["Champs – Noisy-le-Grand 2 : une seule mi-temps le score 0 – 1 ne compte plus"]);
  await assertFits(page);
  await shot(page, "duree-changee-360x600");
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
  await openSetup(page, "essai");
  await page.click("#teams-1-1");
  await page.click("[type=submit]");
  await page.waitForSelector("#dialog[open]");
  assert.deepEqual(await texts(page, ".lost-scores li"), ["Champs – Noisy-le-Grand 2 : deux mi-temps le score 0 – 1 compte de nouveau"]);
  assert.doesNotMatch(await text(page, "#dialog"), /revient\./);
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
  await page.context().close();
});

// --- Par niveau ---

const NAMES = ["Noisy-le-Grand", "Neuilly", "Champs", "Torcy", "Meaux"];

// Remplit la mise en place : autant de clubs que de tailles.
async function fillTeams(page, sizes) {
  for (let count = 3; count < sizes.length; count += 1) {
    await page.click("#add-club");
    await pause(page);
  }
  for (const [club, teams] of sizes.entries()) {
    if (club > 0) await page.fill(`#name-${club}`, NAMES[club]);
    await page.click(`#teams-${club}-${teams}`);
  }
}
const countOf = (page, selector) => page.locator(selector).count();
const showTop = (page, selector) => page.locator(selector).first().evaluate((element) => { document.activeElement.blur(); element.scrollIntoView({ block: "start" }); });

for (const viewport of SIZES) {
  const size = sizeName(viewport);

  test(`par niveau, 5 clubs à deux équipes : de la mise en place au PDF, ${size}`, async () => {
    const page = await newPhone({ viewport, permissions: ["clipboard-read", "clipboard-write"] });
    await openNew(page);
    assert.equal(await page.getAttribute("#pairing-toutes", "aria-pressed"), "true", "« Toutes les équipes » par défaut");
    await fillTeams(page, [2, 2, 2, 2, 2]);
    assert.equal(await text(page, ".rotation-count"), "20 rotations par série");
    await page.click("#same-club");
    assert.equal(await text(page, ".rotation-count"), "23 rotations par série");
    await showTop(page, "#setup > .block:has(#terrains-1)");
    await assertFits(page);
    await shot(page, `mise-en-place-toutes-${size}`);
    await page.click("#pairing-par-niveau");
    assert.equal(await countOf(page, "#same-club"), 0, "sans objet par niveau");
    assert.equal(await countOf(page, "#all-teams"), 0);
    assert.equal(await text(page, ".rotation-count"), "10 rotations par série");
    assert.equal(await countOf(page, ".fixture"), 20);
    assert.equal(await countOf(page, ".fixture:not([data-mode=full])"), 0);
    await assertFits(page);
    await showTop(page, "#setup > .block:has(#terrains-1)");
    await shot(page, `mise-en-place-${size}`);

    // Le format change, pas les rencontres.
    await page.click("#format-match-sec");
    assert.equal(await page.getAttribute("#pairing-par-niveau", "aria-pressed"), "true");
    assert.equal(await text(page, ".rotation-count"), "10 rotations");
    await page.click("#terrains-3");
    assert.equal(await text(page, ".rotation-count"), "7 rotations");
    await page.click("#format-aller-retour");
    await page.click("#terrains-2");
    assert.equal(await countOf(page, "#reset"), 0, "rien d'ajusté");
    // L'exception « même club » retrouve sa valeur.
    await page.click("#pairing-toutes");
    assert.equal(await page.isChecked("#same-club"), true);
    assert.equal(await countOf(page, ".fixture"), 45);
    await page.click("#pairing-par-niveau");

    await launch(page);
    assert.equal(await countOf(page, ".match-link"), 40);
    const levels = await page.locator(".match-link").evaluateAll((all) => all.map(({ id }) => id.match(/t\d/g).join("")));
    assert.ok(levels.every((pair) => pair === "t1t1" || pair === "t2t2"), "aucune rencontre entre niveaux");
    await assertFits(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `matchs-${size}`);
    await shot(page, `matchs-complet-${size}`, true);

    // Noisy 2 bat Neuilly 2 et fait un nul avec Champs 2 ; Noisy 1 perd contre Neuilly 1.
    for (const [match, a, b] of [["c0t2-c1t2-h1", 2, 1], ["c0t2-c1t2-h2", 1, 0], ["c0t2-c2t2-h1", 1, 1], ["c0t2-c2t2-h2", 0, 0], ["c0t1-c1t1-h1", 0, 1], ["c0t1-c1t1-h2", 0, 0]]) {
      await enterScore(page, match, a, b);
    }
    await tab(page, "classement", ".standings");
    assert.deepEqual(await texts(page, ".standing-head h2"), ["Général", "Équipes 1", "Équipes 2", "Général à la moyenne"]);
    assert.deepEqual((await texts(page, "[data-scope=seconds] tbody tr")).slice(0, 3), ["1 Noisy-le-Grand 2 4 2 1 1 0 4 2 +2", "2 Champs 2 1 1 0 1 0 1 1 0", "3 Neuilly 2 0 1 0 0 1 1 3 −2"]);
    assert.equal(await countOf(page, "[data-scope=seconds] tbody tr"), 5);
    assert.match(await text(page, ".standing >> nth=2"), /2 matchs sur 10 terminés/);
    assert.doesNotMatch(await text(page, ".rules"), /Ne comptent/);
    await assertFits(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `classement-complet-${size}`, true);
    await showTop(page, ".standing >> nth=2");
    await shot(page, `classement-${size}`);

    await tab(page, "resultats", ".results");
    assert.equal(await countOf(page, ".sheet"), 20);
    assert.equal(await countOf(page, ".sheet-notes"), 0, "chaque match compte à son niveau");
    await assertFits(page);
    await pause(page);
    await page.click("#copy-recap");
    await page.waitForSelector("text=Récapitulatif copié");
    const recap = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(recap, /Classement « Équipes 2 »\n2 matchs sur 10 terminés\.\n1er Noisy-le-Grand 2 : 4 pts, 2 joués/);
    await page.emulateMedia({ media: "print" });
    assert.equal(await countOf(page, ".print-standings table"), 4);
    await page.setViewportSize({ width: 710, height: 1000 }); // la largeur utile d'une feuille A4
    if (viewport === SIZES[0]) await shot(page, "pdf", true);
    const pages = (await page.pdf({ preferCSSPageSize: true })).toString("latin1").match(/\/Type\s*\/Page\b/g).length;
    assert.ok(pages <= 2, `${pages} pages`);
    await page.context().close();
  });

  test(`par niveau, une seule équipe 2 : dit dès le choix, et de nouveau avant de lancer, ${size}`, async () => {
    const page = await newPhone({ viewport });
    await openNew(page);
    await page.fill("#name-1", "Neuilly");
    await page.fill("#name-2", "Champs");
    await page.click("#pairing-par-niveau");
    assert.equal(await text(page, "#lone-second p"), "Noisy-le-Grand 2 est la seule équipe 2 : par niveau, elle n’a aucune rencontre.");
    await assertFits(page);
    await showTop(page, "#setup > .block:has(#terrains-1)");
    await shot(page, `seule-equipe-2-${size}`);
    await page.click("[type=submit]");
    await until(() => text(page, "#dialog p >> nth=0"), "Noisy-le-Grand 2 n’a aucune rencontre à jouer.");
    await assertFits(page);
    await shot(page, `seule-equipe-2-question-${size}`);
    await answer(page, "cancel");
    assert.equal(await countOf(page, "#setup"), 1, "rien n'est lancé");
    const place = () => page.locator("#pairing-toutes").evaluate((element) => Math.round(element.getBoundingClientRect().top));
    const before = await place();
    await page.click("#all-teams");
    assert.equal(await page.getAttribute("#pairing-toutes", "aria-pressed"), "true");
    assert.equal(await page.evaluate(() => document.activeElement.id), "pairing-toutes", "le focus ne se perd pas avec le bouton");
    assert.ok(Math.abs((await place()) - before) <= 1, "l'écran ne bouge pas");
    assert.equal(await countOf(page, "#lone-second"), 0);
    assert.equal(await countOf(page, ".fixture"), 6);

    // Le nom tapé ensuite suit dans la phrase ; une seconde équipe 2 la retire.
    await page.click("#pairing-par-niveau");
    await page.click("#teams-0-1");
    assert.equal(await countOf(page, "#all-teams"), 0, "aucune équipe 2 : rien à dire");
    await page.click("#teams-1-2");
    await page.fill("#name-1", "Bry <b>");
    assert.match(await text(page, "#lone-second p"), /^Bry <b> 2 est la seule équipe 2/);
    await page.click("#teams-2-2");
    assert.equal(await countOf(page, "#all-teams"), 0);
    await page.click("#teams-2-1");
    await page.click("[type=submit]");
    await answer(page, "confirm"); // en connaissance de cause
    await page.waitForSelector("#first-name");
    await page.fill("#first-name", "Camille");
    await page.keyboard.press("Enter");
    await tab(page, "classement", ".standings");
    assert.deepEqual(await texts(page, ".standing-head h2"), ["Général", "Équipes 1", "Général à la moyenne"], "pas de tableau « Équipes 2 » pour une équipe sans adversaire");
    await page.context().close();
  });
}

test("changer de choix et revenir aussitôt : les ajustements sont rendus tels quels ; sinon, l'écran dit ceux qui sont perdus", async () => {
  const page = await newPhone({ viewport: SIZES[0] });
  await openNew(page);
  await fillTeams(page, [2, 2, 1]);
  await page.click("#adjust-summary");
  await page.click("#mode-c0t1-c1t2-off");
  await page.click("#mode-c0t2-c1t2-off");
  const before = await orderOf(page);
  const modes = () => page.locator(".fixture").evaluateAll((all) => all.map(({ dataset }) => dataset.mode));
  const beforeModes = await modes();
  await page.click("#pairing-par-niveau");
  assert.match(await text(page, ".actionbar [role=status]"), /ajustements sur les rencontres retirées ne comptent plus\. Pour les retrouver, revenez/);
  assert.equal(await page.getAttribute("#mode-c0t2-c1t2-off", "aria-pressed"), "true", "l'ajustement d'une rencontre gardée reste");
  assert.equal(await countOf(page, "#mode-c0t1-c1t2-off"), 0, "aucune rencontre entre niveaux à ajouter");
  await page.fill("#name-2", "Gagny"); // un nom ne change aucune rencontre
  await page.click("#pairing-toutes");
  assert.deepEqual([await orderOf(page), await modes()], [before, beforeModes]);
  assert.equal(await countOf(page, ".actionbar [role=status]"), 0);
  // Une rencontre change entre-temps : on ne revient plus en arrière, l'autre choix repart de la proposition.
  await page.click("#pairing-par-niveau");
  await page.click("#mode-c0t2-c1t2-full");
  await page.click("#pairing-toutes");
  assert.equal(await page.getAttribute("#mode-c0t1-c1t2-full", "aria-pressed"), "true");
  assert.equal(await page.getAttribute("#mode-c0t2-c1t2-full", "aria-pressed"), "true");
  assert.equal(await countOf(page, "#reset"), 0);
  // Des équipes en plus : toujours par niveau.
  await page.click("#pairing-par-niveau");
  await page.click("#teams-2-2");
  assert.equal(await countOf(page, ".fixture"), 6);
  await page.click("#adjust-summary");
  await page.click("#adjust-summary");
  const [first] = await orderOf(page);
  await page.click(`#mode-${first}-half`);
  assert.equal(await page.getAttribute(`#mode-${first}-half`, "aria-pressed"), "true");
  await page.click("#format-match-sec");
  assert.deepEqual([...new Set(await modes())], ["half"]);
  assert.deepEqual(await texts(page, `[aria-label^="Rencontre, "] >> nth=0`), ["Jouée Supprimée"]);
  await page.context().close();
});

test("plateau par niveau modifié depuis une version qui ne connaît pas ce choix : le rétablir ne parle pas d'ajustements perdus", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  const teams = buildTeams([2, 2, 1].map((count, i) => ({ name: `Club ${i}`, teams: count, color: "#000000" })));
  await savePlateau(page, [2, 2, 1], { fixtures: () => generateFixtures(teams, { sameClub: false, levels: true, terrains: 2 }) });
  await openSetup(page, "essai");
  assert.equal(await countOf(page, ".fixture"), 4);
  await page.click("#pairing-par-niveau");
  assert.equal(await statusOf(page), "");
  assert.equal(await countOf(page, "#reset"), 0, "l'ordre proposé");
  // Rien d'ajusté non plus sur un plateau ordinaire ; une rencontre supprimée à la main, elle, est signalée.
  await savePlateau(page, [2, 2, 1]);
  await page.reload();
  await openSetup(page, "essai");
  await page.click("#pairing-par-niveau");
  assert.equal(await statusOf(page), "");
  await page.click("#pairing-toutes");
  await page.click("#adjust-summary");
  await page.click("#mode-c0t1-c1t2-off");
  await page.click("#pairing-par-niveau");
  assert.match(await statusOf(page), /ne comptent plus/);
  await page.context().close();
});

test("« Par niveau » sur un plateau enregistré : les ajustements ne sont dits perdus que s'il y en a", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  const open = async (sizes, options) => {
    await savePlateau(page, sizes, options);
    await openSetup(page, "essai");
    await page.reload();
    await page.waitForSelector("#setup");
    await pause(page);
  };
  const toLevels = async () => {
    await page.click("#pairing-par-niveau");
    return statusOf(page);
  };
  // Rien d'ajusté : un autre nombre de terrains ou un autre format garde l'ordre enregistré, qui n'est plus l'ordre proposé.
  await open([2, 2, 2, 1]);
  await page.click("#terrains-3");
  assert.equal(await toLevels(), "");
  assert.equal(await countOf(page, "#reset"), 0, "l'ordre proposé pour ces réglages");
  await open([2, 2, 1]);
  await page.click("#format-match-sec");
  assert.equal(await toLevels(), "");
  assert.equal(await countOf(page, "#reset"), 0);
  // Le même plateau, enregistré après ce changement, puis rouvert.
  await open([2, 2, 2, 1]);
  await page.click("#terrains-3");
  await page.click("[type=submit]");
  await page.waitForSelector(".matches");
  await openSetup(page, "essai");
  assert.equal(await toLevels(), "");
  // Un ordre que l'appli ne connaît pas, enregistré par une version précédente : gardé, et rien n'est dit perdu.
  await open([2, 2, 1], { fixtures: (list) => [...list].sort((p, q) => (p.id < q.id ? -1 : 1)) });
  await page.click("#remove-club-2");
  await pause(page);
  assert.doesNotMatch(await statusOf(page), /ajustements/);
  await open([2, 2, 1], { fixtures: (list) => [...list].sort((p, q) => (p.id < q.id ? -1 : 1)) });
  assert.equal(await toLevels(), "");
  assert.deepEqual(await orderOf(page), ["c0t1-c1t1", "c0t2-c1t2", "c2t1-c0t1", "c2t1-c1t1"]);

  // De vrais ajustements : une suppression ou une durée, enregistrées ou non, et une rencontre déplacée ici.
  await open([2, 2, 1], { fixtures: (list) => list.map((fixture) => (fixture.id === "c0t1-c1t2" ? { ...fixture, mode: "off" } : fixture)) });
  assert.match(await toLevels(), /^Vos ajustements .* avant d’enregistrer ou de changer autre chose\.$/);
  await assertFits(page);
  await open([2, 2, 1]);
  await page.click("#adjust-summary");
  await page.click("#mode-c0t1-c1t2-half");
  assert.match(await toLevels(), /^Vos ajustements/);
  await open([2, 2, 1]);
  await page.click("#adjust-summary");
  const [first] = await orderOf(page);
  await page.click(`#down-${first}`);
  assert.match(await toLevels(), /^Vos ajustements/);
  await page.click("#pairing-toutes");
  await page.click(`#up-${first}`); // remise à sa place : plus rien d'ajusté
  assert.equal(await toLevels(), "");
  await page.context().close();
});

test("rencontre déplacée : gardée même si l'ordre obtenu est celui que l'appli propose pour d'autres réglages", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  const start = async () => {
    await openNew(page);
    await page.reload();
    await page.waitForSelector("#setup");
    await page.click("#teams-0-1");
    await page.click("#teams-1-2");
    await page.fill("#name-1", "Neuilly");
    await page.fill("#name-2", "Champs");
    await page.click("#terrains-1");
    await page.click("#adjust-summary");
    return orderOf(page);
  };
  const proposed = await start();
  // Chaque rencontre descendue tour à tour : aucun déplacement ne se perd en changeant de terrains, ni en supprimant.
  for (const match of proposed.slice(0, -1)) {
    for (const change of ["#terrains-2", "#terrains-3", `#mode-${proposed.at(-1)}-off`]) {
      await start();
      if (await page.locator(`#down-${match}`).isDisabled()) continue;
      await page.click(`#down-${match}`);
      const moved = await orderOf(page);
      assert.notDeepEqual(moved, proposed);
      await page.click(change);
      assert.deepEqual(await orderOf(page), moved, `${match}, puis ${change}`);
    }
  }
  // Descendue puis remontée : plus rien de choisi à la main, l'ordre suit de nouveau les réglages.
  await start();
  await page.click("#terrains-2");
  const forTwo = await orderOf(page);
  await start();
  const [first] = proposed;
  await page.click(`#down-${first}`);
  await page.click(`#up-${first}`);
  assert.deepEqual(await orderOf(page), proposed);
  await page.click("#terrains-2");
  assert.deepEqual(await orderOf(page), forTwo);
  // « Revenir à l'ordre proposé » efface aussi le déplacement.
  await page.click(`#down-${forTwo[0]}`);
  await page.click("#reset");
  await page.click("#terrains-1");
  assert.deepEqual(await orderOf(page), proposed);
  await page.context().close();
});

test("un ordre choisi à la main par niveau reste quand le format ou les terrains changent", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await openNew(page);
  await fillTeams(page, [2, 2, 2]);
  await page.click("#pairing-par-niveau");
  await page.click("#adjust-summary");
  const [first] = await orderOf(page);
  await page.click(`#down-${first}`);
  const moved = await orderOf(page);
  for (const button of ["#terrains-3", "#terrains-1", "#terrains-2", "#format-match-sec", "#format-aller-retour"]) {
    await page.click(button);
    assert.deepEqual(await orderOf(page), moved, button);
  }
  await page.context().close();
});

const scoresIn = (firebase, id) =>
  Object.entries(firebase.get(`plateaux/${id}/scores`)).flatMap(([match, halves]) => Object.entries(halves).map(([half, { a, b }]) => `${match} ${half} ${a}-${b}`)).sort();

test("par niveau sur un plateau commencé, deux téléphones : les scores entre niveaux restent et reviennent, une saisie hors ligne est refusée", async () => {
  const firebase = createFakeFirebase(browser);
  const [{ page }, paul] = [await firebase.phone("camille", { viewport: SIZES[1] }), await firebase.phone("paul")];
  await openNew(page);
  await fillTeams(page, [2, 2, 1]);
  await launch(page);
  const id = idOf(page);
  await paul.page.goto(`${app.url}#/p/${id}`);
  await paul.page.fill("#first-name", "Paul");
  await paul.page.keyboard.press("Enter");
  await paul.page.waitForSelector(".matches");
  await enterScore(paul.page, "c0t1-c1t1-h1", 1, 0);
  await enterScore(paul.page, "c0t1-c1t2-h1", 2, 1);
  await enterScore(paul.page, "c0t1-c1t2-h2", 0, 3);
  await enterScore(paul.page, "c2t1-c1t2-h2", 4, 0);
  const played = scoresIn(firebase, id);
  assert.equal(played.length, 4);
  // Hors ligne, Paul saisit deux rencontres qui vont être retirées, l'une avec un score, l'autre sans, et une qui reste.
  await setNetwork(paul.page, false);
  await enterScore(paul.page, "c2t1-c0t2-h1", 1, 1);
  await enterScore(paul.page, "c0t2-c1t2-h1", 0, 2);

  await openSetup(page, id);
  await page.click("#pairing-par-niveau");
  await page.click("[type=submit]");
  await page.waitForSelector("#dialog[open]");
  assert.match(await text(page, "#dialog"), /Les rencontres entre équipe 1 et équipe 2 sont retirées\. Ces scores ne comptent plus, sans être effacés : ils reviendront si vous rétablissez « Toutes les équipes »\./);
  assert.deepEqual(await texts(page, ".lost-scores li"), ["Noisy-le-Grand 1 – Neuilly 2 2 – 1, 0 – 3", "Champs – Neuilly 2 4 – 0"]);
  assert.match(await text(page, "#dialog"), /Les autres scores sont conservés/);
  assert.doesNotMatch(await text(page, "#dialog"), /seront effacés|sera effacé/);
  await assertFits(page);
  await shot(page, "confirmation-par-niveau-360x600");
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
  assert.deepEqual(scoresIn(firebase, id), played, "tout est encore dans la base");
  assert.equal(firebase.get(`plateaux/${id}/config/levels`), true);
  assert.equal(await countOf(page, ".match-link"), 8, "4 rencontres, 2 mi-temps");

  await setNetwork(paul.page, true);
  await paul.page.waitForSelector(".toast");
  assert.match(await text(paul.page, ".toast p"), /^Votre saisie sur Champs – Noisy-le-Grand 2 \(1re mi-temps\) n’a pas été enregistrée : cette mi-temps ne fait plus partie du plateau\.$/);
  await until(() => firebase.get(`plateaux/${id}/scores/c0t2-c1t2/h1/done`), true, "la saisie sur une rencontre gardée est partie");
  assert.equal(firebase.get(`plateaux/${id}/scores/c2t1-c0t2`), null);
  await until(() => countOf(paul.page, ".match-link"), 8);
  // Une rencontre retirée qui a un score : la saisie est refusée aussi.
  await tab(paul.page, "classement", ".standings");
  assert.deepEqual(await texts(paul.page, ".standing-head h2"), ["Général", "Équipes 1", "Équipes 2", "Général à la moyenne"]);
  assert.match(await text(paul.page, ".standing >> nth=3"), /0 match sur 4 terminé/);

  // La mise en place rouverte ne montre pas les rencontres gardées pour leur score.
  await openSetup(page, id);
  assert.equal(await countOf(page, ".fixture"), 4);
  assert.equal(await countOf(page, "#reset"), 0);
  await page.click("#pairing-toutes");
  assert.match(await text(page, ".actionbar [role=status]"), /une seule mi-temps contre chaque équipe 2/);
  await page.click("[type=submit]");
  await page.waitForSelector("#dialog[open]");
  assert.match(await text(page, "#dialog"), /Les rencontres entre équipe 1 et équipe 2 reviennent : 2 matchs retrouvent leur score déjà saisi\./);
  await assertFits(page);
  await shot(page, "confirmation-toutes-360x600");
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
  assert.equal(firebase.get(`plateaux/${id}/config/levels`), null);
  assert.deepEqual(scoresIn(firebase, id), [...played, "c0t2-c1t2 h1 0-2"].sort());
  await tab(page, "resultats", ".results");
  assert.match((await texts(page, ".sheet")).join(" | "), /Noisy-le-Grand 1 2 – 4 Neuilly 2/);
  assert.deepEqual(firebase.errors, []);
});

test("hors ligne, une saisie sur une rencontre retirée qui a déjà un score : refusée, le score enregistré ne bouge pas", async () => {
  const firebase = createFakeFirebase(browser);
  const [{ page }, paul] = [await firebase.phone("camille"), await firebase.phone("paul", { viewport: SIZES[1] })];
  await openNew(page);
  await fillTeams(page, [2, 2, 1]);
  await page.click("#format-match-sec");
  await launch(page);
  const id = idOf(page);
  await pause(page);
  await page.click("#match-c0t1-c1t2-h1"); // pas encore validée
  for (const step of ["#step-a1", "#step-a1", "#step-b1"]) await page.click(step);
  await until(() => firebase.get(`plateaux/${id}/scores/c0t1-c1t2/h1/b`), 1);
  await paul.page.goto(`${app.url}#/p/${id}`);
  await paul.page.fill("#first-name", "Paul");
  await paul.page.keyboard.press("Enter");
  await paul.page.waitForSelector(".matches");
  await setNetwork(paul.page, false);
  await enterScore(paul.page, "c0t1-c1t2-h1", 1, 0);
  await openSetup(page, id);
  await page.click("#pairing-par-niveau");
  await page.click("[type=submit]");
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
  await setNetwork(paul.page, true);
  await paul.page.waitForSelector(".toast");
  assert.match(await text(paul.page, ".toast p"), /^Votre saisie sur Noisy-le-Grand 1 – Neuilly 2 n’a pas été enregistrée : ce match ne fait plus partie du plateau\.$/);
  assert.deepEqual(scoresIn(firebase, id), ["c0t1-c1t2 h1 2-1"]);
  assert.deepEqual(firebase.errors, []);
});

test("règles Firebase d'avant : un plateau par niveau est refusé, l'écran dit pourquoi et rien n'est enregistré à moitié", async () => {
  const firebase = createFakeFirebase(browser, { rules: OLD_RULES });
  const { page } = await firebase.phone("camille", { viewport: SIZES[1] });
  const reason = (what) => `Firebase a refusé ce plateau ${what} : rien n’est enregistré. Ses règles sont sans doute à mettre à jour (voir README, « Passage à 2 clubs et à 3 terrains »).`;
  await openNew(page);
  await fillTeams(page, [2, 2, 1]);
  await page.click("#pairing-par-niveau");
  await page.selectOption("#half-minutes", "7");
  await page.click("[type=submit]");
  await until(() => text(page, "#setup-error"), reason("par niveau"));
  await assertFits(page);
  await shot(page, "regles-anciennes-360x600");
  assert.equal(firebase.get("plateaux"), null);
  await page.click("#terrains-3");
  await page.click("[type=submit]");
  await until(() => text(page, "#setup-error"), reason("sur 3 terrains et par niveau"));
  await page.click("#remove-club-2");
  await pause(page);
  await page.click("[type=submit]");
  await until(() => text(page, "#setup-error"), reason("à 2 clubs, sur 3 terrains et par niveau"));

  // « Toutes les équipes » passe ; un plateau commencé reste tel quel si son passage par niveau est refusé.
  await openNew(page);
  await page.reload();
  await page.waitForSelector("#setup");
  await fillTeams(page, [2, 2, 1]);
  await launch(page);
  const id = idOf(page);
  await enterScore(page, "c0t1-c1t2-h1", 2, 1);
  const before = JSON.stringify(firebase.get(`plateaux/${id}`));
  await openSetup(page, id);
  await page.click("#pairing-par-niveau");
  await page.click("[type=submit]");
  await answer(page, "confirm");
  await until(() => text(page, "#setup-error"), reason("par niveau"));
  assert.equal(JSON.stringify(firebase.get(`plateaux/${id}`)), before);
  firebase.rules = undefined;
  await page.click("[type=submit]");
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
  assert.equal(firebase.get(`plateaux/${id}/config/levels`), true);
  assert.deepEqual(firebase.errors, []);
});

test("aucune erreur JavaScript pendant ces parcours", () => assert.deepEqual(errors, []));
