// Parcours complet dans l'appli : npm run test:browser
// SHOTS=dossier/prefixe- enregistre des captures d'écran au passage.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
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
    [...document.querySelectorAll("button, a, summary, label.check, input[type=text]")]
      .filter((control) => control.offsetParent)
      .filter((control) => Math.min(control.getBoundingClientRect().height, control.getBoundingClientRect().width) < 55.9)
      .map((control) => control.id || control.className),
  );
  assert.deepEqual(small, [], "cibles trop petites");
}

const pause = (page) => page.waitForTimeout(TAP_GUARD);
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
    assert.deepEqual(await rowsOf(page, "[data-scope=firsts] tbody"), [
      "1 Noisy-le-Grand 1 3 1 1 0 0 3 2 +1",
      "2 Neuilly 1 0 1 0 0 1 2 3 −1",
      "– Champs 0 0 0 0 0 0 0 0",
    ]);
    assert.match((await rowsOf(page, "[data-scope=all] tbody"))[1], /^2 (Champs|Noisy-le-Grand 2) 1,00/); // le nul validé 0-0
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
        color: ["#0072cf", "#b91c1c", "#facc15"][index],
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
]) {
  test(`impression : nom, classements et tous les matchs, ${name}`, async () => {
    const page = await newPhone({ viewport: SIZES[0] });
    await openSavedPlateau(page, options);
    const inOrder = await page.locator(".sheet-number").allInnerTexts();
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
    if (expected.scopes.length > 1) {
      assert.equal(await page.locator(".print-only .rules ul").evaluate((list) => getComputedStyle(list).borderLeftColor), "rgb(153, 153, 153)");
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
  assert.match((await rowsOf(page, "[data-scope=firsts] tbody"))[0], /^1 Noisy-le-Grand 1 3/);
  await tab(page, "resultats");
  await page.waitForSelector("#save-pdf:enabled");
  assert.equal(await page.locator("#copy-recap:enabled").count(), 1);
  await tab(page, "partage");
  await page.waitForSelector("text=créez un nouveau plateau");
  assert.equal(await page.locator(".qr").count(), 0);
  assert.equal(await stored(), before);
  assert.equal(firebase.get(`plateaux/${id}`), null);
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

test("aucune erreur JavaScript pendant ces parcours", () => assert.deepEqual(errors, []));
