import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTeams, generateFixtures } from "../js/fixtures.js";
import { computeStandings, matchResult } from "../js/standings.js";

const done = (a, b) => ({ a, b, done: true });

// 2+2+1 : Noisy 2 équipes, Neuilly 2, Champs 1.
const teams = buildTeams([
  { name: "Noisy-le-Grand", teams: 2 },
  { name: "Neuilly", teams: 2, color: "#b91c1c" },
  { name: "Champs", teams: 1, color: "#facc15" },
]);
const fx = generateFixtures(teams, { sameClub: false });
const scores = {
  "c0t1-c1t1": { h1: done(2, 1), h2: done(1, 1) },
  "c2t1-c0t1": { h1: done(0, 0), h2: done(0, 0) },
  "c2t1-c0t2": { h1: done(3, 0) },
};

test("match = somme des mi-temps ; 3/1/0", () => {
  const rows = computeStandings(teams, fx, scores, "firsts");
  const n1 = rows.find((r) => r.team.id === "c0t1");
  assert.deepEqual([n1.played, n1.pts, n1.tf, n1.ta], [2, 4, 3, 2]);
  assert.deepEqual([n1.won, n1.drawn, n1.lost, n1.diff, n1.avg], [1, 1, 0, 1, 2]);
  const m1 = rows.find((r) => r.team.id === "c1t1");
  assert.deepEqual([m1.played, m1.lost, m1.pts], [1, 1, 0]);
});

test("firsts ignore les équipes 2 et les mi-temps uniques", () => {
  const rows = computeStandings(teams, fx, scores, "firsts");
  assert.deepEqual(rows.map((r) => r.team.id).sort(), ["c0t1", "c1t1", "c2t1"]);
  assert.equal(rows.find((r) => r.team.id === "c2t1").played, 1);
});

test("all compte la mi-temps unique comme un match, classement à la moyenne", () => {
  const rows = computeStandings(teams, fx, scores, "all");
  const c = rows.find((r) => r.team.id === "c2t1");
  assert.deepEqual([c.played, c.pts, c.avg], [2, 4, 2]);
  assert.equal(rows.length, 5);
  assert.equal(rows[0].team.id, "c2t1"); // avg 2 pour Champs et Noisy 1 ; diff/match 1,5 contre 0,5
});

test("les équipes sans match figurent avec des zéros", () => {
  for (const [scope, count] of [["firsts", 3], ["all", 5]]) {
    const rows = computeStandings(teams, fx, {}, scope);
    assert.equal(rows.length, count);
    for (const { team, ...stats } of rows) {
      assert.deepEqual(stats, { played: 0, won: 0, drawn: 0, lost: 0, pts: 0, tf: 0, ta: 0, diff: 0, avg: 0 });
    }
  }
});

test("0-0 validé = nul ; mi-temps non validée = match non compté", () => {
  assert.equal(matchResult(fx[0], { [fx[0].id]: { h1: done(0, 0), h2: { a: 0, b: 0, done: false } } }), null);
  assert.deepEqual(matchResult(fx[0], { [fx[0].id]: { h1: done(0, 0), h2: done(0, 0) } }), { a: 0, b: 0 });
});

test("mi-temps requises selon le mode ; « off » jamais compté", () => {
  const f = (mode) => ({ id: "x", a: "c0t1", b: "c1t1", mode });
  const both = { x: { h1: done(2, 0), h2: done(0, 1) } };
  assert.deepEqual(matchResult(f("full"), both), { a: 2, b: 1 });
  assert.deepEqual(matchResult(f("half1"), both), { a: 2, b: 0 });
  assert.deepEqual(matchResult(f("half2"), both), { a: 0, b: 1 });
  assert.equal(matchResult(f("half1"), { x: { h2: done(1, 0) } }), null);
  assert.equal(matchResult(f("half2"), { x: { h1: done(1, 0) } }), null);
  assert.equal(matchResult(f("full"), {}), null);
  assert.equal(matchResult(f("off"), both), null);
  for (const scope of ["firsts", "all"]) {
    const rows = computeStandings(teams, [f("off")], both, scope);
    assert.ok(rows.every((r) => r.played === 0));
  }
});

