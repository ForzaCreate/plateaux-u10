// Parcours complet dans l'appli : npm run test:browser
// SHOTS=dossier/prefixe- enregistre des captures d'écran au passage (voir shot, browser.mjs).
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SIZES, answer, assertFits, launchBrowser, pause, serveApp, shot, until } from "./browser.mjs";
import { buildTeams, sortByRank } from "../../js/fixtures.js";
import { createFakeFirebase, setNetwork } from "./fake-firebase.mjs";

let browser;
let app;
const errors = [];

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
  page.on("console", (message) => {
    // Tant que le logo n'est pas ajouté, son absence est notée une fois par ouverture.
    if (message.type() === "error" && !message.location().url.endsWith("/assets/logo.png")) errors.push(message.text());
  });
  return page;
}

// Les chiffres d'une colonne s'arrêtent tous au même endroit, sous leur titre : on les compare d'un coup d'œil.
async function assertColumns(page, selector = ".standings table") {
  const tables = await page.locator(selector).evaluateAll((all) =>
    all.map((table) => {
      const content = (cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        return range.getBoundingClientRect();
      };
      const rightEdge = (cell) => Math.round(content(cell).right * 2) / 2;
      const lines = [...table.rows].map((row) => [...row.cells].slice(2));
      return {
        columns: lines[0].map((_, index) => [...new Set(lines.map((cells) => rightEdge(cells[index])))]),
        // Écart entre deux chiffres voisins : collés, « 4,5 » et « 2,5 » se liraient « 4,52,5 ».
        gap: Math.min(...lines.slice(1).flatMap((cells) => cells.slice(1, 8).map((cell, index) => content(cell).left - content(cells[index]).right))),
        overlaps: lines.flat().filter((cell) => content(cell).left < cell.getBoundingClientRect().left).map((cell) => cell.textContent),
        heights: new Set([...table.tBodies[0].rows].map((row) => Math.round(row.getBoundingClientRect().height))).size,
      };
    }),
  );
  assert.ok(tables.length > 0);
  for (const { columns, overlaps, heights, gap } of tables) {
    assert.ok(gap >= 3, `chiffres collés : ${gap} px`);
    for (const edges of columns) assert.equal(edges.length, 1, `colonne décalée : ${edges}`);
    assert.deepEqual(overlaps, [], "chiffre plus large que sa colonne");
    assert.equal(heights, 1, "une seule ligne par équipe");
  }
}

// Noms coupés par « … », même d'une fraction de pixel, que scrollWidth arrondit.
const cutNames = (page) =>
  page.locator(".team-name").evaluateAll((all) =>
    all
      .filter((name) => name.offsetParent)
      .filter((name) => {
        const range = document.createRange();
        range.selectNodeContents(name);
        return range.getBoundingClientRect().width > name.getBoundingClientRect().width + 0.02;
      })
      .map((name) => name.textContent),
  );

async function tab(page, name) {
  await pause(page);
  await page.click(`#tabs a[href$="/${name}"]`);
}
const rowsOf = (page, selector) =>
  page.locator(selector).evaluateAll((rows) => rows.map((row) => row.innerText.replace(/\s+/g, " ").trim()));

async function fillSetup(page) {
  await page.goto(`${app.url}#/nouveau`);
  await page.waitForSelector("#setup");
  await pause(page);
  await page.fill("#name-1", "Neuilly");
  await page.click("#teams-1-2");
  await page.fill("#name-2", "Champs");
}

async function createPlateau(page, firstName = "Camille") {
  await fillSetup(page);
  await launchPlateau(page, firstName);
}

async function launchPlateau(page, firstName) {
  await page.click("[type=submit]");
  await page.fill("#first-name", firstName);
  await page.keyboard.press("Enter");
  await page.waitForSelector(".matches");
}

async function openHalf(page, id) {
  await pause(page);
  await page.click(`#match-${id}`);
  await page.waitForSelector(".counters");
  await pause(page);
}

async function enterScore(page, id, a, b) {
  await openHalf(page, id);
  for (let count = 0; count < a; count += 1) await page.click("#step-a1");
  for (let count = 0; count < b; count += 1) await page.click("#step-b1");
  assert.equal((await page.locator(".score").allInnerTexts()).join("-"), `${a}-${b}`);
  await page.click("#validate");
  await pause(page);
  await page.click("#back >> nth=1");
  await page.waitForSelector(".matches");
}

// Place du ballon sur le terrain de l'écran Matchs, longueur du terrain comprise entre 0 et 100 %.
const ballPosition = (page) => page.locator(".pitch-line .ball").evaluate((ball) => ball.style.getPropertyValue("--ball"));

for (const viewport of SIZES) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`parcours complet, 2+2+1 sur 2 terrains, ${size}`, async () => {
    const page = await newPhone({ viewport });
    await page.goto(app.url);
    await page.waitForSelector(".hero");
    await assertFits(page);
    await shot(page, `accueil-${size}`);

    await fillSetup(page);
    await assertFits(page);
    await shot(page, `mise-en-place-${size}`, true);
    await launchPlateau(page, "Camille");
    await assertFits(page);
    assert.equal(await page.locator(".match-link").count(), 14);
    assert.equal(await ballPosition(page), "6.9%", "ballon sur la ligne d'essai : rien n'est validé");

    await enterScore(page, "c0t1-c1t1-h1", 2, 1);
    await enterScore(page, "c0t1-c1t1-h2", 1, 1);
    await enterScore(page, "c2t1-c0t2-h1", 0, 0);
    await openHalf(page, "c2t1-c0t1-h1");
    await page.click("#step-a1");
    await assertFits(page);
    await shot(page, `saisie-${size}`);
    await page.click("#back >> nth=0");
    await page.waitForSelector(".matches");
    await pause(page);
    await shot(page, `matchs-${size}`);

    await tab(page, "classement");
    await page.waitForSelector(".standings");
    await assertFits(page);
    assert.deepEqual(await rowsOf(page, "[data-scope=firsts] tbody tr"), [
      "1 Noisy-le-Grand 1 3 1 1 0 0 3 2 +1",
      "2 Neuilly 1 0 1 0 0 1 2 3 −1",
      "– Champs 0 0 0 0 0 0 0 0 –",
    ]);
    assert.match((await rowsOf(page, "[data-scope=all] tbody tr"))[1], /^2 (Champs|Noisy-le-Grand 2) 1,00/); // le nul validé 0-0
    await assertColumns(page);
    await shot(page, `classement-${size}`, true);

    await tab(page, "resultats");
    await page.waitForSelector(".results");
    await assertFits(page);
    assert.equal(await page.locator(".sheet-number").nth(2).innerText(), "Match 3");
    await shot(page, `resultats-${size}`, true);

    await tab(page, "partage");
    await page.waitForSelector("text=Ce plateau reste sur ce téléphone.");
    assert.equal(await page.locator(".share .qr, .share .button, .share-url").count(), 0, "rien à partager sans Firebase");
    await assertFits(page);
    await shot(page, `partage-local-${size}`);
    await page.context().close();
  });

  test(`partage avec Firebase : QR code et lien qui ouvre le plateau ailleurs, ${size}`, async () => {
    const firebase = createFakeFirebase(browser);
    const [{ page }, other] = [await firebase.phone("camille", { viewport }), await firebase.phone("paul", { viewport })];
    await createPlateau(page);
    await tab(page, "partage");
    await page.waitForSelector(".qr svg");
    await assertFits(page);
    await shot(page, `partage-${size}`);
    await other.page.goto(await page.innerText(".share-url"));
    await other.page.waitForSelector(".matches");
    assert.deepEqual(firebase.errors, []);
  });
}

// Plateau déjà en mémoire du téléphone. finished : toutes les mi-temps validées ; sinon, en cours.
async function openSavedPlateau(page, { teams, names = ["Neuilly", "Champs"], terrains = 2, finished, matchSec = false, owner = "u-autre" }) {
  await page.goto(app.url);
  await page.evaluate(
    async (options) => {
      const { newPlateau } = await import("/plateaux/js/state.js");
      const { buildTeams, pairFixtures, sortByRank } = await import("/plateaux/js/fixtures.js");
      const clubs = ["Noisy-le-Grand", ...options.names].map((name, index) => ({
        name,
        teams: options.teams[index],
        color: ["#0072cf", "#b91c1c", "#facc15", "#7e22ce", "#111827"][index],
      }));
      const createdAt = new Date(2026, 11, 24, 9, 5).getTime();
      const { terrains, sameClub, matchSec } = options;
      // Dans l'ordre de départ : ces tests ne dépendent pas de l'ordre proposé (js/orders.js).
      const squad = buildTeams(clubs);
      const fixtures = sortByRank(pairFixtures(squad, { sameClub, matchSec }), squad);
      const plateau = newPlateau({ clubs, terrains, sameClub, fixtures }, options.owner, "p1", createdAt);
      plateau.config.fixtures.forEach(({ id, mode }, index) => {
        const half = (a, b, done = true) => ({ a, b, done, by: "Paul", at: 1, uid: "u-paul", doneBy: "Paul" });
        if (options.finished || index < 3) {
          if (mode !== "half2") plateau.scores[id] = { h1: half((index * 2) % 4, index % 3) };
          if (mode !== "half1") plateau.scores[id] = { ...plateau.scores[id], h2: half((index + 1) % 3, 1, options.finished || index < 2) };
        }
      });
      localStorage.setItem("plateau:p1", JSON.stringify(plateau));
      localStorage.setItem("prenom", "Paul");
    },
    { teams, names, terrains, finished, owner, matchSec, sameClub: !matchSec && teams.every((count) => count === 2) },
  );
  await page.goto(`${app.url}#/p/p1/resultats`);
  await page.waitForSelector(".results");
}

const textOf = async (page, selector) => (await page.locator(selector).innerText()).replace(/\s+/g, " ");
const pageCount = (pdf) => pdf.toString("latin1").match(/\/Type\s*\/Page\b/g).length;

for (const [name, options, expected] of [
  ["en-cours-2-2-1", { teams: [2, 2, 1] }, { scopes: ["firsts", "all"], matches: 8, pages: 1 }],
  ["termine-2-2-1", { teams: [2, 2, 1], finished: true }, { scopes: ["firsts", "all"], matches: 8, pages: 1 }],
  ["en-cours-1-1-1", { teams: [1, 1, 1], terrains: 1 }, { scopes: ["firsts"], matches: 3, pages: 1 }],
  ["termine-1-1-1", { teams: [1, 1, 1], terrains: 1, finished: true }, { scopes: ["firsts"], matches: 3, pages: 1 }],
  ["termine-2-2-2-noms-longs", { teams: [2, 2, 2], finished: true, names: ["Rugby Club de Champs-sur-Marne", "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWW"] }, { scopes: ["firsts", "all"], matches: 15, pages: 2 }],
  ["en-cours-2-1-2-1", { teams: [2, 1, 2, 1], names: ["Neuilly", "Champs", "Torcy"] }, { scopes: ["firsts", "all"], matches: 13, pages: 2 }],
  ["termine-2-2-2-2-2", { teams: [2, 2, 2, 2, 2], finished: true, names: ["Neuilly", "Champs", "Torcy", "Meaux"] }, { scopes: ["firsts", "all"], matches: 45, pages: 3 }],
]) {
  test(`impression : nom, classements et tous les matchs, ${name}`, async () => {
    const page = await newPhone({ viewport: SIZES[0] });
    await openSavedPlateau(page, options);
    const inOrder = await page.locator(".sheet-number").allInnerTexts();
    assert.equal(await page.locator(".pitch-line").count(), 0, "pas de terrain sur Résultats");
    if (options.finished) {
      await tab(page, "matchs");
      await page.waitForSelector(".matches");
      assert.equal(await ballPosition(page), "96.6%", "tout est validé : ballon dans l'en-but");
    }
    // Mêmes tableaux et mêmes règles que sur l'écran Classement.
    await tab(page, "classement");
    await page.waitForSelector(".standings");
    const standings = (await page.locator(".standings .standing, .standings .rules").allTextContents()).join();
    await tab(page, "resultats");
    await page.waitForSelector(".results");
    assert.equal((await page.locator(".print-standings .standing, .print-standings .rules").allTextContents()).join(), standings);
    assert.equal(await page.locator(".print-only").isVisible(), false);

    await page.emulateMedia({ media: "print" });
    const clubs = ["Noisy-le-Grand", ...(options.names ?? ["Neuilly", "Champs"])].join(", ");
    assert.equal(await page.innerText(".print-only h1"), `Plateau du 24/12/2026 – ${clubs}`);
    assert.match(await textOf(page, ".print-only"), /Situation à \d{1,2} h \d\d le \d\d\/\d\d\/\d{4}/);
    for (const scope of ["firsts", "all"]) {
      assert.equal(await page.locator(`[data-scope=${scope}]:visible`).count(), expected.scopes.includes(scope) ? 1 : 0);
    }
    assert.equal(await page.locator(".sheet:visible").count(), expected.matches);
    assert.deepEqual(inOrder, Array.from({ length: expected.matches }, (_, index) => `Match ${index + 1}`));
    assert.equal(await page.locator(".pending[data-state=live]:visible").count(), options.finished ? 0 : 1);
    const totals = await page.locator(".sheet .total:visible").count();
    if (options.finished) assert.equal(totals, expected.matches);
    else assert.equal(totals + (await page.locator(".sheet .pending:visible").count()), expected.matches, "pas de total sans toutes les mi-temps");
    if (expected.scopes.length > 1) {
      assert.equal(await page.locator(".print-only .rules ul").evaluate((list) => getComputedStyle(list).color), "rgb(0, 0, 0)");
    }
    assert.equal(await page.locator(".topbar:visible, .tabs:visible, .save:visible, .toast:visible").count(), 0);
    const pdf = await page.pdf({ preferCSSPageSize: true, ...(process.env.SHOTS && { path: `${process.env.SHOTS}${name}.pdf` }) });
    assert.equal(pageCount(pdf), expected.pages);
    await page.context().close();
  });
}

test("enregistrer : PDF au nom du plateau, récapitulatif copié et partagé, sans être l'organisateur", async () => {
  for (const viewport of SIZES) {
    const page = await newPhone({ viewport, permissions: ["clipboard-read", "clipboard-write"] });
    await page.addInitScript(() => {
      window.print = () => (window.printed = { title: document.title, duringTap: window.event?.type === "click" });
      navigator.share = async (content) => (window.shared = content);
    });
    await openSavedPlateau(page, { teams: [2, 2, 1] });
    await assertFits(page);
    await shot(page, `resultats-${viewport.width}x${viewport.height}`);
    const buttons = await page.locator(".save .button").evaluateAll((all) => all.map((button) => button.getBoundingClientRect().top));
    assert.equal(buttons.length, 3);
    assert.equal(new Set(buttons).size, 1, "boutons sur une seule ligne");
    assert.ok((await page.locator(".save").boundingBox()).height < 125, "rangée compacte");
    const title = await page.title();
    await pause(page);
    await page.click("#save-pdf");
    assert.deepEqual(await page.evaluate(() => window.printed), {
      title: "Plateau du 24-12-2026 – Noisy-le-Grand, Neuilly, Champs",
      duringTap: true,
    });
    await page.click("#copy-recap");
    assert.equal(await page.title(), title, "titre rendu à la touche suivante");
    await page.waitForSelector("text=Récapitulatif copié");
    await assertFits(page);
    await shot(page, `recapitulatif-copie-${viewport.width}x${viewport.height}`);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /^Plateau du 24\/12\/2026 – Noisy-le-Grand, Neuilly, Champs\nSituation à /);
    assert.match(copied, / en cours/);
    await page.click("#share-recap");
    assert.match((await page.evaluate(() => window.shared)).text, /^Plateau du 24\/12\/2026/);

    await page.evaluate(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("refusé"))));
    await page.click("#copy-recap");
    await page.waitForSelector("text=La copie n’a pas fonctionné");
    await page.click(".brand");
    await page.waitForSelector(".plateau-link");
    assert.equal(await textOf(page, ".plateau-link"), "Plateau du 24/12/2026 – Noisy-le-Grand, Neuilly, Champs Créé à 9 h 05");
    await assertFits(page);
    await shot(page, `accueil-${viewport.width}x${viewport.height}`);
    await page.goto(`${app.url}#/p/p1/matchs`);
    await page.waitForSelector(".matches");
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `matchs-${viewport.width}x${viewport.height}`);
    await page.context().close();
  }
});

