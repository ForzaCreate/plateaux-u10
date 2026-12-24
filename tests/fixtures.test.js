import test from "node:test";
import assert from "node:assert/strict";
import { buildTeams, generateFixtures, buildSeries, lighten, NOISY_COLORS, PALETTE } from "../js/fixtures.js";

const clubs = (n, m, c) => [
  { name: "Noisy-le-Grand", teams: n, color: "#00f" },
  { name: "Neuilly", teams: m, color: "#f00" },
  { name: "Champs", teams: c, color: "#fa0" },
];
const ids = (fx) => fx.map((f) => `${f.id}:${f.mode}`);

test("2+2+1 suit l'ordre donné par l’organisateur", () => {
  const fx = generateFixtures(buildTeams(clubs(2, 2, 1)), { sameClub: false });
  assert.deepEqual(ids(fx), [
    "c0t1-c1t1:full", "c2t1-c0t1:full", "c2t1-c1t1:full",
    "c2t1-c0t2:half1", "c2t1-c1t2:half2",
    "c0t2-c1t2:full", "c0t2-c1t1:full", "c0t1-c1t2:full",
  ]);
  const s = buildSeries(fx);
  assert.equal(s.serie1.length, 7);
  assert.equal(s.serie1[3], "c2t1-c0t2");
  assert.equal(s.serie2[3], "c2t1-c1t2");
  assert.deepEqual(s.serie1.filter((_, i) => i !== 3), s.serie2.filter((_, i) => i !== 3));
});

// Ordre attendu, écrit avec les noms : D1 et D2 ont deux équipes, S une seule.
const REFERENCE = ["D11-D21:full", "S1-D11:full", "S1-D21:full", "S1-D12:half1", "S1-D22:half2", "D12-D22:full", "D12-D21:full", "D11-D22:full"];
const SAME_CLUB = ["D11-D12:full", "D21-D22:full"];

for (const [label, sizes, names] of [
  ["Champs saisi en club 2", [2, 1, 2], { D1: "c0", S: "c1", D2: "c2" }],
  ["Champs saisi en club 3", [2, 2, 1], { D1: "c0", D2: "c1", S: "c2" }],
  ["Noisy à une seule équipe", [1, 2, 2], { S: "c0", D1: "c1", D2: "c2" }],
]) {
  test(`2+2+1 : même ordre quel que soit le rang du club à une équipe (${label})`, () => {
    const expected = (list) => list.map((text) => text.replace(/(D1|D2|S)([12])/g, (_, club, num) => `${names[club]}t${num}`));
    const teams = buildTeams(clubs(...sizes));
    assert.deepEqual(ids(generateFixtures(teams, { sameClub: false })), expected(REFERENCE));
    assert.deepEqual(ids(generateFixtures(teams, { sameClub: true })), expected([...REFERENCE, ...SAME_CLUB]));
  });
}

test("un seul club à deux équipes : même ordre quel que soit son rang", () => {
  const order = (sizes, names) =>
    generateFixtures(buildTeams(clubs(...sizes)), { sameClub: false }).map((f) => f.id.replace(/c\d/g, (club) => names[club]));
  const reference = order([2, 1, 1], { c0: "D", c1: "S", c2: "T" });
  assert.deepEqual(reference, ["St1-Dt1", "Tt1-Dt1", "St1-Tt1", "St1-Dt2", "Tt1-Dt2"]);
  assert.deepEqual(order([1, 2, 1], { c0: "S", c1: "D", c2: "T" }), reference);
  assert.deepEqual(order([1, 1, 2], { c0: "S", c1: "T", c2: "D" }), reference);
});

test("1+1+1 : trois matchs complets", () => {
  const fx = generateFixtures(buildTeams(clubs(1, 1, 1)), { sameClub: false });
  assert.equal(fx.length, 3);
  assert.ok(fx.every((f) => f.mode === "full"));
});

test("2+1+1 : 5 matchs complets, 6 avec l'exception", () => {
  const t = buildTeams(clubs(2, 1, 1));
  assert.equal(generateFixtures(t, { sameClub: false }).length, 5);
  const ex = generateFixtures(t, { sameClub: true });
  assert.equal(ex.length, 6);
  assert.equal(ex.at(-1).id, "c0t1-c0t2");
});

test("2+2+2 : 12 matchs complets, jamais deux équipes du même club", () => {
  const t = buildTeams(clubs(2, 2, 2));
  const fx = generateFixtures(t, { sameClub: false });
  assert.equal(fx.length, 12);
  assert.ok(fx.every((f) => f.a.slice(0, 2) !== f.b.slice(0, 2)));
});

test("noms : club à une équipe sans numéro", () => {
  const t = buildTeams(clubs(2, 2, 1));
  assert.deepEqual(t.map((x) => x.name), ["Noisy-le-Grand 1", "Noisy-le-Grand 2", "Neuilly 1", "Neuilly 2", "Champs"]);
});

test("lighten éclaircit vers le blanc, formes longue et courte", () => {
  assert.equal(lighten("#000000"), "#737373");
  assert.equal(lighten("#f00"), "#ff7373");
  assert.equal(lighten("#FFFFFF"), "#ffffff");
});

test("couleurs : Noisy bleu et vert, équipe 2 des autres clubs éclaircie", () => {
  assert.deepEqual(NOISY_COLORS, { t1: "#0072cf", t2: "#15803d" });
  const t = buildTeams(clubs(2, 2, 1));
  assert.deepEqual(t.map((x) => x.color), ["#0072cf", "#15803d", "#f00", lighten("#f00"), "#fa0"]);
});

test("palette : 10 couleurs distinctes, sans le bleu ni le vert de Noisy", () => {
  assert.equal(PALETTE.length, 10);
  assert.equal(new Set(PALETTE).size, 10);
  assert.ok(PALETTE.every((c) => /^#[0-9a-f]{6}$/.test(c)));
  assert.ok(!PALETTE.includes(NOISY_COLORS.t1) && !PALETTE.includes(NOISY_COLORS.t2));
});
