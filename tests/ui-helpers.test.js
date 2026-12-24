import { test } from "node:test";
import assert from "node:assert/strict";
import { NOISY_COLORS, PALETTE, buildSeries, buildTeams, generateFixtures, lighten } from "../js/fixtures.js";
import { computeStandings, countsForFirsts } from "../js/standings.js";
import { applyConfig, clubMarks, newPlateau, teamRenumbering } from "../js/state.js";
import {
  buildProgram,
  canMove,
  carryAdjustments,
  cleanFirstName,
  contrastColor,
  contrastRatio,
  currentRotation,
  deletedMessage,
  duplicateIndex,
  entryMatch,
  escapeHtml,
  fileName,
  formatAverage,
  formatSigned,
  formatTime,
  halfProgress,
  halfState,
  lockNotice,
  lostHalves,
  matchProgress,
  moveFixture,
  olderThan,
  parseRoute,
  plateauName,
  playOrder,
  recapText,
  refusalMessage,
  rememberNames,
  removeClubFrom,
  rotationCount,
  sameFixtures,
  setFixtureChoice,
  standingRanks,
  teamForm,
  durationText,
  estimateDuration,
  formatDuration,
  formatRange,
  programDuration,
} from "../js/ui-helpers.js";

const clubs = [
  { name: "Noisy-le-Grand", teams: 2, color: "#0072cf" },
  { name: "Neuilly", teams: 2, color: "#b91c1c" },
  { name: "Champs", teams: 1, color: "#facc15" },
];
const base = { clubs, terrains: 2, sameClub: false };
const fixtures = generateFixtures(buildTeams(clubs), { sameClub: false });
const ids = (list) => list.map((f) => f.id);

test("contrastColor : blanc sur bleu, noir sur jaune", () => {
  assert.equal(contrastColor("#0072cf"), "#ffffff");
  assert.equal(contrastColor("#facc15"), "#000000");
});

test("contrastColor atteint AA sur toutes les couleurs d'équipe", () => {
  const colors = [...Object.values(NOISY_COLORS), ...PALETTE, ...PALETTE.map(lighten)];
  for (const color of colors) {
    assert.ok(contrastRatio(color, contrastColor(color)) >= 4.5, color);
  }
});

test("moveFixture échange avec la voisine sans toucher à l'original", () => {
  const before = ids(fixtures);
  const moved = ids(moveFixture(fixtures, before[0], 1));
  assert.deepEqual(moved.slice(0, 2), [before[1], before[0]]);
  assert.deepEqual(ids(fixtures), before);
});

test("les deux rencontres d'une mi-temps se déplacent ensemble", () => {
  const half1 = fixtures.find((f) => f.mode === "half1").id;
  const half2 = fixtures.find((f) => f.mode === "half2").id;
  for (const id of [half1, half2]) {
    let moved = fixtures;
    for (let step = 0; step < 5; step += 1) moved = moveFixture(moved, id, -1);
    const { serie1, serie2 } = buildSeries(moved);
    assert.equal(serie1.indexOf(half1), 1);
    assert.deepEqual(serie2, serie1.map((other) => (other === half1 ? half2 : other)));
  }
});

test("une rencontre voisine saute la paire au lieu de la séparer", () => {
  const index = fixtures.findIndex((f) => f.mode === "half1");
  const moved = moveFixture(fixtures, fixtures[index - 1].id, 1);
  assert.deepEqual(moved.slice(index - 1, index + 2).map((f) => f.mode), ["half1", "half2", "full"]);
});

test("moveFixture et canMove s'arrêtent aux extrémités", () => {
  const [first, last] = [fixtures[0].id, fixtures.at(-1).id];
  assert.equal(canMove(fixtures, first, -1), false);
  assert.equal(canMove(fixtures, last, 1), false);
  assert.equal(canMove(fixtures, first, 1), true);
  assert.deepEqual(ids(moveFixture(fixtures, first, -1)), ids(fixtures));
});

test("la paire d'une mi-temps ferme les deux séries et ne descend pas plus bas", () => {
  for (const { id } of fixtures.filter((f) => f.mode !== "full")) {
    assert.equal(canMove(fixtures, id, 1), false);
    assert.equal(canMove(fixtures, id, -1), true);
    assert.deepEqual(moveFixture(moveFixture(fixtures, id, -1), id, 1), fixtures);
  }
  const { serie1, serie2 } = buildSeries(moveFixture(fixtures, fixtures[0].id, 1));
  assert.deepEqual([serie1.at(-1), serie2.at(-1)], ["c2t1-c0t2", "c2t1-c1t2"]);
});