test("Firebase activé après coup : un plateau local reste consultable, en lecture seule", async () => {
  const firebase = createFakeFirebase(browser);
  const { page, context } = await firebase.phone("camille", { viewport: SIZES[1] });
  // Avant : appli sans Firebase.
  const localConfig = (route) => route.fulfill({ contentType: "text/javascript", body: "export default null;" });
  await context.route("**/firebase-config.js", localConfig);
  await createPlateau(page);
  await enterScore(page, "c0t1-c1t1-h1", 2, 1);
  await enterScore(page, "c0t1-c1t1-h2", 1, 1);
  const id = page.url().split("/").at(-2);
  const stored = () => page.evaluate((key) => localStorage.getItem(key), `plateau:${id}`);
  const before = await stored();
  await context.unroute("**/firebase-config.js", localConfig);

  await page.goto(app.url);
  await page.reload();
  await page.waitForSelector("text=sur ce téléphone seulement");
  assert.ok(await page.evaluate(() => localStorage.getItem("uid-firebase")), "Firebase actif");
  await page.click(".plateau-link");
  await page.waitForSelector("text=en lecture seule");
  await page.waitForTimeout(1_000); // le serveur a répondu que ce plateau n'existe pas
  assert.equal(await stored(), before);
  await assertFits(page);
  await shot(page, "plateau-local-garde-360x600");

  await openHalf(page, "c2t1-c0t1-h1");
  assert.equal(await page.locator(".step:enabled").count(), 0);
  assert.equal(await page.locator("#validate").count(), 0);
  await assertFits(page);
  await shot(page, "plateau-local-saisie-360x600");
  // Même en passant outre l'écran, rien n'est modifié ni mis en file.
  const refusals = await page.evaluate(async (plateauId) => {
    const store = await import("/plateaux/js/store.js");
    const attempts = [
      store.bump(plateauId, "c2t1-c0t1", "h1", "a", 1, "Camille"),
      store.markDone(plateauId, "c2t1-c0t1", "h1", true, "Camille"),
      store.saveConfig(plateauId, {}),
    ];
    return (await Promise.allSettled(attempts)).map(({ reason }) => reason?.message);
  }, id);
  assert.deepEqual(refusals, Array(3).fill("Ce plateau, créé avant l’activation du partage, ne se modifie plus."));
  assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("saisie:")).length), 0);

  await page.click("#back >> nth=0");
  await page.waitForSelector(".matches");
  await tab(page, "classement");
  await page.waitForSelector(".standings");
  assert.match((await rowsOf(page, "[data-scope=firsts] tbody tr"))[0], /^1 Noisy-le-Grand 1 3/);
  await tab(page, "resultats");
  await page.waitForSelector("#save-pdf:enabled");
  assert.equal(await page.locator("#copy-recap:enabled").count(), 1);
  await tab(page, "partage");
  await page.waitForSelector("text=créez un nouveau plateau");
  assert.equal(await page.locator(".qr").count(), 0);
  assert.equal(await stored(), before);
  assert.equal(firebase.get(`plateaux/${id}`), null);

  // Il se supprime de ce téléphone, même sans réseau.
  await goHome(page);
  await setNetwork(page, false);
  await page.click(".plateau-remove");
  assert.match(await textOf(page, "#dialog"), /Il n’existe que sur ce téléphone/);
  await shot(page, "plateau-local-supprimer-360x600");
  await answer(page, "confirm");
  await page.waitForSelector("text=Plateau supprimé.");
  assert.equal(await stored(), null);
  assert.equal(await page.locator(".plateau-link").count(), 0);
  assert.deepEqual(firebase.errors, []);
});

test("mise en place : les ajustements suivent les changements d'équipes, ou leur perte est annoncée", async () => {
  const page = await newPhone({ viewport: SIZES[0] });
  await fillSetup(page);
  await page.click("#adjust-summary");
  assert.match(await page.innerText("#adjust"), /Sur 2 terrains/);
  await page.click("#mode-c0t1-c1t1-off");
  assert.equal(await page.locator("#reset").count(), 1);
  const deleted = page.locator(".fixture[data-mode=off]");
  assert.match(await deleted.innerText(), /Supprimée, ne sera pas jouée/);
  await deleted.scrollIntoViewIfNeeded();
  await shot(page, "ajuster-supprimee-390x844");

  await page.click("#teams-2-2");
  assert.equal(await page.getAttribute("#mode-c0t1-c1t1-off", "aria-pressed"), "true");
  assert.equal(await page.locator(".actionbar [role=status]").count(), 0);

  await page.click("#mode-c0t2-c1t2-off");
  await page.click("#teams-0-1");
  assert.match(await page.innerText(".actionbar"), /ajustements sur les rencontres retirées sont perdus/);
  await assertFits(page);
  await shot(page, "ajustements-perdus-390x844");
  assert.equal(await page.getAttribute("#mode-c0t1-c1t1-off", "aria-pressed"), "true");
  await page.click("#terrains-1");
  assert.equal(await page.locator(".actionbar [role=status]").count(), 0);
});

// Noisy 2, Neuilly 1, Champs 2, Torcy 1.
async function fillFourClubs(page) {
  await fillSetup(page);
  await page.click("#teams-1-1");
  await page.click("#teams-2-2");
  await page.click("#add-club");
  await pause(page);
  await page.fill("#name-3", "Torcy");
}
const setupClubs = (page) => page.locator(".club input[type=text]").evaluateAll((inputs) => inputs.map((input) => input.value));

test("trois clubs par défaut : on peut en ajouter un, ou en retirer un", async () => {
  const page = await newPhone({ viewport: SIZES[0] });
  await fillSetup(page);
  assert.equal(await page.locator(".club").count(), 3);
  assert.equal(await page.locator("[data-action=removeClub]").count(), 2, "tous sauf Noisy-le-Grand");
  assert.equal(await page.innerText(".rotation-count"), "4 rotations par série");
  const jerseys = await page.locator(".club").evaluateAll((clubs) =>
    clubs.map((club) => [...club.querySelectorAll(".jersey")].map((jersey) => jersey.textContent.trim())),
  );
  assert.deepEqual(jerseys, [["1", "2"], ["1", "2"], [""]], "un maillot par équipe, numéroté si le club en a deux");
  assert.equal(await page.innerText("#add-club"), "Ajouter un club");
  await assertFits(page);
  await shot(page, "mise-en-place-3-clubs", true);
  await page.context().close();
});

test("ajouter et retirer des clubs : couleurs libres, focus, noms, ajustements gardés", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await fillSetup(page);
  await page.click("#adjust-summary");
  await page.click("#mode-c0t1-c1t1-off");
  await page.click("#add-club");
  assert.equal(await page.evaluate(() => document.activeElement.id), "name-3");
  assert.equal(await page.getAttribute("#name-3", "placeholder"), "Club 4");
  await pause(page);
  await page.fill("#name-3", "neuilly");
  assert.match(await page.innerText("#setup-error"), /même nom/);
  await page.fill("#name-3", "Torcy");
  assert.equal(await page.innerText("#setup-error"), "");
  await page.click("#add-club");
  await pause(page);
  assert.equal(await page.locator("#add-club").count(), 0, "cinq clubs au plus");
  await assertFits(page);
  const colors = await page.locator(".swatch[aria-pressed=true]").evaluateAll((all) => all.map((swatch) => swatch.dataset.value));
  assert.equal(new Set(colors).size, 4);
  assert.equal(await page.getAttribute("#mode-c0t1-c1t1-off", "aria-pressed"), "true");
  assert.doesNotMatch(await page.innerText("#preview"), /C’est beaucoup/);
  await page.click("#terrains-1");
  assert.match(await page.innerText("#preview"), /\d+ rotations par série\s+C’est beaucoup/);
  await page.click("#terrains-2");

  // Club 5 ajusté à la main, puis club 4 retiré : l'ajustement suit le club 5.
  await page.fill("#name-4", "Meaux");
  await page.click("[id^=mode-][id*=c4t1][id*=c0t1][id$=-off]");
  await page.dblclick("#remove-club-3"); // touche doublée : un seul club retiré
  await pause(page);
  assert.deepEqual(await setupClubs(page), ["Neuilly", "Champs", "Meaux"]);
  assert.equal(await page.evaluate(() => document.activeElement.id), "add-club");
  assert.equal(await page.getAttribute("[id^=mode-][id*=c3t1][id*=c0t1][id$=-off]", "aria-pressed"), "true");
  assert.equal(await page.locator(".actionbar [role=status]").count(), 0);
  await page.click("#remove-club-3");
  assert.match(await page.innerText(".actionbar"), /ajustements sur les rencontres retirées sont perdus/);
  assert.equal(await page.locator(".club").count(), 3);
  assert.equal(await page.getAttribute("#mode-c0t1-c1t1-off", "aria-pressed"), "true");
  await page.context().close();
});

for (const viewport of SIZES) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`parcours complet à 4 clubs, 2+1+2+1 sur 2 terrains, ${size}`, async () => {
    const page = await newPhone({ viewport, permissions: ["clipboard-read", "clipboard-write"] });
    await fillFourClubs(page);
    assert.equal(await page.innerText(".rotation-count"), "6 rotations par série");
    assert.doesNotMatch(await page.innerText("#preview"), /C’est beaucoup/);
    await assertFits(page);
    await shot(page, `mise-en-place-4-clubs-${size}`, true);
    await launchPlateau(page, "Camille");
    await assertFits(page);
    assert.match(await page.innerText(".plateau-title"), /Noisy-le-Grand, Neuilly, Champs, Torcy$/i);
    assert.equal(await page.locator(".match-link").count(), 22); // 9 matchs complets, 4 demies

    await enterScore(page, "c0t1-c2t1-h1", 2, 1);
    await enterScore(page, "c0t1-c2t1-h2", 1, 1);
    await enterScore(page, "c1t1-c3t1-h1", 0, 1);
    await enterScore(page, "c1t1-c3t1-h2", 0, 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `matchs-4-clubs-${size}`, true);
    await tab(page, "classement");
    await page.waitForSelector(".standings");
    await assertFits(page);
    assert.deepEqual(await rowsOf(page, "[data-scope=firsts] tbody tr"), [
      "1 Noisy-le-Grand 1 3 1 1 0 0 3 2 +1",
      "2 Torcy 3 1 1 0 0 1 0 +1",
      "3 Champs 1 0 1 0 0 1 2 3 −1",
      "4 Neuilly 0 1 0 0 1 0 1 −1",
    ]);
    assert.equal(await page.locator("[data-scope=all] tbody tr").count(), 6);
    await shot(page, `classement-4-clubs-${size}`, true);
    await tab(page, "resultats");
    await page.waitForSelector(".results");
    await assertFits(page);
    assert.equal(await page.locator(".sheet").count(), 13);
    await shot(page, `resultats-4-clubs-${size}`, true);
    await pause(page);
    await page.click("#copy-recap");
    await page.waitForSelector("text=Récapitulatif copié");
    const recap = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(recap, /Noisy-le-Grand, Neuilly, Champs, Torcy\n/);
    assert.match(recap, /Noisy-le-Grand 1 – Champs 1 : 2-1, 1-1 → 3-2/);
    assert.match(recap, /Neuilly – Torcy : 0-1, 0-0 → 0-1/);
    await page.context().close();
  });
}

test("5 clubs avec Firebase : création, scores, puis club 4 retiré après confirmation ; ceux du club 5 le suivent", async () => {
  const firebase = createFakeFirebase(browser);
  const [camille, paul] = [await firebase.phone("camille"), await firebase.phone("paul")];
  const { page } = camille;
  await fillFourClubs(page);
  await page.click("#add-club");
  await pause(page);
  await page.fill("#name-4", "Meaux");
  await launchPlateau(page, "Camille");
  const id = page.url().split("/").at(-2);
  assert.equal(firebase.get(`plateaux/${id}/config/clubs`).length, 5);
  await paul.page.goto(`${app.url}#/p/${id}`);
  await paul.page.fill("#first-name", "Paul");
  await paul.page.keyboard.press("Enter");
  await paul.page.waitForSelector(".matches");
  await enterScore(paul.page, "c3t1-c0t1-h1", 5, 0); // Torcy, club 4
  await enterScore(paul.page, "c4t1-c0t1-h1", 1, 3); // Meaux, club 5
  await enterScore(paul.page, "c0t1-c2t1-h1", 2, 2);

  await page.goto(`${app.url}#/p/${id}/setup`);
  await page.waitForSelector("#setup");
  await pause(page);
  await page.click("#remove-club-3");
  await pause(page);
  assert.deepEqual(await setupClubs(page), ["Neuilly", "Champs", "Meaux"]);
  await page.click("[type=submit]");
  assert.deepEqual(await rowsOf(page, ".lost-scores li"), ["Torcy – Noisy-le-Grand 1 1re mi-temps, score 5 – 0"]);
  await shot(page, "club-retire-confirmation");
  await answer(page, "cancel");
  assert.equal(firebase.get(`plateaux/${id}/config/clubs`).length, 5);
  await page.click("[type=submit]");
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
  const saved = firebase.get(`plateaux/${id}`);
  assert.deepEqual(saved.config.clubs.map(({ name }) => name), ["Noisy-le-Grand", "Neuilly", "Champs", "Meaux"]);
  assert.deepEqual(
    Object.entries(saved.scores).map(([match, { h1 }]) => `${match} ${h1.a}-${h1.b}`).sort(),
    ["c0t1-c2t1 2-2", "c3t1-c0t1 1-3"],
  );
  // L'organisateur corrige une mi-temps validée par Paul ; Paul voit le score suivre.
  await openHalf(page, "c3t1-c0t1-h1");
  await page.click("#correct");
  await page.click("#step-a1");
  await pause(page);
  await page.click("#save-correction");
  await until(async () => (await paul.page.innerText("#match-c3t1-c0t1-h1")).replace(/\s+/g, " ").includes("Meaux 2"), true, "score de Meaux");
  const { a, done, by, uid, doneBy } = firebase.get(`plateaux/${id}/scores/c3t1-c0t1/h1`);
  assert.deepEqual({ a, done, by, uid, doneBy }, { a: 2, done: true, by: "Camille", uid: "u-camille", doneBy: "Camille" });
  assert.deepEqual(firebase.errors, []);
});

for (const [label, fourth, fifth, seen] of [
  ["nommés", "Torcy", "Meaux", "Torcy"],
  ["sans nom", "", "", "Club 4"],
]) {
  test(`club 4 retiré, clubs 4 et 5 ${label} : l'écran ouvert ne passe pas au club 5, chaque saisie reste à son club`, async () => {
    const firebase = createFakeFirebase(browser);
    const [{ page }, paul] = [await firebase.phone("camille"), await firebase.phone("paul", { viewport: SIZES[1] })];
    await fillFourClubs(page);
    await page.fill("#name-3", fourth);
    await page.click("#add-club");
    await pause(page);
    await page.fill("#name-4", fifth);
    await launchPlateau(page, "Camille");
    const id = page.url().split("/").at(-2);
    await paul.page.goto(`${app.url}#/p/${id}`);
    await paul.page.fill("#first-name", "Paul");
    await paul.page.keyboard.press("Enter");
    // Hors ligne, Paul valide 2-0 pour le club 5, saisit un essai pour le club 4 et reste sur cet écran.
    await paul.page.waitForSelector(".matches");
    await setNetwork(paul.page, false);
    await enterScore(paul.page, "c4t1-c0t1-h1", 2, 0);
    await openHalf(paul.page, "c3t1-c0t1-h1");
    await paul.page.click("#step-a1");

    await page.goto(`${app.url}#/p/${id}/setup`);
    await page.waitForSelector("#setup");
    await pause(page);
    await page.click("#remove-club-3");
    await pause(page);
    // Puis un autre club sans nom : il ne doit rien recevoir non plus.
    await page.click("#add-club");
    await pause(page);
    assert.equal(await page.innerText("#setup-error"), "");
    await page.click("[type=submit]");
    await page.waitForSelector(".matches");

    await setNetwork(paul.page, true);
    await paul.page.waitForSelector("text=Mi-temps retirée");
    await paul.page.waitForSelector(".toast");
    assert.equal(
      await textOf(paul.page, ".toast p"),
      `Votre saisie sur ${seen} (club retiré) – Noisy-le-Grand 1 (1re mi-temps) n’a pas été enregistrée : cette mi-temps ne fait plus partie du plateau.`,
    );
    const { config, scores } = firebase.get(`plateaux/${id}`);
    assert.deepEqual(config.clubs.slice(3).map(({ name }) => name), [fifth || "Club 4", "Club 5"]);
    assert.equal(new Set(config.clubs.slice(3).map(({ key }) => key)).size, 2);
    assert.deepEqual(Object.entries(scores).map(([match, { h1 }]) => `${match} ${h1.a}-${h1.b}`), ["c3t1-c0t1 2-0"]);
    await shot(paul.page, "club-retire-refus-360x600");
    assert.deepEqual(firebase.errors, []);
  });
}

