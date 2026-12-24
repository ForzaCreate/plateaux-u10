import test from "node:test";
import assert from "node:assert/strict";
import { buildTeams, generateFixtures, buildSeries, scheduleRotations, lighten, NOISY_COLORS, PALETTE } from "../js/fixtures.js";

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
    "c0t2-c1t2:full", "c0t2-c1t1:full", "c0t1-c1t2:full",
    "c2t1-c0t2:half1", "c2t1-c1t2:half2",
  ]);
  const s = buildSeries(fx);
  assert.equal(s.serie1.length, 7);
  assert.equal(s.serie1.at(-1), "c2t1-c0t2");
  assert.equal(s.serie2.at(-1), "c2t1-c1t2");
  assert.deepEqual(s.serie1.slice(0, -1), s.serie2.slice(0, -1));
});

// Ordre attendu, écrit avec les noms : D1 et D2 ont deux équipes, S une seule.
const REFERENCE = ["D11-D21:full", "S1-D11:full", "S1-D21:full", "D12-D22:full", "D12-D21:full", "D11-D22:full"];
const SAME_CLUB = ["D11-D12:full", "D21-D22:full"];
const HALVES = ["S1-D12:half1", "S1-D22:half2"]; // toujours en dernier

for (const [label, sizes, names] of [
  ["Champs saisi en club 2", [2, 1, 2], { D1: "c0", S: "c1", D2: "c2" }],
  ["Champs saisi en club 3", [2, 2, 1], { D1: "c0", D2: "c1", S: "c2" }],
  ["Noisy à une seule équipe", [1, 2, 2], { S: "c0", D1: "c1", D2: "c2" }],
]) {
  test(`2+2+1 : même ordre quel que soit le rang du club à une équipe (${label})`, () => {
    const expected = (list) => list.map((text) => text.replace(/(D1|D2|S)([12])/g, (_, club, num) => `${names[club]}t${num}`));
    const teams = buildTeams(clubs(...sizes));
    assert.deepEqual(ids(generateFixtures(teams, { sameClub: false })), expected([...REFERENCE, ...HALVES]));
    assert.deepEqual(ids(generateFixtures(teams, { sameClub: true })), expected([...REFERENCE, ...SAME_CLUB, ...HALVES]));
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

// --- 4 et 5 clubs ---

const squad = (sizes) => buildTeams(sizes.map((teams, i) => ({ name: `Club ${i + 1}`, teams, color: PALETTE[i] })));
// 1 ou 2 équipes pour chacun des 4 ou 5 clubs : toutes les combinaisons, dans tous les ordres de saisie.
const SIZES = [4, 5].flatMap((count) =>
  Array.from({ length: 2 ** count }, (_, bits) => Array.from({ length: count }, (_, i) => ((bits >> i) & 1) + 1)),
);
const shared = (f, g) => [f.a, f.b].some((id) => id === g.a || id === g.b);
const inARow = (fx) => fx.slice(1).filter((f, i) => shared(f, fx[i])).length;

test("4 et 5 clubs : nombre de rencontres, avec et sans l'exception", () => {
  for (const [sizes, without, withSame] of [
    [[1, 1, 1, 1], 6, 6],
    [[2, 1, 2, 1], 13, 15],
    [[2, 2, 2, 2], 24, 28],
    [[1, 1, 1, 1, 1], 10, 10],
    [[2, 2, 2, 2, 2], 40, 45],
  ]) {
    assert.equal(generateFixtures(squad(sizes), { sameClub: false }).length, without, String(sizes));
    assert.equal(generateFixtures(squad(sizes), { sameClub: true }).length, withSame, String(sizes));
  }
});

test("4 et 5 clubs : chaque paire permise une seule fois, en match complet, dans l'ordre annoncé", () => {
  const rank = ({ a, b }) => {
    if (a.slice(0, 2) === b.slice(0, 2)) return 3;
    const firsts = [a, b].filter((id) => id.endsWith("t1")).length;
    return { 2: 0, 0: 1, 1: 2 }[firsts];
  };
  for (const sizes of SIZES) {
    const teams = squad(sizes);
    for (const sameClub of [false, true]) {
      const label = `${sizes} ${sameClub}`;
      const fx = generateFixtures(teams, { sameClub });
      const wanted = teams.flatMap((x, i) =>
        teams.slice(i + 1).filter((y) => sameClub || x.club !== y.club).map((y) => [x.id, y.id].sort().join("-")),
      );
      assert.deepEqual(fx.map(({ a, b }) => [a, b].sort().join("-")).sort(), wanted.sort(), label);
      assert.ok(fx.every(({ id, a, b, mode }) => mode === "full" && id === `${a}-${b}`), label);
      const ranks = fx.map(rank);
      assert.deepEqual(ranks, [...ranks].sort(), label);
    }
  }
});

test("4 et 5 clubs : une équipe joue deux rencontres de suite le moins souvent possible", () => {
  // Minimum possible en respectant les rangs : à quatre équipes, chaque rencontre n'a qu'une rencontre
  // sans équipe commune ; à trois, aucune ; à cinq, un ordre sans aucune suite existe.
  for (const [sizes, least] of [
    [[1, 1, 1, 1], 2],
    [[2, 1, 1, 1], 4],
    [[2, 2, 1, 1], 3],
    [[2, 2, 2, 1], 4],
    [[2, 2, 2, 2], 4],
    [[1, 1, 1, 1, 1], 0],
    [[2, 1, 1, 1, 1], 3],
    [[2, 2, 1, 1, 1], 1],
    [[2, 2, 2, 1, 1], 2],
    [[2, 2, 2, 2, 1], 2],
    [[2, 2, 2, 2, 2], 0],
  ]) {
    assert.equal(inARow(generateFixtures(squad(sizes), { sameClub: false })), least, String(sizes));
  }
});

test("match sec : mêmes rencontres, même ordre, toutes d'une seule période", () => {
  for (const sizes of [[1, 1, 1], [2, 2, 1], [2, 1, 2, 1], [2, 2, 2, 2, 2]]) {
    const twice = generateFixtures(squad(sizes), { sameClub: false });
    const once = generateFixtures(squad(sizes), { sameClub: false, matchSec: true });
    assert.deepEqual(once, twice.map((fixture) => ({ ...fixture, mode: "half1" })), String(sizes));
  }
});

test("match sec, 5 clubs à 2 équipes : 40 rencontres en 20 rotations sur 2 terrains, jamais une équipe deux fois", () => {
  const list = generateFixtures(squad([2, 2, 2, 2, 2]), { sameClub: false, matchSec: true });
  const { serie1, serie2 } = buildSeries(list);
  assert.deepEqual([serie1.length, serie2.length], [40, 0]);
  const rotations = scheduleRotations(serie1, list, 2);
  assert.equal(rotations.length, 20);
  for (const rotation of rotations) assert.equal(new Set(rotation.flatMap((id) => id.split("-"))).size, 4);
});

test("noms : club à une équipe sans numéro", () => {
  const t = buildTeams(clubs(2, 2, 1));
  assert.deepEqual(t.map((x) => x.name), ["Noisy-le-Grand 1", "Noisy-le-Grand 2", "Neuilly 1", "Neuilly 2", "Champs"]);
});

test("lighten éclaircit vers le blanc, formes longue et courte", () => {
  assert.equal(lighten("#000000"), "#595959");
  assert.equal(lighten("#f00"), lighten("#ff0000"));
  assert.equal(lighten("#f00"), "#ff8282");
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

// CIELAB (blanc D65) et ΔE CIE76 : à peu près la distance que l'œil voit entre deux couleurs.
function lab(hex) {
  const [r, g, b] = hex
    .slice(1)
    .match(/../g)
    .map((pair) => parseInt(pair, 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const deltaE = (p, q) => Math.hypot(...lab(p).map((value, i) => value - lab(q)[i]));

const NAVY = "#172c48"; // --navy, style.css : les têtes d'écran et la rotation en cours
const SHOWN = [
  ...PALETTE.map((color) => [`${color}`, color]),
  ...PALETTE.map((color) => [`équipe 2 de ${color}`, lighten(color)]),
  ["Noisy 1", NOISY_COLORS.t1],
  ["Noisy 2", NOISY_COLORS.t2],
];
const [closest] = SHOWN.flatMap(([p, a], i) => SHOWN.slice(0, i).map(([q, b]) => ({ pair: `${q} / ${p}`, distance: deltaE(a, b) }))).sort(
  (p, q) => p.distance - q.distance,
);

const MIN_DISTANCE = 23; // l'ancienne palette descendait à 6,7 (noir éclairci contre gris)
test(`palette : 22 couleurs à ΔE ≥ ${MIN_DISTANCE} ; les plus proches, ${closest.pair}, à ${closest.distance.toFixed(1)}`, () => {
  assert.equal(SHOWN.length, 22);
  assert.ok(closest.distance >= MIN_DISTANCE, `${closest.pair} : ${closest.distance}`);
  for (const [name, color] of SHOWN) assert.ok(deltaE(color, NAVY) >= MIN_DISTANCE, `${name} se confond avec le marine`);
});

test("palette : chaque teinte d'équipe 2 est plus proche de son équipe 1 que de toute autre", () => {
  for (const color of PALETTE) {
    const own = deltaE(lighten(color), color);
    for (const other of [...PALETTE, NOISY_COLORS.t1].filter((candidate) => candidate !== color)) {
      assert.ok(own < deltaE(lighten(color), other), `${lighten(color)} : ${color} contre ${other}`);
    }
  }
});