// Départage : A, B, C battent chacune une adversaire (3 points chacune).
// Les équipes sont données dans l'ordre C, B, A pour que le tri ait à agir.
function duel(results, scope) {
  const names = ["C", "B", "A"];
  const squad = [...names, ...names.map((n) => `x${n}`)].map((id) => ({ id, isFirst: true }));
  const fixtures = names.map((n) => ({ id: n, a: n, b: `x${n}`, mode: "full" }));
  const sheet = Object.fromEntries(
    names.map((n) => [n, { h1: done(...results[n]), h2: done(0, 0) }]),
  );
  return computeStandings(squad, fixtures, sheet, scope).filter((r) => names.includes(r.team.id));
}
const order = (rows) => rows.map((r) => r.team.id);

for (const scope of ["firsts", "all"]) {
  test(`départage ${scope} : différence d'essais avant essais marqués`, () => {
    const rows = duel({ A: [3, 0], B: [6, 4], C: [5, 4] }, scope);
    assert.deepEqual(order(rows), ["A", "B", "C"]);
  });

  test(`départage ${scope} : à différence égale, essais marqués`, () => {
    const rows = duel({ A: [4, 3], B: [3, 2], C: [2, 1] }, scope);
    assert.deepEqual(order(rows), ["A", "B", "C"]);
  });

  // diff = marqués - encaissés : à différence et marqués égaux, les encaissés
  // le sont forcément aussi. L'ordre d'entrée est alors conservé.
  test(`départage ${scope} : égalité parfaite, encaissés égaux, ordre d'entrée`, () => {
    const rows = duel({ A: [2, 1], B: [2, 1], C: [2, 1] }, scope);
    assert.deepEqual(rows.map((r) => r.ta), [1, 1, 1]);
    assert.deepEqual(order(rows), ["C", "B", "A"]);
  });
}

// A joue deux matchs, B un seul : les totaux favorisent A, les moyennes B.
test("all départage sur les valeurs par match, pas sur les totaux", () => {
  const squad = ["A", "B", "x", "y", "z"].map((id) => ({ id, isFirst: true }));
  const fixtures = [["A", "x"], ["A", "y"], ["B", "z"]].map(([a, b]) => ({ id: a + b, a, b, mode: "half1" }));
  const rank = (ax, ay, bz) =>
    order(computeStandings(squad, fixtures, { Ax: { h1: done(...ax) }, Ay: { h1: done(...ay) }, Bz: { h1: done(...bz) } }, "all"))
      .slice(0, 2);
  assert.deepEqual(rank([2, 0], [2, 0], [3, 0]), ["B", "A"]); // diff/match 2 contre 3
  assert.deepEqual(rank([3, 1], [3, 1], [5, 3]), ["B", "A"]); // marqués/match 3 contre 5
});

for (const scope of ["firsts", "all"]) {
  test(`${scope} : sans match, classé après toute équipe ayant joué, dans l'ordre de teams`, () => {
    const squad = ["z", "y", "A", "B"].map((id) => ({ id, isFirst: true }));
    const fixtures = [{ id: "AB", a: "A", b: "B", mode: "full" }];
    const sheet = { AB: { h1: done(2, 0), h2: done(0, 0) } };
    const rows = computeStandings(squad, fixtures, sheet, scope);
    assert.deepEqual([rows[1].pts, rows[1].diff], [0, -2]);
    assert.deepEqual(order(rows), ["A", "B", "z", "y"]);
  });
}

test("firsts ne compte que les rencontres « full », all compte aussi les mi-temps uniques", () => {
  const squad = ["A", "B", "C", "D"].map((id) => ({ id, isFirst: true }));
  const fixtures = [
    { id: "AB", a: "A", b: "B", mode: "half1" },
    { id: "CD", a: "C", b: "D", mode: "half2" },
  ];
  const sheet = { AB: { h1: done(1, 0) }, CD: { h2: done(0, 1) } };
  assert.ok(computeStandings(squad, fixtures, sheet, "firsts").every((r) => r.played === 0));
  assert.ok(computeStandings(squad, fixtures, sheet, "all").every((r) => r.played === 1));
});

test("scores absents (plateau neuf) : aucun match compté", () => {
  for (const empty of [undefined, null]) {
    assert.equal(matchResult(fx[0], empty), null);
    for (const scope of ["firsts", "all"]) {
      assert.ok(computeStandings(teams, fx, empty, scope).every((r) => r.played === 0));
    }
  }
});