// --- Supprimer un plateau ---

const idOf = (page) => page.url().split("/").at(-2);
async function join(page, id, name) {
  await page.goto(`${app.url}#/p/${id}`);
  await page.fill("#first-name", name);
  await page.keyboard.press("Enter");
  await page.waitForSelector(".matches");
}
const goHome = async (page) => {
  await pause(page);
  await page.click(".brand");
  await page.waitForSelector(".plateau-link");
  await pause(page);
};

for (const viewport of SIZES) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`supprimer depuis le menu : confirmation, retour à l'accueil, écran « supprimé » chez les autres, ${size}`, async () => {
    const firebase = createFakeFirebase(browser);
    const [{ page }, paul, nina] = await Promise.all(["camille", "paul", "nina"].map((name) => firebase.phone(name, { viewport })));
    await createPlateau(page);
    const id = idOf(page);
    await join(paul.page, id, "Paul");
    await paul.page.click(".menu summary");
    assert.equal(await paul.page.locator(".menu [data-action=deletePlateau]").count(), 0);
    await openHalf(paul.page, "c0t1-c1t1-h1");

    await page.click(".menu summary");
    await assertFits(page);
    await shot(page, `supprimer-menu-${size}`);
    await page.click(".menu [data-action=deletePlateau]");
    const text = await textOf(page, "#dialog");
    assert.match(text, /Plateau du \d\d\/\d\d\/\d{4} – Noisy-le-Grand, Neuilly, Champs, créé à/);
    assert.match(text, /Tous ses scores seront effacés, pour tout le monde\. Vous ne pourrez pas revenir en arrière\./);
    assert.equal(await page.evaluate(() => document.activeElement.value), "cancel", "« Annuler » a le focus");
    await assertFits(page);
    await shot(page, `supprimer-confirmation-${size}`);
    await answer(page, "cancel");
    assert.ok(firebase.get(`plateaux/${id}`));

    // Sans réseau : rien n'est supprimé.
    await setNetwork(page, false);
    await page.click(".menu summary");
    await page.click(".menu [data-action=deletePlateau]");
    await answer(page, "confirm");
    await page.waitForSelector("text=La suppression n’a pas abouti. Pas de connexion");
    await shot(page, `supprimer-hors-ligne-${size}`);
    await setNetwork(page, true);
    assert.ok(firebase.get(`plateaux/${id}`));

    await page.click(".menu summary");
    await page.click(".menu [data-action=deletePlateau]");
    await answer(page, "confirm");
    await page.waitForSelector(".hero");
    await page.waitForSelector("text=Plateau supprimé.");
    assert.equal(await page.locator(".plateau-link").count(), 0);
    assert.equal(firebase.get(`plateaux/${id}`), null);
    await assertFits(page);
    await shot(page, `supprimer-fait-${size}`);

    await paul.page.waitForSelector("h1:text-is('Ce plateau a été supprimé')");
    assert.equal(await paul.page.locator("#tabs:visible, #menu:visible, #dialog[open]").count(), 0);
    await assertFits(paul.page);
    await shot(paul.page, `supprime-autres-${size}`);
    await paul.page.reload();
    await paul.page.waitForSelector("text=Ce plateau a été supprimé");
    await paul.page.click("text=Retour à l’accueil");
    await paul.page.waitForSelector(".hero");
    assert.equal(await paul.page.locator(".plateau-link, .toast").count(), 0);

    // Un téléphone qui n'a jamais ouvert ce plateau : le message couvre les deux cas.
    await nina.page.goto(`${app.url}#/p/${id}`);
    await nina.page.waitForSelector("text=Plateau introuvable");
    assert.match(await nina.page.innerText("#screen"), /Le lien est incomplet, ou ce plateau a été supprimé/);
    await shot(nina.page, `introuvable-${size}`);
    assert.deepEqual(firebase.errors, []);
  });

  test(`liste des plateaux : ouvrir, supprimer le sien, retirer celui d'un autre, ${size}`, async () => {
    const firebase = createFakeFirebase(browser);
    const [{ page }, paul] = await Promise.all(["camille", "paul"].map((name) => firebase.phone(name, { viewport })));
    await createPlateau(page);
    const kept = idOf(page);
    await join(paul.page, kept, "Paul");
    await fillSetup(paul.page);
    await paul.page.click("[type=submit]");
    await paul.page.waitForSelector(".matches");
    const own = idOf(paul.page);
    await goHome(paul.page);
    const row = (id) => paul.page.locator(".plateau-list li", { has: paul.page.locator(`a[href="#/p/${id}/matchs"]`) });
    assert.match(await row(own).locator("button").innerText(), /^Supprimer ce plateau/);
    assert.match(await row(kept).locator("button").innerText(), /^Retirer de ma liste/);
    await assertFits(paul.page);
    await paul.page.locator(".plateau-list").scrollIntoViewIfNeeded();
    await shot(paul.page, `liste-${size}`);

    await row(kept).locator("button").click();
    assert.match(await textOf(paul.page, "#dialog"), /Rien ne change pour les autres éducateurs/);
    await shot(paul.page, `retirer-confirmation-${size}`);
    await answer(paul.page, "cancel");
    await row(kept).locator("button").click();
    await answer(paul.page, "confirm");
    await paul.page.waitForSelector("text=Plateau retiré de votre liste.");
    assert.equal(await paul.page.locator(".plateau-link").count(), 1);
    assert.ok(firebase.get(`plateaux/${kept}`));
    await pause(paul.page);

    await row(own).locator("button").click();
    await answer(paul.page, "confirm");
    await until(() => firebase.get(`plateaux/${own}`), null);
    await paul.page.waitForSelector("text=Vos plateaux apparaîtront ici");
    // Le lien fait revenir le plateau retiré.
    await paul.page.goto(`${app.url}#/p/${kept}`);
    await paul.page.waitForSelector(".matches");
    await goHome(paul.page);
    assert.equal(await row(kept).count(), 1);
    await row(kept).locator("a").click();
    await paul.page.waitForSelector(".matches");
    assert.deepEqual(firebase.errors, []);
  });
}

for (const viewport of [SIZES[1], { width: 390, height: 664 }]) {
  test(`double appui sur « Supprimer ce plateau » : la confirmation reste ouverte, ${viewport.width}x${viewport.height}`, async () => {
    const firebase = createFakeFirebase(browser);
    const { page } = await firebase.phone("camille", { viewport, hasTouch: true });
    await createPlateau(page);
    const id = idOf(page);
    await goHome(page);
    await page.addStyleTag({ content: "main { padding-block: 900px }" }); // de quoi faire défiler dans les deux sens
    // La position du bouton rouge, puis la ligne amenée juste en dessous du doigt.
    await page.tap(".plateau-remove");
    const { y, height } = await page.locator("#dialog [value=confirm]").boundingBox();
    await answer(page, "cancel");
    const target = y + height / 2;
    await page.evaluate((target) => {
      const row = document.querySelector(".plateau-remove").getBoundingClientRect();
      window.scrollBy({ top: row.top + row.height / 2 - target, behavior: "instant" });
    }, target);
    const row = await page.locator(".plateau-remove").boundingBox();
    const [x, tapY] = [row.x + 20, row.y + row.height / 2];
    assert.ok(Math.abs(tapY - target) < 2, "ligne alignée sur le bouton rouge");
    await page.touchscreen.tap(x, tapY);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).value, [x, tapY]), "confirm");
    await page.touchscreen.tap(x, tapY);
    await page.waitForTimeout(400);
    assert.equal(await page.locator("#dialog[open]").count(), 1);
    assert.ok(firebase.get(`plateaux/${id}`));
    await pause(page);
    await page.touchscreen.tap(x, tapY); // une vraie réponse passe
    await until(() => firebase.get(`plateaux/${id}`), null);
    assert.deepEqual(firebase.errors, []);
  });
}

test("supprimé, mais la réponse du serveur se perd : retour à l'accueil quand même", async () => {
  const firebase = createFakeFirebase(browser);
  const { page } = await firebase.phone("camille", { viewport: SIZES[1] });
  await createPlateau(page);
  const id = idOf(page);
  await page.click(".menu summary");
  await page.click(".menu [data-action=deletePlateau]");
  firebase.loseNextReply = true;
  await answer(page, "confirm");
  await until(() => firebase.get(`plateaux/${id}`), null);
  await page.waitForSelector("text=Plateau supprimé.", { timeout: 15_000 }); // après le délai de 10 s
  await page.waitForSelector(".hero");
  assert.equal(await page.locator(".plateau-link").count(), 0);
  assert.equal(await page.locator("text=n’a pas abouti").count(), 0);
  assert.deepEqual(firebase.errors, []);
});

test("deux onglets : liste périmée remise à jour, plateau retiré ailleurs annoncé sans parler de suppression", async () => {
  const firebase = createFakeFirebase(browser);
  const [camille, paul] = [await firebase.phone("camille", { viewport: SIZES[1] }), await firebase.phone("paul", { viewport: SIZES[1] })];
  await createPlateau(camille.page);
  const id = idOf(camille.page);
  await join(paul.page, id, "Paul");

  // Paul retire le plateau dans un onglet pendant qu'il est ouvert dans l'autre.
  const list = await paul.open();
  await list.goto(app.url);
  await list.click(".plateau-remove");
  await answer(list, "confirm");
  await paul.page.waitForSelector("text=Plateau retiré de ce téléphone");
  assert.doesNotMatch(await paul.page.innerText("#screen"), /supprimé/);
  await assertFits(paul.page);
  await shot(paul.page, "retire-autre-onglet-360x600");
  await paul.page.click("text=Rouvrir le plateau");
  await paul.page.waitForSelector(".matches");

  // Camille supprime dans un onglet ; la liste de l'autre date d'avant.
  await goHome(camille.page);
  const second = await camille.open();
  await second.goto(app.url);
  await second.click(".plateau-remove");
  await answer(second, "confirm");
  await second.waitForSelector("text=Plateau supprimé.");
  assert.equal(await camille.page.locator(".plateau-link").count(), 1);
  await camille.page.click(".plateau-remove");
  await camille.page.waitForSelector("text=Ce plateau a déjà été supprimé.");
  assert.equal(await camille.page.locator(".plateau-link, #dialog[open]").count(), 0);
  assert.deepEqual(firebase.errors, []);
});

test("supprimé pendant une coupure : saisies en attente annoncées une seule fois", async () => {
  const firebase = createFakeFirebase(browser);
  const [{ page }, paul] = [await firebase.phone("camille"), await firebase.phone("paul", { viewport: SIZES[1] })];
  await createPlateau(page);
  const id = idOf(page);
  await join(paul.page, id, "Paul");
  await openHalf(paul.page, "c0t1-c1t1-h1");
  await setNetwork(paul.page, false);
  for (let count = 0; count < 3; count += 1) await paul.page.click("#step-a1");
  await paul.page.click("#validate");
  await goHome(page);
  await page.click(".plateau-remove");
  await answer(page, "confirm");
  await until(() => firebase.get(`plateaux/${id}`), null);
  await setNetwork(paul.page, true);
  await paul.page.waitForSelector("h1:text-is('Ce plateau a été supprimé')");
  await paul.page.waitForSelector(".toast");
  await paul.page.waitForTimeout(1_000);
  assert.equal(await paul.page.locator(".toast").count(), 1);
  assert.match(await textOf(paul.page, ".toast p"), /^Plateau du .* Champs a été supprimé : vos saisies pas encore envoyées/);
  assert.equal(await paul.page.locator("#offline:visible").count(), 0);
  await assertFits(paul.page);
  const [toast, heading] = [await paul.page.locator(".toast").boundingBox(), await paul.page.locator("h1").boundingBox()];
  assert.ok(heading.y >= toast.y + toast.height, "le message ne couvre pas le titre");
  await shot(paul.page, "supprime-saisies-360x600");
  assert.deepEqual(firebase.errors, []);
});

test("sans Firebase : le plateau se supprime de ce téléphone", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await createPlateau(page);
  await goHome(page);
  await page.click(".plateau-remove");
  assert.match(await textOf(page, "#dialog"), /Il n’existe que sur ce téléphone : tous ses scores seront effacés\. Vous ne pourrez pas revenir/);
  await assertFits(page);
  await answer(page, "confirm");
  await page.waitForSelector("text=Plateau supprimé.");
  assert.equal(await page.locator(".plateau-link").count(), 0);
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("plateau:"))), []);
  await page.context().close();
});

test("connexion anonyme non activée : l'écran dit quoi activer, sans parler du réseau", async () => {
  const phone = await createFakeFirebase(browser).phone("camille", { viewport: SIZES[1] });
  phone.signInError = "auth/admin-restricted-operation";
  await phone.page.goto(app.url);
  await phone.page.waitForSelector("text=Connexion refusée");
  assert.match(await phone.page.innerText("#screen"), /activez la méthode « Anonyme » dans Authentication, puis rechargez/);
  assert.doesNotMatch(await phone.page.innerText("#screen"), /réseau/);
  await assertFits(phone.page);
  await shot(phone.page, "connexion-refusee-360x600");
});

test("saisie refusée : un message à la fois, qui ne couvre pas les boutons et s'efface seul", async () => {
  const firebase = createFakeFirebase(browser);
  const viewport = SIZES[1];
  const camille = await firebase.phone("camille", { viewport });
  const paul = await firebase.phone("paul", { viewport });
  await createPlateau(camille.page);
  const id = camille.page.url().split("/").at(-2);
  // Noms les plus longs possibles : le message prend toute sa hauteur.
  const long = "W".repeat(29);
  const config = firebase.get(`plateaux/${id}/config`);
  firebase.write(`plateaux/${id}/config/clubs`, config.clubs.map((club, index) => ({ ...club, name: `${long}${index}` })));
  await paul.page.goto(`${app.url}#/p/${id}`);
  await paul.page.fill("#first-name", "Paul");
  await paul.page.keyboard.press("Enter");

  // Paul saisit deux mi-temps pendant une coupure ; elles sont validées entre-temps.
  const locked = { a: 0, b: 0, done: true, by: "Léa", at: 1, uid: "u-lea", doneBy: "Maximilienne-Charlot" };
  await openHalf(paul.page, "c2t1-c0t1-h1");
  await setNetwork(paul.page, false);
  await paul.page.click("#step-a1");
  await paul.page.click("#back >> nth=0");
  await openHalf(paul.page, "c0t1-c1t1-h1");
  await paul.page.click("#step-a1");
  for (const match of ["c2t1-c0t1", "c0t1-c1t1"]) firebase.write(`plateaux/${id}/scores/${match}/h1`, locked);
  await setNetwork(paul.page, true);

  const toasts = paul.page.locator(".toast");
  await until(() => toasts.count(), 2);
  assert.equal(await paul.page.locator(".toast:visible").count(), 1);
  const { y, height } = await toasts.first().boundingBox();
  await shot(paul.page, "message-360x600");
  for (const step of await paul.page.locator(".step").all()) {
    assert.ok((await step.boundingBox()).y >= y + height, "message au-dessus des boutons");
  }
  // Tant que le doigt ou la souris est dessus, il reste.
  await toasts.first().hover();
  await paul.page.waitForTimeout(7_000);
  assert.equal(await toasts.count(), 2);
  await paul.page.mouse.move(10, 590);
  await until(() => toasts.count(), 1, "premier message effacé");
  await until(() => toasts.count(), 0, "second message effacé");
  assert.deepEqual(firebase.errors, []);
});

