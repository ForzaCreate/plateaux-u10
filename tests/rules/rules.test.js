// Règles de sécurité de la base : npm run test:rules
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PALETTE } from "../../js/fixtures.js";
import { applyConfig, applyToHalf, newPlateau, setDone, withoutClub } from "../../js/state.js";
import { canRead, canWrite, getAt, setAt } from "./evaluator.mjs";

const clubs = [
  { name: "Noisy-le-Grand", teams: 2, color: "#0072cf" },
  { name: "Neuilly", teams: 2, color: "#b91c1c" },
  { name: "Champs", teams: 1, color: "#facc15" },
];
const config = { clubs, terrains: 2, sameClub: false };
const plateau = newPlateau(config, "camille", "p", 1);
const PLATEAU = "plateaux/p";
const HALF = `${PLATEAU}/scores/c0t1-c1t1/h1`;
const db = setAt({}, PLATEAU, plateau);

const open = (a, b) => ({ a, b, done: false, by: "Paul", at: 3 });
const validated = (a, b, uid) => ({ a, b, done: true, by: "Paul", at: 3, uid, doneBy: "Paul" });

const allowed = (...args) => assert.equal(canWrite(...args), true, JSON.stringify(args.slice(1)));
const refused = (...args) => assert.equal(canWrite(...args), false, JSON.stringify(args.slice(1)));

test("créer un plateau : à son propre nom, connecté", () => {
  allowed({}, PLATEAU, plateau, "camille");
  refused({}, PLATEAU, plateau, "paul");
  refused({}, PLATEAU, plateau, null);
  refused({}, HALF, open(1, 0), "camille"); // pas de score sans plateau
});

test("lire : avec le lien, connecté ; jamais la liste des plateaux", () => {
  assert.equal(canRead(db, PLATEAU, "paul"), true);
  assert.equal(canRead(db, PLATEAU, null), false);
  assert.equal(canRead(db, "plateaux", "paul"), false);
});

test("mise en place : réservée au créateur", () => {
  allowed(db, `${PLATEAU}/config`, { ...plateau.config, terrains: 1 }, "camille");
  for (const [path, value] of [
    ["", { ...plateau, owner: "paul" }],
    ["", null],
    ["/owner", "paul"],
    ["/config/terrains", 1],
    ["/createdAt", 9],
    ["/scores", {}],
    ["/scores/c0t1-c1t1", { h1: open(1, 0) }],
  ]) {
    refused(db, PLATEAU + path, value, "paul");
  }
});

test("supprimer un plateau : réservé au créateur, scores validés par d'autres compris", () => {
  const scored = setAt(db, HALF, validated(1, 0, "paul"));
  allowed(scored, PLATEAU, null, "camille");
  for (const uid of ["paul", null]) refused(scored, PLATEAU, null, uid);
  refused(scored, "plateaux", null, "camille"); // jamais tous les plateaux d'un coup
  const deleted = setAt(scored, PLATEAU, null);
  assert.equal(getAt(deleted, PLATEAU), null);
  refused(deleted, HALF, open(1, 0), "paul"); // une saisie en retard ne le recrée pas
});

test("score : tout éducateur connecté, avec des essais entiers et positifs", () => {
  allowed(db, HALF, open(1, 0), "paul");
  refused(db, HALF, open(1, 0), null);
  for (const half of [open(-1, 0), open(1.5, 0), open("1", 0), { ...open(1, 0), autre: 1 }, { ...open(1, 0), by: "x".repeat(41) }]) {
    refused(db, HALF, half, "paul");
  }
});

test("score : tailles bornées, pour qu'une saisie ne bloque pas les autres téléphones", () => {
  allowed(db, HALF, { ...open(99, 99), by: "x".repeat(40), uid: "u".repeat(128) }, "paul");
  allowed(db, HALF, { ...validated(1, 0, "paul"), doneBy: "x".repeat(40) }, "paul");
  for (const half of [
    open(100, 0),
    open(0, 1e300),
    { ...open(1, 0), uid: "u".repeat(129) },
    { ...open(1, 0), uid: "u".repeat(6_000_000) },
    { ...open(1, 0), uid: { a: 1 } },
    { ...open(1, 0), at: "3" },
    { ...open(1, 0), at: { heure: 3 } },
    { ...validated(1, 0, "paul"), doneBy: "x".repeat(41) },
  ]) {
    refused(db, HALF, half, "paul");
  }
});