test("setFixtureChoice : une mi-temps à la main se joue en première série", () => {
  const modes = (list) => list.map((f) => f.mode);
  const [first] = fixtures;
  assert.equal(setFixtureChoice(fixtures, first.id, "half")[0].mode, "half1");
  assert.equal(setFixtureChoice(fixtures, first.id, "off")[0].mode, "off");
  const half2 = fixtures.find((f) => f.mode === "half2");
  assert.deepEqual(modes(setFixtureChoice(fixtures, half2.id, "half")), modes(fixtures));
  assert.equal(first.mode, "full");
});

test("sameFixtures compare identifiants et modes dans l'ordre, pas l'ordre des clés", () => {
  const synced = fixtures.map(({ mode, id, b, a }) => ({ a, b, id, mode })); // Firebase trie les clés
  assert.ok(sameFixtures(synced, fixtures));
  assert.ok(!sameFixtures(moveFixture(fixtures, fixtures[0].id, 1), fixtures));
  assert.ok(!sameFixtures(setFixtureChoice(fixtures, fixtures[0].id, "off"), fixtures));
  assert.ok(!sameFixtures(fixtures.slice(1), fixtures));
});

// --- Ajustements conservés quand les équipes changent ---

const propose = (sizes, sameClub = false) =>
  generateFixtures(buildTeams(clubs.map((club, index) => ({ ...club, teams: sizes[index] }))), { sameClub });
const modes = (list) => list.map((f) => `${f.id}:${f.mode}`);

test("carryAdjustments : sans ajustement, l'ordre proposé s'applique", () => {
  const after = propose([2, 2, 2]);
  assert.deepEqual(carryAdjustments(fixtures, fixtures, after), { fixtures: after, lost: false });
});

test("carryAdjustments : un mode choisi à la main survit, même si la rencontre change de sens", () => {
  const adjusted = setFixtureChoice(fixtures, "c2t1-c0t1", "off");
  const { fixtures: kept, lost } = carryAdjustments(adjusted, fixtures, propose([2, 2, 2]));
  assert.equal(kept.find((f) => f.id === "c0t1-c2t1").mode, "off");
  assert.equal(kept.filter((f) => f.mode === "full").length, 11); // les demies automatiques redeviennent complètes
  assert.deepEqual(ids(kept), ids(propose([2, 2, 2])));
  assert.equal(lost, false);
});

test("carryAdjustments : l'ordre choisi survit, les nouvelles rencontres suivent leur voisine proposée", () => {
  const adjusted = moveFixture(fixtures, "c0t1-c1t2", -1);
  const after = propose([2, 2, 1], true);
  const { fixtures: kept, lost } = carryAdjustments(adjusted, fixtures, after);
  const added = ["c0t1-c0t2:full", "c1t1-c1t2:full"];
  assert.deepEqual(modes(kept).filter((text) => !added.includes(text)), modes(adjusted));
  assert.deepEqual([...ids(kept)].sort(), [...ids(after)].sort());
  assert.ok(ids(kept).indexOf("c0t1-c0t2") > ids(kept).indexOf("c0t1-c1t2"));
  assert.equal(lost, false);
});

test("carryAdjustments : les deux demies proposées restent côte à côte", () => {
  const before = propose([2, 2, 2]);
  const adjusted = [...before].reverse();
  const { fixtures: kept } = carryAdjustments(adjusted, before, fixtures);
  const first = kept.findIndex((f) => f.mode === "half1");
  assert.equal(kept[first + 1].mode, "half2");
  assert.deepEqual([...modes(kept)].sort(), [...modes(fixtures)].sort());
});

test("carryAdjustments : malgré un ordre choisi, une mi-temps qui vient d'être proposée se place en dernier", () => {
  for (const sizes of [[2, 2, 2], [2, 1, 1], [1, 2, 1]]) {
    const before = propose(sizes);
    const [first, ...others] = before;
    const { fixtures: kept } = carryAdjustments([...others, first], before, fixtures); // la première mise à la fin
    assert.deepEqual(modes(kept).slice(-2), ["c2t1-c0t2:half1", "c2t1-c1t2:half2"], String(sizes));
  }
});

test("carryAdjustments : une mi-temps remontée à la main garde sa place", () => {
  let adjusted = fixtures;
  for (let step = 0; step < 6; step += 1) adjusted = moveFixture(adjusted, "c2t1-c0t2", -1);
  const { fixtures: kept } = carryAdjustments(adjusted, fixtures, propose([2, 2, 1], true));
  assert.deepEqual(modes(kept).slice(0, 2), ["c2t1-c0t2:half1", "c2t1-c1t2:half2"]);
});