// Plateau fabriqué par un inconnu : chaque valeur affichée tente d'exécuter du code.
const ATTACK = `<img src=x onerror="window.pwned=1">`;
const attacks = {
  "identifiant de rencontre": (p) => (p.config.fixtures[0].id = `c0t1-c1t1${ATTACK}`),
  terrains: (p) => (p.config.terrains = `">${ATTACK}`),
  mode: (p) => (p.config.fixtures[0].mode = `half">${ATTACK}`),
  couleur: (p) => (p.config.clubs[1].color = `#b91c1c">${ATTACK}`),
  score: (p) => (p.scores["c0t1-c1t1"] = { h1: { a: ATTACK, b: 0, done: true, by: "x", at: 1, uid: "x", doneBy: "x" } }),
  clubs: (p) => (p.config.clubs = "zzz"),
};

test("plateau piégé : rien ne s'exécute, « Plateau illisible », et l'accueil reste utilisable", async () => {
  const firebase = createFakeFirebase(browser);
  const { page } = await firebase.phone("camille", { viewport: SIZES[1] });
  await createPlateau(page);
  const id = page.url().split("/").at(-2);
  const model = firebase.get(`plateaux/${id}`);
  const names = Object.keys(attacks);
  for (const [index, name] of names.entries()) {
    const plateau = { ...structuredClone(model), id: `piege${index}`, scores: {} };
    attacks[name](plateau);
    firebase.db.plateaux[plateau.id] = plateau; // en contournant les règles
    await page.goto(`${app.url}#/p/${plateau.id}/matchs`);
    await page.waitForSelector("text=Plateau illisible");
    assert.ok(await page.evaluate((key) => localStorage.getItem(key), `plateau:${plateau.id}`), name);
  }
  await assertFits(page);
  await shot(page, "plateau-illisible-360x600");
  await page.evaluate(() => localStorage.setItem("plateau:abime", "{pas du JSON"));
  await page.goto(app.url);
  await page.reload();
  await page.waitForSelector(".plateau-link");
  assert.equal(await page.locator(".plateau-link").count(), 1);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.deepEqual(firebase.errors, []);
});

test("prénoms et noms de clubs piégés : affichés comme du texte sur tous les écrans", async () => {
  const firebase = createFakeFirebase(browser);
  const { page } = await firebase.phone("camille", { viewport: SIZES[0] });
  await createPlateau(page);
  const id = page.url().split("/").at(-2);
  const short = `<img src=x onerror=pwned=1>`; // 27 caractères : accepté par les règles
  firebase.write(`plateaux/${id}/config/clubs/1/name`, short);
  firebase.write(`plateaux/${id}/scores/c0t1-c1t1/h1`, { a: 1, b: 0, done: true, by: short, at: 1, uid: "u-x", doneBy: short });
  for (const screen of ["matchs", "matchs/c0t1-c1t1/h1", "classement", "resultats", "partage", "setup"]) {
    await page.goto(`${app.url}#/p/${id}/${screen}`);
    await until(async () => (await page.locator("#screen").textContent()).includes(short), true, screen);
    assert.equal(await page.locator("#screen img").count(), 0, screen);
  }
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.deepEqual(firebase.errors, []);
});

test("stockage bloqué par le navigateur : un message le dit", async () => {
  const context = await browser.newContext({ viewport: SIZES[1] });
  for (const names of [["localStorage", "sessionStorage"], ["sessionStorage"]]) {
    const page = await context.newPage();
    await page.addInitScript((names) => {
      for (const name of names) {
        Object.defineProperty(window, name, { get() { throw new DOMException("Access is denied", "SecurityError"); } });
      }
    }, names);
    await page.goto(app.url);
    await page.waitForSelector("text=Stockage bloqué");
    await assertFits(page);
    await shot(page, "stockage-bloque-360x600");
  }
  await context.close();
});

test("réseau revenu sans connexion possible : message avec le bouton Recharger", async () => {
  const phone = await createFakeFirebase(browser).phone("camille", { viewport: SIZES[1] });
  await phone.page.goto(app.url);
  await phone.page.waitForSelector(".hero");
  phone.sdkDown = true;
  await phone.page.reload();
  await phone.page.waitForSelector(".hero");
  await phone.page.evaluate(() => window.dispatchEvent(new Event("online")));
  await phone.page.waitForSelector("text=Réseau revenu, rechargez.");
  phone.sdkDown = false;
  await Promise.all([phone.page.waitForEvent("load"), phone.page.click("[data-action=reload]")]);
  await phone.page.waitForSelector(".hero");
});

test("résultats sans impression (navigateur intégré) : l'écran renvoie au récapitulatif", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await page.addInitScript(() => (window.print = undefined));
  await openSavedPlateau(page, { teams: [2, 2, 1] });
  assert.equal(await page.locator("#save-pdf").count(), 0);
  assert.match(await textOf(page, ".save"), /touchez « Copier le récapitulatif »/);
  await assertFits(page);
  await shot(page, "resultats-sans-impression-360x600");
});

test("QR code : si le fichier ne répond pas, l'écran le dit et réessaie à la visite suivante", async () => {
  const { page } = await createFakeFirebase(browser).phone("camille");
  await createPlateau(page);
  await page.route("**/qrcode-generator.js", () => {}); // jamais de réponse
  await tab(page, "partage");
  await page.waitForSelector(".qr-loading");
  await page.waitForSelector("text=Le QR code n’a pas pu se charger", { timeout: 10_000 });
  await shot(page, "partage-sans-qr-390x844");
  await page.unroute("**/qrcode-generator.js");
  await tab(page, "matchs");
  await tab(page, "partage");
  await page.waitForSelector(".qr svg");
});

// --- Classement façon presse ---

const LONG_NAMES = ["Champs-sur-Marne", "Rugby Club de Champs-sur-Marne", "Neuilly-Plaisance", "Bussy-Saint-Georges"];

for (const viewport of SIZES) {
  const size = `${viewport.width}x${viewport.height}`;
  for (const [name, options, rows] of [
    ["en-cours", { teams: [2, 2, 1] }, [3, 5]],
    ["termine", { teams: [2, 2, 1], finished: true }, [3, 5]],
    ["5-clubs", { teams: [2, 2, 2, 2, 2], names: LONG_NAMES, finished: true }, [5, 10]],
  ]) {
    test(`classement façon presse, ${name}, ${size} : colonnes alignées, sans défilement`, async () => {
      const page = await newPhone({ viewport });
      await openSavedPlateau(page, options);
      await tab(page, "classement");
      await page.waitForSelector(".standings");
      await assertFits(page);
      await assertColumns(page);
      assert.deepEqual(await page.locator("table tbody").evaluateAll((all) => all.map((body) => body.rows.length)), rows);
      const headings = await rowsOf(page, "thead tr");
      assert.deepEqual(headings, ["Rang Équipe Pts J G N P E+ E− Diff Forme", "Rang Équipe Moy. Pts J G N P E+ E− Diff"]);
      // Le numéro d'équipe reste lisible, même quand le nom du club est coupé.
      const hidden = await page.locator(".standing-team").evaluateAll((all) => all.filter((team) => team.scrollWidth > team.clientWidth).length);
      assert.equal(hidden, 0);
      const cut = await cutNames(page);
      assert.ok(!cut.includes("Noisy-le-Grand"), "« Noisy-le-Grand 2 » en entier");
      // Forme : une pastille par match joué, dite aussi en toutes lettres.
      for (const row of await page.locator("[data-scope=firsts] tbody tr").all()) {
        const played = Number(await row.locator("td").nth(2).innerText());
        assert.equal(await row.locator(".dot").count(), played);
        if (played > 0) assert.equal((await row.locator(".form").getAttribute("aria-label")).split(", ").length, played);
      }
      await shot(page, `classement-${name}-${size}`, true);
      await page.context().close();
    });
  }
}

// --- Durée estimée ---

const { rules: OLD_RULES } = JSON.parse(readFileSync(new URL("../rules/regles-avant-duree.json", import.meta.url)));
const ESTIMATE = "Durée estimée : environ 1 h 17 à 1 h 31 (8 rotations de 7 min, 3 à 5 min de battement entre deux)";
const progressOf = (page) => textOf(page, ".progress .hint");
const VALIDATED = { a: 0, b: 0, done: true, by: "Paul", at: 1, uid: "u-paul", doneBy: "Paul" };

for (const viewport of SIZES) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`durée estimée : choisie par l'organisateur, vue par tous, ${size}`, async () => {
    const firebase = createFakeFirebase(browser);
    const [{ page }, paul] = [await firebase.phone("camille", { viewport }), await firebase.phone("paul", { viewport })];
    await fillSetup(page);
    assert.equal(await page.inputValue("#half-minutes"), "", "rien de choisi au départ");
    assert.equal(await page.locator("#duration").isVisible(), false);
    await page.selectOption("#half-minutes", "7");
    assert.equal(await page.innerText("#duration"), ESTIMATE);
    // Suit les terrains et les rencontres supprimées.
    await page.click("#terrains-1");
    assert.match(await page.innerText("#duration"), /environ 2 h 17 à 2 h 43 \(14 rotations/);
    await page.click("#terrains-2");
    await page.click("#adjust-summary");
    await page.click("#mode-c0t1-c1t1-off");
    assert.notEqual(await page.innerText("#duration"), ESTIMATE);
    await page.click("#reset");
    assert.equal(await page.innerText("#duration"), ESTIMATE);
    await assertFits(page);
    await page.evaluate(() => document.querySelector("#terrains-1").scrollIntoView({ block: "start" }));
    await shot(page, `duree-mise-en-place-${size}`);

    await launchPlateau(page, "Camille");
    const id = idOf(page);
    assert.equal(firebase.get(`plateaux/${id}/config/halfMinutes`), 7);
    assert.equal(await page.locator(".toast").count(), 0);
    assert.equal(await progressOf(page), "0 mi-temps validée sur 14 Durée estimée : 1 h 17 à 1 h 31");
    await assertFits(page);
    await shot(page, `duree-matchs-debut-${size}`);
    await join(paul.page, id, "Paul");
    assert.equal(await progressOf(paul.page), "0 mi-temps validée sur 14 Durée estimée : 1 h 17 à 1 h 31");
    assert.equal(await paul.page.locator("#edit-duration").count(), 0, "seul l'organisateur la change");

    // Trois rotations terminées sur huit.
    const played = await page
      .locator(".series:first-child .rotation:nth-child(-n + 3) .match-link")
      .evaluateAll((all) => all.map((link) => link.id.replace(/^match-|-h1$/g, "")));
    for (const match of played) firebase.write(`plateaux/${id}/scores/${match}/h1`, VALIDATED);
    for (const phone of [page, paul.page]) {
      await until(() => progressOf(phone), "6 mi-temps validées sur 14 Durée estimée : 1 h 17 à 1 h 31 reste environ 50 min à 1 h");
    }
    await assertFits(page);
    for (const [phone, name] of [[page, "reste"], [paul.page, "educateur"]]) {
      await phone.evaluate(() => window.scrollTo(0, 0));
      await shot(phone, `duree-matchs-${name}-${size}`);
    }

    // Changée depuis Matchs : les scores restent, l'autre téléphone suit.
    await pause(page);
    await page.click("#edit-duration");
    assert.equal(await page.inputValue("#dialog-minutes"), "7");
    await page.selectOption("#dialog-minutes", "10");
    await shot(page, `duree-modifier-${size}`);
    await answer(page, "confirm");
    await until(() => progressOf(paul.page), "6 mi-temps validées sur 14 Durée estimée : 1 h 41 à 1 h 55 reste environ 1 h 05 à 1 h 15");
    assert.equal(Object.keys(firebase.get(`plateaux/${id}/scores`)).length, 6);

    // Retirée : plus d'estimation, et le champ disparaît de la base.
    await pause(page);
    await page.click("#edit-duration");
    await page.selectOption("#dialog-minutes", "");
    await answer(page, "confirm");
    await until(() => progressOf(paul.page), "6 mi-temps validées sur 14");
    assert.equal(firebase.get(`plateaux/${id}/config/halfMinutes`), null);
    await until(() => page.innerText("#edit-duration"), "Estimer la durée");
    await assertFits(page);
    assert.deepEqual(firebase.errors, []);
  });
}

test("durée estimée : la dernière choisie est proposée au plateau suivant", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await fillSetup(page);
  await page.selectOption("#half-minutes", "7");
  await launchPlateau(page, "Camille");
  assert.match(await progressOf(page), /Durée estimée : 1 h 17 à 1 h 31$/);
  await goHome(page);
  await fillSetup(page);
  assert.equal(await page.inputValue("#half-minutes"), "7");
  assert.equal(await page.innerText("#duration"), ESTIMATE);
});

test("règles Firebase pas encore recollées : le plateau s'enregistre, la durée reste sur le téléphone de l'organisateur", async () => {
  const firebase = createFakeFirebase(browser, { rules: OLD_RULES });
  const [{ page }, paul] = [await firebase.phone("camille", { viewport: SIZES[1] }), await firebase.phone("paul")];
  const warning = /^Plateau enregistré, mais la durée n’a pas pu être partagée : les règles Firebase sont à mettre à jour/;
  // Sans durée : rien ne change, aucun message.
  await createPlateau(page);
  assert.equal(await page.locator(".toast").count(), 0);
  assert.ok(firebase.get(`plateaux/${idOf(page)}`));

  await goHome(page);
  await fillSetup(page);
  await page.selectOption("#half-minutes", "7");
  await page.click("[type=submit]");
  await page.waitForSelector(".matches");
  const id = idOf(page);
  assert.match(await textOf(page, ".toast p"), warning);
  await shot(page, "duree-regles-anciennes-360x600");
  assert.deepEqual(Object.keys(firebase.get(`plateaux/${id}/config`)).sort(), ["clubs", "fixtures", "sameClub", "terrains"]);
  assert.equal(await progressOf(page), "0 mi-temps validée sur 14 Durée estimée : 1 h 17 à 1 h 31 sur ce téléphone seulement");
  await page.click(".toast button");
  await assertFits(page);
  await shot(page, "duree-non-partagee-360x600");
  await join(paul.page, id, "Paul");
  assert.equal(await progressOf(paul.page), "0 mi-temps validée sur 14");

  // Un autre changement de la mise en place passe aussi, et l'estimation le suit.
  await page.goto(`${app.url}#/p/${id}/setup`);
  await page.waitForSelector("#setup");
  await pause(page);
  assert.equal(await page.inputValue("#half-minutes"), "7");
  await page.click("#terrains-1");
  await page.click("[type=submit]");
  await page.waitForSelector(".matches");
  assert.equal(firebase.get(`plateaux/${id}/config/terrains`), 1);
  assert.match(await textOf(page, ".toast p"), warning);
  assert.match(await progressOf(page), /2 h 17 à 2 h 43 sur ce téléphone seulement$/);

  // Règles recollées : la durée se partage au prochain enregistrement.
  firebase.rules = undefined;
  await pause(page);
  await page.click("#edit-duration");
  await answer(page, "confirm");
  await until(() => firebase.get(`plateaux/${id}/config/halfMinutes`), 7);
  for (const phone of [page, paul.page]) {
    await until(() => progressOf(phone), "0 mi-temps validée sur 14 Durée estimée : 2 h 17 à 2 h 43");
  }
  assert.deepEqual(firebase.errors, []);
});

// --- Couleurs et nom de l'appli ---

