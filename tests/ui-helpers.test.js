import { test } from "node:test";
import assert from "node:assert/strict";
import { NOISY_COLORS, PALETTE, buildSeries, buildTeams, generateFixtures, lighten, pairFixtures, sortByRank } from "../js/fixtures.js";
import { computeStandings, countsFor, isMatchSec } from "../js/standings.js";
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
  formatCount,
  formatSigned,
  formatTime,
  halfProgress,
  halfState,
  halfTitle,
  lengthChanges,
  levelChanges,
  lockNotice,
  lostHalves,
  matchProgress,
  moveFixture,
  olderThan,
  parseRoute,
  plateauName,
  plateauStandings,
  playOrder,
  progressText,
  recapText,
  refusalMessage,
  rememberNames,
  removeClubFrom,
  rotationCount,
  scoreChanges,
  sameFixtures,
  setFixtureChoice,
  standingRanks,
  switchFormat,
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
// Rencontres de 2 + 2 + 1 dans leur ordre de départ : ces tests ne dépendent pas de l'ordre proposé (js/orders.js).
const inStartOrder = (teams, options) => sortByRank(pairFixtures(teams, options), teams);
const fixtures = inStartOrder(buildTeams(clubs), { sameClub: false });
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

test("setFixtureChoice : une demie remise à la main reprend la série proposée", () => {
  const half2 = fixtures.find((f) => f.mode === "half2");
  const full = setFixtureChoice(fixtures, half2.id, "full");
  assert.deepEqual(setFixtureChoice(full, half2.id, "half", "half2"), fixtures);
});

test("carryAdjustments : sans ordre choisi à la main, les rencontres restantes sont rangées par arrange", () => {
  const after = propose([2, 2, 2]);
  const adjusted = setFixtureChoice(fixtures, "c0t2-c1t2", "off");
  const received = [];
  const arrange = (list) => (received.push(...modes(list)), [...list].reverse());
  const { fixtures: kept } = carryAdjustments([...adjusted].reverse(), fixtures, after, { reordered: false, arrange });
  assert.deepEqual(received, modes(setFixtureChoice(after, "c0t2-c1t2", "off")), "le mode choisi suit, l'ordre de départ est ignoré");
  assert.deepEqual(modes(kept), received.reverse());
});

test("carryAdjustments : un « Complet » choisi contre une équipe 2 reste, les demies proposées suivent la proposition", () => {
  const swap = { half1: "half2", half2: "half1" };
  const after = fixtures.map((fixture) => ({ ...fixture, mode: swap[fixture.mode] ?? fixture.mode }));
  const chosen = setFixtureChoice(fixtures, "c2t1-c0t2", "full");
  const { fixtures: kept, lost } = carryAdjustments(chosen, fixtures, after);
  assert.deepEqual([kept, lost], [setFixtureChoice(after, "c2t1-c0t2", "full"), false]);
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
  const after = propose([2, 2, 1], true).map((fixture) => ({ ...fixture, mode: fixtures.find(({ id }) => id === fixture.id)?.mode ?? "full" }));
  const { fixtures: kept, lost } = carryAdjustments(adjusted, fixtures, after);
  const added = ["c0t1-c0t2:full", "c1t1-c1t2:full"];
  assert.deepEqual(modes(kept).filter((text) => !added.includes(text)), modes(adjusted));
  assert.deepEqual([...ids(kept)].sort(), [...ids(after)].sort());
  const before = (id) => ids(after)[ids(after).indexOf(id) - 1];
  for (const id of ["c0t1-c0t2", "c1t1-c1t2"]) assert.equal(ids(kept)[ids(kept).indexOf(id) - 1], before(id));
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
  const lastFirst = ([first, ...others]) => [...others, first];
  const all = propose([2, 2, 2]);
  assert.deepEqual(modes(carryAdjustments(lastFirst(all), all, fixtures).fixtures).slice(-2), ["c2t1-c0t2:half1", "c2t1-c1t2:half2"]);
  // Champs jouait déjà une demie contre l'une des équipes 2 : elle garde sa place, seule l'autre est nouvelle.
  for (const [sizes, known] of [[[2, 1, 1], "c2t1-c0t2"], [[1, 2, 1], "c2t1-c1t2"]]) {
    const before = propose(sizes).map((fixture) => (fixture.id === known ? { ...fixture, mode: "half1" } : fixture));
    const moved = lastFirst(before);
    const { fixtures: kept } = carryAdjustments(moved, before, fixtures);
    assert.equal(ids(kept).at(-1), known === "c2t1-c0t2" ? "c2t1-c1t2" : "c2t1-c0t2", String(sizes));
    const common = ids(moved).filter((id) => ids(kept).includes(id));
    assert.deepEqual(ids(kept).filter((id) => common.includes(id)), common, String(sizes));
  }
});