test("carryAdjustments signale les ajustements perdus avec leurs rencontres", () => {
  const after = propose([1, 2, 1]);
  const removed = setFixtureChoice(fixtures, "c0t2-c1t2", "off");
  assert.equal(carryAdjustments(removed, fixtures, after).lost, true);
  assert.deepEqual(carryAdjustments(removed, fixtures, after).fixtures, after);
  const kept = setFixtureChoice(fixtures, "c0t1-c1t1", "off");
  assert.equal(carryAdjustments(kept, fixtures, after).lost, false);
  assert.equal(carryAdjustments(moveFixture(fixtures, "c0t2-c1t2", -1), fixtures, after).lost, true);
});

const bigClubs = [...clubs, { name: "Torcy", teams: 1, color: "#7e22ce", key: "ktorcy" }, { name: "Meaux", teams: 1, color: "#111827", key: "kmeaux" }];
const proposeFor = (list) => generateFixtures(buildTeams(list), { sameClub: false });

test("carryAdjustments : un club ajouté, les ajustements des autres rencontres restent", () => {
  const adjusted = setFixtureChoice(fixtures, "c0t1-c1t1", "off");
  const after = proposeFor(bigClubs.slice(0, 4));
  const { fixtures: kept, lost } = carryAdjustments(adjusted, fixtures, after);
  assert.equal(kept.find((f) => f.id === "c0t1-c1t1").mode, "off");
  assert.equal(kept.filter((f) => f.mode === "full").length, after.length - 1);
  assert.equal(lost, false);
});

test("removeClubFrom : club 4 retiré, les ajustements du club 5 le suivent", () => {
  const before = proposeFor(bigClubs);
  const after = proposeFor(bigClubs.filter((_, index) => index !== 3));
  const carry = (adjusted) => carryAdjustments(removeClubFrom(adjusted, 3), removeClubFrom(before, 3), after);
  const ofMeaux = before.find(({ a, b }) => a === "c4t1" && b === "c0t1").id;
  const moved = carry(setFixtureChoice(before, ofMeaux, "off"));
  assert.deepEqual(moved.fixtures.filter((f) => f.mode === "off").map((f) => f.id), ["c3t1-c0t1"]);
  assert.equal(moved.lost, false);
  const ofTorcy = before.find(({ a, b }) => a === "c3t1" && b === "c0t1").id;
  const dropped = carry(setFixtureChoice(before, ofTorcy, "off"));
  assert.ok(dropped.fixtures.every((f) => f.mode === "full"));
  assert.equal(dropped.lost, true);
});

test("lostHalves : club 4 retiré, ses scores sont perdus, pas ceux du club 5 qui prend sa place", () => {
  const half = { a: 2, b: 1, done: true };
  const plateau = {
    ...newPlateau({ ...base, clubs: bigClubs }, "o", "p", 1),
    scores: { "c3t1-c0t1": { h1: half }, "c4t1-c0t1": { h1: half } },
  };
  const previous = { clubs: bigClubs, origins: [0, 1, 2, 4] };
  const after = applyConfig(plateau, { ...base, clubs: bigClubs.filter((_, index) => index !== 3), previous });
  assert.deepEqual(lostHalves(plateau, after, teamRenumbering(plateau, { clubs: after.config.clubs, previous })), [{ fixtureId: "c3t1-c0t1", half: "h1", a: 2, b: 1 }]);
});

test("rotationCount : par série, ou série par série si elles diffèrent", () => {
  const program = (first, second) => [first, second].map((count) => ({ rotations: Array(count).fill(["x"]) }));
  assert.equal(rotationCount(program(7, 7)), "7 rotations par série");
  assert.equal(rotationCount(program(1, 1)), "1 rotation par série");
  assert.equal(rotationCount(program(7, 1)), "7 rotations en première série, 1 en deuxième");
});