test("palette : couleurs nommées ; celle d'un plateau d'avant reste proposée et choisie", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await page.goto(app.url);
  await page.waitForSelector(".hero");
  const owner = await page.evaluate(() => localStorage.getItem("uid-local"));
  await openSavedPlateau(page, { teams: [2, 2, 1], owner }); // couleurs de l'ancienne palette
  await page.goto(`${app.url}#/p/p1/setup`);
  await page.waitForSelector("#setup");
  await pause(page);
  const former = page.locator("#color-1-10");
  const state = await former.evaluate((swatch) => ["data-value", "aria-pressed", "aria-label"].map((name) => swatch.getAttribute(name)));
  assert.deepEqual(state, ["#b91c1c", "true", "Couleur d’origine"]);
  assert.equal(await page.locator("#club-1 .swatch[aria-pressed=true]").count(), 1);
  await page.click("#color-1-5");
  assert.equal(await former.getAttribute("aria-pressed"), "false", "toujours là si on hésite");
  await page.click("#color-1-10");
  assert.equal(await former.getAttribute("aria-pressed"), "true");
  await assertFits(page);

  await page.goto(`${app.url}#/nouveau`);
  await page.waitForSelector("text=Nouveau plateau");
  const labels = await page.locator("#club-1 .swatch").evaluateAll((all) => all.map((swatch) => swatch.getAttribute("aria-label")));
  assert.deepEqual(labels, [
    "Rouge", "Orange", "Jaune, déjà prise par un autre club", "Violet", "Rose", "Turquoise", "Vert pomme", "Bordeaux", "Marron", "Noir",
  ]);
  await pause(page);
  await page.click("#teams-1-2");
  for (const viewport of SIZES) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => document.querySelector("#club-1").scrollIntoView({ block: "start" }));
    await shot(page, `couleurs-${viewport.width}x${viewport.height}`);
  }
});

test("nom de l'appli : « Plateau EDR »", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await page.goto(app.url);
  await page.waitForSelector(".hero");
  assert.equal(await page.title(), "Plateau EDR – RC Noisy-le-Grand");
  assert.match(await textOf(page, ".brand"), /Plateau EDR ?RC Noisy-le-Grand$/i);
  assert.match(await textOf(page, ".hero h1"), /^Plateau EDR$/i);
  const manifest = await page.evaluate(async () => (await fetch("manifest.webmanifest")).json());
  assert.deepEqual([manifest.name, manifest.short_name], ["Plateau EDR – RC Noisy-le-Grand", "Plateau EDR"]);
});

// --- Nouveau style : ce que l'œil ne vérifie pas ---

test("résultats : chaque match se dit en une phrase, sans total avant la fin", async () => {
  const page = await newPhone({ viewport: SIZES[0] });
  await openSavedPlateau(page, { teams: [2, 2, 1] });
  assert.equal(await page.locator(".sheets").getAttribute("role"), "list");
  const spoken = await page.locator(".sheet > .visually-hidden").allTextContents();
  assert.equal(spoken.length, 8);
  const total = await page.locator(".sheet").first().locator(".total").innerText();
  const [a, b] = total.split(" – ");
  const tries = (count) => `${count} essais?`;
  assert.match(spoken[0], new RegExp(`^Match 1, terminé : Noisy-le-Grand 1, ${tries(a)} ; Neuilly 1, ${tries(b)}\\. 1re mi-temps : \\d à \\d\\. 2e mi-temps : \\d à \\d\\.$`));
  const live = spoken.filter((text) => text.includes(", en cours : "));
  assert.equal(live.length, 1);
  assert.match(live[0], / contre .*2e mi-temps : \d à \d, en cours\.$/);
  assert.doesNotMatch(live[0], /essai/);
  assert.match(spoken.at(-1), /^Match 8, à jouer : .* contre .* mi-temps : à jouer\.$/);
  // La version visuelle n'est pas lue une seconde fois ; la note sur le classement, si.
  assert.equal(await page.locator(".sheet > :is(.sheet-number, .sheet-line, .sheet-halves):not([aria-hidden=true])").count(), 0);
  assert.equal(await page.locator(".sheet-notes[aria-hidden]").count(), 0);
  await page.context().close();
});

test("confirmation : focus sur « Annuler », Échap ferme sans rien effacer, première demi-seconde ignorée", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await createPlateau(page);
  await goHome(page);
  await page.click(".plateau-remove");
  assert.equal(await page.evaluate(() => document.activeElement.value), "cancel");
  await page.locator("#dialog [value=confirm]").evaluate((button) => button.click()); // aussitôt : ignoré
  assert.equal(await page.locator("#dialog[open]").count(), 1);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#dialog[open]").count(), 0);
  await pause(page);
  assert.equal(await page.locator(".plateau-link").count(), 1);
  await page.context().close();
});

// Encoche et barre d'accueil de l'iPhone, simulées par Chromium.
for (const [name, viewport, insets] of [
  ["debout", { width: 390, height: 844 }, { top: 47, bottom: 34, left: 0, right: 0 }],
  ["couché", { width: 844, height: 390 }, { top: 0, bottom: 21, left: 47, right: 47 }],
]) {
  test(`zones sûres de l'iPhone, ${name} : rien à toucher sous l'encoche ni sous la barre d'accueil`, async () => {
    const page = await newPhone({ viewport });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
    // fixed : seulement ce qui reste collé en bas ; le reste défile.
    const assertSafe = async (label, fixed) => {
      const outside = await page.evaluate(({ fixed, insets }) => {
        const inBar = (control) => control.closest(fixed);
        return [...document.querySelectorAll("button, a, summary, input, select")]
          .filter((control) => control.offsetParent && getComputedStyle(control).visibility === "visible")
          .filter((control) => {
            const box = control.getBoundingClientRect();
            // Une bande va d'un bord à l'autre : c'est son texte visible qui compte.
            const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT);
            const texts = [];
            while (walker.nextNode()) {
              const range = document.createRange();
              range.selectNodeContents(walker.currentNode);
              if (walker.currentNode.data.trim() && !walker.currentNode.parentElement.closest(".visually-hidden")) texts.push(range.getBoundingClientRect());
            }
            const parts = texts.length && !control.matches("select") ? texts : [box];
            const left = Math.min(...parts.map((part) => part.left));
            const right = Math.max(...parts.map((part) => part.right));
            return left < insets.left - 0.5 || right > innerWidth - insets.right + 0.5 || (inBar(control) && box.bottom > innerHeight - insets.bottom + 0.5);
          })
          .map((control) => control.id || control.className || control.textContent.trim());
      }, { fixed, insets });
      assert.deepEqual(outside, [], label);
    };
    await fillSetup(page);
    await assertSafe("mise en place", ".actionbar");
    await launchPlateau(page, "Camille");
    await assertSafe("matchs", "#tabs");
    await openHalf(page, "c0t1-c1t1-h1");
    await page.click("#step-a1");
    await assertSafe("saisie", ".actionbar");
    await page.click("#validate");
    await pause(page);
    await assertSafe("mi-temps validée", ".actionbar");
    const correct = page.locator("#correct");
    assert.equal(await correct.innerText(), "Corriger");
    assert.ok(await correct.isEnabled());
    const box = await correct.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= viewport.height - insets.bottom, "« Corriger » visible sans défiler");
    await correct.click();
    await page.waitForSelector("#save-correction");
    await assertSafe("correction", ".actionbar");
    await pause(page);
    await page.click("#back");
    await page.waitForSelector(".matches");
    for (const screen of ["classement", "resultats"]) {
      await tab(page, screen);
      await assertSafe(screen, "#tabs");
    }
    await goHome(page);
    await assertSafe("accueil", "#tabs");
    await page.click(".plateau-remove");
    await assertSafe("confirmation", "#dialog");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    await page.context().close();
  });
}

test("mi-temps validée : « Corriger » pour qui peut corriger, sinon désactivé avec la raison", async () => {
  const firebase = createFakeFirebase(browser);
  const [camille, paul, nina] = await Promise.all(["camille", "paul", "nina"].map((name) => firebase.phone(name, { viewport: SIZES[1] })));
  await createPlateau(camille.page);
  const id = idOf(camille.page);
  await join(paul.page, id, "Paul");
  await join(nina.page, id, "Nina");
  await openHalf(paul.page, "c0t1-c1t1-h1");
  await paul.page.click("#step-a1");
  await paul.page.click("#validate");
  await until(() => firebase.get(`plateaux/${id}/scores/c0t1-c1t1/h1/done`), true);
  for (const [{ page }, enabled] of [[paul, true], [camille, true], [nina, false]]) {
    if (page !== paul.page) await openHalf(page, "c0t1-c1t1-h1");
    await page.waitForSelector("#correct");
    assert.equal(await page.locator("#correct").isEnabled(), enabled);
    const box = await page.locator("#correct").boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= SIZES[1].height, "visible sans défiler");
    assert.equal(await page.locator(".step:visible").count(), 0);
  }
  assert.match(await nina.page.innerText(".actionbar"), /Paul/);
  assert.deepEqual(firebase.errors, []);
});

// --- Corriger une mi-temps validée : un brouillon, puis une nouvelle validation ---

const CORRECTED = "c0t1-c1t1"; // première rotation
const CARD = `#match-${CORRECTED}-h1`;
const CURRENT = ".rotation.is-current .match";
const ABANDONED = "text=Le score a été modifié sur un autre téléphone, votre correction a été abandonnée.";
const halfOf = (firebase, id) => firebase.get(`plateaux/${id}/scores/${CORRECTED}/h1`);
const scoreOf = (firebase, id) => {
  const { a, b, done } = halfOf(firebase, id);
  return `${a}-${b}${done ? "V" : ""}`;
};
const shownScore = async (page) => (await page.locator(".score").allInnerTexts()).join("-");
const currentIds = (page) => page.locator(CURRENT).evaluateAll((all) => all.map((match) => match.id));
const cardScore = async (page) => (await page.locator(`${CARD} .team-score`).allInnerTexts()).join("-");
const queued = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("saisie:")).length);

// Camille organise ; Paul valide 2-1 la première rotation, la deuxième est à jouer.
async function validatedByPaul(options) {
  const firebase = createFakeFirebase(browser);
  const [camille, paul] = [await firebase.phone("camille", options), await firebase.phone("paul", options)];
  await createPlateau(camille.page);
  const id = idOf(camille.page);
  // Le plateau reprend l'ordre de départ : ces tests ne dépendent pas de l'ordre proposé (js/orders.js).
  const { clubs, fixtures } = firebase.get(`plateaux/${id}/config`);
  firebase.write(`plateaux/${id}/config/fixtures`, sortByRank(fixtures, buildTeams(clubs)));
  await camille.page.waitForSelector(`.rotation.is-current ${CARD}`);
  await join(paul.page, id, "Paul");
  const first = (await currentIds(paul.page)).map((match) => match.replace("match-", ""));
  assert.ok(first.includes(`${CORRECTED}-h1`));
  for (const match of first) await enterScore(paul.page, match, 2, 1);
  for (const { page } of [camille, paul]) {
    await until(() => page.locator(".match[data-state=done]").count(), first.length, "première rotation validée");
  }
  // Le classement ne compte qu'une rencontre dont les deux mi-temps sont validées.
  firebase.write(`plateaux/${id}/scores/${CORRECTED}/h2`, { a: 0, b: 0, done: true, by: "Paul", at: 1, uid: "u-paul", doneBy: "Paul" });
  const current = await currentIds(camille.page);
  assert.ok(current.length > 0 && !current.includes(CARD.slice(1)));
  const assertCurrent = async (page) => {
    assert.deepEqual(await currentIds(page), current, "À jouer maintenant");
    assert.equal(await page.locator(CARD).getAttribute("data-state"), "done");
  };
  return { firebase, id, camille, paul, assertCurrent };
}

// Ouvre la correction du score 2-1 et ajoute des essais à la seconde équipe : 2-3.
async function draft(page, tries = 2) {
  await openHalf(page, `${CORRECTED}-h1`);
  await page.click("#correct");
  for (let count = 0; count < tries; count += 1) await page.click("#step-b1");
  assert.equal(await shownScore(page), `2-${1 + tries}`);
}

for (const viewport of SIZES) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`corriger : invisible pour les autres jusqu'à « Valider la correction », et jamais « En cours », ${size}`, async () => {
    const { firebase, id, camille, paul, assertCurrent } = await validatedByPaul({ viewport });
    const { page } = paul;
    const validated = halfOf(firebase, id);
    // Tout ce que Camille voit passer, et tout ce que le serveur enregistre.
    await camille.page.evaluate((card) => {
      const read = () => [document.querySelector(card).dataset.state, ...[...document.querySelectorAll(`${card} .team-score`)].map((score) => score.textContent)].join(" ");
      window.seen = [read()];
      window.observer = new MutationObserver(() => window.seen.at(-1) !== read() && window.seen.push(read()));
      window.observer.observe(document.querySelector("#screen"), { subtree: true, childList: true, attributes: true, characterData: true });
    }, CARD);
    const writes = [];
    const { write } = firebase;
    firebase.write = (path, value) => {
      writes.push(path);
      write(path, value);
    };

    await openHalf(page, `${CORRECTED}-h1`);
    await shot(page, `validee-${size}`);
    // Un + touché aussitôt après « Corriger » compte.
    await page.evaluate(() => {
      document.querySelector("#correct").click();
      document.querySelector("#step-b1").click();
    });
    assert.equal(await shownScore(page), "2-2");
    await page.click("#step-b1");
    assert.equal(await shownScore(page), "2-3");
    assert.equal(await page.innerText(".scoring-head .hint"), "Correction non enregistrée");
    assert.equal(await textOf(page, ".author"), "Score validé : 2 – 1");
    await pause(page);
    await shot(page, `correction-${size}`);
    assert.deepEqual(writes, []);
    assert.deepEqual(halfOf(firebase, id), validated);
    assert.equal(await queued(page), 0);
    await assertCurrent(camille.page);

    // Annuler : retour au score validé, rien n'a été écrit.
    await page.click("#cancel-correction");
    await page.waitForSelector("#correct");
    assert.equal(await shownScore(page), "2-1");
    await pause(page);
    assert.deepEqual(writes, []);

    // Un score inchangé se referme sans écriture.
    await page.click("#correct");
    await page.click("#step-a1");
    await page.click("#step-a-1");
    await pause(page);
    await page.click("#save-correction");
    await page.waitForSelector("#correct");
    await pause(page);
    assert.deepEqual(writes, []);

    // Valider : une seule écriture.
    await page.click("#correct");
    await page.click("#step-b1");
    await page.click("#step-b1");
    await pause(page);
    await page.click("#save-correction");
    await page.waitForSelector("#correct");
    assert.equal(await shownScore(page), "2-3");
    await until(() => scoreOf(firebase, id), "2-3V");
    await until(() => cardScore(camille.page), "2-3");
    assert.equal(writes.length, 1);
    assert.deepEqual(await camille.page.evaluate(() => (observer.disconnect(), seen)), ["done 2 1", "done 2 3"]);
    await page.click("#back >> nth=0");
    await page.waitForSelector(".matches");
    for (const phone of [camille, paul]) {
      await assertCurrent(phone.page);
      await tab(phone.page, "classement");
      await phone.page.waitForSelector(".standings");
      assert.equal((await rowsOf(phone.page, "[data-scope=firsts] tbody tr"))[0], "1 Neuilly 1 3 1 1 0 0 3 2 +1");
    }
    assert.deepEqual(firebase.errors, []);
  });

  test(`quitter une correction non enregistrée : l'appli demande de valider ou d'annuler, ${size}`, async () => {
    const { firebase, id, camille, paul, assertCurrent } = await validatedByPaul({ viewport });
    const { page } = paul;
    const url = () => page.evaluate(() => location.hash);
    const exits = {
      "flèche de retour": () => page.click("#back"),
      "bouton Retour du téléphone": () => page.evaluate(() => history.back()),
      "blason de l'en-tête": () => page.click(".brand"),
      "adresse changée": (hash = `#/p/${id}/classement`) => page.evaluate((hash) => (location.hash = hash), hash),
    };
    const open = async () => {
      if (!(await url()).endsWith("/matchs")) await page.goto(`${app.url}#/p/${id}/matchs`);
      await page.waitForSelector(".matches");
      await draft(page);
      await pause(page);
    };
    for (const [name, leave] of Object.entries(exits)) {
      await open();
      const scoring = await url();
      await leave();
      await page.waitForSelector("#dialog[open]");
      assert.match(await textOf(page, "#dialog"), /Correction non enregistrée .*Score validé : 2 – 1\. Votre correction : 2 – 3\./, name);
      await assertFits(page);
      await page.click("#dialog [value=discard]", { delay: 0 }); // première demi-seconde ignorée
      assert.ok(await page.locator("#dialog").evaluate((dialog) => dialog.open), name);
      if (name === "flèche de retour") {
        await pause(page);
        await shot(page, `quitter-${size}`);
      }
      // Rester : la correction et l'adresse sont toujours là.
      await answer(page, "stay");
      await until(url, scoring, name);
      assert.equal(await shownScore(page), "2-3", name);
      await pause(page);
      // Annuler : on part, rien n'a été écrit.
      await leave();
      await answer(page, "discard");
      await page.waitForSelector(".scoring", { state: "detached" });
      assert.equal(scoreOf(firebase, id), "2-1V", name);
      if (name === "blason de l'en-tête") await page.waitForSelector(".hero");
      else await page.waitForSelector(name === "adresse changée" ? ".standings" : ".matches");
    }
    // Échap vaut « Continuer ».
    await open();
    await page.click("#back");
    await page.waitForSelector("#dialog[open]");
    await page.keyboard.press("Escape");
    assert.equal(await shownScore(page), "2-3");
    await pause(page);
    await page.click("#cancel-correction");
    // Un score inchangé laisse partir sans question.
    await pause(page);
    await page.click("#correct");
    await page.click("#back");
    await page.waitForSelector(".matches");
    assert.equal(await page.locator("#dialog[open]").count(), 0);
    // Valider en partant, par chaque sortie : une nouvelle validation à chaque fois.
    let tries = 1;
    for (const [name, leave] of Object.entries(exits)) {
      if (!(await url()).endsWith("/matchs")) await page.goto(`${app.url}#/p/${id}/matchs`);
      await openHalf(page, `${CORRECTED}-h1`);
      await page.click("#correct");
      await page.click("#step-b1");
      tries += 1;
      await leave();
      await answer(page, "save");
      await page.waitForSelector(".scoring", { state: "detached" });
      await until(() => scoreOf(firebase, id), `2-${tries}V`, name);
    }
    await until(() => cardScore(camille.page), `2-${tries}`);
    await assertCurrent(camille.page);
    assert.deepEqual(firebase.errors, []);
  });

  test(`annuler la validation : confirmée d'une phrase, puis la mi-temps se saisit de nouveau, ${size}`, async () => {
    const { firebase, id, camille, paul } = await validatedByPaul({ viewport });
    const { page } = paul;
    await openHalf(page, `${CORRECTED}-h1`);
    assert.equal(await page.locator("#cancel-validation").count(), 0); // seulement pendant une correction
    await page.click("#correct");
    await page.click("#step-b1");
    await page.click("#cancel-validation");
    assert.ok(
      (await textOf(page, "#dialog")).includes("La mi-temps repassera « en cours » et ne comptera plus au classement tant qu’elle n’est pas validée de nouveau."),
    );
    await assertFits(page);
    await pause(page);
    await shot(page, `annuler-validation-${size}`);
    await answer(page, "stay");
    assert.equal(await shownScore(page), "2-2"); // la correction continue
    assert.equal(scoreOf(firebase, id), "2-1V");
    await pause(page);
    await page.click("#cancel-validation");
    await answer(page, "reopen");
    await page.waitForSelector("#validate");
    await until(() => scoreOf(firebase, id), "2-1");
    await until(() => camille.page.locator(CARD).getAttribute("data-state"), "live");
    assert.equal((await currentIds(camille.page))[0], CARD.slice(1));
    // Validée de nouveau : pas de correction restée ouverte.
    await pause(page);
    await page.click("#validate");
    await page.waitForSelector("#correct");
    await until(() => scoreOf(firebase, id), "2-1V");
    assert.deepEqual(firebase.errors, []);
  });
}

