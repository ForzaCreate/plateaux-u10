import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTeams, generateFixtures } from "../js/fixtures.js";
import { computeStandings, isMatchSec, matchResult } from "../js/standings.js";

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

test("all compte la mi-temps unique pour un demi-match, classement à la moyenne", () => {
  const rows = computeStandings(teams, fx, scores, "all");
  const c = rows.find((r) => r.team.id === "c2t1"); // nul en match complet, victoire 3-0 en une mi-temps
  assert.deepEqual([c.played, c.won, c.drawn, c.lost, c.pts, c.avg], [1.5, 0.5, 1, 0, 2.5, 2.5 / 1.5]);
  assert.deepEqual([c.tf, c.ta, c.diff], [3, 0, 3], "les essais comptent tels quels");
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.slice(0, 2).map((r) => r.team.id), ["c0t1", "c2t1"]); // 4 pts en 2 matchs contre 2,5 en 1,5
});

const at = (rows, id) => rows.find((r) => r.team.id === id);

test("2+2+1 tout joué : l'exemple de la demande", () => {
  const sheet = Object.fromEntries(fx.map(({ id }) => [id, { h1: done(2, 1), h2: done(1, 1) }]));
  sheet["c2t1-c0t2"] = { h1: done(3, 0) };
  sheet["c2t1-c1t2"] = { h2: done(0, 0) };
  const all = computeStandings(teams, fx, sheet, "all");
  const champs = at(all, "c2t1");
  assert.deepEqual([champs.played, champs.won, champs.drawn, champs.lost, champs.pts], [3, 2.5, 0.5, 0, 8]);
  assert.equal(champs.avg.toFixed(2), "2.67");
  assert.deepEqual([champs.tf, champs.ta], [9, 4]);
  const noisy2 = at(all, "c0t2");
  assert.deepEqual([noisy2.played, noisy2.won, noisy2.lost, noisy2.pts, noisy2.avg], [2.5, 2, 0.5, 6, 2.4]);
  const firsts = computeStandings(teams, fx, sheet, "firsts");
  assert.deepEqual(firsts.map((r) => [r.team.id, r.played, r.pts]), [["c2t1", 2, 6], ["c0t1", 2, 3], ["c1t1", 2, 0]]);
});

test("isMatchSec : au moins une rencontre jouée, aucune complète", () => {
  const list = (...modes) => modes.map((mode) => ({ mode }));
  assert.equal(isMatchSec(list("half1", "half1", "off")), true);
  assert.equal(isMatchSec(list("half1", "half2")), true);
  assert.equal(isMatchSec(list("half1", "full")), false);
  assert.equal(isMatchSec(list("off", "off")), false, "tout supprimé : aller-retour");
  assert.equal(isMatchSec([]), false);
});

for (const sizes of [[2, 2, 1], [2, 2, 2, 2, 2]]) {
  test(`match sec, ${sizes.length} clubs : chaque rencontre compte pour un match entier, dans les deux classements`, () => {
    const squad = buildTeams(sizes.map((count, index) => ({ name: `Club ${index}`, teams: count, color: "#b91c1c" })));
    const list = generateFixtures(squad, { sameClub: false, matchSec: true });
    const sheet = Object.fromEntries(list.map(({ id }) => [id, { h1: done(2, 1), h2: done(0, 9) }])); // h2 : reste d'un aller-retour
    const all = computeStandings(squad, list, sheet, "all");
    for (const row of all) {
      const own = list.filter(({ a, b }) => [a, b].includes(row.team.id));
      assert.equal(row.played, own.length);
      assert.equal(row.pts, 3 * own.filter(({ a }) => a === row.team.id).length);
    }
    const firsts = computeStandings(squad, list, sheet, "firsts");
    assert.equal(firsts.length, sizes.length);
    assert.ok(firsts.every((row) => row.played === sizes.length - 1));
  });
}