test("lostHalves : seules les rencontres dont une équipe disparaît perdent leurs scores", () => {
  const half = { a: 2, b: 1, done: true, by: "Paul", at: 5, uid: "u" };
  const plateau = {
    ...newPlateau(base, "o", "p", 1),
    scores: { "c0t1-c1t1": { h1: half, h2: half }, "c0t2-c1t2": { h1: half, h2: half } },
  };
  const after = (list) => applyConfig(plateau, { ...base, fixtures: list });
  assert.deepEqual(lostHalves(plateau, after(fixtures)), []);
  for (const choice of ["half", "off"]) {
    assert.deepEqual(lostHalves(plateau, after(setFixtureChoice(fixtures, "c0t1-c1t1", choice))), []);
  }
  const smaller = clubs.map((club, index) => (index === 1 ? { ...club, teams: 1 } : club));
  assert.deepEqual(lostHalves(plateau, applyConfig(plateau, { ...base, clubs: smaller })), [
    { fixtureId: "c0t2-c1t2", half: "h1", a: 2, b: 1 },
    { fixtureId: "c0t2-c1t2", half: "h2", a: 2, b: 1 },
  ]);
});

test("lostHalves reconnaît une rencontre dont le sens a changé", () => {
  const plateau = {
    ...newPlateau(base, "o", "p", 1),
    scores: { "c2t1-c0t1": { h1: { a: 2, b: 1, done: true } } },
  };
  const bigger = clubs.map((club) => ({ ...club, teams: 2 }));
  const after = applyConfig(plateau, { ...base, clubs: bigger });
  assert.ok(after.scores["c0t1-c2t1"]);
  assert.deepEqual(lostHalves(plateau, after), []);
});

test("duplicateIndex désigne le second club du doublon", () => {
  const named = (...names) => names.map((name) => ({ name }));
  assert.equal(duplicateIndex(named("A", "B", "C")), -1);
  assert.equal(duplicateIndex(named("A", "B", "b")), 2);
  assert.equal(duplicateIndex(named("A", "a", "C")), 1);
});

test("rememberNames : récents d'abord, sans doublon ni nom par défaut", () => {
  assert.deepEqual(rememberNames(["Champs", "Neuilly"], ["neuilly", "Club 3", "Torcy"]), ["neuilly", "Torcy", "Champs"]);
});

test("escapeHtml neutralise le balisage", () => {
  assert.equal(escapeHtml(`<b a="1">&'`), "&lt;b a=&quot;1&quot;&gt;&amp;&#39;");
});

test("parseRoute", () => {
  assert.deepEqual(parseRoute(""), { screen: "home" });
  assert.deepEqual(parseRoute("#/"), { screen: "home" });
  assert.deepEqual(parseRoute("#/nouveau"), { screen: "new" });
  assert.deepEqual(parseRoute("#/admin"), { screen: "admin" });
  assert.deepEqual(parseRoute("#/p/abc/setup"), { screen: "setup", id: "abc" });
  assert.deepEqual(parseRoute("#/p/abc"), { screen: "matchs", id: "abc" });
  assert.deepEqual(parseRoute("#/p/abc/inconnu"), { screen: "matchs", id: "abc" });
  assert.deepEqual(parseRoute("#/ailleurs"), { screen: "home" });
});

// --- Programme et saisie des scores ---

test("parseRoute : écran de saisie d'une mi-temps", () => {
  assert.deepEqual(parseRoute("#/p/abc/matchs/c0t1-c1t1/h2"), {
    screen: "saisie",
    id: "abc",
    fixtureId: "c0t1-c1t1",
    half: "h2",
  });
  for (const hash of ["#/p/abc/matchs/c0t1-c1t1", "#/p/abc/matchs/c0t1-c1t1/h3", "#/p/abc/matchs/x/h1"]) {
    assert.deepEqual(parseRoute(hash), { screen: "matchs", id: "abc" });
  }
});

const programConfig = {
  terrains: 1,
  fixtures: [
    { id: "c0t1-c1t1", a: "c0t1", b: "c1t1", mode: "full" },
    { id: "c2t1-c0t2", a: "c2t1", b: "c0t2", mode: "half1" },
    { id: "c2t1-c1t2", a: "c2t1", b: "c1t2", mode: "half2" },
    { id: "c0t2-c1t2", a: "c0t2", b: "c1t2", mode: "off" },
  ],
};

test("buildProgram : half1 en série 1, half2 en série 2, « off » absente", () => {
  const [first, second] = buildProgram(programConfig);
  assert.deepEqual([first.half, first.rotations], ["h1", [["c0t1-c1t1"], ["c2t1-c0t2"]]]);
  assert.deepEqual([second.half, second.rotations], ["h2", [["c0t1-c1t1"], ["c2t1-c1t2"]]]);
});

