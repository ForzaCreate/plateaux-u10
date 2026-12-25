import test from "node:test";
import assert from "node:assert/strict";
import { buildTeams, generateFixtures, buildSeries, pairFixtures, scheduleRotations, sortByRank, restingTeams } from "../js/fixtures.js";

function plateau(n, m, c) {
  const teams = buildTeams([
    { name: "Noisy-le-Grand", teams: n, color: "#00f" },
    { name: "Neuilly", teams: m, color: "#f00" },
    { name: "Champs", teams: c, color: "#fa0" },
  ]);
  // Dans l'ordre de départ : ces tests ne dépendent pas de l'ordre proposé (js/orders.js).
  const fx = sortByRank(pairFixtures(teams, { sameClub: false }), teams);
  return { teams, fx, s: buildSeries(fx) };
}

function assertValidOnTwoPitches(serie, fx) {
  const r = scheduleRotations(serie, fx, 2);
  assert.deepEqual([...r.flat()].sort(), [...serie].sort());
  for (const rot of r) {
    const teams = rot.flatMap((id) => {
      const f = fx.find((x) => x.id === id);
      return [f.a, f.b];
    });
    assert.equal(new Set(teams).size, teams.length);
    assert.ok(rot.length <= 2);
  }
  assert.equal(r[0][0], serie[0]);
}

test("1 terrain : une rencontre par rotation, ordre conservé", () => {
  const { fx, s } = plateau(2, 2, 1);
  const r = scheduleRotations(s.serie1, fx, 1);
  assert.deepEqual(r.flat(), s.serie1);
  assert.ok(r.every((x) => x.length === 1));
});

test("2 terrains, 2+2+1 : aucune équipe deux fois dans une rotation, tout est placé une fois", () => {
  const { fx, s } = plateau(2, 2, 1);
  assertValidOnTwoPitches(s.serie1, fx);
  assertValidOnTwoPitches(s.serie2, fx);
});

test("2 terrains, 2+2+2 : aucune équipe deux fois dans une rotation, tout est placé une fois", () => {
  const { fx, s } = plateau(2, 2, 2);
  assertValidOnTwoPitches(s.serie1, fx);
});

test("2+2+1 sur 2 terrains : 4 rotations par série, la rencontre d'une mi-temps dans la dernière", () => {
  const { fx, s } = plateau(2, 2, 1);
  const common = [["c0t1-c1t1", "c0t2-c1t2"], ["c2t1-c0t1", "c0t2-c1t1"], ["c2t1-c1t1", "c0t1-c1t2"]];
  assert.deepEqual(scheduleRotations(s.serie1, fx, 2), [...common, ["c2t1-c0t2"]]);
  assert.deepEqual(scheduleRotations(s.serie2, fx, 2), [...common, ["c2t1-c1t2"]]);
});

test("2+2+1 avec l'exception, 2 terrains : la rencontre d'une mi-temps reste dans la dernière rotation", () => {
  const { teams } = plateau(2, 2, 1);
  const fx = generateFixtures(teams, { sameClub: true });
  const { serie1, serie2 } = buildSeries(fx);
  for (const [serie, half] of [[serie1, "c2t1-c0t2"], [serie2, "c2t1-c1t2"]]) {
    const rotations = scheduleRotations(serie, fx, 2);
    assert.equal(rotations.length, 5);
    assert.ok(rotations.at(-1).includes(half));
  }
});

test("restingTeams : équipes absentes de la rotation, dans l'ordre des équipes", () => {
  const { teams, fx, s } = plateau(2, 2, 1);
  const r = scheduleRotations(s.serie1, fx, 2);
  const names = (rot) => restingTeams(rot, fx, teams).map((t) => t.name);
  assert.deepEqual(r[0], ["c0t1-c1t1", "c0t2-c1t2"]);
  assert.deepEqual(names(r[0]), ["Champs"]);
  assert.deepEqual(names(r.at(-1)), ["Noisy-le-Grand 1", "Neuilly 1", "Neuilly 2"]);
});

test("4 et 5 clubs, 2 terrains : aucune équipe deux fois dans une rotation, tout est placé une fois", () => {
  for (const [sizes, rotations] of [[[1, 1, 1, 1], 3], [[2, 1, 2, 1], 6], [[2, 2, 2, 2], 12], [[1, 1, 1, 1, 1], 5], [[2, 2, 2, 2, 2], 20]]) {
    const teams = buildTeams(sizes.map((count, i) => ({ name: `Club ${i + 1}`, teams: count, color: "#00f" })));
    for (const sameClub of [false, true]) {
      const fx = generateFixtures(teams, { sameClub });
      const { serie1, serie2 } = buildSeries(fx);
      assertValidOnTwoPitches(serie1, fx);
      assertValidOnTwoPitches(serie2, fx);
      if (!sameClub) assert.equal(scheduleRotations(serie1, fx, 2).length, rotations, String(sizes));
    }
  }
});

test("3 terrains : jusqu'à trois rencontres à la fois, aucune équipe deux fois", () => {
  const { teams } = plateau(2, 2, 2);
  const fx = generateFixtures(teams, { sameClub: false, terrains: 3 });
  const rotations = scheduleRotations(buildSeries(fx).serie1, fx, 3);
  assert.deepEqual(rotations.map((rotation) => rotation.length), [3, 3, 3, 3]);
  for (const rotation of rotations) assert.equal(new Set(rotation.flatMap((id) => id.split("-"))).size, 6);
  // Une rencontre passe devant une autre seulement si elle peut se jouer avec toutes celles déjà placées.
  const list = ["A-B", "A-C", "B-D", "C-D", "E-F"].map((id) => ({ id, a: id[0], b: id[2] }));
  assert.deepEqual(scheduleRotations(list.map(({ id }) => id), list, 3), [["A-B", "C-D", "E-F"], ["A-C", "B-D"]]);
});