test("score : une mi-temps s'écrit en entier, on n'en efface pas un morceau", () => {
  const reopened = setAt(db, HALF, { ...open(1, 0), uid: "camille" });
  for (const field of ["a", "b", "done", "by", "at"]) refused(reopened, `${HALF}/${field}`, null, "paul");
  refused(reopened, HALF, null, "paul");
  refused(reopened, `${PLATEAU}/scores/c0t1-c1t1`, null, "paul");
  allowed(reopened, HALF, open(2, 0), "paul");
  const locked = setAt(db, HALF, validated(1, 0, "paul"));
  for (const field of ["a", "b", "done", "by", "at", "uid", "doneBy"]) refused(locked, `${HALF}/${field}`, null, "paul");
});

test("score : seulement une mi-temps d'une rencontre du plateau", () => {
  for (const uid of ["paul", "camille"]) {
    for (const { id } of plateau.config.fixtures) allowed(db, `${PLATEAU}/scores/${id}/h1`, open(1, 0), uid);
    refused(db, `${PLATEAU}/scores/c0t1-c2t1/h1`, open(1, 0), uid);
    refused(db, `${PLATEAU}/scores/c0t1-c1t1/h3`, open(1, 0), uid);
  }
  const biggest = newPlateau({ clubs: clubs.map((club) => ({ ...club, teams: 2 })), terrains: 2, sameClub: true }, "camille", "p", 1);
  assert.equal(biggest.config.fixtures.length, 15);
  allowed(setAt({}, PLATEAU, biggest), `${PLATEAU}/scores/${biggest.config.fixtures[14].id}/h2`, open(1, 0), "paul");
});

// --- 4 et 5 clubs ---

const extra = [{ name: "Torcy", teams: 1, color: "#7e22ce", key: "k3f9abcd" }, { name: "Meaux", teams: 2, color: "#111827", key: "m7n8pqrs" }];
const five = [...clubs, ...extra];
const big = (list, sameClub = true) =>
  newPlateau({ clubs: list.map((club) => ({ ...club, teams: 2 })), terrains: 2, sameClub }, "camille", "p", 1);

test("4 et 5 clubs : création, puis chaque mi-temps de chaque rencontre", () => {
  for (const [list, count] of [[five.slice(0, 4), 28], [five, 45]]) {
    const next = big(list);
    assert.equal(next.config.fixtures.length, count);
    allowed({}, PLATEAU, next, "camille");
    refused({}, PLATEAU, next, "paul");
    const created = setAt({}, PLATEAU, next);
    for (const { id } of next.config.fixtures) {
      for (const half of ["h1", "h2"]) {
        const path = `${PLATEAU}/scores/${id}/${half}`;
        allowed(created, path, open(1, 0), "paul");
        const scored = setAt(created, path, open(1, 0));
        allowed(scored, path, validated(1, 0, "paul"), "paul");
        const locked = setAt(created, path, validated(1, 0, "paul"));
        refused(locked, path, validated(2, 0, "lea"), "lea");
        allowed(locked, path, validated(2, 0, "camille"), "camille"); // correction par l'organisateur
      }
    }
    refused(created, `${PLATEAU}/scores/c1t1-c0t1/h1`, open(1, 0), "paul"); // sens inconnu
  }
});