test("correction par l'organisateur : une nouvelle validation à son nom, que Paul ne corrige plus", async () => {
  const { firebase, id, camille, paul } = await validatedByPaul();
  const { page } = camille;
  await draft(page);
  await pause(page);
  await page.click("#save-correction");
  await page.waitForSelector("#correct");
  assert.match(await textOf(page, ".author"), /^Saisi par Camille à .+ · Validée par Camille$/);
  // Une touche doublée sur « Valider la correction » n'en ouvre pas une autre.
  await page.evaluate(() => document.querySelector("#correct").click());
  assert.equal(await page.locator("#save-correction").count(), 0);
  await until(() => scoreOf(firebase, id), "2-3V");
  await openHalf(paul.page, `${CORRECTED}-h1`);
  assert.ok(await paul.page.locator("#correct").isDisabled());
  // Le menu de l'en-tête pose aussi la question.
  await pause(page);
  await page.click("#correct");
  await page.click("#step-a1");
  const leaveByMenu = async (choice) => {
    await page.click(".menu summary");
    await page.click(`.menu a[href$="/setup"]`);
    await page.waitForSelector("#dialog[open]");
    await answer(page, choice);
  };
  await leaveByMenu("stay");
  assert.equal(await shownScore(page), "3-3");
  for (const [choice, saved] of [["discard", "2-3V"], ["save", "3-3V"]]) {
    await leaveByMenu(choice);
    await page.waitForSelector("#setup");
    await until(() => scoreOf(firebase, id), saved, choice);
    await page.goto(`${app.url}#/p/${id}/matchs`);
    await openHalf(page, `${CORRECTED}-h1`);
    await page.click("#correct");
    await page.click("#step-a1");
  }
  // Recharger la page pendant une correction l'abandonne.
  await page.reload();
  await page.waitForSelector("#correct");
  assert.equal(await shownScore(page), "3-3");
  assert.deepEqual(firebase.errors, []);
});

for (const viewport of [...SIZES, { width: 844, height: 390 }]) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`question refermée d'une touche doublée : la correction reste telle quelle, rien n'est écrit, ${size}`, async () => {
    const { firebase, id, paul } = await validatedByPaul({ viewport, hasTouch: true });
    const { page } = paul;
    const validated = halfOf(firebase, id);
    await draft(page);
    for (const opener of ["#back", "#cancel-validation"]) {
      for (const gap of [0, 60, 120, 250, 400]) {
        for (const place of [0.1, 0.5, 0.9]) {
          await pause(page);
          await page.click(opener);
          await pause(page);
          const box = await page.locator("#dialog [value=stay]").boundingBox();
          const [x, y] = [box.x + box.width * place, box.y + box.height / 2];
          await page.touchscreen.tap(x, y);
          if (gap) await page.waitForTimeout(gap);
          await page.touchscreen.tap(x, y);
          const label = `${opener}, ${gap} ms, ${place}`;
          await page.waitForTimeout(50);
          assert.equal(await page.locator("#dialog[open]").count(), 0, label);
          assert.equal(await page.locator("#save-correction").count(), 1, label);
          assert.equal(await shownScore(page), "2-3", label);
        }
      }
    }
    assert.deepEqual(halfOf(firebase, id), validated);
    assert.equal(await queued(page), 0);
    // Une touche doublée sur « Annuler la validation » n'ajoute pas d'essai à la mi-temps rouverte.
    await pause(page);
    await page.click("#cancel-validation");
    await pause(page);
    const box = await page.locator("#dialog [value=reopen]").boundingBox();
    for (const place of [0.9, 0.9]) await page.touchscreen.tap(box.x + box.width * place, box.y + box.height / 2);
    await page.waitForSelector("#validate");
    await pause(page);
    assert.equal(scoreOf(firebase, id), "2-1");
    assert.deepEqual(firebase.errors, []);
  });
}

test("mi-temps retirée pendant une question sur la correction : la question se referme et le message le dit", async () => {
  const { firebase, id, paul } = await validatedByPaul();
  const { page } = paul;
  const path = `plateaux/${id}/config/fixtures`;
  const fixtures = firebase.get(path);
  for (const opener of ["#back", "#cancel-validation"]) {
    await draft(page);
    await page.click(opener);
    await page.waitForSelector("#dialog[open]");
    firebase.write(path, fixtures.map((fixture) => (fixture.id === CORRECTED ? { ...fixture, mode: "off" } : fixture)));
    await page.waitForSelector("text=L’organisateur a retiré cette mi-temps du plateau, votre correction a été abandonnée.");
    assert.equal(await page.locator("#dialog[open]").count(), 0);
    assert.equal(await page.innerText("h1"), "Mi-temps retirée");
    await page.click(".toast button");
    await pause(page);
    await page.click("#back");
    await page.waitForSelector(".matches");
    firebase.write(path, fixtures);
    await page.waitForSelector(CARD);
  }
  assert.equal(scoreOf(firebase, id), "2-1V");
  assert.deepEqual(firebase.errors, []);
});

test("après « Continuer », la flèche mène toujours à la liste des matchs, et Retour en sort sans boucle", async () => {
  const { firebase, id, paul } = await validatedByPaul();
  const { page } = paul;
  const url = () => page.evaluate(() => location.hash);
  const list = `#/p/${id}/matchs`;
  await page.goto(`${app.url}#/`);
  await page.waitForSelector(".hero");
  await pause(page);
  await page.click(".plateau-link");
  await page.waitForSelector(".matches");
  const leaves = {
    "adresse tapée": () => page.evaluate((id) => (location.hash = `#/p/${id}/classement`), id),
    "bouton Retour": () => page.evaluate(() => history.back()),
  };
  for (const names of [["adresse tapée"], ["bouton Retour"], ["adresse tapée", "bouton Retour", "adresse tapée"]]) {
    for (const reload of [false, true]) {
      const label = `${names}${reload ? ", page rechargée" : ""}`;
      await draft(page);
      const scoring = await url();
      for (const name of names) {
        await leaves[name]();
        await page.waitForSelector("#dialog[open]");
        await answer(page, "stay");
        await until(url, scoring, label);
        await pause(page);
        assert.equal(await shownScore(page), "2-3", label);
      }
      if (reload) await page.reload();
      await page.click("#back");
      if (!reload) await answer(page, "discard");
      await page.waitForSelector(".matches");
      assert.equal(await url(), list, label);
      await pause(page);
    }
  }
  await page.evaluate(() => history.back());
  await page.waitForSelector(".hero");
  // Ouverte par son lien, sans liste avant elle : la flèche y mène aussi, et n'en laisse qu'une.
  await page.goto(`${app.url}${list}/${CORRECTED}/h1`);
  await page.waitForSelector("#correct");
  await pause(page);
  await page.click("#back >> nth=0");
  await page.waitForSelector(".matches");
  await pause(page);
  await page.evaluate(() => history.back());
  await page.waitForSelector(".hero");
  assert.equal(scoreOf(firebase, id), "2-1V");
  assert.deepEqual(firebase.errors, []);
});

test("mi-temps modifiée ailleurs pendant une correction : elle est abandonnée, le message le dit, rien n'est écrasé", async () => {
  const { firebase, id, paul } = await validatedByPaul();
  const { page } = paul;
  const path = `plateaux/${id}/scores/${CORRECTED}/h1`;
  const validated = halfOf(firebase, id);
  const { doneBy, ...open } = validated;
  const closeToast = async () => {
    await page.click(".toast button");
    await page.waitForSelector(".toast", { state: "detached" });
  };
  // Un autre score ailleurs dans le plateau ne touche pas à la correction.
  await draft(page);
  firebase.write(`plateaux/${id}/scores/${CORRECTED}/h2/a`, 4);
  await until(() => page.evaluate((id) => JSON.parse(localStorage.getItem(`plateau:${id}`)).scores["c0t1-c1t1"].h2.a, id), 4);
  assert.equal(await shownScore(page), "2-3");
  // Corrigée par l'organisateur.
  firebase.write(path, { ...validated, a: 5, by: "Camille", doneBy: "Camille", uid: "u-camille", at: validated.at + 1 });
  await page.waitForSelector(ABANDONED);
  assert.equal(await shownScore(page), "5-1");
  assert.equal(await page.locator(".step:visible").count(), 0);
  await closeToast();
  // Validation annulée, pendant que l'appli demande s'il faut enregistrer.
  firebase.write(path, validated);
  await until(() => shownScore(page), "2-1");
  await pause(page);
  await page.click("#correct");
  await page.click("#step-b1");
  await page.click("#back");
  await page.waitForSelector("#dialog[open]");
  firebase.write(path, { ...open, done: false, uid: "u-camille" });
  await page.waitForSelector(ABANDONED);
  assert.equal(await page.locator("#dialog[open]").count(), 0);
  await page.waitForSelector("#validate");
  assert.equal(await shownScore(page), "2-1");
  assert.equal(scoreOf(firebase, id), "2-1");
  // Modifiée juste avant l'écriture : la transaction refuse.
  await closeToast();
  firebase.write(path, validated);
  await page.waitForSelector("#correct");
  await pause(page);
  await page.click("#correct");
  await page.click("#step-b1");
  await pause(page);
  firebase.beforeNextScore = () => firebase.write(path, { ...validated, a: 7, at: validated.at + 2 });
  await page.click("#save-correction");
  await page.waitForSelector("text=la mi-temps a été modifiée sur un autre téléphone entre-temps");
  assert.equal(scoreOf(firebase, id), "7-1V");
  await until(() => shownScore(page), "7-1");
  assert.deepEqual(firebase.errors, []);
});

test("correction hors ligne : enregistrée au retour du réseau, refusée si la mi-temps a changé entre-temps", async () => {
  const { firebase, id, camille, paul, assertCurrent } = await validatedByPaul();
  const { page } = paul;
  const path = `plateaux/${id}/scores/${CORRECTED}/h1`;
  const correctOffline = async (whileOffline) => {
    await openHalf(page, `${CORRECTED}-h1`);
    await setNetwork(page, false);
    await page.click("#correct");
    await page.click("#step-a1");
    await pause(page);
    await page.click("#save-correction");
    await page.waitForSelector("#correct");
    await page.click("#back >> nth=0");
    await page.waitForSelector(".matches");
    assert.equal(await queued(page), 1);
    await assertCurrent(page);
    whileOffline?.();
    await setNetwork(page, true);
    await until(() => queued(page), 0, "file vide");
  };
  await correctOffline();
  assert.equal(scoreOf(firebase, id), "3-1V");
  await until(() => cardScore(camille.page), "3-1");
  await assertCurrent(camille.page);

  // Validation annulée entre-temps.
  const validated = halfOf(firebase, id);
  const { doneBy, ...open } = validated;
  await correctOffline(() => firebase.write(path, { ...open, done: false, uid: "u-camille" }));
  await page.waitForSelector("text=la mi-temps a été modifiée sur un autre téléphone entre-temps");
  assert.equal(scoreOf(firebase, id), "3-1");
  await page.click(".toast button");

  // Revalidée par un autre.
  firebase.write(path, validated);
  await page.waitForSelector(`${CARD}[data-state=done]`);
  await correctOffline(() => firebase.write(path, { ...validated, uid: "u-nina", doneBy: "Nina" }));
  await page.waitForSelector("text=mi-temps validée par Nina");
  assert.deepEqual([scoreOf(firebase, id), halfOf(firebase, id).doneBy], ["3-1V", "Nina"]);
  assert.deepEqual(firebase.errors, []);
});

// --- Saisie : les touches ne bougent pas et ne perdent rien ---

const LANDSCAPE = { width: 844, height: 390 };
const keyBoxes = (page) =>
  page.locator(".step").evaluateAll((all) =>
    all.map((step) => {
      const { x, y, width, height } = step.getBoundingClientRect();
      return `${step.id} ${[x, y, width, height].map((value) => value.toFixed(1)).join(" ")}`;
    }),
  );

// Textes qui dépassent de leur élément ou sortent de l'écran.
const overflowing = (page, selector) =>
  page.locator(selector).evaluateAll((all) =>
    all
      .filter((element) => element.offsetParent && !element.closest(".visually-hidden"))
      .filter((element) => element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).display !== "inline")
      .map((element) => element.id || element.className || element.textContent),
  );