test("carryAdjustments : une mi-temps remontée à la main garde sa place", () => {
  let adjusted = fixtures;
  for (let step = 0; step < 6; step += 1) adjusted = moveFixture(adjusted, "c2t1-c0t2", -1);
  const after = propose([2, 2, 1], true).map((fixture) => ({ ...fixture, mode: fixtures.find(({ id }) => id === fixture.id)?.mode ?? "full" }));
  const { fixtures: kept } = carryAdjustments(adjusted, fixtures, after);
  const added = ["c0t1-c0t2", "c1t1-c1t2"];
  assert.deepEqual(modes(kept.filter(({ id }) => !added.includes(id))).slice(0, 2), ["c2t1-c0t2:half1", "c2t1-c1t2:half2"]);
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

test("carryAdjustments : un ordre inconnu n'est un ajustement perdu que s'il a été fait ici ; une demie de l'autre série n'en est pas un", () => {
  const after = fixtures.filter(({ id }) => !id.includes("c2t1"));
  const shuffled = [...fixtures].reverse();
  assert.equal(carryAdjustments(shuffled, fixtures, after, { reordered: true, moved: false }).lost, false);
  assert.equal(carryAdjustments(shuffled, fixtures, after, { reordered: true, moved: true }).lost, true);
  const swapped = fixtures.map((f) => ({ ...f, mode: { half1: "half2", half2: "half1" }[f.mode] ?? f.mode }));
  assert.equal(carryAdjustments(swapped, fixtures, after).lost, false);
  const off = fixtures.map((f) => (f.id === "c2t1-c0t1" ? { ...f, mode: "off" } : f));
  assert.equal(carryAdjustments(off, fixtures, after, { reordered: true, moved: false }).lost, true);
});

test("carryAdjustments : un club ajouté, les ajustements des autres rencontres restent", () => {
  const adjusted = setFixtureChoice(fixtures, "c0t1-c1t1", "off");
  const after = proposeFor(bigClubs.slice(0, 4));
  const { fixtures: kept, lost } = carryAdjustments(adjusted, fixtures, after);
  assert.equal(kept.find((f) => f.id === "c0t1-c1t1").mode, "off");
  assert.deepEqual(modes(kept.filter((f) => f.mode !== "off")).sort(), modes(after.filter((f) => f.id !== "c0t1-c1t1")).sort());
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
  assert.deepEqual(dropped.fixtures, after);
  assert.equal(dropped.lost, true);
});

test("removeClubFrom : club 2 retiré de trois, les ajustements du club 3 le suivent", () => {
  const before = propose([2, 2, 2]);
  const after = generateFixtures(buildTeams([{ ...clubs[0] }, { ...clubs[2], teams: 2 }]), { sameClub: false });
  const adjusted = setFixtureChoice(setFixtureChoice(before, "c0t1-c2t2", "off"), "c0t2-c2t1", "half");
  const { fixtures: kept, lost } = carryAdjustments(removeClubFrom(adjusted, 1), removeClubFrom(before, 1), after, { reordered: false });
  assert.deepEqual(modes(kept).sort(), ["c0t1-c0t2:full", "c0t1-c1t1:full", "c0t1-c1t2:off", "c0t2-c1t1:half1", "c0t2-c1t2:full", "c1t1-c1t2:full"]);
  assert.equal(lost, false);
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
  assert.equal(rotationCount([{ rotations: Array(20).fill(["x"]) }], true), "20 rotations");
  assert.equal(rotationCount([{ rotations: [["x"]] }], true), "1 rotation");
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
  assert.equal(lockNotice(half, "u-camille", true), "Validé par Paul. Seuls Paul et l’organisateur peuvent le corriger.");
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

test("countsFor « firsts » : rencontres complètes entre équipes 1 seulement", () => {
  const teams = buildTeams(clubs);
  const counted = generateFixtures(teams, { sameClub: true }).filter((f) => countsFor("firsts", f, teams));
  assert.deepEqual(counted.map((f) => f.id).sort(), ["c0t1-c1t1", "c2t1-c0t1", "c2t1-c1t1"]);
  const half = { ...counted[0], mode: "half1" };
  assert.equal(countsFor("firsts", half, teams), false);
  assert.equal(countsFor("firsts", half, teams, true), true, "match sec");
  assert.equal(countsFor("firsts", { ...half, mode: "off" }, teams, true), false);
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
  plateau.config.fixtures = inStartOrder(buildTeams(plateau.config.clubs), { sameClub: false });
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

test("recapText : plateau en cours, les quatre classements", () => {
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

Classement « Général »
2 matchs sur 8 terminés.
Une rencontre d’une seule mi-temps compte pour un demi-match.
1er Noisy-le-Grand 1 : 3 pts, 1 joué (1 G, 0 N, 0 P), essais 3-2, diff +1
2e Noisy-le-Grand 2 : 0,5 pt, 0,5 joué (0 G, 0,5 N, 0 P), essais 0-0, diff 0
2e Champs : 0,5 pt, 0,5 joué (0 G, 0,5 N, 0 P), essais 0-0, diff 0
4e Neuilly 1 : 0 pt, 1 joué (0 G, 0 N, 1 P), essais 2-3, diff −1
Neuilly 2 : pas encore de match

Classement « Équipes 1 »
1 match sur 3 terminé.
1er Noisy-le-Grand 1 : 3 pts, 1 joué (1 G, 0 N, 0 P), essais 3-2, diff +1
2e Neuilly 1 : 0 pt, 1 joué (0 G, 0 N, 1 P), essais 2-3, diff −1
Champs : pas encore de match

Classement « Équipes 2 »
0 match sur 1 terminé.
Noisy-le-Grand 2 : pas encore de match
Neuilly 2 : pas encore de match

Classement « Général à la moyenne »
2 matchs sur 8 terminés.
1er Noisy-le-Grand 1 : moyenne 3,00, 3 pts, 1 joué (1 G, 0 N, 0 P), essais 3-2, diff +1
2e Noisy-le-Grand 2 : moyenne 1,00, 0,5 pt, 0,5 joué (0 G, 0,5 N, 0 P), essais 0-0, diff 0
2e Champs : moyenne 1,00, 0,5 pt, 0,5 joué (0 G, 0,5 N, 0 P), essais 0-0, diff 0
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

Ne comptent ni dans « Équipes 1 », ni dans « Équipes 2 » :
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

// --- Match sec : une seule période par rencontre ---

const once = generateFixtures(buildTeams(clubs), { sameClub: false, matchSec: true });

test("formatCount : une décimale seulement si nécessaire", () => {
  assert.deepEqual([0, 3, 2.5, 0.5, 10.5].map(formatCount), ["0", "3", "2,5", "0,5", "10,5"]);
});

test("switchFormat : chaque rencontre passe en match sec, puis le programme aller-retour revient", () => {
  const sec = switchFormat(fixtures, fixtures, once);
  assert.deepEqual(sec, { fixtures: once, lost: false });
  assert.deepEqual(switchFormat(sec.fixtures, once, fixtures), { fixtures, lost: false });
});

test("switchFormat : rencontres supprimées et ordre choisi gardés, dans les deux sens", () => {
  const adjusted = moveFixture(setFixtureChoice(fixtures, "c0t2-c1t2", "off"), "c0t1-c1t1", 1);
  const sec = switchFormat(adjusted, fixtures, once);
  assert.deepEqual(ids(sec.fixtures), ids(adjusted));
  assert.deepEqual(sec.fixtures.filter((f) => f.mode !== "half1").map((f) => `${f.id}:${f.mode}`), ["c0t2-c1t2:off"]);
  assert.equal(sec.lost, false);
  assert.deepEqual(switchFormat(sec.fixtures, once, fixtures), { fixtures: adjusted, lost: false });
});

test("switchFormat : un « Complet » choisi à la main ne survit pas au match sec, et c'est signalé", () => {
  const mixed = setFixtureChoice(once, "c0t1-c1t1", "full");
  assert.equal(isMatchSec(mixed), false);
  assert.deepEqual(switchFormat(mixed, fixtures, once), { fixtures: once, lost: false }, "déjà complet dans la proposition");
  const chosen = setFixtureChoice(fixtures, "c2t1-c0t2", "full");
  assert.deepEqual(switchFormat(chosen, fixtures, once), { fixtures: once, lost: true });
});

test("carryAdjustments en match sec : aucune paire de demies, l'ordre choisi reste", () => {
  const adjusted = moveFixture(once, once[0].id, 1);
  const after = generateFixtures(buildTeams(clubs), { sameClub: true, matchSec: true });
  const { fixtures: kept, lost } = carryAdjustments(adjusted, once, after);
  assert.deepEqual(ids(kept).filter((id) => ids(adjusted).includes(id)), ids(adjusted));
  assert.ok(kept.every((f) => f.mode === "half1"));
  assert.equal(lost, false);
});

test("buildProgram en match sec : une seule série, sans titre de mi-temps", () => {
  const program = buildProgram({ fixtures: once, terrains: 2 });
  assert.deepEqual(program.map(({ half, title, note }) => [half, title, note]), [["h1", "", ""]]);
  assert.equal(program[0].rotations.flat().length, 8);
  const { count, total } = programDuration(program, {}, 10);
  assert.deepEqual([count, total], [4, { min: 49, max: 55 }], "une période par rotation");
  // Demies des deux séries, sans rencontre complète : chaque score garde sa place.
  const both = fixtures.map((f) => (f.mode === "full" ? { ...f, mode: "off" } : f));
  assert.deepEqual(buildProgram({ fixtures: both, terrains: 1 }).map(({ half, title }) => [half, title]), [["h1", ""], ["h2", ""]]);
  const off = once.map((f) => ({ ...f, mode: "off" }));
  assert.equal(buildProgram({ fixtures: off, terrains: 1 })[0].title, "Première série");
});

test("progressText et halfTitle : « match » en match sec", () => {
  assert.equal(progressText({ done: 0, total: 8 }), "0 mi-temps validée sur 8");
  assert.equal(progressText({ done: 0, total: 8 }, true), "0 match validé sur 8");
  assert.equal(progressText({ done: 2, total: 8 }, true), "2 matchs validés sur 8");
  assert.equal(halfTitle(once, "h1"), "Match");
  assert.equal(halfTitle(fixtures, "h2"), "2e mi-temps");
});

test("refusalMessage en match sec : pas de mi-temps", () => {
  assert.equal(
    refusalMessage({ match: "Champs – Noisy 1", half: "h1", doneBy: "Paul", reason: "…", matchSec: true }),
    "Votre saisie sur Champs – Noisy 1 n’a pas été enregistrée : match validé par Paul.",
  );
});

test("scoreChanges : aller-retour vers match sec, puis retour", () => {
  const half = validated(1, 0);
  const plateau = {
    ...newPlateau(base, "o", "p", 1),
    scores: { "c0t1-c1t1": { h1: half, h2: half }, "c2t1-c0t2": { h1: half }, "c2t1-c1t2": { h2: validated(3, 0) }, "c0t2-c1t2": { h2: half } },
  };
  const sec = applyConfig(plateau, { ...base, fixtures: once.map((f) => (f.id === "c0t2-c1t2" ? { ...f, mode: "off" } : f)) });
  assert.deepEqual(scoreChanges(plateau, sec), {
    replay: [{ fixtureId: "c2t1-c1t2", a: 3, b: 0 }], // jouée en 2e série : son score reste dans h2
    swapped: [],
    returned: 0,
    hidden: 2, // la 2e mi-temps de c0t1-c1t1 et ce score ; la rencontre supprimée est annoncée à part
    unfinished: 0,
  });
  assert.deepEqual(lostHalves(plateau, sec), []);
  const back = applyConfig(sec, { ...base, fixtures });
  assert.deepEqual(back.scores, plateau.scores, "tout revient, à la même place");
  assert.deepEqual(scoreChanges(sec, back), { replay: [], swapped: [], hidden: 0, returned: 2, unfinished: 0 }, "les 2es mi-temps déjà saisies recomptent");
});

test("scoreChanges : match sec vers aller-retour, les matchs terminés attendent leur 2e mi-temps", () => {
  const scores = { "c0t1-c1t1": { h1: validated(2, 1) }, "c2t1-c0t2": { h1: validated(1, 0) }, "c2t1-c1t2": { h1: validated(0, 4) } };
  const plateau = { ...newPlateau({ ...base, fixtures: once }, "o", "p", 1), scores };
  assert.deepEqual(scoreChanges(plateau, applyConfig(plateau, { ...base, fixtures })), {
    replay: [{ fixtureId: "c2t1-c1t2", a: 0, b: 4 }],
    swapped: [],
    returned: 0,
    hidden: 1,
    unfinished: 1,
  });
});

test("scoreChanges : une demie de 2e série ressaisie en match sec, l'ancien score reprend sa place", () => {
  const scores = { "c2t1-c1t2": { h1: validated(0, 1), h2: validated(1, 2) } };
  const plateau = { ...newPlateau({ ...base, fixtures: once }, "o", "p", 1), scores };
  const after = applyConfig(plateau, { ...base, fixtures });
  assert.deepEqual(scoreChanges(plateau, after), {
    replay: [],
    swapped: [{ fixtureId: "c2t1-c1t2", a: 0, b: 1, next: { half: "h2", a: 1, b: 2, done: true } }],
    hidden: 1,
    returned: 0,
    unfinished: 0,
  });
  assert.deepEqual(after.scores, scores, "aucun score ne bouge");
  // La rencontre change aussi de sens : les deux scores se lisent dans le sens d'avant.
  const turned = fixtures.map((f) => (f.id === "c2t1-c1t2" ? { id: "c1t2-c2t1", a: "c1t2", b: "c2t1", mode: "half2" } : f));
  assert.deepEqual(scoreChanges(plateau, applyConfig(plateau, { ...base, fixtures: turned })).swapped[0].next, { half: "h2", a: 1, b: 2, done: true });
});

// Un plateau match sec dont tous les matchs sont validés, puis des équipes qui changent (previous : voir teamRenumbering).
function changeTeams(before, after, { sameTeams, removed = null, origins }) {
  const proposed = (list) => generateFixtures(buildTeams(list), { sameClub: false, matchSec: true });
  const plateau = newPlateau({ ...base, clubs: before, fixtures: proposed(before) }, "o", "p", 1);
  plateau.scores = Object.fromEntries(plateau.config.fixtures.map(({ id }, index) => [id, { h1: validated(index % 4, index % 3) }]));
  const [chosen, old] = [plateau.config.fixtures, proposed(before)].map((list) => (removed === null ? list : removeClubFrom(list, removed)));
  const { fixtures: next } = carryAdjustments(chosen, old, proposed(after));
  assert.ok(next.every((f) => f.mode === "half1"), "une seule période, anciennes et nouvelles");
  const previous = { clubs: before, origins };
  const changed = applyConfig(plateau, { ...base, clubs: after, fixtures: next, previous });
  const renumber = teamRenumbering(plateau, { clubs: after, previous });
  assert.deepEqual(scoreChanges(plateau, changed, renumber), { replay: [], swapped: [], hidden: 0, returned: 0, unfinished: 0 });
  // Classement des équipes gardées sur leurs seuls matchs communs : le même avant et après.
  const figures = ({ config, scores }, wanted) => {
    const teams = buildTeams(config.clubs);
    const own = config.fixtures.filter(({ a, b }) => wanted.includes(a) && wanted.includes(b));
    return Object.fromEntries(
      computeStandings(teams, own, scores, "all")
        .filter((row) => wanted.includes(row.team.id))
        .map(({ team, ...row }) => [team.id, row]),
    );
  };
  const then = figures(plateau, sameTeams);
  assert.ok(Object.values(then).every((row) => row.played > 0));
  const now = figures(changed, sameTeams.map(renumber));
  for (const id of sameTeams) assert.deepEqual(now[renumber(id)], then[id], id);
  return { plateau, changed };
}

test("match sec avec scores : un club ajouté, chaque match joué garde sa période et compte pareil", () => {
  const { plateau, changed } = changeTeams(bigClubs.slice(0, 3), bigClubs.slice(0, 4), {
    sameTeams: ["c0t1", "c0t2", "c1t1", "c1t2", "c2t1"],
    origins: [0, 1, 2, null],
  });
  assert.deepEqual(changed.scores, plateau.scores);
  assert.deepEqual(computeStandings(buildTeams(plateau.config.clubs), changed.config.fixtures, changed.scores, "all"), computeStandings(buildTeams(plateau.config.clubs), plateau.config.fixtures, plateau.scores, "all"));
});

test("match sec avec scores : une seconde équipe, les matchs joués gardent période et classement", () => {
  const more = clubs.map((club) => ({ ...club, teams: 2 })); // la rencontre de Champs change de sens
  changeTeams(clubs, more, { sameTeams: ["c0t1", "c0t2", "c1t1", "c1t2", "c2t1"], origins: [0, 1, 2] });
});

test("match sec avec scores : un club retiré, les matchs des autres gardent période et classement", () => {
  changeTeams(bigClubs, bigClubs.filter((_, index) => index !== 3), {
    removed: 3,
    sameTeams: ["c0t1", "c0t2", "c1t1", "c1t2", "c2t1", "c4t1"],
    origins: [0, 1, 2, 4],
  });
});

test("tout passé à « Une mi-temps » : match sec ; une demie jouée en 2e série garde sa place si les équipes changent", () => {
  const byHand = fixtures.reduce((list, { id }) => setFixtureChoice(list, id, "half"), fixtures);
  assert.equal(isMatchSec(byHand), true);
  const after = generateFixtures(buildTeams(bigClubs.slice(0, 4)), { sameClub: false, matchSec: true });
  const { fixtures: kept } = carryAdjustments(byHand, once, after);
  assert.equal(kept.find((f) => f.id === "c2t1-c1t2").mode, "half2");
  assert.deepEqual(switchFormat(byHand, once, fixtures), { fixtures, lost: false }, "« Aller-retour » rend la proposition");
});

test("switchFormat : les durées choisies à la main reviennent avec l'aller-retour, l'ordre aussi", () => {
  const chosen = fixtures.map((f) => ({ ...f, mode: { "c0t1-c1t1": "half1", "c2t1-c1t2": "full" }[f.id] ?? f.mode }));
  const remembered = chosen.map(({ id, mode }) => ({ id, mode, chosen: ["c0t1-c1t1", "c2t1-c1t2"].includes(id) }));
  const sec = switchFormat(chosen, fixtures, once).fixtures;
  assert.deepEqual(switchFormat(sec, once, fixtures, { remembered }), { fixtures: chosen, lost: false });
  // Ordre choisi à la main, avec une demie remontée : elle garde sa place.
  const moved = [chosen.at(-2), ...chosen.slice(0, -2), chosen.at(-1)];
  const options = { reordered: true };
  const movedSec = switchFormat(moved, fixtures, once, options).fixtures;
  assert.deepEqual(switchFormat(movedSec, once, fixtures, { ...options, remembered }).fixtures, moved);
  // Supprimée entre-temps : elle le reste.
  const off = sec.map((f) => (f.id === "c0t1-c1t1" ? { ...f, mode: "off" } : f));
  assert.equal(switchFormat(off, once, fixtures, { remembered }).fixtures.find(({ id }) => id === "c0t1-c1t1").mode, "off");
});

test("lengthChanges : quels scores ne comptent plus, reviennent ou attendent, quand un match change de durée", () => {
  const long = { h1: validated(2, 1), h2: validated(0, 1) };
  const full = fixtures.map((f) => ({ ...f, mode: "full" }));
  const plateau = { ...newPlateau({ ...base, fixtures: full }, "o", "p", 1), scores: { "c2t1-c0t2": long, "c2t1-c1t2": { h1: validated(4, 0) }, "c0t1-c1t1": long } };
  const shorter = applyConfig(plateau, { ...base, fixtures });
  assert.deepEqual(lengthChanges(plateau, shorter), [{ fixtureId: "c2t1-c0t2", isShorter: true, dropped: [{ a: 0, b: 1 }], back: [], isWaiting: false }], "l'autre est à ressaisir : voir scoreChanges");
  assert.deepEqual(lengthChanges(shorter, plateau), [
    { fixtureId: "c2t1-c0t2", isShorter: false, dropped: [], back: [{ a: 0, b: 1 }], isWaiting: false },
    { fixtureId: "c2t1-c1t2", isShorter: false, dropped: [], back: [{ a: 4, b: 0 }], isWaiting: false },
  ]);
  const once1 = { ...shorter, scores: { "c2t1-c0t2": { h1: validated(2, 1) } } };
  assert.deepEqual(lengthChanges(once1, applyConfig(once1, { ...base, fixtures: full })), [{ fixtureId: "c2t1-c0t2", isShorter: false, dropped: [], back: [], isWaiting: true }]);
  assert.deepEqual(lengthChanges(plateau, plateau), []);
});

// --- Par niveau ---

const levelFixtures = generateFixtures(buildTeams(clubs), { sameClub: false, levels: true });
const byLevel = { ...base, levels: true };
const crossed = {
  "c0t1-c1t2": { h1: validated(2, 1), h2: { a: 1, b: 1, done: false } },
  "c2t1-c1t2": { h2: validated(3, 0) },
};
const none = { withdrawn: [], restored: [], replay: [], hidden: 0 };

test("levelChanges : les scores entre niveaux ne comptent plus, puis reviennent, sans rien effacer", () => {
  const all = { ...newPlateau(base, "o", "p", 1), scores: { ...crossed, "c0t1-c1t1": { h1: validated(1, 0) } } };
  const levels = applyConfig(all, byLevel);
  const items = [
    { fixtureId: "c0t1-c1t2", halves: [{ a: 2, b: 1 }, { a: 1, b: 1 }] },
    { fixtureId: "c2t1-c1t2", halves: [{ a: 3, b: 0 }] },
  ];
  assert.deepEqual(levelChanges(all, levels), { ...none, withdrawn: items });
  assert.deepEqual(lostHalves(all, levels), []);
  assert.deepEqual(scoreChanges(all, levels), { replay: [], swapped: [], hidden: 0, returned: 0, unfinished: 0 });
  const back = applyConfig(levels, base);
  assert.deepEqual(levelChanges(levels, back), { ...none, restored: items });
  assert.deepEqual(lostHalves(levels, back), []);
  assert.deepEqual(levelChanges(all, all), none);
  assert.deepEqual(levelChanges(levels, applyConfig(levels, { ...byLevel, halfMinutes: 7 })), none);
});

test("levelChanges : rétablies dans un autre format, les scores d'une mi-temps qui ne se joue plus sont à ressaisir", () => {
  const all = { ...newPlateau(base, "o", "p", 1), scores: crossed };
  const levels = applyConfig(all, byLevel);
  assert.deepEqual(levelChanges(levels, applyConfig(levels, { ...base, fixtures: once })), {
    withdrawn: [],
    restored: [{ fixtureId: "c0t1-c1t2", halves: [{ a: 2, b: 1 }] }],
    replay: [{ fixtureId: "c2t1-c1t2", a: 3, b: 0 }],
    hidden: 2,
  });
});

test("levelChanges : club retiré en même temps, les autres matchs gardent leur nom d'avant", () => {
  const all = { ...newPlateau(base, "o", "p", 1), scores: { "c2t1-c0t2": { h1: validated(3, 0) }, ...crossed } };
  const config = { ...byLevel, clubs: [clubs[0], { ...clubs[2], key: "c2" }], previous: { clubs, origins: [0, 2] } };
  const after = applyConfig(all, config);
  const renumber = teamRenumbering(all, config);
  assert.deepEqual(levelChanges(all, after, renumber).withdrawn, [{ fixtureId: "c2t1-c0t2", halves: [{ a: 3, b: 0 }] }]);
  assert.deepEqual(new Set(lostHalves(all, after, renumber).map(({ fixtureId }) => fixtureId)), new Set(Object.keys(crossed)));
});

test("changer de format par niveau : mêmes rencontres, les supprimées le restent", () => {
  const once = generateFixtures(buildTeams(clubs), { sameClub: false, matchSec: true, levels: true });
  const chosen = levelFixtures.map((f) => (f.id === "c0t2-c1t2" ? { ...f, mode: "off" } : f));
  const { fixtures: sec } = switchFormat(chosen, levelFixtures, once);
  assert.deepEqual(sec.map(({ id, mode }) => `${id}:${mode}`).sort(), ["c0t1-c1t1:half1", "c0t2-c1t2:off", "c2t1-c0t1:half1", "c2t1-c1t1:half1"]);
  assert.deepEqual(switchFormat(sec, once, levelFixtures).fixtures.map(({ mode }) => mode).sort(), ["full", "full", "full", "off"]);
});

const levelPlateau = (sizes, scores) => {
  const plateau = savedPlateau(sizes, undefined, scores);
  return applyConfig(plateau, { ...plateau.config, fixtures: undefined, levels: true });
};
const titles = (plateau) => plateauStandings(plateau).tables.map(({ title }) => title);

test("plateauStandings : ordre des tableaux, « Équipes 2 » dès que deux équipes 2 se rencontrent", () => {
  const four = ["Général", "Équipes 1", "Équipes 2", "Général à la moyenne"];
  assert.deepEqual(titles(levelPlateau([2, 2, 1])), four);
  const mixed = savedPlateau([2, 2, 1]);
  assert.deepEqual(titles(mixed), four);
  const apart = { ...mixed.config, fixtures: mixed.config.fixtures.map((f) => (f.id === "c0t2-c1t2" ? { ...f, mode: "off" } : f)) };
  assert.deepEqual(titles({ ...mixed, config: apart }), ["Général", "Équipes 1", "Général à la moyenne"], "leur seul match est supprimé");
  assert.deepEqual(titles(savedPlateau([2, 1, 1])), ["Général", "Équipes 1", "Général à la moyenne"]);
  assert.deepEqual(titles(levelPlateau([2, 1, 1])), ["Général", "Équipes 1", "Général à la moyenne"], "une seule équipe 2 : aucun match entre équipes 2");
  assert.deepEqual(titles(levelPlateau([1, 1, 1])), [""]);
  const { excluded, tables } = plateauStandings(levelPlateau([2, 2, 1]));
  assert.deepEqual(excluded, [], "chaque rencontre compte à son niveau");
  assert.deepEqual(tables.map(({ progress }) => progress), ["0 match sur 4 terminé.", "0 match sur 3 terminé.", "0 match sur 1 terminé.", "0 match sur 4 terminé."]);
});

test("recapText par niveau : « Équipes 2 » y est, une rencontre retirée et son score n'y sont pas", () => {
  const plateau = levelPlateau([2, 2, 1], { "c0t2-c1t2": { h1: validated(2, 1), h2: validated(0, 0) }, "c0t1-c1t2": { h1: validated(9, 9) } });
  const text = recapText(plateau, NOW);
  assert.match(text, /\n\nClassement « Équipes 2 »\nLe match est terminé\.\n1er Noisy-le-Grand 2 : 3 pts, 1 joué \(1 G, 0 N, 0 P\), essais 2-1, diff \+1\n2e Neuilly 2 : 0 pt/);
  assert.doesNotMatch(text, /9-9|Ne comptent|Noisy-le-Grand 1 – Neuilly 2/);
  const cut = { ...plateau, config: { ...plateau.config, fixtures: plateau.config.fixtures.map((f) => (f.id === "c0t2-c1t2" ? { ...f, mode: "half1" } : f)) } };
  assert.match(recapText(cut, NOW), /Ne comptent ni dans « Équipes 1 », ni dans « Équipes 2 » :\nNoisy-le-Grand 2 – Neuilly 2 \(1re mi-temps seulement\)$/);
});

test("standingRanks : égalité à la moyenne entre un match et un match et demi", () => {
  const squad = [..."ABXYZ"].map((id) => ({ id, isFirst: true }));
  const list = [["A", "X", "full"], ["A", "Y", "half1"], ["B", "Z", "full"]].map(([a, b, mode]) => ({ id: a + b, a, b, mode }));
  const sheet = {
    AX: { h1: validated(2, 0), h2: validated(0, 0) },
    AY: { h1: validated(1, 0) },
    BZ: { h1: validated(1, 0), h2: validated(1, 0) },
  };
  const rows = computeStandings(squad, list, sheet, "all");
  const a = rows.find((row) => row.team.id === "A");
  assert.deepEqual([a.played, a.pts, a.avg, a.diff], [1.5, 4.5, 3, 3]);
  assert.deepEqual(rows.map((row, index) => `${standingRanks(rows, "all")[index]}${row.team.id}`), ["1A", "1B", "3X", "3Y", "3Z"]);
});

test("plateauStandings : le demi-match n'est expliqué que s'il y en a un", () => {
  const plateau = savedPlateau([2, 2, 1]);
  assert.match(plateauStandings(plateau).halfMatchNote, /demi-match/);
  assert.equal(plateauStandings(savedPlateau([2, 2, 2])).halfMatchNote, "");
  const sec = { ...plateau, config: { ...plateau.config, fixtures: once } };
  const { halfMatchNote, matchSec, tables } = plateauStandings(sec);
  assert.deepEqual([halfMatchNote, matchSec], ["", true]);
  assert.deepEqual(tables.map(({ progress }) => progress), ["0 match sur 8 terminé.", "0 match sur 3 terminé.", "0 match sur 1 terminé.", "0 match sur 8 terminé."]);
});

test("recapText en match sec : un score par rencontre, aucune mi-temps", () => {
  const plateau = savedPlateau([2, 2, 1], undefined, {
    "c0t1-c1t1": { h1: validated(2, 1) },
    "c0t2-c1t2": { h1: { a: 1, b: 0, done: false } },
  });
  plateau.config.fixtures = once;
  const text = recapText(plateau, NOW);
  assert.match(text, /\n1 match sur 3 terminé\.\n1er Noisy-le-Grand 1 : 3 pts, 1 joué \(1 G, 0 N, 0 P\)/);
  assert.match(text, /\nNoisy-le-Grand 1 – Neuilly 1 : 2-1\n/);
  assert.match(text, /\nNoisy-le-Grand 2 – Neuilly 2 : 1-0 en cours\n/);
  assert.match(text, /\nChamps – Neuilly 2 : à jouer\n/);
  assert.match(text, /\n\n« Équipes 1 » ne compte que les matchs entre équipes 1, « Équipes 2 » que ceux entre équipes 2\.$/);
  assert.doesNotMatch(text, /mi-temps|→|Ne comptent pas/);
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