test("4 et 5 clubs : mise en place changée avec tous ses scores, club ajouté ou retiré", () => {
  const full = big(five);
  const scores = Object.fromEntries(full.config.fixtures.map(({ id }) => [id, { h1: validated(1, 0, "paul"), h2: open(2, 1) }]));
  const scored = { ...full, scores };
  const clubsOf = (indexes) => indexes.map((index) => full.config.clubs[index]);
  const reduced = applyConfig(scored, {
    ...full.config,
    clubs: clubsOf([0, 1, 2, 4]),
    fixtures: undefined,
    previous: { clubs: full.config.clubs, origins: [0, 1, 2, 4] },
  });
  assert.equal(Object.keys(reduced.scores).length, 28);
  allowed(setAt({}, PLATEAU, scored), PLATEAU, reduced, "camille");
  const modes = ["full", "half1", "half2", "off"];
  const fixtures = full.config.fixtures.map((fixture, i) => ({ ...fixture, mode: modes[i % 4] })).reverse();
  allowed(setAt({}, PLATEAU, scored), PLATEAU, applyConfig(scored, { ...full.config, fixtures }), "camille");
  allowed(setAt({}, PLATEAU, scored), `${PLATEAU}/config`, { ...full.config, fixtures }, "camille");
  allowed(db, PLATEAU, applyConfig(plateau, { ...config, clubs: five }), "camille");
});

test("repère d'un club : facultatif, court, lettres et chiffres", () => {
  const withKey = (key) => ({ ...plateau, config: { ...config, fixtures: plateau.config.fixtures, clubs: [clubs[0], clubs[1], clubs[2], { ...extra[0], key }] } });
  for (const key of [null, "a", "k3f9abcd", "x".repeat(20)]) allowed({}, PLATEAU, withKey(key), "camille");
  for (const key of ["", 3, true, "x".repeat(21), "<b>", "a b", { a: 1 }]) refused({}, PLATEAU, withKey(key), "camille");
});

test("4 et 5 clubs : pas de sixième club, pas de trou, pas plus de 45 rencontres", () => {
  const full = big(five);
  const wrong = (changes) => ({ ...full, config: { ...full.config, ...changes } });
  const [first] = full.config.fixtures;
  for (const plateau of [
    wrong({ clubs: [...full.config.clubs, { ...extra[0], name: "Lagny" }] }),
    wrong({ clubs: { 0: clubs[0], 1: clubs[1], 2: clubs[2], 4: extra[1] } }),
    wrong({ clubs: { 0: clubs[0], 1: clubs[1], 3: extra[0] } }),
    wrong({ clubs: { 0: clubs[0], 2: clubs[2] } }),
    wrong({ clubs: full.config.clubs.slice(0, 1) }),
    wrong({ fixtures: [...full.config.fixtures, first] }),
    ...["5", "9"].map((n) => wrong({ fixtures: [{ ...first, id: `c${n}t1-c0t1` }] })),
    wrong({ fixtures: [{ ...first, a: "c5t1" }] }),
    wrong({ fixtures: [{ ...first, b: "c5t1" }] }),
    ...["45", "50", "00", "100"].map((position) => wrong({ fixtures: { 0: first, [position]: first } })),
  ]) {
    refused({}, PLATEAU, plateau, "camille");
  }
});

const withConfig = (changes) => ({ ...plateau, config: { ...plateau.config, ...changes } });
const withClub = (index, changes) =>
  withConfig({ clubs: plateau.config.clubs.map((club, i) => (i === index ? { ...club, ...changes } : club)) });
const withFixture = (changes) =>
  withConfig({ fixtures: plateau.config.fixtures.map((fixture, i) => (i === 0 ? { ...fixture, ...changes } : fixture)) });

test("mise en place : tout ce que l'appli propose est accepté", () => {
  for (const color of PALETTE) allowed({}, PLATEAU, withClub(1, { color }), "camille");
  for (const name of ["C", "É".repeat(30), "L’Haÿ & <co>"]) allowed({}, PLATEAU, withClub(1, { name }), "camille");
  for (const mode of ["full", "half1", "half2", "off"]) allowed({}, PLATEAU, withFixture({ mode }), "camille");
  for (const teams of [[1, 1, 1], [2, 1, 1], [1, 2, 2], [2, 2, 2]]) {
    for (const sameClub of [false, true]) {
      const setup = { clubs: clubs.map((club, i) => ({ ...club, teams: teams[i] })), terrains: 1, sameClub };
      const next = newPlateau(setup, "camille", "p", 1);
      allowed({}, PLATEAU, next, "camille");
      allowed(db, PLATEAU, applyConfig(plateau, { ...setup, fixtures: [...next.config.fixtures].reverse() }), "camille");
    }
  }
});