for (const viewport of [...SIZES, LANDSCAPE]) {
  const size = `${viewport.width}x${viewport.height}`;
  test(`saisie : rien de ce qui apparaît ou change ne déplace les touches + et −, ${size}`, async () => {
    const firebase = createFakeFirebase(browser);
    const [{ page }, paul] = [await firebase.phone("camille", { viewport }), await firebase.phone("paul", { viewport })];
    await createPlateau(page);
    const id = idOf(page);
    await join(paul.page, id, "Paul");
    const match = "c0t1-c1t1";
    await openHalf(page, `${match}-h1`);
    const before = await keyBoxes(page);
    assert.equal(before.length, 4);
    const assertStill = async (label) => assert.deepEqual(await keyBoxes(page), before, label);

    await page.click("#step-b1");
    await page.waitForSelector("text=Saisi par Camille");
    assert.equal(await page.innerText(".scoring-head .state"), "En cours");
    await page.waitForTimeout(250); // fin du rebond
    await assertStill("premier essai, « En cours », « Saisi par »");
    await until(() => firebase.get(`plateaux/${id}/scores/${match}/h1/b`), 1);

    // Un autre téléphone : prénom le plus long possible, score à deux chiffres.
    firebase.write(`plateaux/${id}/scores/${match}/h1`, { a: 12, b: 99, done: false, by: "W".repeat(20), at: 1, uid: "u-paul" });
    await until(async () => (await page.locator(".score").allInnerTexts()).join("-"), "12-99");
    await assertStill("saisie d'un autre téléphone");

    await setNetwork(page, false);
    await page.waitForSelector("#offline:visible");
    await assertStill("bandeau hors ligne");
    await setNetwork(page, true);
    await page.waitForSelector("#offline", { state: "hidden" });
    await assertStill("retour du réseau");
    for (const kind of ["error", "info"]) {
      await page.evaluate(async (kind) => (await import("/plateaux/js/app.js")).showToast(kind, "Un message assez long pour passer sur plusieurs lignes. ".repeat(4), { kind }), kind);
      await page.waitForSelector(`.toast[data-kind=${kind}]`, { state: "attached" });
      await assertStill(`message ${kind}`);
    }
    await page.locator(".toast button").first().click();
    await page.locator(".toast button").first().click();

    // Validée puis rouverte ailleurs : les touches disparaissent, puis reviennent à leur place.
    const half = firebase.get(`plateaux/${id}/scores/${match}/h1`);
    firebase.write(`plateaux/${id}/scores/${match}/h1`, { ...half, done: true, doneBy: "Paul" });
    await page.waitForSelector("#correct");
    assert.equal(await page.locator(".step:visible").count(), 0);
    firebase.write(`plateaux/${id}/scores/${match}/h1`, half);
    await page.waitForSelector("#validate");
    await assertStill("rouverte sur un autre téléphone");

    // Correction par l'organisateur : les touches reviennent exactement là où elles étaient.
    firebase.write(`plateaux/${id}/scores/${match}/h1`, { ...half, done: true, doneBy: "W".repeat(20) });
    for (const visit of ["première", "seconde"]) {
      await page.click("#correct");
      await page.waitForSelector("text=Correction non enregistrée");
      assert.equal(await textOf(page, ".author"), "Score validé : 12 – 99");
      assert.equal(await page.locator(".step:visible").count(), 4);
      await assertStill(`${visit} correction`);
      await assertFits(page);
      assert.deepEqual(await overflowing(page, ".scoring-head *, .actionbar *"), []);
      await page.click("#step-a-1");
      assert.equal(await page.locator(".score").first().innerText(), "11");
      await page.waitForTimeout(250); // fin du rebond
      await assertStill(`${visit} correction, un essai retiré`);
      assert.ok(await page.locator("#step-b1").isDisabled()); // 99 au plus
      await pause(page);
      await page.click("#cancel-correction");
      await page.waitForSelector("#correct");
      assert.equal(await page.locator(".step:visible").count(), 0);
      await pause(page);
    }
    // Validation annulée ailleurs pendant la correction : les touches de la saisie sont à la même place.
    await page.click("#correct");
    await page.click("#step-a-1");
    firebase.write(`plateaux/${id}/scores/${match}/h1`, half);
    await page.waitForSelector("#validate");
    await assertStill("validation annulée ailleurs pendant la correction");

    // Mi-temps retirée : plus aucune touche, donc rien à déplacer.
    const config = firebase.get(`plateaux/${id}/config`);
    firebase.write(`plateaux/${id}/config/fixtures`, config.fixtures.map((fixture) => (fixture.id === match ? { ...fixture, mode: "off" } : fixture)));
    await page.waitForSelector("text=Mi-temps retirée");
    assert.equal(await page.locator(".step").count(), 0);
    assert.deepEqual(firebase.errors, []);
  });

  test(`saisie : des touches rapprochées comptent toutes, du bas au bord gauche du +, ${size}`, async () => {
    const page = await newPhone({ viewport });
    await createPlateau(page);
    await openHalf(page, "c0t1-c1t1-h1");
    const [first, second] = [await page.locator("#step-a1").boundingBox(), await page.locator("#step-b1").boundingBox()];
    const tap = async (x, y, delay) => {
      for (let count = 0; count < 6; count += 1) {
        await page.touchscreen.tap(x, y);
        await page.waitForTimeout(delay);
      }
    };
    // Près du bas du + de la seconde équipe, dès le premier essai de la mi-temps.
    const low = second.y + second.height - 15;
    await tap(second.x + 60, low, 400);
    assert.equal(await page.locator(".score").nth(1).innerText(), "6", "bas du +");
    // Sans pause, à 6 px du bord gauche : le rebond du score ne prend pas la touche.
    await tap(first.x + 6, first.y + first.height / 2, 0);
    await until(() => page.locator(".score").first().innerText(), "6", "bord gauche du +");
    await page.context().close();
  });
}

test("un club noir se détache de l'en-tête marine", async () => {
  const page = await newPhone({ viewport: SIZES[0] });
  await createPlateau(page);
  await openHalf(page, "c0t1-c1t1-h1");
  const borders = await page.locator(".counter").evaluateAll((all) => all.map((counter) => [getComputedStyle(counter).borderTopWidth, getComputedStyle(counter).borderTopColor].join(" ")));
  assert.deepEqual(borders, Array(2).fill("3px rgb(255, 255, 255)"));
  await page.context().close();
});

test("finitions : pas de défilement une fois tout validé, noms et totaux entiers, notes séparées", async () => {
  for (const viewport of [...SIZES, { width: 380, height: 800 }, { width: 700, height: 1000 }, { width: 740, height: 900 }, { width: 768, height: 1024 }, { width: 800, height: 1000 }, LANDSCAPE]) {
    const size = `${viewport.width}x${viewport.height}`;
    const page = await newPhone({ viewport });
    await openSavedPlateau(page, { teams: [2, 2, 1], names: ["Neuilly", "Champs-sur-Marne"], finished: true });
    // Des scores à deux chiffres dans chaque mi-temps.
    await page.evaluate(() => {
      const plateau = JSON.parse(localStorage.getItem("plateau:p1"));
      for (const halves of Object.values(plateau.scores)) for (const half of Object.values(halves)) Object.assign(half, { a: 28, b: 24 });
      localStorage.setItem("plateau:p1", JSON.stringify(plateau));
    });
    await page.reload();
    await page.waitForSelector(".results");
    const totals = await page.locator(".total").evaluateAll((all) =>
      all.map((total) => {
        const range = document.createRange();
        range.selectNodeContents(total);
        return total.getBoundingClientRect().width - range.getBoundingClientRect().width;
      }),
    );
    assert.ok(Math.min(...totals) >= 6, `total trop large, ${size} : ${Math.min(...totals)}`);
    assert.match(await textOf(page, ".sheet:nth-child(7) .sheet-notes"), /une seule mi-temps ?, ?ne compte pas/);
    for (const screen of ["matchs", "classement", "resultats"]) {
      await page.goto(`${app.url}#/p/p1/${screen}`);
      await page.waitForSelector(`.${{ matchs: "matches", classement: "standings", resultats: "results" }[screen]}`);
      await page.evaluate(() => document.fonts.ready);
      await assertFits(page);
      assert.deepEqual(await cutNames(page), [], `${screen}, ${size}`);
    }
    // La forme ne touche pas la différence.
    await page.goto(`${app.url}#/p/p1/classement`);
    await page.waitForSelector(".form");
    const gaps = await page.locator("[data-scope=firsts] tbody tr").evaluateAll((rows) =>
      rows.map((row) => {
        const cell = row.querySelector(".form-cell");
        const range = document.createRange();
        range.selectNodeContents(cell.previousElementSibling);
        return cell.querySelector(".dot").getBoundingClientRect().left - range.getBoundingClientRect().right;
      }),
    );
    assert.ok(Math.min(...gaps) >= 9, `forme collée à la différence, ${size} : ${gaps}`);
    await page.context().close();
  }
});

// --- Match sec, et demi-match des plateaux mixtes ---

const HALF_WORDS = /mi-temps|série|ne compte pas|Ne comptent pas/;
const mainText = (page) => page.locator("#screen").evaluate((main) => main.textContent.replace(/\s+/g, " "));

for (const viewport of SIZES) {
  const size = `${viewport.width}x${viewport.height}`;

  test(`mise en place : aller-retour ou match sec, ${size}`, async () => {
    const page = await newPhone({ viewport });
    await fillSetup(page);
    const pressed = () => page.locator("#format-match-sec").getAttribute("aria-pressed");
    assert.equal(await pressed(), "false");
    await page.selectOption("#half-minutes", "10");
    await assertFits(page);
    await page.locator("#format-match-sec").scrollIntoViewIfNeeded();
    await shot(page, `format-aller-retour-${size}`);
    assert.equal(await page.locator("#preview .match:not(.match-free)").count(), 14);
    await page.click("#adjust-summary");
    await page.click("#mode-c0t2-c1t2-off");

    await page.click("#format-match-sec");
    assert.equal(await pressed(), "true");
    assert.equal(await page.locator("#preview .match:not(.match-free)").count(), 7, "la rencontre supprimée le reste");
    assert.doesNotMatch(await page.innerText("#preview"), HALF_WORDS);
    assert.match(await page.innerText("#duration"), /\(4 rotations de 10 min/);
    assert.match(await textOf(page, "label:has(#half-minutes)"), /^Durée d’un match/);
    assert.doesNotMatch(await page.innerText("#adjust"), /mixte|demi-match|Complet|mi-temps/);
    assert.deepEqual(await rowsOf(page, ".fixture:first-child .segmented button"), ["Jouée", "Supprimée"]);
    await assertFits(page);
    await page.locator("#format-match-sec").scrollIntoViewIfNeeded();
    await shot(page, `format-match-sec-${size}`);
    await shot(page, `format-match-sec-entier-${size}`, true);

    await page.click("#format-aller-retour");
    assert.equal(await page.locator("#preview .match-half").count(), 2, "la paire de demies revient");
    assert.equal(await page.getAttribute("#mode-c0t2-c1t2-off", "aria-pressed"), "true");
    assert.equal(await page.locator(".actionbar [role=status]").count(), 0);

    // Un « Complet » choisi à la main en aller-retour ne survit pas au match sec, et c'est dit.
    await page.click("#mode-c2t1-c0t2-full");
    await page.click("#format-match-sec");
    assert.match(await page.innerText(".actionbar"), /passée en « Complet »/);

    // Tout supprimer ne change pas de format ; les équipes ajoutées non plus.
    for (const { id } of await page.locator(".fixture [id$=-off]").evaluateAll((all) => all.map(({ id }) => ({ id })))) await page.click(`#${id}`);
    assert.equal(await pressed(), "true");
    assert.match(await page.innerText("#setup-error"), /Gardez au moins une rencontre/);
    assert.equal(await textOf(page, "#preview"), "Ordre des rencontres Aucun match à jouer.");
    await page.locator("#preview").scrollIntoViewIfNeeded();
    await shot(page, `match-sec-tout-supprime-${size}`);
    await page.click("#teams-2-2");
    assert.equal(await pressed(), "true");
    assert.equal(await page.locator(".fixture [id$=-full]").count(), 0);
    await page.click("#format-aller-retour");
    assert.equal(await pressed(), "false", "le choix du format répond même quand tout est supprimé");
    await page.click("#mode-c0t1-c1t1-full");

    // Tout réduit à une mi-temps à la main : match sec, et « Aller-retour » rend la proposition.
    await page.click("#reset");
    const last = await page.locator(".fixture").count();
    for (const { id } of await page.locator(".fixture [id$=-half]").evaluateAll((all) => all.map(({ id }) => ({ id })))) await page.click(`#${id}`);
    assert.equal(await pressed(), "true");
    assert.equal(await page.locator(".fixture [id$=-full]").count(), 0);
    await page.click("#format-aller-retour");
    assert.equal(await page.locator(".fixture [id$=-full][aria-pressed=true]").count(), last);
    assert.equal(await page.locator("#reset").count(), 0, "rien d'ajusté");

    // Une équipe par club : pas de classement général, donc pas de demi-match.
    for (const club of [0, 1, 2]) await page.click(`#teams-${club}-1`);
    await page.click("#mode-c0t1-c1t1-half");
    assert.doesNotMatch(await page.innerText("#adjust"), /demi-match/);
    await page.context().close();
  });

  test(`match sec, 2+2+1 : de la mise en place au récapitulatif, ${size}`, async () => {
    const page = await newPhone({ viewport, permissions: ["clipboard-read", "clipboard-write"] });
    await fillSetup(page);
    await page.click("#format-match-sec");
    await launchPlateau(page, "Camille");
    assert.equal(await page.locator(".match-link").count(), 8);
    assert.match(await mainText(page), /0 match validé sur 8/);
    await openHalf(page, "c0t1-c1t1-h1");
    assert.equal(await page.innerText(".scoring-head h1"), "Match");
    await page.click("#back >> nth=0");
    await page.waitForSelector(".matches");
    await enterScore(page, "c0t1-c1t1-h1", 2, 1);
    await openHalf(page, "c2t1-c0t2-h1");
    await page.click("#step-a1");
    await page.click("#back >> nth=0");
    await page.waitForSelector(".matches");
    await pause(page);
    assert.match(await mainText(page), /1 match validé sur 8/);
    assert.doesNotMatch(await mainText(page), HALF_WORDS);
    await assertFits(page);
    await shot(page, `matchs-match-sec-3-clubs-${size}`);
    await shot(page, `matchs-match-sec-3-clubs-entier-${size}`, true);

    await tab(page, "classement");
    await page.waitForSelector(".standings");
    assert.deepEqual((await rowsOf(page, "[data-scope=firsts] tbody tr")).slice(0, 2), ["1 Noisy-le-Grand 1 3 1 1 0 0 2 1 +1", "2 Neuilly 1 0 1 0 0 1 1 2 −1"]);
    assert.doesNotMatch(await mainText(page), HALF_WORDS);
    await tab(page, "resultats");
    await page.waitForSelector(".results");
    assert.doesNotMatch(await mainText(page), HALF_WORDS);
    assert.deepEqual(await page.locator(".sheet-halves").allInnerTexts(), ["1–0"], "seulement le match en cours");
    await pause(page);
    await page.click("#copy-recap");
    await page.waitForSelector("text=Récapitulatif copié");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, /Noisy-le-Grand 1 – Neuilly 1 : 2-1\n/);
    assert.doesNotMatch(copied, HALF_WORDS);
    await page.context().close();
  });

  test(`match sec : saisie, correction, questions, messages et liste sans « mi-temps », ${size}`, async () => {
    const firebase = createFakeFirebase(browser);
    const [camille, paul, nina] = await Promise.all(["camille", "paul", "nina"].map((name) => firebase.phone(name, { viewport })));
    const { page } = paul;
    await fillSetup(camille.page);
    await camille.page.click("#format-match-sec");
    await launchPlateau(camille.page, "Camille");
    const id = idOf(camille.page);
    await join(page, id, "Paul");
    await join(nina.page, id, "Nina");
    // Tout le texte de la page, question ouverte et messages compris.
    const assertWords = async (target, ...expected) => {
      const text = await target.evaluate(() => ["#screen", "#dialog", "#toasts"].map((part) => document.querySelector(part).textContent).join(" ").replace(/\s+/g, " "));
      assert.doesNotMatch(text, /mi-temps|Validée|la corriger/i);
      for (const words of expected) assert.ok(text.includes(words), `« ${words} » dans : ${text}`);
    };
    await openHalf(page, `${CORRECTED}-h1`);
    await page.click("#step-a1");
    await page.waitForSelector("text=Saisi par");
    await page.waitForTimeout(250);
    await assertWords(page, "Valider le match", "En cours");
    await shot(page, `match-sec-saisie-${size}`);
    await page.click("#validate");
    await page.waitForSelector("#correct");
    await assertWords(page, "Validé", "Validé par Paul");
    await until(() => scoreOf(firebase, id), "1-0V");
    await openHalf(nina.page, `${CORRECTED}-h1`);
    await assertWords(nina.page, "Validé par Paul. Seuls Paul et l’organisateur peuvent le corriger.");
    await pause(page);
    await page.click("#correct");
    await page.click("#step-b1");
    await pause(page);
    await assertWords(page, "Correction non enregistrée", "Score validé : 1 – 0");
    await shot(page, `match-sec-correction-${size}`);
    await page.click("#back");
    await pause(page);
    await assertWords(page, "Merci de valider ou d’annuler votre correction.");
    await shot(page, `match-sec-quitter-${size}`);
    await answer(page, "stay");
    await pause(page);
    await page.click("#cancel-validation");
    await assertWords(page, "Le match repassera « en cours » et ne comptera plus au classement tant qu’il n’est pas validé de nouveau.");
    // Modifié ailleurs pendant la question, puis juste avant l'écriture.
    const path = `plateaux/${id}/scores/${CORRECTED}/h1`;
    const half = halfOf(firebase, id);
    firebase.write(path, { ...half, a: 4 });
    await page.waitForSelector(ABANDONED);
    await assertWords(page);
    await page.click(".toast button");
    await pause(page);
    await page.click("#correct");
    await page.click("#step-b1");
    await pause(page);
    firebase.beforeNextScore = () => firebase.write(path, half);
    await page.click("#save-correction");
    await page.waitForSelector("text=le match a été modifié sur un autre téléphone entre-temps");
    await assertWords(page);
    await page.click(".toast button");
    await page.click("#back >> nth=0");
    await page.waitForSelector(".matches");
    await assertWords(page, "1 match validé sur 8", "Validé");
    // Retiré pendant une correction.
    await openHalf(page, `${CORRECTED}-h1`);
    await page.click("#correct");
    await page.click("#step-b1");
    const { fixtures } = firebase.get(`plateaux/${id}/config`);
    firebase.write(`plateaux/${id}/config/fixtures`, fixtures.map((fixture) => (fixture.id === CORRECTED ? { ...fixture, mode: "off" } : fixture)));
    await page.waitForSelector("text=Match retiré");
    await assertWords(page, "ce match ne se joue plus", "L’organisateur a retiré ce match du plateau, votre correction a été abandonnée.");
    assert.deepEqual(firebase.errors, []);
  });

  test(`match sec, 5 clubs à 2 équipes : 40 rencontres, ${size}`, async () => {
    const page = await newPhone({ viewport });
    await openSavedPlateau(page, { teams: [2, 2, 2, 2, 2], names: ["Neuilly", "Champs", "Torcy", "Meaux"], matchSec: true });
    await assertFits(page);
    assert.deepEqual(await cutNames(page), []);
    await tab(page, "matchs");
    await page.waitForSelector(".matches");
    assert.equal(await page.locator(".match-link").count(), 40);
    assert.equal(await page.locator(".rotation").count(), 20);
    await assertFits(page);
    await shot(page, `matchs-match-sec-5-clubs-${size}`);
    await tab(page, "classement");
    await page.waitForSelector(".standings");
    await assertFits(page);
    await assertColumns(page);
    await page.context().close();
  });

  test(`plateau mixte tout joué : « 2,5 » tient dans le classement, ${size}`, async () => {
    const page = await newPhone({ viewport });
    await openSavedPlateau(page, { teams: [2, 2, 1], finished: true });
    await tab(page, "classement");
    await page.waitForSelector(".standings");
    const played = page.locator("[data-scope=all] tbody tr td:nth-child(5)");
    assert.deepEqual((await played.allInnerTexts()).sort(), ["2,5", "2,5", "3", "3", "3"]);
    assert.match(await page.innerText(".rules"), /Une rencontre d’une seule mi-temps compte pour un demi-match\./);
    await assertFits(page);
    await assertColumns(page);
    assert.deepEqual(await cutNames(page), []);
    await shot(page, `classement-mixte-${size}`, true);

    await openSavedPlateau(page, { teams: [2, 2, 1], finished: true, matchSec: true });
    await assertFits(page);
    assert.doesNotMatch(await mainText(page), HALF_WORDS);
    assert.match(await page.locator(".sheet .visually-hidden").first().innerText(), /^Match 1, terminé : [^,]+, 0 essai ; [^,]+, 0 essai\.$/);
    await shot(page, `resultats-match-sec-${size}`, true);
    await tab(page, "classement");
    await page.waitForSelector(".standings");
    await assertColumns(page);
    assert.doesNotMatch(await mainText(page), HALF_WORDS);
    await shot(page, `classement-match-sec-${size}`, true);
    await page.context().close();
  });
}