test("currentRotation : première rotation avec une mi-temps non validée", () => {
  const program = buildProgram(programConfig);
  const done = { a: 0, b: 0, done: true };
  assert.deepEqual(currentRotation(program, {}), { half: "h1", index: 0 });
  const scores = { "c0t1-c1t1": { h1: done } };
  assert.deepEqual(currentRotation(program, scores), { half: "h1", index: 1 });
  scores["c2t1-c0t2"] = { h1: done };
  assert.deepEqual(currentRotation(program, scores), { half: "h2", index: 0 });
  scores["c0t1-c1t1"].h2 = done;
  scores["c2t1-c1t2"] = { h2: { ...done, done: false } };
  assert.deepEqual(currentRotation(program, scores), { half: "h2", index: 1 });
  scores["c2t1-c1t2"].h2 = done;
  assert.equal(currentRotation(program, scores), null);
});

test("halfState : à jouer, en cours (même revenue à 0–0), validée", () => {
  assert.equal(halfState(undefined), "todo");
  assert.equal(halfState({ a: 0, b: 0, done: false, at: 1 }), "live");
  assert.equal(halfState({ a: 0, b: 0, done: true, at: 1 }), "done");
});

test("cleanFirstName : espaces retirés, 20 caractères au plus", () => {
  assert.equal(cleanFirstName("  Jean   Paul "), "Jean Paul");
  assert.equal(cleanFirstName("   "), "");
  assert.equal(cleanFirstName("x".repeat(25)).length, 20);
});

test("formatTime : heure à la française", () => {
  assert.equal(formatTime(new Date(2026, 11, 24, 9, 5).getTime() + 0.4), "9 h 05".replaceAll(" ", "\u00a0"));
});

test("lockNotice : qui peut corriger une mi-temps validée", () => {
  const half = { done: true, doneBy: "Paul", uid: "u-paul" };
  assert.equal(lockNotice(half, "u-camille"), "Validée par Paul. Seuls Paul et l’organisateur peuvent la corriger.");
  assert.equal(lockNotice(half, "u-paul"), "Validée par Paul. Seul Paul, l’organisateur, peut la corriger.");
});

test("entryMatch : la rencontre d'une saisie refusée, telle que la personne l'a vue", () => {
  const plateau = newPlateau({ ...base, clubs: bigClubs.filter((_, index) => index !== 3) }, "o", "p", 1); // sans Torcy
  const marks = clubMarks({ config: { clubs: bigClubs } });
  const match = (fixtureId, seen = marks) => entryMatch(plateau, { fixtureId, ...seen });
  assert.equal(match("c3t1-c0t1"), "Torcy (club retiré) – Noisy-le-Grand 1");
  assert.equal(match("c4t1-c0t1"), "Meaux – Noisy-le-Grand 1");
  assert.equal(match("c2t2-c0t1"), "Champs 2 (équipe retirée) – Noisy-le-Grand 1");
  assert.equal(match("c4t1-c0t1", {}), "équipe retirée – Noisy-le-Grand 1"); // saisie sans noms
  assert.equal(entryMatch(null, { fixtureId: "c3t1-c0t1", ...marks }), "Torcy – Noisy-le-Grand");
});

test("refusalMessage : rencontre, mi-temps et motif", () => {
  assert.equal(
    refusalMessage({ match: "Champs – Noisy 1", half: "h1", doneBy: "Paul", reason: "…" }),
    "Votre saisie sur Champs – Noisy 1 (1re mi-temps) n’a pas été enregistrée : mi-temps validée par Paul.",
  );
  assert.equal(
    refusalMessage({ match: "Champs – Noisy 1", half: "h2", reason: "Le serveur a refusé cette saisie." }),
    "Votre saisie sur Champs – Noisy 1 (2e mi-temps) n’a pas été enregistrée : le serveur a refusé cette saisie.",
  );
});

// --- Classements et résultats ---

test("formatAverage et formatSigned : écriture française", () => {
  assert.deepEqual([2, 4 / 3, 5 / 3, 0].map(formatAverage), ["2,00", "1,33", "1,67", "0,00"]);
  assert.deepEqual([3, 0, -12].map(formatSigned), ["+3", "0", "\u221212"]);
});

// results : { rencontre: [essais a, essais b] }, les équipes étant les deux lettres de la rencontre.
function ranking(results, scope, squad) {
  const done = (a, b) => ({ a, b, done: true });
  const fixtures = Object.keys(results).map((id) => ({ id, a: id[0], b: id[1], mode: "full" }));
  const sheet = Object.fromEntries(Object.entries(results).map(([id, score]) => [id, { h1: done(...score), h2: done(0, 0) }]));
  const rows = computeStandings([...squad].map((id) => ({ id, isFirst: true })), fixtures, sheet, scope);
  return rows.map((row, index) => `${standingRanks(rows, scope)[index] ?? "–"}${row.team.id}`).join(" ");
}