test("mise en place : rien d'autre, même de la part du créateur", () => {
  const html = "<img src=x onerror=alert(1)>";
  const { id, ...anonymous } = plateau;
  for (const wrong of [
    anonymous,
    { ...plateau, config: "zzz" },
    { ...plateau, scores: "zzz" },
    { ...plateau, scores: { "c0t1-c1t1": "zzz" } },
    { ...plateau, autre: 1 },
    withConfig({ autre: html }),
    withConfig({ clubs: "zzz" }),
    withConfig({ clubs: clubs.slice(0, 1) }),
    withConfig({ clubs: [...clubs, clubs[1], clubs[1], clubs[1]] }),
    withConfig({ clubs: { ...clubs, x: clubs[1] } }),
    withConfig({ clubs: [clubs[0], clubs[1], "zzz"] }),
    ...[html, 0, 4, 2.5, "2", "3", null].map((terrains) => withConfig({ terrains })),
    ...["non", null].map((sameClub) => withConfig({ sameClub })),
    ...["", "x".repeat(31), 3, null, { a: 1 }].map((name) => withClub(1, { name })),
    ...[0, 3, "2", null].map((teams) => withClub(1, { teams })),
    ...["red", "#B91C1C", "#b91c1", "#b91c1c;x:y", "x#b91c1c", null].map((color) => withClub(1, { color })),
    withClub(1, { autre: 1 }),
    ...["zzz", null, []].map((fixtures) => withConfig({ fixtures })),
    withConfig({ fixtures: ["zzz"] }),
    withConfig({ fixtures: Array(46).fill(plateau.config.fixtures[0]) }),
    withConfig({ fixtures: { 0: plateau.config.fixtures[0], x: plateau.config.fixtures[1] } }),
    ...[`c0t1-c1t1${html}`, `${html}c0t1-c1t1`, "c5t1-c0t1", "c0t3-c1t1", null].map((id) => withFixture({ id })),
    ...["c5t1", html, "c0t1 ", null].map((a) => withFixture({ a })),
    ...["c5t1", html, null].map((b) => withFixture({ b })),
    ...["half", "half3", html, null].map((mode) => withFixture({ mode })),
    withFixture({ autre: 1 }),
  ]) {
    refused({}, PLATEAU, wrong, "camille");
    refused(db, PLATEAU, wrong, "camille");
  }
});

test("valider : à son propre nom", () => {
  allowed(db, HALF, validated(1, 0, "paul"), "paul");
  refused(db, HALF, validated(1, 0, "lea"), "paul");
  const { doneBy, ...unsigned } = validated(1, 0, "paul");
  refused(db, HALF, unsigned, "paul");
  refused(db, HALF, { ...open(1, 0), doneBy }, "paul");
});

test("mi-temps validée : seuls son validateur et le créateur la modifient", () => {
  const locked = setAt(db, HALF, validated(1, 0, "paul"));
  for (const half of [validated(2, 0, "lea"), validated(2, 0, "paul"), { ...open(1, 0), uid: "lea" }, null]) {
    refused(locked, HALF, half, "lea");
  }
  refused(locked, `${HALF}/a`, 5, "lea");
  refused(locked, HALF, null, "paul");
  allowed(locked, HALF, validated(2, 0, "paul"), "paul");
  allowed(locked, HALF, { ...open(1, 0), uid: "paul" }, "paul");
  allowed(locked, HALF, validated(2, 0, "paul"), "camille");
  allowed(locked, HALF, { ...open(2, 0), uid: "camille" }, "camille");
});