test("match sec : une rencontre repassée en « Complet » rend le plateau mixte", () => {
  const list = generateFixtures(teams, { sameClub: false, matchSec: true });
  const mixed = list.map((f) => (f.id === "c0t1-c1t1" ? { ...f, mode: "full" } : f));
  const sheet = Object.fromEntries(list.map(({ id }) => [id, { h1: done(1, 0), h2: done(1, 0) }]));
  const noisy = at(computeStandings(teams, mixed, sheet, "all"), "c0t1"); // un complet et deux demies
  assert.deepEqual([noisy.played, noisy.won, noisy.lost, noisy.pts, noisy.avg], [2, 1.5, 0.5, 4.5, 2.25]);
  const firsts = computeStandings(teams, mixed, sheet, "firsts");
  assert.deepEqual(firsts.map((r) => [r.team.id, r.played]), [["c0t1", 1], ["c1t1", 1], ["c2t1", 0]]);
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

for (const scope of ["firsts", "total", "all"]) {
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

for (const scope of ["firsts", "total", "all"]) {
  test(`${scope} : sans match, classé après toute équipe ayant joué, dans l'ordre de teams`, () => {
    const squad = ["z", "y", "A", "B"].map((id) => ({ id, isFirst: true }));
    const fixtures = [{ id: "AB", a: "A", b: "B", mode: "full" }];
    const sheet = { AB: { h1: done(2, 0), h2: done(0, 0) } };
    const rows = computeStandings(squad, fixtures, sheet, scope);
    assert.deepEqual([rows[1].pts, rows[1].diff], [0, -2]);
    assert.deepEqual(order(rows), ["A", "B", "z", "y"]);
  });
}

test("plateau mixte : firsts ne compte que les rencontres « full », all compte aussi les demies", () => {
  const squad = ["A", "B", "C", "D"].map((id) => ({ id, isFirst: true }));
  const fixtures = [
    { id: "AB", a: "A", b: "B", mode: "half1" },
    { id: "CD", a: "C", b: "D", mode: "half2" },
    { id: "AC", a: "A", b: "C", mode: "full" }, // pas encore jouée : le poids dépend du programme, pas des scores
  ];
  const sheet = { AB: { h1: done(1, 0) }, CD: { h2: done(0, 1) } };
  assert.ok(computeStandings(squad, fixtures, sheet, "firsts").every((r) => r.played === 0));
  assert.ok(computeStandings(squad, fixtures, sheet, "all").every((r) => r.played === 0.5));
  const alone = fixtures.map((f) => (f.id === "AC" ? { ...f, mode: "off" } : f));
  for (const scope of ["firsts", "all"]) {
    assert.ok(computeStandings(squad, alone, sheet, scope).every((r) => r.played === 1), "sans rencontre complète : match sec");
  }
});

// Trois équipes 2 (Noisy 2, Neuilly 2, Meaux 2) et Champs, qui n'a qu'une équipe.
const levelTeams = buildTeams([
  { name: "Noisy-le-Grand", teams: 2 },
  { name: "Neuilly", teams: 2, color: "#b91c1c" },
  { name: "Champs", teams: 1, color: "#facc15" },
  { name: "Meaux", teams: 2, color: "#111827" },
]);
const seconds = (list, sheet) =>
  computeStandings(levelTeams, list, sheet, "seconds").map((r) => [r.team.name, r.played, r.won, r.drawn, r.lost, r.pts, r.tf, r.ta, r.diff]);

test("par niveau : « Équipes 2 », calculé à la main", () => {
  const list = generateFixtures(levelTeams, { sameClub: false, levels: true });
  const sheet = {
    "c0t2-c1t2": { h1: done(2, 1), h2: done(0, 1) }, // Noisy 2 – Neuilly 2 : 2-2
    "c0t2-c3t2": { h1: done(1, 0), h2: done(3, 1) }, // Noisy 2 – Meaux 2 : 4-1
    "c1t2-c3t2": { h1: done(0, 2), h2: done(1, 1) }, // Neuilly 2 – Meaux 2 : 1-3
    "c0t1-c1t1": { h1: done(9, 0), h2: done(9, 0) }, // entre équipes 1 : ne compte pas ici
  };
  assert.deepEqual(seconds(list, sheet), [
    ["Noisy-le-Grand 2", 2, 1, 1, 0, 4, 6, 3, 3],
    ["Meaux 2", 2, 1, 0, 1, 3, 4, 5, -1],
    ["Neuilly 2", 2, 0, 1, 1, 1, 3, 5, -2],
  ]);
  const firsts = computeStandings(levelTeams, list, sheet, "firsts");
  assert.deepEqual(firsts.map((r) => [r.team.id, r.played, r.pts]), [["c0t1", 1, 3], ["c1t1", 1, 0], ["c2t1", 0, 0], ["c3t1", 0, 0]]);
  // Une mi-temps seule, choisie à la main, n'y compte pas plus que dans « Équipes 1 ».
  const cut = list.map((f) => (f.id === "c0t2-c1t2" ? { ...f, mode: "half1" } : f));
  assert.deepEqual(seconds(cut, sheet).map(([name, played, , , , pts]) => [name, played, pts]), [["Noisy-le-Grand 2", 1, 3], ["Meaux 2", 2, 3], ["Neuilly 2", 1, 0]]);
});

test("par niveau en match sec : « Équipes 2 » compte chaque rencontre en entier", () => {
  const list = generateFixtures(levelTeams, { sameClub: false, matchSec: true, levels: true });
  const sheet = { "c0t2-c1t2": { h1: done(1, 0) }, "c0t2-c3t2": { h1: done(0, 0) } };
  assert.deepEqual(seconds(list, sheet), [
    ["Noisy-le-Grand 2", 2, 1, 1, 0, 4, 1, 0, 1],
    ["Meaux 2", 1, 0, 1, 0, 1, 0, 0, 0],
    ["Neuilly 2", 1, 0, 0, 1, 0, 0, 1, -1],
  ]);
});

test("scores absents (plateau neuf) : aucun match compté", () => {
  for (const empty of [undefined, null]) {
    assert.equal(matchResult(fx[0], empty), null);
    for (const scope of ["firsts", "all"]) {
      assert.ok(computeStandings(teams, fx, empty, scope).every((r) => r.played === 0));
    }
  }
});

// Une équipe seule joue une demie contre chaque équipe 2. S gagne tous ses matchs (1-0 par mi-temps), les autres font 0-0.
function playAll(sizes, winner) {
  const squad = buildTeams(sizes.map((count, i) => ({ name: `Club ${i}`, teams: count, color: "#000000" })));
  const list = generateFixtures(squad, { sameClub: false });
  const sheet = Object.fromEntries(
    list.map(({ id, a, b, mode }) => {
      const half = done(Number(a === winner), Number(b === winner));
      return [id, { ...(mode !== "half2" && { h1: half }), ...(mode !== "half1" && { h2: half }) }];
    }),
  );
  const figures = (scope) =>
    Object.fromEntries(computeStandings(squad, list, sheet, scope).map((r) => [r.team.id, [r.played, r.won, r.drawn, r.lost, r.pts, r.tf, r.ta]]));
  return { all: figures("all"), firsts: figures("firsts") };
}

test("2+2+2+1 tout joué, calculé à la main", () => {
  const { all, firsts } = playAll([2, 2, 2, 1], "c3t1");
  assert.deepEqual(all.c3t1, [4.5, 4.5, 0, 0, 13.5, 9, 0]); // 3 complets et 3 demies
  for (const id of ["c0t1", "c1t1", "c2t1"]) assert.deepEqual(all[id], [5, 0, 4, 1, 4, 0, 2], id);
  for (const id of ["c0t2", "c1t2", "c2t2"]) assert.deepEqual(all[id], [4.5, 0, 4, 0.5, 4, 0, 1], id);
  assert.deepEqual(firsts, { c3t1: [3, 3, 0, 0, 9, 6, 0], c0t1: [3, 0, 2, 1, 2, 0, 2], c1t1: [3, 0, 2, 1, 2, 0, 2], c2t1: [3, 0, 2, 1, 2, 0, 2] });
});

test("2+2+1+1 tout joué, calculé à la main", () => {
  const { all, firsts } = playAll([2, 2, 1, 1], "c2t1");
  assert.deepEqual(all.c2t1, [4, 4, 0, 0, 12, 8, 0]); // 3 complets et 2 demies
  assert.deepEqual(all.c3t1, [4, 0, 3, 1, 3, 0, 2]); // 3 complets et 2 demies
  for (const id of ["c0t1", "c1t1"]) assert.deepEqual(all[id], [4, 0, 3, 1, 3, 0, 2], id);
  for (const id of ["c0t2", "c1t2"]) assert.deepEqual(all[id], [3, 0, 2.5, 0.5, 2.5, 0, 1], id);
  assert.deepEqual(firsts.c2t1, [3, 3, 0, 0, 9, 6, 0]);
  for (const id of ["c0t1", "c1t1", "c3t1"]) assert.deepEqual(firsts[id], [3, 0, 2, 1, 2, 0, 2], id);
});

test("2 clubs à deux équipes : « Équipes 1 » tient en deux lignes, un seul match", () => {
  const { all, firsts } = playAll([2, 2], "c0t1");
  assert.deepEqual(firsts, { c0t1: [1, 1, 0, 0, 3, 2, 0], c1t1: [1, 0, 0, 1, 0, 0, 2] });
  assert.deepEqual(all.c0t1, [2, 2, 0, 0, 6, 4, 0]);
});

test("total : toutes les équipes au total des points, une seule mi-temps vaut un demi-match", () => {
  // A : deux victoires et une demi-victoire ; B : une victoire en un match, meilleure à la moyenne par la différence.
  const squad = ["A", "B", "x", "y", "z"].map((id) => ({ id, isFirst: id === "A" }));
  const list = [["A", "x", "full"], ["A", "y", "full"], ["A", "z", "half1"], ["B", "x", "full"], ["y", "z", "off"]].map(([a, b, mode]) => ({ id: a + b, a, b, mode }));
  const sheet = {
    Ax: { h1: done(1, 0), h2: done(0, 0) },
    Ay: { h1: done(1, 0), h2: done(0, 0) },
    Az: { h1: done(1, 0) },
    Bx: { h1: done(4, 0), h2: done(1, 0) },
    yz: { h1: done(9, 0), h2: done(9, 0) },
  };
  const rows = computeStandings(squad, list, sheet, "total");
  assert.deepEqual(rows.map((r) => [r.team.id, r.played, r.won, r.pts, r.tf, r.ta]), [
    ["A", 2.5, 2.5, 7.5, 3, 0],
    ["B", 1, 1, 3, 5, 0],
    ["y", 1, 0, 0, 0, 1],
    ["z", 0.5, 0, 0, 0, 1],
    ["x", 2, 0, 0, 0, 6],
  ]);
  assert.equal(computeStandings(squad, list, sheet, "all")[0].team.id, "B", "à la moyenne, B passe devant");
});