test("standingRanks : même rang à égalité parfaite, le suivant saute, aucun rang sans match", () => {
  for (const scope of ["firsts", "all"]) {
    assert.equal(ranking({ AB: [2, 1], CD: [2, 1] }, scope, "ABCDE"), "1A 1C 3B 3D –E", scope);
    assert.equal(ranking({ AB: [2, 1], CD: [3, 2] }, scope, "ABCD"), "1C 2A 3D 4B", scope);
  }
});

test("standingRanks : la moyenne compare des valeurs par match, pas des totaux", () => {
  const results = { AX: [2, 0], AY: [2, 0], BZ: [2, 0] };
  assert.equal(ranking(results, "all", "ABXYZ"), "1A 1B 3X 3Y 3Z");
  assert.equal(ranking(results, "firsts", "ABXYZ"), "1A 2B 3X 3Y 3Z");
});

test("countsForFirsts : rencontres complètes entre équipes 1 seulement", () => {
  const teams = buildTeams(clubs);
  const counted = generateFixtures(teams, { sameClub: true }).filter((f) => countsForFirsts(f, teams));
  assert.deepEqual(counted.map((f) => f.id), ["c0t1-c1t1", "c2t1-c0t1", "c2t1-c1t1"]);
  assert.equal(countsForFirsts({ ...counted[0], mode: "half1" }, teams), false);
});

test("playOrder : chaque rencontre une fois, à sa première apparition ; supprimées exclues", () => {
  const fixtures = generateFixtures(buildTeams(clubs), { sameClub: false }).map((f) =>
    f.id === "c0t2-c1t1" ? { ...f, mode: "off" } : f,
  );
  const ids = playOrder({ fixtures, terrains: 2 }).map((f) => f.id);
  const program = buildProgram({ fixtures, terrains: 2 });
  assert.deepEqual(ids.slice(0, -1), program[0].rotations.flat());
  assert.equal(ids.at(-1), "c2t1-c1t2"); // jouée seulement en deuxième série
});

test("matchProgress : accords", () => {
  assert.equal(matchProgress(0, 7), "0 match sur 7 terminé");
  assert.equal(matchProgress(1, 7), "1 match sur 7 terminé");
  assert.equal(matchProgress(3, 7), "3 matchs sur 7 terminés");
  assert.equal(matchProgress(7, 7), "Les 7 matchs sont terminés");
  assert.equal(matchProgress(1, 1), "Le match est terminé");
});

// --- Enregistrer un plateau ---

const CREATED = new Date(2026, 11, 24, 0, 5).getTime(); // juste après minuit : la date est celle du téléphone
const NOW = new Date(2026, 11, 24, 14, 32).getTime();
const validated = (a, b) => ({ a, b, done: true });

function savedPlateau(teams, names = ["Neuilly", "Champs"], scores = {}) {
  const plateau = newPlateau(
    {
      clubs: ["Noisy-le-Grand", ...names].map((name, index) => ({ name, teams: teams[index], color: PALETTE[index] })),
      terrains: 2,
      sameClub: false,
    },
    "u-camille",
    "p1",
    CREATED,
  );
  return { ...plateau, scores };
}

test("plateauName : date de création et noms des clubs", () => {
  assert.equal(plateauName(savedPlateau([2, 2, 1])), "Plateau du 24/12/2026 – Noisy-le-Grand, Neuilly, Champs");
});

test("plateauName : tous les clubs, jusqu'à cinq", () => {
  const plateau = savedPlateau([2, 1, 2, 1, 1], ["Neuilly", "Champs", "Torcy", "Meaux"]);
  assert.equal(plateauName(plateau), "Plateau du 24/12/2026 – Noisy-le-Grand, Neuilly, Champs, Torcy, Meaux");
});

test("fileName : aucun caractère interdit dans un nom de fichier", () => {
  assert.equal(fileName(savedPlateau([2, 2, 1])), "Plateau du 24-12-2026 – Noisy-le-Grand, Neuilly, Champs");
  assert.equal(
    fileName(savedPlateau([1, 1, 1], ['AS <Bry>/Villiers : "U10"?', "C\\S*|Meaux\t"])),
    "Plateau du 24-12-2026 – Noisy-le-Grand, AS Bry-Villiers U10, C-SMeaux",
  );
});