test("corriger une mi-temps validée, telle que l'appli l'écrit : son validateur et l'organisateur, pas un tiers", () => {
  const half = validated(1, 0, "paul");
  const locked = setAt(db, HALF, half);
  const op = { type: "correct", a: 2, b: 3, from: half, at: 9 };
  for (const [uid, by] of [["paul", "Paul"], ["camille", "Camille"]]) {
    const corrected = applyToHalf(half, { ...op, by }, uid, "camille");
    assert.deepEqual(corrected, { a: 2, b: 3, done: true, by, at: 9, uid, doneBy: by });
    allowed(locked, HALF, corrected, uid);
    allowed(locked, HALF, setDone(half, false, by, uid, 9), uid); // annuler la validation
  }
  for (const uid of ["lea", "paul"]) refused(locked, HALF, { a: 2, b: 3, done: true, by: "Léa", at: 9, uid, doneBy: "Léa" }, "lea");
  refused(locked, HALF, setDone(half, false, "Léa", "lea", 9), "lea");
});

test("changer la mise en place retourne un score validé par un autre", () => {
  const scored = setAt(db, `${PLATEAU}/scores/c2t1-c0t1/h1`, validated(3, 1, "paul"));
  const next = applyConfig(getAt(scored, PLATEAU), { ...config, clubs: clubs.map((club) => ({ ...club, teams: 2 })) });
  assert.equal(next.scores["c0t1-c2t1"].h1.b, 3);
  allowed(scored, PLATEAU, next, "camille");
});

// --- Durée d'une mi-temps ---

const { rules: oldRules } = JSON.parse(readFileSync(new URL("regles-avant-duree.json", import.meta.url)));

test("durée d'une mi-temps : facultative, entière, de 3 à 20 minutes, réservée au créateur", () => {
  for (const halfMinutes of [undefined, 3, 7, 20]) {
    allowed({}, PLATEAU, newPlateau({ ...config, halfMinutes }, "camille", "p", 1), "camille");
    allowed(db, PLATEAU, applyConfig(plateau, { ...plateau.config, halfMinutes }), "camille");
  }
  for (const halfMinutes of [2, 21, 7.5, "7", 0, -7, true, { a: 7 }]) {
    refused({}, PLATEAU, withConfig({ halfMinutes }), "camille");
    refused(db, `${PLATEAU}/config/halfMinutes`, halfMinutes, "camille");
  }
  allowed(db, `${PLATEAU}/config/halfMinutes`, 7, "camille");
  const timed = setAt(db, PLATEAU, withConfig({ halfMinutes: 7 }));
  for (const halfMinutes of [8, null]) refused(timed, `${PLATEAU}/config/halfMinutes`, halfMinutes, "paul");
  allowed(timed, HALF, open(1, 0), "paul");
});

test("règles publiées avant la durée : un plateau sans durée y passe toujours, avec durée non", () => {
  allowed({}, PLATEAU, newPlateau({ ...config, halfMinutes: null }, "camille", "p", 1), "camille", oldRules);
  refused({}, PLATEAU, withConfig({ halfMinutes: 7 }), "camille", oldRules);
});

// --- Mode administrateur ---

const rulesOf = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url))).rules;
const CODE = "code-de-test"; // inventé pour les tests
const adminDb = (code = CODE, entry = code) => ({
  ...setAt(db, HALF, validated(1, 0, "paul")),
  admin: { code },
  admins: { chef: entry },
});

test("administrateur : sans code défini, ou avec un code vide ou qui n'est ni un texte ni un nombre, personne ne l'est", () => {
  for (const base of [db, setAt(db, "admins/chef", CODE), adminDb(""), adminDb(true), adminDb(false), adminDb({ a: "x" })]) {
    for (const entry of [CODE, "", "1234", 1234, true, { a: "x" }]) refused(base, "admins/chef", entry, "chef");
    assert.equal(canRead(base, "plateaux", "chef"), false);
    refused(base, PLATEAU, null, "chef");
  }
});

