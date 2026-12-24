// Règles de sécurité de la base : npm run test:rules
import { test } from "node:test";
import assert from "node:assert/strict";
import { PALETTE } from "../../js/fixtures.js";
import { applyConfig, newPlateau } from "../../js/state.js";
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
    withConfig({ clubs: clubs.slice(0, 2) }),
    withConfig({ clubs: [...clubs, clubs[1]] }),
    withConfig({ clubs: { ...clubs, x: clubs[1] } }),
    withConfig({ clubs: [clubs[0], clubs[1], "zzz"] }),
    ...[html, 3, "2", null].map((terrains) => withConfig({ terrains })),
    ...["non", null].map((sameClub) => withConfig({ sameClub })),
    ...["", "x".repeat(31), 3, null, { a: 1 }].map((name) => withClub(1, { name })),
    ...[0, 3, "2", null].map((teams) => withClub(1, { teams })),
    ...["red", "#B91C1C", "#b91c1", "#b91c1c;x:y", "x#b91c1c", null].map((color) => withClub(1, { color })),
    withClub(1, { autre: 1 }),
    ...["zzz", null, []].map((fixtures) => withConfig({ fixtures })),
    withConfig({ fixtures: ["zzz"] }),
    withConfig({ fixtures: Array(16).fill(plateau.config.fixtures[0]) }),
    withConfig({ fixtures: { 0: plateau.config.fixtures[0], x: plateau.config.fixtures[1] } }),
    ...[`c0t1-c1t1${html}`, `${html}c0t1-c1t1`, "c3t1-c0t1", "c0t3-c1t1", null].map((id) => withFixture({ id })),
    ...["c3t1", html, "c0t1 ", null].map((a) => withFixture({ a })),
    ...["c3t1", html, null].map((b) => withFixture({ b })),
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

test("changer la mise en place retourne un score validé par un autre", () => {
  const scored = setAt(db, `${PLATEAU}/scores/c2t1-c0t1/h1`, validated(3, 1, "paul"));
  const next = applyConfig(getAt(scored, PLATEAU), { ...config, clubs: clubs.map((club) => ({ ...club, teams: 2 })) });
  assert.equal(next.scores["c0t1-c2t1"].h1.b, 3);
  allowed(scored, PLATEAU, next, "camille");
});
