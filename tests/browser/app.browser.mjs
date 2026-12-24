// Parcours complet dans l'appli : npm run test:browser
// SHOTS=dossier/prefixe- enregistre des captures d'écran au passage.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launchBrowser, serveApp, until } from "./browser.mjs";
import { createFakeFirebase, setNetwork } from "./fake-firebase.mjs";

const TAP_GUARD = 700; // l'appli ignore les touches doublées juste après un changement d'écran
const SIZES = [{ width: 390, height: 844 }, { width: 360, height: 600 }];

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

async function shot(page, name, fullPage = false) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${process.env.SHOTS}${name}.png`, fullPage });
}

async function assertFits(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "défilement horizontal");
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, a, summary, label.check, input[type=text], select")]
      .filter((control) => control.offsetParent)
      .filter((control) => Math.min(control.getBoundingClientRect().height, control.getBoundingClientRect().width) < 55.9)
      .map((control) => control.id || control.className),
  );
  assert.deepEqual(small, [], "cibles trop petites");
}

// Les chiffres d'une colonne s'arrêtent tous au même endroit, sous leur titre : on les compare d'un coup d'œil.
async function assertColumns(page) {
  const tables = await page.locator(".standings table").evaluateAll((all) =>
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
        overlaps: lines.flat().filter((cell) => content(cell).left < cell.getBoundingClientRect().left).map((cell) => cell.textContent),
        heights: new Set([...table.tBodies[0].rows].map((row) => Math.round(row.getBoundingClientRect().height))).size,
      };
    }),
  );
  assert.ok(tables.length > 0);
  for (const { columns, overlaps, heights } of tables) {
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

const pause = (page) => page.waitForTimeout(TAP_GUARD);
// Répond à une confirmation, une fois passé le délai pendant lequel elle ignore les touches.
async function answer(page, value) {
  await pause(page);
  await page.click(`#dialog [value=${value}]`);
}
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
async function openSavedPlateau(page, { teams, names = ["Neuilly", "Champs"], terrains = 2, finished, owner = "u-autre" }) {
  await page.goto(app.url);
  await page.evaluate(
    async (options) => {
      const { newPlateau } = await import("/plateaux/js/state.js");
      const clubs = ["Noisy-le-Grand", ...options.names].map((name, index) => ({
        name,
        teams: options.teams[index],
        color: ["#0072cf", "#b91c1c", "#facc15", "#7e22ce", "#111827"][index],
      }));
      const createdAt = new Date(2026, 11, 24, 9, 5).getTime();
      const plateau = newPlateau({ clubs, terrains: options.terrains, sameClub: options.sameClub }, options.owner, "p1", createdAt);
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
    { teams, names, terrains, finished, owner, sameClub: teams.every((count) => count === 2) },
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

test("trois clubs par défaut : « Ajouter un club » est la seule nouveauté de l'écran", async () => {
  const page = await newPhone({ viewport: SIZES[0] });
  await fillSetup(page);
  assert.equal(await page.locator(".club").count(), 3);
  assert.equal(await page.locator("[data-action=removeClub], .rotation-count").count(), 0);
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
  assert.match(await page.innerText("#preview"), /\d+ rotations par série\s+C’est beaucoup/);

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
    assert.equal(await page.innerText(".rotation-count"), "7 rotations par série");
    assert.doesNotMatch(await page.innerText("#preview"), /C’est beaucoup/);
    await assertFits(page);
    await shot(page, `mise-en-place-4-clubs-${size}`, true);
    await launchPlateau(page, "Camille");
    await assertFits(page);
    assert.match(await page.innerText(".plateau-title"), /Noisy-le-Grand, Neuilly, Champs, Torcy$/i);
    assert.equal(await page.locator(".match-link").count(), 26);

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
  await page.click("#reopen");
  await until(() => firebase.get(`plateaux/${id}/scores/c3t1-c0t1/h1/done`), false);
  await until(async () => (await paul.page.innerText("#match-c3t1-c0t1-h1")).replace(/\s+/g, " ").includes("Meaux 1"), true, "score de Meaux");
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

    await paul.page.waitForSelector("h1:text-is('Ce plateau a été supprimé par l’organisateur')");
    assert.equal(await paul.page.locator("#tabs:visible, #menu:visible, #dialog[open]").count(), 0);
    await assertFits(paul.page);
    await shot(paul.page, `supprime-autres-${size}`);
    await paul.page.reload();
    await paul.page.waitForSelector("text=a été supprimé par l’organisateur");
    await paul.page.click("text=Retour à l’accueil");
    await paul.page.waitForSelector(".hero");
    assert.equal(await paul.page.locator(".plateau-link, .toast").count(), 0);

    // Un téléphone qui n'a jamais ouvert ce plateau : le message couvre les deux cas.
    await nina.page.goto(`${app.url}#/p/${id}`);
    await nina.page.waitForSelector("text=Plateau introuvable");
    assert.match(await nina.page.innerText("#screen"), /Le lien est incomplet, ou l’organisateur a supprimé ce plateau/);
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
  await paul.page.waitForSelector("h1:has-text('a été supprimé par l’organisateur')");
  await paul.page.waitForSelector(".toast");
  await paul.page.waitForTimeout(1_000);
  assert.equal(await paul.page.locator(".toast").count(), 1);
  assert.match(await textOf(paul.page, ".toast p"), /^Plateau du .* Champs a été supprimé par l’organisateur : vos saisies pas encore envoyées/);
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
    const reopen = page.locator("#reopen");
    assert.equal(await reopen.innerText(), "Corriger");
    assert.ok(await reopen.isEnabled());
    const box = await reopen.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= viewport.height - insets.bottom, "« Corriger » visible sans défiler");
    await page.click("#back >> nth=1");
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
    await page.waitForSelector("#reopen");
    assert.equal(await page.locator("#reopen").isEnabled(), enabled);
    const box = await page.locator("#reopen").boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= SIZES[1].height, "visible sans défiler");
    assert.equal(await page.locator(".step:visible").count(), 0);
  }
  assert.match(await nina.page.innerText(".actionbar"), /Paul/);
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
    await page.waitForSelector("#reopen");
    assert.equal(await page.locator(".step:visible").count(), 0);
    firebase.write(`plateaux/${id}/scores/${match}/h1`, half);
    await page.waitForSelector("#validate");
    await assertStill("rouverte sur un autre téléphone");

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

test("aucune erreur JavaScript pendant ces parcours", () => assert.deepEqual(errors, []));