test("administrateur : seul le bon code est accepté, à son propre nom", () => {
  const base = { ...db, admin: { code: CODE } };
  allowed(base, "admins/chef", CODE, "chef");
  for (const entry of ["", "autre", CODE.toUpperCase(), `${CODE} `, 1, true, { code: CODE }]) refused(base, "admins/chef", entry, "chef");
  refused(base, "admins/chef/code", CODE, "chef");
  refused(base, "admins/chef", CODE, "paul");
  refused(base, "admins/chef", CODE, null);
  refused(base, "admins", { chef: CODE }, "chef");
  allowed(adminDb("x".repeat(64), "autre"), "admins/chef", "x".repeat(64), "chef");
  refused(adminDb("x".repeat(65), "autre"), "admins/chef", "x".repeat(65), "chef");
});

test("administrateur : un code fait de chiffres, que la console enregistre comme un nombre, marche aussi", () => {
  for (const code of [1234, 0]) {
    const base = { ...db, admin: { code } };
    allowed(base, "admins/chef", code, "chef");
    for (const entry of [String(code), code + 1, true, "", { a: code }]) refused(base, "admins/chef", entry, "chef");
    refused(base, "admins/chef/code", code, "chef");
    assert.equal(canRead(adminDb(code), "plateaux", "chef"), true);
    allowed(adminDb(code), PLATEAU, null, "chef");
    refused(adminDb(code), `${PLATEAU}/config`, null, "chef");
    refused(adminDb(code), HALF, null, "chef");
    // Texte et nombre ne se confondent pas.
    for (const mixed of [adminDb(code, String(code)), adminDb(String(code), code)]) {
      assert.equal(canRead(mixed, "plateaux", "chef"), false);
      refused(mixed, PLATEAU, null, "chef");
    }
  }
  refused({ ...db, admin: { code: "1234" } }, "admins/chef", 1234, "chef");
});

test("administrateur : ni le code, ni les entrées des autres ne se lisent ou ne se modifient", () => {
  for (const uid of ["chef", "camille", "paul", null]) {
    for (const path of ["admin", "admin/code", "admins"]) {
      assert.equal(canRead(adminDb(), path, uid), false, path);
      for (const value of ["autre", null]) refused(adminDb(), path, value, uid);
    }
  }
  assert.equal(canRead(adminDb(), "admins/chef", "chef"), true);
  assert.equal(canRead(db, "admins/paul", "paul"), true, "sans entrée : lecture vide, pas un refus");
  for (const uid of ["camille", null]) {
    assert.equal(canRead(adminDb(), "admins/chef", uid), false);
    refused(adminDb(), "admins/chef", null, uid);
  }
});

test("administrateur : il liste et supprime tout plateau, un par un", () => {
  assert.equal(canRead(adminDb(), "plateaux", "chef"), true);
  allowed(adminDb(), PLATEAU, null, "chef");
  allowed(setAt(adminDb(), PLATEAU, "abîmé"), PLATEAU, null, "chef");
  refused(adminDb(), "plateaux", null, "chef");
  for (const uid of ["camille", "paul", null]) assert.equal(canRead(adminDb(), "plateaux", uid), false);
  refused(adminDb(), PLATEAU, null, "paul");
  assert.equal(canRead(adminDb(), "", "chef"), false);
});

test("administrateur : il ne modifie ni une mise en place, ni un score validé par un autre", () => {
  const base = adminDb();
  const scored = getAt(base, PLATEAU);
  for (const [path, value] of [
    ["", { ...scored, config: { ...scored.config, terrains: 1 } }],
    ["", { ...plateau, owner: "chef" }],
    ["/owner", "chef"],
    ["/owner", null],
    ["/createdAt", 9],
    ["/config", { ...scored.config, terrains: 1 }],
    ["/config", null],
    ["/config/terrains", 1],
    ["/scores", null],
    ["/scores/c0t1-c1t1", null],
    ["/scores/c0t1-c1t1/h1", null],
    ["/scores/c0t1-c1t1/h1", validated(5, 0, "chef")],
    ["/scores/c0t1-c1t1/h1", { ...open(5, 0), uid: "chef" }],
    ["/scores/c0t1-c1t1/h1/a", 5],
    ["/autre", 1],
  ]) {
    refused(base, PLATEAU + path, value, "chef");
  }
  allowed(base, `${PLATEAU}/scores/c0t1-c1t1/h2`, open(1, 0), "chef"); // comme tout éducateur
  allowed(base, "plateaux/r", { ...plateau, id: "r", owner: "chef" }, "chef");
  refused(base, "plateaux/r", { ...plateau, id: "r" }, "chef");
});