test("changer de format avec des scores : la confirmation dit ce qui est gardé et ce qui est à ressaisir, et tout revient", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await createPlateau(page);
  await enterScore(page, "c0t1-c1t1-h1", 2, 1);
  await enterScore(page, "c0t1-c1t1-h2", 1, 1);
  await enterScore(page, "c2t1-c1t2-h2", 3, 0); // la demie de 2e série
  const id = idOf(page);
  const change = async (name, actions, expected, unexpected = /$^/) => {
    await page.goto(`${app.url}#/p/${id}/setup`);
    await page.waitForSelector("#setup");
    await pause(page);
    await actions();
    await page.click("[type=submit]");
    await page.waitForSelector("#dialog[open]");
    const text = await textOf(page, "#dialog");
    for (const part of expected) assert.ok(text.includes(part), `${part} / ${text}`);
    assert.doesNotMatch(text, unexpected);
    await shot(page, `changer-de-format-${name}-360x600`);
    await answer(page, "confirm");
    await page.waitForSelector(".matches");
  };
  const toFormat = (format) => () => page.click(`#format-${format}`);
  await change(
    "match-sec",
    toFormat("match-sec"),
    [
      "le score de la 1re mi-temps devient celui du match, sauf pour le match ci-dessous.",
      "Champs – Neuilly 2 : score à ressaisir 3 – 0",
      "Rien n’est effacé : 2 scores ne comptent plus mais restent enregistrés, et reviendront si vous reprenez le format précédent.",
    ],
    /sont conservés|effacés/,
  );
  assert.match(await mainText(page), /1 match validé sur 8/);
  await page.goto(`${app.url}#/p/${id}/setup`);
  await page.waitForSelector("#setup");
  assert.equal(await page.getAttribute("#format-match-sec", "aria-pressed"), "true", "le format se lit dans les rencontres");
  await page.goto(`${app.url}#/p/${id}/matchs`);
  await page.waitForSelector(".matches");
  await enterScore(page, "c0t2-c1t2-h1", 2, 0);

  // Un club de plus : les matchs joués ne changent ni de période ni de score.
  await change(
    "club-ajoute",
    async () => {
      await page.click("#add-club");
      await pause(page);
      await page.fill("#name-3", "Torcy");
    },
    ["Les scores déjà saisis sont conservés"],
    /ressaisir|ne compte|mi-temps/,
  );
  assert.match(await mainText(page), /2 matchs validés sur 13/);
  assert.doesNotMatch(await mainText(page), HALF_WORDS);

  await change(
    "aller-retour",
    toFormat("aller-retour"),
    ["le score du match devient celui de la 1re mi-temps.", "2 scores de mi-temps déjà enregistrés reviennent.", "1 match terminé ne comptera de nouveau au classement qu’une fois ses deux mi-temps validées."],
    /ressaisir/,
  );
  assert.match(await mainText(page), /4 mi-temps validées sur 22/, "les 2es mi-temps sont revenues");
});

// Ouvre la mise en place du plateau de la page, la change, et rend le texte de la confirmation.
async function askChange(page, act) {
  await page.goto(`${app.url}#/p/${idOf(page)}/setup`);
  await page.waitForSelector("#setup");
  await pause(page);
  await act();
  await page.click("[type=submit]");
  await page.waitForSelector("#dialog[open]");
  return textOf(page, "#dialog");
}

async function confirmChange(page) {
  await answer(page, "confirm");
  await page.waitForSelector(".matches");
}

test("aller-retour, matchs joués réduits à une mi-temps : la confirmation s'accorde, au singulier et au pluriel", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await createPlateau(page);
  for (const id of ["c0t1-c1t1", "c0t2-c1t2"]) for (const half of ["h1", "h2"]) await enterScore(page, `${id}-${half}`, 1, 0);
  const toHalf = async (id) => {
    if (!(await page.locator("#adjust details[open]").count())) await page.click("#adjust-summary");
    await page.click(`#mode-${id}-half`);
  };
  const one = await askChange(page, () => toHalf("c0t1-c1t1"));
  assert.ok(one.includes("Rien n’est effacé : 1 score ne compte plus mais reste enregistré, et reviendra si vous rétablissez sa mi-temps."), one);
  assert.doesNotMatch(one, /format|match sec|conservés/);
  await shot(page, "confirmation-une-mi-temps-360x600");
  await answer(page, "cancel");
  await page.click("#mode-c0t2-c1t2-half");
  await page.click("[type=submit]");
  await page.waitForSelector("#dialog[open]");
  const two = await textOf(page, "#dialog");
  assert.ok(two.includes("Rien n’est effacé : 2 scores ne comptent plus mais restent enregistrés, et reviendront si vous rétablissez leurs mi-temps."), two);
  await confirmChange(page);
});

test("match ressaisi en match sec, puis retour à l'aller-retour : la confirmation dit quel score comptera", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await createPlateau(page);
  await enterScore(page, "c2t1-c1t2-h2", 1, 2);
  await askChange(page, () => page.click("#format-match-sec"));
  await confirmChange(page);
  await enterScore(page, "c2t1-c1t2-h1", 0, 1);
  const back = await askChange(page, () => page.click("#format-aller-retour"));
  assert.ok(back.includes("le score du match devient celui de la 1re mi-temps, sauf pour le match ci-dessous."), back);
  assert.ok(back.includes("Champs – Neuilly 2 : le score de la 2e mi-temps (1 – 2) comptera de nouveau celui saisi en match sec (0 – 1) ne comptera plus"), back);
  assert.ok(back.includes("1 score ne compte plus mais reste enregistré"), back);
  await shot(page, "confirmation-score-remplace-360x600");
  await confirmChange(page);
  const shown = async (half) => (await page.locator(`#match-c2t1-c1t2-${half} .team-score`).allInnerTexts()).join("-");
  assert.equal(await shown("h2"), "1-2");
  assert.equal(await page.locator("#match-c2t1-c1t2-h1").count(), 0);
  // Et dans l'autre sens : le score saisi en match sec reprend sa place.
  const again = await askChange(page, () => page.click("#format-match-sec"));
  assert.ok(again.includes("Champs – Neuilly 2 : le score saisi auparavant (0 – 1) comptera de nouveau celui de la 2e mi-temps (1 – 2) ne comptera plus"), again);
  await confirmChange(page);
  assert.equal(await shown("h1"), "0-1");
  await page.context().close();
});

// N gagne tout : trois matchs complets et une demie, 10,5 points.
for (const [name, tries] of [["10,5 points", 3], ["plus de cent essais", 60]]) {
  test(`classement serré : ${name}, rien ne se touche`, async () => {
    const page = await newPhone({ viewport: SIZES[1] });
    await openSavedPlateau(page, { teams: [2, 2, 1, 1], names: ["Neuilly", "Champs", "Torcy"], finished: true });
    await page.evaluate((count) => {
      const plateau = JSON.parse(localStorage.getItem("plateau:p1"));
      const first = "c0t1";
      for (const fixture of plateau.config.fixtures) {
        if ([fixture.a, fixture.b].includes(first) && [fixture.a, fixture.b].includes("c1t2")) fixture.mode = "half1";
        const [half] = Object.values(plateau.scores[fixture.id]);
        const beaten = [fixture.a, fixture.b].includes(first) ? Math.floor(count / 4) : count - 1; // une différence à trois chiffres aussi
        const score = { ...half, a: fixture.b === first ? beaten : count, b: fixture.b === first ? count : beaten };
        plateau.scores[fixture.id] = { ...(fixture.mode !== "half2" && { h1: score }), ...(fixture.mode !== "half1" && { h2: score }) };
      }
      localStorage.setItem("plateau:p1", JSON.stringify(plateau));
    }, tries);
    await page.reload();
    await page.waitForSelector(".results");
    await tab(page, "classement");
    await page.waitForSelector(".standings");
    assert.match((await rowsOf(page, "[data-scope=all] tbody tr"))[0], /^1 Noisy-le-Grand 1 3,00 10,5 3,5 3,5 0 0 /);
    for (const viewport of [SIZES[1], { width: 375, height: 667 }, SIZES[0]]) {
      await page.setViewportSize(viewport);
      await assertColumns(page);
      assert.deepEqual(await cutNames(page), [], `noms entiers, ${viewport.width} px`);
      await shot(page, `classement-${tries > 50 ? "cent-essais" : "dix-et-demi"}-${viewport.width}`, true);
    }
    await tab(page, "resultats");
    await page.waitForSelector(".results");
    await page.emulateMedia({ media: "print" });
    await page.setViewportSize({ width: 710, height: 1000 });
    await assertColumns(page, ".print-standings table");
    await page.context().close();
  });
}

test("match sec, 5 clubs à 2 équipes : aperçu et durée estimée de la mise en place", async () => {
  const page = await newPhone({ viewport: SIZES[1] });
  await fillSetup(page);
  await page.click("#teams-2-2");
  for (const [index, name] of [[3, "Torcy"], [4, "Meaux"]]) {
    await page.click("#add-club");
    await pause(page);
    await page.fill(`#name-${index}`, name);
    await page.click(`#teams-${index}-2`);
  }
  await page.click("#format-match-sec");
  await page.selectOption("#half-minutes", "10");
  assert.match(await page.innerText("#duration"), /environ 4 h 17 à 4 h 55 \(20 rotations de 10 min/);
  assert.equal(await page.innerText(".rotation-count"), "20 rotations");
  assert.doesNotMatch(await page.innerText("#preview"), HALF_WORDS);
  await assertFits(page);
  await page.locator("#duration").evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.evaluate(() => window.scrollBy(0, -80));
  await shot(page, "mise-en-place-5-clubs-duree-360x600");
  await page.locator("#preview").evaluate((element) => element.scrollIntoView({ block: "start" }));
  await shot(page, "mise-en-place-5-clubs-apercu-360x600");
});

for (const [name, options, pages] of [
  ["mixte-3-clubs", { teams: [2, 2, 1], finished: true }, 1],
  ["match-sec-3-clubs", { teams: [2, 2, 1], finished: true, matchSec: true }, 1],
  ["match-sec-5-clubs", { teams: [2, 2, 2, 2, 2], names: ["Neuilly", "Champs", "Torcy", "Meaux"], finished: true, matchSec: true }, 2],
]) {
  test(`impression ${name}`, async () => {
    const page = await newPhone({ viewport: SIZES[0] });
    await openSavedPlateau(page, options);
    await page.emulateMedia({ media: "print" });
    if (options.matchSec) assert.doesNotMatch(await page.innerText("#screen"), HALF_WORDS);
    else assert.match(await page.innerText(".print-only"), /2,5/);
    await page.setViewportSize({ width: 710, height: 1000 }); // largeur utile d'une feuille A4
    await assertColumns(page, ".print-standings table");
    const pdf = await page.pdf({ preferCSSPageSize: true, ...(process.env.SHOTS && { path: `${process.env.SHOTS}${name}.pdf` }) });
    assert.equal(pageCount(pdf), pages);
    await page.context().close();
  });
}

test("aucune erreur JavaScript pendant ces parcours", () => assert.deepEqual(errors, []));