test("deletedMessage : nomme le plateau supprimé, s'il est encore connu", () => {
  assert.match(deletedMessage("Plateau du 24/12/2026 – Noisy-le-Grand"), /^Plateau du 24\/12\/2026 – Noisy-le-Grand a été supprimé : /);
  assert.match(deletedMessage(null), /^Un plateau a été supprimé : /);
});

test("teamForm : issues dans l'ordre des matchs, seulement ceux que compte chaque classement", () => {
  const plateau = savedPlateau([2, 2, 1], undefined, {
    "c0t1-c1t1": { h1: validated(2, 1), h2: validated(1, 1) },
    "c0t2-c1t2": { h1: validated(1, 2), h2: validated(0, 0) },
    "c2t1-c0t1": { h1: validated(1, 0), h2: { a: 4, b: 0, done: false } }, // pas encore terminé
    "c0t1-c1t2": { h1: validated(0, 1), h2: validated(1, 1) },
    "c2t1-c0t2": { h1: validated(0, 0) },
  });
  const form = (scope) => Object.fromEntries(teamForm(plateau, scope));
  assert.deepEqual(form("firsts"), { c0t1: ["won"], c0t2: [], c1t1: ["lost"], c1t2: [], c2t1: [] });
  assert.deepEqual(form("all"), { c0t1: ["won", "lost"], c0t2: ["lost", "drawn"], c1t1: ["lost"], c1t2: ["won", "won"], c2t1: ["drawn"] });
});

test("recapText : plateau en cours, deux classements", () => {
  const plateau = savedPlateau([2, 2, 1], undefined, {
    "c0t1-c1t1": { h1: validated(2, 1), h2: validated(1, 1) },
    "c2t1-c0t2": { h1: validated(0, 0) },
    "c2t1-c0t1": { h1: { a: 1, b: 0, done: false } },
    "c0t2-c1t2": { h1: validated(1, 2) },
  });
  assert.equal(
    recapText(plateau, NOW).replaceAll("\u00a0", " "),
    `Plateau du 24/12/2026 – Noisy-le-Grand, Neuilly, Champs
Situation à 14 h 32 le 24/12/2026

Classement « Équipes 1 »
1 match sur 3 terminé.
1er Noisy-le-Grand 1 : 3 pts, 1 joué (1 G, 0 N, 0 P), essais 3-2, diff +1
2e Neuilly 1 : 0 pt, 1 joué (0 G, 0 N, 1 P), essais 2-3, diff −1
Champs : pas encore de match

Classement « Général à la moyenne »
2 matchs sur 8 terminés.
1er Noisy-le-Grand 1 : moyenne 3,00, 3 pts, 1 joué (1 G, 0 N, 0 P), essais 3-2, diff +1
2e Noisy-le-Grand 2 : moyenne 1,00, 1 pt, 1 joué (0 G, 1 N, 0 P), essais 0-0, diff 0
2e Champs : moyenne 1,00, 1 pt, 1 joué (0 G, 1 N, 0 P), essais 0-0, diff 0
4e Neuilly 1 : moyenne 0,00, 0 pt, 1 joué (0 G, 0 N, 1 P), essais 2-3, diff −1
Neuilly 2 : pas encore de match

Résultats
Noisy-le-Grand 1 – Neuilly 1 : 2-1, 1-1 → 3-2
Noisy-le-Grand 2 – Neuilly 2 : 1-2, –
Champs – Noisy-le-Grand 1 : 1-0 en cours, –
Noisy-le-Grand 2 – Neuilly 1 : à jouer
Champs – Neuilly 1 : à jouer
Noisy-le-Grand 1 – Neuilly 2 : à jouer
Champs – Noisy-le-Grand 2 : 0-0 (1re mi-temps seulement)
Champs – Neuilly 2 : à jouer (2e mi-temps seulement)

Ne comptent pas dans « Équipes 1 » :
Noisy-le-Grand 2 – Neuilly 2
Noisy-le-Grand 2 – Neuilly 1
Noisy-le-Grand 1 – Neuilly 2
Champs – Noisy-le-Grand 2 (1re mi-temps seulement)
Champs – Neuilly 2 (2e mi-temps seulement)`,
  );
});

test("recapText : plateau terminé à une équipe par club, un seul classement, rien d'exclu", () => {
  const plateau = savedPlateau([1, 1, 1]);
  plateau.scores = Object.fromEntries(plateau.config.fixtures.map(({ id }) => [id, { h1: validated(1, 0), h2: validated(0, 0) }]));
  const text = recapText(plateau, NOW);
  assert.match(text, /\n\nClassement\nLes 3 matchs sont terminés\.\n1er /);
  assert.doesNotMatch(text, /moyenne|en cours|à jouer|Ne comptent pas/);
  assert.equal(text.match(/ : 1-0, 0-0 → 1-0/g).length, 3);
});