test("administrateur : changer ou retirer le code retire les droits ; chacun peut toujours effacer son entrée", () => {
  for (const base of [adminDb("nouveau", CODE), setAt(adminDb(), "admin", null)]) {
    assert.equal(canRead(base, "plateaux", "chef"), false);
    refused(base, PLATEAU, null, "chef");
    refused(base, "admins/chef", CODE, "chef");
    allowed(base, "admins/chef", null, "chef");
  }
  allowed(adminDb(), "admins/chef", null, "chef");
  allowed(db, "admins/chef", null, "chef");
});

test("règles publiées avant le mode administrateur : l'entrée du téléphone et la liste sont refusées", () => {
  for (const old of [oldRules, rulesOf("regles-avant-administration.json")]) {
    assert.equal(canRead(adminDb(), "admins/chef", "chef", old), false);
    assert.equal(canRead(adminDb(), "plateaux", "chef", old), false);
    refused(adminDb(), "admins/chef", CODE, "chef", old);
    refused(adminDb(), PLATEAU, null, "chef", old);
  }
});

test("mode administrateur : les règles des plateaux n'ont changé que pour la liste et la suppression", () => {
  const before = rulesOf("regles-avant-administration.json").plateaux;
  const { ".read": list, ...plateaux } = rulesOf("regles-avant-deux-clubs.json").plateaux;
  assert.match(list, /admin\/code/);
  const { ".write": write, ...others } = plateaux.$id;
  const { ".write": previous, ...expected } = before.$id;
  assert.deepEqual(others, expected);
  assert.ok(write.startsWith(`${previous.slice(0, -1)} || (!newData.exists() && `), write);
});

// --- 2 clubs, 3 terrains ---

const beforeTwoClubs = rulesOf("regles-avant-deux-clubs.json");
const twoClubs = (sizes, changes) =>
  newPlateau({ clubs: sizes.map((teams, i) => ({ ...clubs[i], teams })), terrains: 2, sameClub: true, ...changes }, "camille", "p", 1);

test("2 clubs : création et scores, avec 1 ou 2 équipes ; les règles d'avant refusent", () => {
  for (const sizes of [[1, 1], [2, 1], [1, 2], [2, 2]]) {
    const next = twoClubs(sizes);
    allowed({}, PLATEAU, next, "camille");
    refused({}, PLATEAU, next, "paul");
    refused({}, PLATEAU, next, "camille", beforeTwoClubs);
    const created = setAt({}, PLATEAU, next);
    for (const { id } of next.config.fixtures) allowed(created, `${PLATEAU}/scores/${id}/h2`, validated(1, 0, "paul"), "paul");
  }
});

test("de 3 à 2 clubs, scores compris, puis de nouveau 3 ; les règles d'avant refusent le retrait", () => {
  const scored = setAt(setAt(db, HALF, validated(1, 0, "paul")), `${PLATEAU}/scores/c2t1-c0t1/h1`, validated(3, 1, "paul"));
  for (const removed of [1, 2]) {
    const origins = [0, 1, 2].filter((index) => index !== removed);
    const next = applyConfig(getAt(scored, PLATEAU), { ...config, clubs: withoutClub(clubs, removed), previous: { clubs, origins } });
    assert.equal(Object.keys(next.scores).length, 1);
    allowed(scored, PLATEAU, next, "camille");
    refused(scored, PLATEAU, next, "camille", beforeTwoClubs);
    const smaller = setAt({}, PLATEAU, next);
    const back = [...next.config.clubs, extra[0]];
    allowed(smaller, PLATEAU, applyConfig(next, { ...config, clubs: back, previous: { clubs: next.config.clubs, origins: [0, 1, null] } }), "camille");
  }
});