// --- Durée estimée ---

test("estimateDuration : mi-temps, plus 3 à 5 minutes entre deux rotations", () => {
  assert.deepEqual(estimateDuration(8, 7), { min: 77, max: 91 });
  assert.deepEqual(estimateDuration(1, 7), { min: 7, max: 7 });
  assert.deepEqual(estimateDuration(0, 7), { min: 0, max: 0 });
});

test("formatDuration et formatRange", () => {
  assert.equal(formatDuration(77), "1 h 17");
  assert.equal(formatDuration(45), "45 min");
  assert.equal(formatDuration(60), "1 h");
  assert.equal(formatDuration(62), "1 h 02");
  assert.equal(formatDuration(120), "2 h");
  assert.equal(formatRange({ min: 50, max: 60 }), "50 min à 1 h");
  assert.equal(formatRange({ min: 7, max: 7 }), "7 min");
});

test("programDuration : le reste ne compte que les rotations pas entièrement validées", () => {
  const config = { terrains: 2, fixtures: generateFixtures(buildTeams(clubs), { sameClub: false }) };
  const program = buildProgram(config);
  const scores = {};
  const validate = (half, rotation) => {
    for (const id of rotation) scores[id] = { ...scores[id], [half]: { a: 0, b: 0, done: true } };
  };
  assert.deepEqual(programDuration(program, scores, 7), { count: 8, total: { min: 77, max: 91 }, left: null });
  const [first, second, third, fourth] = program[0].rotations;
  validate("h1", first.slice(0, 1));
  assert.equal(programDuration(program, scores, 7).left, null, "un seul terrain a fini : la rotation continue");
  validate("h1", first);
  validate("h1", second);
  validate("h1", third);
  assert.deepEqual(programDuration(program, scores, 7).left, { min: 50, max: 60 });
  validate("h1", fourth);
  program[1].rotations.forEach((rotation) => validate("h2", rotation));
  assert.equal(programDuration(program, scores, 7).left, null, "tout est joué");
});

test("durationText : l'estimation de la mise en place", () => {
  const program = (count) => [{ half: "h1", rotations: Array.from({ length: count }, () => ["x"]) }];
  assert.equal(
    durationText(program(8), 7),
    "Durée estimée : environ 1 h 17 à 1 h 31 (8 rotations de 7 min, 3 à 5 min de battement entre deux)",
  );
  assert.equal(durationText(program(1), 7), "Durée estimée : environ 7 min (1 rotation de 7 min)");
  assert.equal(durationText(program(0), 7), "");
});

// --- Administration ---

test("halfProgress : les mi-temps du programme, et elles seules", () => {
  const clubs = [["Noisy-le-Grand", 2], ["Neuilly", 2], ["Champs", 1]].map(([name, teams]) => ({ name, teams, color: "#0072cf" }));
  const plateau = newPlateau({ clubs, terrains: 2, sameClub: false }, "u", "p", 1);
  assert.deepEqual(halfProgress(plateau), { done: 0, total: 14 });
  const program = buildProgram(plateau.config);
  assert.equal(halfProgress(plateau).total, program.flatMap(({ rotations }) => rotations.flat()).length);
  const [first, second] = plateau.config.fixtures;
  plateau.scores = { [first.id]: { h1: { done: true }, h2: { done: false } }, [second.id]: { h2: { done: true } }, ailleurs: { h1: { done: true } } };
  assert.deepEqual(halfProgress(plateau), { done: 2, total: 14 });
  second.mode = "half1"; // le score de la seconde mi-temps reste, mais ne compte plus
  assert.deepEqual(halfProgress(plateau), { done: 1, total: 13 });
  first.mode = "off";
  assert.deepEqual(halfProgress(plateau), { done: 0, total: 11 });
});

test("olderThan : strictement plus de 30 jours ; sans date connue, jamais", () => {
  const now = new Date(2026, 11, 24, 12).getTime();
  const day = 24 * 60 * 60 * 1000;
  const items = [now, now - 30 * day, now - 30 * day - 1, now - 90 * day, now + day, null].map((createdAt) => ({ createdAt }));
  assert.deepEqual(olderThan(items, 30, now), [items[2], items[3]]);
});