test("3 terrains : acceptés, les règles d'avant refusent", () => {
  for (const terrains of [1, 2, 3]) allowed({}, PLATEAU, newPlateau({ ...config, terrains }, "camille", "p", 1), "camille");
  refused({}, PLATEAU, newPlateau({ ...config, terrains: 3 }, "camille", "p", 1), "camille", beforeTwoClubs);
  allowed(db, `${PLATEAU}/config/terrains`, 3, "camille");
  refused(db, `${PLATEAU}/config/terrains`, 3, "paul");
});

// --- Par niveau ---

test("par niveau : levels est facultatif et booléen, réservé au créateur ; les règles d'avant le refusent", () => {
  for (const levels of [undefined, true]) allowed({}, PLATEAU, newPlateau({ ...config, levels }, "camille", "p", 1), "camille");
  allowed({}, PLATEAU, withConfig({ levels: false }), "camille");
  allowed({}, PLATEAU, withConfig({ levels: null }), "camille"); // absent
  for (const levels of ["true", "", "<img src=x onerror=alert(1)>", 1, 0, 1e300, { a: true }, [true], { ".value": true }]) {
    refused({}, PLATEAU, withConfig({ levels }), "camille");
    refused(db, `${PLATEAU}/config/levels`, levels, "camille");
  }
  refused({}, PLATEAU, { ...plateau, levels: true }, "camille"); // ailleurs que dans config
  refused({}, PLATEAU, withConfig({ level: true }), "camille");
  refused(db, `${PLATEAU}/config/levels`, true, "paul");
  refused({}, PLATEAU, newPlateau({ ...config, levels: true }, "camille", "p", 1), "camille", beforeTwoClubs);
  allowed({}, PLATEAU, newPlateau({ ...config, levels: false }, "camille", "p", 1), "camille", beforeTwoClubs);
});

test("par niveau avec des scores : rien ne se perd, dans les deux sens, y compris ceux qu'un autre a validés", () => {
  const full = big(five);
  const scores = Object.fromEntries(full.config.fixtures.map(({ id }) => [id, { h1: validated(1, 0, "paul"), h2: open(2, 1) }]));
  const scored = { ...full, scores };
  const next = applyConfig(scored, { ...full.config, fixtures: undefined, levels: true });
  assert.equal(next.config.fixtures.filter(({ mode }) => mode !== "off").length, 20);
  assert.equal(Object.keys(next.scores).length, 45);
  allowed(setAt({}, PLATEAU, scored), PLATEAU, next, "camille");
  const saved = setAt({}, PLATEAU, next);
  allowed(saved, `${PLATEAU}/scores/c0t2-c1t2/h2`, open(3, 1), "lea");
  const back = applyConfig(next, { ...next.config, fixtures: undefined, levels: false });
  assert.deepEqual(back.scores, scores);
  allowed(saved, PLATEAU, back, "camille");
});

test("2 clubs, 3 terrains et par niveau : rien d'autre ne change dans les règles", () => {
  const after = structuredClone(rulesOf("../../database.rules.json"));
  const [now, before] = [after, beforeTwoClubs].map((rules) => rules.plateaux.$id.config);
  assert.equal(now.clubs[".validate"], "newData.hasChildren(['0', '1'])");
  assert.equal(now.clubs.$club[".validate"].replace("($club === '3' && newData.parent().child('2').exists())", "$club === '3'"), before.clubs.$club[".validate"]);
  assert.equal(now.terrains[".validate"], `${before.terrains[".validate"]} || newData.val() === 3`);
  assert.deepEqual(now.levels, { ".validate": "newData.isBoolean()" });
  assert.equal(now[".validate"], before[".validate"], "levels n'est pas exigé");
  delete now.levels;
  now.clubs[".validate"] = before.clubs[".validate"];
  now.clubs.$club[".validate"] = before.clubs.$club[".validate"];
  now.terrains[".validate"] = before.terrains[".validate"];
  assert.deepEqual(after, beforeTwoClubs);
});
