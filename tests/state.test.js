import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_CLUBS,
  MIN_CLUBS,
  applyConfig,
  applyPending,
  applyToHalf,
  bumpScore,
  canEdit,
  clubMarks,
  explainRefusal,
  hasClubConflict,
  isOrphan,
  isValidOp,
  isValidPlateau,
  locateOp,
  newPlateau,
  normalizePlateau,
  setDone,
  teamRenumbering,
  validateClubs,
  withKeys,
  withoutClub,
} from "../js/state.js";
import * as previous from "./fixtures/version-b102c79/state.js";

const n = { name: "Noisy-le-Grand", teams: 2, color: "#1d4ed8" };
const neuilly = { name: "Neuilly", teams: 2, color: "#b91c1c" };
const c = { name: "Champs", teams: 1, color: "#facc15" };
const base = { clubs: [n, neuilly, c], terrains: 2, sameClub: false };

const half = (a, b, extra) => ({ a, b, done: true, by: "Paul", at: 5, uid: "u1", doneBy: "Paul", ...extra });
const withScores = (scores, config = base) => ({ ...newPlateau(config, "owner", "p1", 100), scores });
const modeOf = (plateau, id) => plateau.config.fixtures.find((f) => f.id === id)?.mode;

test("newPlateau génère les rencontres et garde l'identité du plateau", () => {
  const p = newPlateau(base, "owner", "p1", 100);
  assert.deepEqual([p.id, p.owner, p.createdAt, p.scores], ["p1", "owner", 100, {}]);
  assert.deepEqual([p.config.terrains, p.config.sameClub, p.config.clubs.length], [2, false, 3]);
  assert.equal(p.config.fixtures.length, 8);
  assert.equal(modeOf(p, "c2t1-c0t2"), "half1");
});

test("newPlateau reprend les rencontres ajustées à la main", () => {
  const fixtures = [{ id: "c0t1-c1t1", a: "c0t1", b: "c1t1", mode: "half1" }];
  assert.deepEqual(newPlateau({ ...base, fixtures }, "owner", "p1", 100).config.fixtures, fixtures);
});

test("bumpScore ne descend pas sous 0 et note l'auteur", () => {
  assert.deepEqual(bumpScore({ a: 0, b: 0, done: false }, "a", -1, "Paul", 5), { a: 0, b: 0, done: false, by: "Paul", at: 5 });
  assert.equal(bumpScore(undefined, "b", 1, "Paul", 5).b, 1);
  assert.equal(bumpScore(null, "b", 1, "Paul", 5).a, 0);
});

test("bumpScore s'arrête au maximum accepté par le serveur", () => {
  assert.equal(bumpScore(half(99, 0), "a", 1, "Paul", 5).a, 99);
});

test("bumpScore garde la validation et son auteur, sans modifier l'original", () => {
  const before = half(2, 1);
  const after = bumpScore(before, "a", 1, "Camille", 9);
  assert.deepEqual(after, { a: 3, b: 1, done: true, by: "Camille", at: 9, uid: "u1", doneBy: "Paul" });
  assert.equal(before.a, 2);
});

test("setDone note le validateur sans toucher à l'auteur du score, même sur une mi-temps vide (0-0 validé)", () => {
  assert.deepEqual(setDone(undefined, true, "Paul", "u1", 5), { a: 0, b: 0, done: true, by: "Paul", at: 5, uid: "u1", doneBy: "Paul" });
  assert.deepEqual(setDone(half(2, 1), false, "Camille", "owner", 9), { a: 2, b: 1, done: false, by: "Paul", at: 5, uid: "owner" });
  const typed = { a: 2, b: 1, done: false, by: "Léa", at: 5 };
  assert.deepEqual(setDone(typed, true, "Paul", "u1", 9), { a: 2, b: 1, done: true, by: "Léa", at: 5, uid: "u1", doneBy: "Paul" });
});

test("valider une mi-temps déjà validée ne change pas son validateur", () => {
  const again = setDone(half(2, 1), true, "Camille", "owner", 9);
  assert.deepEqual([again.uid, again.doneBy, again.by], ["u1", "Paul", "Paul"]);
});

test("doneBy disparaît à la réouverture et suit le nouveau validateur", () => {
  const reopened = setDone(half(2, 1), false, "Camille", "owner", 9);
  assert.equal("doneBy" in reopened, false); // Firebase refuse les champs undefined
  assert.equal(setDone(reopened, true, "Léa", "u2", 10).doneBy, "Léa");
});

test("canEdit : non validée, validée par moi, par un autre, créateur", () => {
  assert.equal(canEdit(undefined, "u2", "owner"), true);
  assert.equal(canEdit({ ...half(1, 0), done: false }, "u2", "owner"), true);
  assert.equal(canEdit(half(1, 0), "u1", "owner"), true);
  assert.equal(canEdit(half(1, 0), "u2", "owner"), false);
  assert.equal(canEdit(half(1, 0), "owner", "owner"), true);
  assert.equal(canEdit({ a: 1, b: 0, done: true }, undefined, "owner"), false);
});

test("applyConfig garde les scores des rencontres qui existent encore", () => {
  const p = withScores({ "c0t1-c1t1": { h1: half(2, 1) }, "c2t1-c0t2": { h1: half(1, 0) } });
  const next = applyConfig(p, { ...base, clubs: [{ ...n, teams: 1 }, neuilly, c] });
  assert.ok(next.scores["c0t1-c1t1"]);
  assert.equal(next.scores["c2t1-c0t2"], undefined);
  assert.deepEqual([next.id, next.owner, next.createdAt], ["p1", "owner", 100]);
  assert.ok(p.scores["c2t1-c0t2"], "l'original n'est pas modifié");
});

test("applyConfig inverse a et b quand la rencontre change de sens", () => {
  const p = withScores({ "c2t1-c0t1": { h1: half(3, 1), h2: half(0, 2, { done: false }) } });
  const next = applyConfig(p, { ...base, clubs: [n, neuilly, { ...c, teams: 2 }] });
  assert.deepEqual(next.scores, {
    "c0t1-c2t1": { h1: half(1, 3), h2: half(2, 0, { done: false }) },
  });
  // Et retour : on retrouve les scores de départ.
  assert.deepEqual(applyConfig(next, base).scores, p.scores);
});

test("applyConfig garde toutes les mi-temps d'une rencontre, quel que soit son mode", () => {
  const p = withScores({ "c0t1-c1t1": { h1: half(2, 1), h2: half(0, 1) } });
  for (const mode of ["half1", "half2", "off"]) {
    const fixtures = p.config.fixtures.map((f) => (f.id === "c0t1-c1t1" ? { ...f, mode } : f));
    const next = applyConfig(p, { ...base, fixtures });
    assert.equal(modeOf(next, "c0t1-c1t1"), mode);
    assert.deepEqual(next.scores, p.scores);
  }
});

test("applyConfig reprend telles quelles les rencontres fournies, sinon les régénère", () => {
  const p = withScores({});
  const fixtures = [...p.config.fixtures].reverse();
  const edited = applyConfig(p, { ...base, terrains: 1, fixtures });
  assert.deepEqual(edited.config.fixtures, fixtures);
  assert.equal(edited.config.terrains, 1);
  assert.deepEqual(applyConfig(edited, base).config.fixtures, p.config.fixtures);
});

test("validateClubs", () => {
  assert.equal(validateClubs([n, { name: "  ", teams: 1 }, { name: "Champs", teams: 1 }]).clubs[1].name, "Club 2");
  assert.equal(validateClubs([n, { name: "champs", teams: 1 }, { name: "Champs", teams: 1 }]).ok, false);
  assert.equal(validateClubs([n, { name: "x".repeat(50), teams: 1 }, c]).clubs[1].name.length, 30);
});

test("validateClubs : message, espaces, nom de Noisy imposé, autres champs gardés", () => {
  const twice = validateClubs([n, { ...c, name: " noisy-LE-grand " }, c]);
  assert.deepEqual([twice.ok, twice.error], [false, "Deux clubs portent le même nom"]);
  const { ok, clubs, error } = validateClubs([{ teams: 1 }, { ...neuilly, name: "  Neuilly " }, { teams: 1 }]);
  assert.deepEqual([ok, error, clubs.map((x) => x.name)], [true, undefined, ["Noisy-le-Grand", "Neuilly", "Club 3"]]);
  assert.deepEqual(clubs[1], neuilly);
});

// Clubs supplémentaires, après les trois proposés.
const torcy = { name: "Torcy", teams: 1, color: "#7e22ce", key: "ktorcy" };
const meaux = { name: "Meaux", teams: 2, color: "#111827", key: "kmeaux" };
const five = [n, neuilly, c, torcy, meaux];

test("validateClubs : de 2 à 5 clubs", () => {
  assert.deepEqual([MIN_CLUBS, MAX_CLUBS], [2, 5]);
  for (const count of [2, 3, 4, 5]) assert.equal(validateClubs(five.slice(0, count)).ok, true, count);
  for (const clubs of [five.slice(0, 1), [...five, { ...torcy, name: "Lagny" }]]) {
    const { ok, error } = validateClubs(clubs);
    assert.deepEqual([ok, error], [false, "Il faut de 2 à 5 clubs"]);
  }
});

test("validateClubs : noms par défaut et doublons sur les clubs 4 et 5", () => {
  const blank = { name: "", teams: 1 };
  assert.deepEqual(validateClubs([n, neuilly, c, blank, blank]).clubs.slice(3).map((x) => x.name), ["Club 4", "Club 5"]);
  assert.equal(validateClubs([n, neuilly, c, torcy, { ...meaux, name: "neuilly" }]).ok, false);
});

// --- Clubs ajoutés ou retirés ---

test("applyConfig : un quatrième club ne touche pas aux scores", () => {
  const p = withScores({ "c0t1-c1t1": { h1: half(2, 1) }, "c2t1-c0t2": { h1: half(1, 0) } });
  const next = applyConfig(p, { ...base, clubs: five.slice(0, 4) });
  assert.deepEqual(next.scores, p.scores);
  assert.deepEqual([modeOf(next, "c2t1-c0t2"), modeOf(next, "c3t1-c0t2")], ["full", "full"]);
  assert.ok(isValidPlateau(next));
});

const fiveScores = {
  "c0t1-c1t1": { h1: half(2, 1) },
  "c3t1-c0t1": { h1: half(9, 9) }, // Torcy, retiré
  "c0t1-c4t1": { h1: half(3, 4) }, // Meaux, qui prend sa place
};
// Le club 4 (Torcy) est retiré : le club 5 (Meaux) devient le club 4.
const withoutTorcy = { ...base, clubs: [n, neuilly, c, meaux], previous: { clubs: five, origins: [0, 1, 2, 4] } };

test("applyConfig : le club 4 retiré, les scores du club 5 le suivent et ne se mélangent pas", () => {
  const p = withScores(fiveScores, { ...base, clubs: five });
  const next = applyConfig(p, withoutTorcy);
  assert.deepEqual(next.scores, { "c0t1-c1t1": fiveScores["c0t1-c1t1"], "c0t1-c3t1": fiveScores["c0t1-c4t1"] });
  assert.equal("previous" in next.config, false);
  assert.ok(isValidPlateau(next));
});

test("applyConfig : le même retrait envoyé deux fois (réponse perdue) ne décale pas deux fois", () => {
  const once = applyConfig(withScores(fiveScores, { ...base, clubs: five }), withoutTorcy);
  assert.deepEqual(applyConfig(once, withoutTorcy), once);
});

test("applyConfig : un club retiré puis un autre ajouté à sa place ne reprend pas ses scores", () => {
  const four = five.slice(0, 4);
  const p = withScores({ "c3t1-c0t1": { h1: half(9, 9) }, "c0t1-c1t1": { h1: half(2, 1) } }, { ...base, clubs: four });
  const clubs = [n, neuilly, c, { ...torcy, name: "Lagny" }];
  const next = applyConfig(p, { ...base, clubs, previous: { clubs: four, origins: [0, 1, 2, null] } });
  assert.deepEqual(Object.keys(next.scores), ["c0t1-c1t1"]);
});

test("teamRenumbering : nouvel identifiant de chaque équipe, null pour un club retiré", () => {
  const p = withScores({}, { ...base, clubs: five });
  const ids = ["c0t2", "c3t1", "c4t2"];
  assert.deepEqual(ids.map(teamRenumbering(p, withoutTorcy)), ["c0t2", null, "c3t2"]);
  assert.deepEqual(ids.map(teamRenumbering(p, { clubs: five })), ids);
  // Firebase rend les champs dans un autre ordre.
  const synced = five.map(({ name, ...rest }) => ({ ...rest, name }));
  assert.deepEqual(ids.map(teamRenumbering(p, { ...withoutTorcy, previous: { clubs: synced, origins: [0, 1, 2, 4] } })), ["c0t2", null, "c3t2"]);
});

test("hasClubConflict : ni les clubs de départ, ni ceux que l'on enregistre", () => {
  const on = (clubs) => withScores(fiveScores, { ...base, clubs });
  assert.equal(hasClubConflict(on(five), withoutTorcy), false);
  assert.equal(hasClubConflict(on(withoutTorcy.clubs), withoutTorcy), false); // déjà enregistré
  const other = on([n, neuilly, c, torcy]); // un autre onglet a retiré Meaux
  assert.equal(hasClubConflict(other, withoutTorcy), true);
  assert.throws(() => applyConfig(other, withoutTorcy));
  assert.equal(hasClubConflict(other, { ...base, clubs: five }), false); // sans mise en place de départ
});

// Les clubs de départ n'ont pas de repère : leur place en tient lieu jusqu'à ce qu'ils bougent.
const three = [n, neuilly, c];
const withoutNeuilly = { ...base, clubs: withoutClub(three, 1), previous: { clubs: three, origins: [0, 2] } };

test("withoutClub : les clubs qui remontent emportent leur repère", () => {
  assert.deepEqual(withoutClub(three, 1), [n, { ...c, key: "c2" }]);
  assert.deepEqual(withoutClub(three, 2), [n, neuilly]);
  assert.deepEqual(withoutClub(five, 1), [n, { ...c, key: "c2" }, torcy, meaux]);
  assert.deepEqual(withoutClub(withoutClub(five, 1), 1), [n, torcy, meaux], "un repère ne change jamais");
});

test("club 2 retiré de trois clubs : les scores du club 3 le suivent, ceux du club 2 disparaissent", () => {
  const p = withScores({ "c2t1-c0t1": { h1: half(3, 1) }, "c0t1-c1t1": { h1: half(9, 9) }, "c2t1-c1t1": { h2: half(8, 8) }, "c2t1-c0t2": { h1: half(1, 0) } });
  const next = applyConfig(p, withoutNeuilly);
  assert.deepEqual(next.scores, { "c1t1-c0t1": { h1: half(3, 1) }, "c1t1-c0t2": { h1: half(1, 0) } });
  assert.deepEqual(next.config.fixtures.map((f) => `${f.id}:${f.mode}`).sort(), ["c0t1-c0t2:full", "c1t1-c0t1:full", "c1t1-c0t2:full"]);
  assert.ok(isValidPlateau(next));
  assert.deepEqual(applyConfig(next, withoutNeuilly), next, "envoyé deux fois");
});

test("club 2 retiré : chaque saisie en attente reste à son club, jamais à celui qui a pris sa place", () => {
  const p = withScores({});
  const next = applyConfig(p, withoutNeuilly);
  const op = (fixtureId, from = p) => ({ type: "bump", fixtureId, half: "h1", side: "a", delta: 1, by: "Léa", at: 50, ...clubMarks(from) });
  assert.equal(locateOp(next, op("c2t1-c0t1")).fixtureId, "c1t1-c0t1"); // Champs
  assert.equal(locateOp(next, op("c0t1-c1t1")), null); // Neuilly
  assert.deepEqual(applyPending(next, [op("c0t1-c1t1"), op("c2t1-c0t1")], "u2").scores, {
    "c1t1-c0t1": { h1: { a: 1, b: 0, done: false, by: "Léa", at: 50 } },
  });
  // Retiré à son tour, puis un nouveau club ajouté à la même place : rien ne lui revient.
  const clubs = [n, { ...torcy }];
  const again = applyConfig(next, { ...base, clubs, previous: { clubs: next.config.clubs, origins: [0, null] } });
  assert.equal(locateOp(again, op("c2t1-c0t1")), null);
  assert.equal(locateOp(again, op("c1t1-c0t1", next)), null);
});

test("club 3 retiré : ses saisies en attente sont refusées, celles du club 2 partent", () => {
  const p = withScores({});
  const next = applyConfig(p, { ...base, clubs: withoutClub(three, 2), previous: { clubs: three, origins: [0, 1] } });
  const op = (fixtureId) => ({ type: "bump", fixtureId, half: "h1", side: "a", delta: 1, by: "Léa", at: 50, ...clubMarks(p) });
  assert.equal(locateOp(next, op("c2t1-c0t1")), null);
  assert.equal(locateOp(next, op("c0t1-c1t1")).fixtureId, "c0t1-c1t1");
});

test("normalizePlateau rétablit ce que Firebase n'enregistre pas (vides)", () => {
  assert.equal(normalizePlateau(null), null);
  const p = normalizePlateau({ id: "p1", config: { clubs: [n] } });
  assert.deepEqual([p.scores, p.config.fixtures], [{}, []]);
});

// --- Plateau lisible ---

test("isValidPlateau accepte tout ce que l'appli enregistre", () => {
  for (const teams of [[1, 1], [2, 1], [2, 2], [1, 1, 1], [2, 1, 1], [2, 2, 1], [2, 2, 2]]) {
    for (const sameClub of [false, true]) {
      const clubs = teams.map((count, i) => ({ ...base.clubs[i], teams: count }));
      const terrains = 1 + (teams.length + teams[0]) % 3;
      assert.equal(isValidPlateau(newPlateau({ clubs, terrains, sameClub }, "owner", "p1", 100)), true);
    }
  }
  for (const count of [4, 5]) {
    for (const sameClub of [false, true]) {
      const clubs = five.slice(0, count).map((club) => ({ ...club, teams: 2 }));
      assert.equal(isValidPlateau(newPlateau({ clubs, terrains: 2, sameClub }, "owner", "p1", 100)), true);
    }
  }
  const open = { a: 1, b: 0, done: false, by: "Léa", at: 1.5 };
  assert.ok(isValidPlateau(withScores({ "c0t1-c1t1": { h1: half(1, 0), h2: { ...open, uid: "u1" } }, "c2t1-c0t1": { h2: open } })));
  // Score d'une rencontre retirée pendant l'envoi : voir isOrphan.
  assert.ok(isValidPlateau(withScores({ "c0t2-c2t2": { h1: half(1, 0) } })));
});

test("durée d'une mi-temps : gardée si elle est choisie, jamais écrite sinon", () => {
  const setup = { clubs: [n, neuilly, c], terrains: 2, sameClub: false };
  const timed = newPlateau({ ...setup, halfMinutes: 7 }, "owner", "p1", 100);
  assert.equal(timed.config.halfMinutes, 7);
  assert.ok(isValidPlateau(timed));
  for (const halfMinutes of [null, undefined]) {
    const plain = newPlateau({ ...setup, halfMinutes }, "owner", "p1", 100);
    assert.deepEqual(Object.keys(plain.config), ["clubs", "terrains", "sameClub", "fixtures"]);
    assert.ok(isValidPlateau(plain));
    assert.equal("halfMinutes" in applyConfig(timed, { ...setup, halfMinutes }).config, false, "retirée");
  }
  assert.equal(applyConfig(timed, { ...timed.config, halfMinutes: 10 }).config.halfMinutes, 10);
});

// --- Téléphones restés sur la version b102c79 (code d'origine, dans tests/fixtures/) ---

test("version précédente : ses saisies en attente suivent leurs clubs, quand la mise en place écrit tous les repères", () => {
  const list = [n, { ...neuilly, name: "A", teams: 1 }, { ...c, name: "B" }, torcy]; // Noisy, A, B et Torcy, seul à avoir un repère
  const save = (clubs) => ({ ...base, clubs: withKeys(clubs) });
  assert.deepEqual(withKeys(list).map(({ key }) => key), ["c0", "c1", "c2", torcy.key]);
  const start = newPlateau(save(list), "owner", "p1", 100);
  assert.ok(previous.isValidPlateau(start));
  const op = (fixtureId, at) => ({ type: "bump", fixtureId, half: "h1", side: "a", delta: 1, by: "Léa", at, ...previous.clubMarks(start) });
  const queue = [op("c1t1-c0t1", 50), op("c2t1-c0t1", 51), op("c3t1-c0t1", 52)];
  assert.equal(previous.applyPending(start, queue, "u2").scores["c3t1-c0t1"].h1.a, 1, "saisies justes au départ");

  const [clubs, origins] = [withKeys(withoutClub(start.config.clubs, 1)), [0, 2, 3]];
  const smaller = applyConfig(start, { ...base, clubs, previous: { clubs: start.config.clubs, origins } });
  const again = [...clubs, { ...neuilly, name: "D", teams: 1, key: "zz9" }];
  const bigger = applyConfig(smaller, { ...save(again), previous: { clubs, origins: [0, 1, 2, null] } });
  for (const plateau of [smaller, bigger]) {
    assert.ok(previous.isValidPlateau(plateau));
    for (const app of [previous, { applyPending, explainRefusal }]) {
      assert.deepEqual(app.explainRefusal(plateau, queue[0], "u2"), { reason: "Cette mi-temps ne fait plus partie du plateau." });
      const { scores } = app.applyPending(plateau, queue, "u2");
      assert.deepEqual(Object.entries(scores).map(([id, { h1 }]) => [id, h1.at]).sort(), [["c1t1-c0t1", 51], ["c2t1-c0t1", 52]], "B puis Torcy");
    }
  }
  // Le défaut d'avant : sans repères écrits, la saisie de A irait à B.
  const bare = newPlateau({ ...base, clubs: list }, "owner", "p1", 100);
  const lost = { ...queue[0], ...previous.clubMarks(bare) };
  assert.equal(previous.locateOp(smaller, lost)?.fixtureId, "c1t1-c0t1");
});

test("repères écrits : enregistrer sur un plateau qui n'en avait pas n'est pas un conflit, même envoyé deux fois", () => {
  const p = withScores({ "c0t1-c1t1": { h1: half(2, 1) } });
  const next = { ...base, clubs: withKeys(three), previous: { clubs: three, origins: [0, 1, 2] } };
  const once = applyConfig(p, next);
  assert.equal(hasClubConflict(p, next), false);
  assert.equal(hasClubConflict(once, next), false);
  assert.deepEqual(applyConfig(once, next), once);
  assert.deepEqual(once.scores, p.scores);
});

// --- Par niveau ---

const crossed = { "c0t1-c1t2": { h1: half(2, 1), h2: half(1, 1) }, "c2t1-c0t2": { h1: half(3, 0) } };
const scoredAll = withScores({ "c0t1-c1t1": { h1: half(4, 0) }, ...crossed });
const byLevel = (changes) => ({ ...base, levels: true, ...changes });
const played = (plateau) => plateau.config.fixtures.filter((f) => f.mode !== "off").map((f) => f.id).sort();

test("par niveau : le champ levels n'est écrit que s'il est choisi, et rendu lisible", () => {
  const plateau = newPlateau(byLevel(), "owner", "p1", 100);
  assert.equal(plateau.config.levels, true);
  assert.deepEqual(played(plateau), ["c0t1-c1t1", "c0t2-c1t2", "c2t1-c0t1", "c2t1-c1t1"]);
  assert.ok(isValidPlateau(plateau));
  for (const levels of [undefined, false]) {
    const all = newPlateau({ ...base, levels }, "owner", "p1", 100);
    assert.equal("levels" in all.config, false);
    assert.equal(all.config.fixtures.length, 8);
  }
  assert.equal(applyConfig(plateau, { ...plateau.config, halfMinutes: 7 }).config.levels, true, "gardé avec la durée");
});

test("isValidPlateau : levels est un booléen ou absent, comme dans les règles du serveur", () => {
  const p = withScores({});
  for (const levels of [undefined, true, false]) assert.equal(isValidPlateau({ ...p, config: { ...p.config, levels } }), true, String(levels));
  for (const levels of ["true", 1, 0, null, {}, "<b>"]) assert.equal(isValidPlateau({ ...p, config: { ...p.config, levels } }), false, String(levels));
});

test("passer par niveau : les scores entre niveaux restent, sous une rencontre qui ne se joue plus ; ils reviennent", () => {
  const next = applyConfig(scoredAll, byLevel());
  assert.deepEqual(next.scores, scoredAll.scores, "rien d'effacé");
  assert.deepEqual(played(next), ["c0t1-c1t1", "c0t2-c1t2", "c2t1-c0t1", "c2t1-c1t1"]);
  assert.deepEqual(next.config.fixtures.filter((f) => f.mode === "off").map((f) => f.id).sort(), ["c0t1-c1t2", "c2t1-c0t2"], "seulement celles qui ont un score");
  assert.ok(isValidPlateau(next));
  assert.deepEqual(applyConfig(next, byLevel()), next, "enregistré deux fois");
  assert.deepEqual(applyConfig(next, { ...next.config, halfMinutes: 7 }).scores, scoredAll.scores);
  const back = applyConfig(next, base);
  assert.deepEqual(back.scores, scoredAll.scores);
  assert.deepEqual(back.config, scoredAll.config);
});

test("par niveau : un score entre niveaux suit ses clubs, et disparaît avec eux", () => {
  const levels = applyConfig(scoredAll, byLevel());
  const next = applyConfig(levels, byLevel({ clubs: withoutClub(three, 1), previous: { clubs: three, origins: [0, 2] } }));
  assert.deepEqual(next.scores, { "c1t1-c0t2": crossed["c2t1-c0t2"] }, "Champs, passé en club 2");
  assert.ok(isValidPlateau(next));
  const single = applyConfig(levels, byLevel({ clubs: [n, { ...neuilly, teams: 1 }, c] }));
  assert.equal(JSON.stringify(single.scores).includes('"a":2'), false, "Neuilly 2 n'existe plus");
  assert.equal(Object.keys(single.scores).length, 2);
  assert.ok(isValidPlateau(single));
});

test("par niveau : une saisie en attente sur une rencontre retirée est refusée, avec ou sans score enregistré", () => {
  const next = applyConfig(scoredAll, byLevel());
  const op = (fixtureId, side = "a") => ({ type: "bump", fixtureId, half: "h1", side, delta: 1, by: "Léa", at: 50, ...clubMarks(scoredAll) });
  for (const id of ["c0t1-c1t2", "c0t2-c1t1"]) {
    assert.equal(locateOp(next, op(id)), null);
    assert.deepEqual(explainRefusal(next, op(id), "u2"), { reason: "Cette mi-temps ne fait plus partie du plateau." });
  }
  assert.equal(locateOp(next, op("c2t1-c0t1")).fixtureId, "c2t1-c0t1");
});

test("isValidPlateau : une saisie permise par les règles ne rend jamais le plateau illisible", () => {
  for (const extra of [{ by: "" }, { at: -1e300 }, { by: "<b>" }, { uid: "" }, { a: 99 }]) {
    assert.ok(isValidPlateau(withScores({ "c0t1-c1t1": { h1: half(1, 0, extra) } })), JSON.stringify(extra));
  }
});

test("isValidPlateau refuse un plateau piégé ou abîmé", () => {
  const html = "<img src=x onerror=alert(1)>";
  const p = withScores({});
  const config = (changes) => ({ ...p, config: { ...p.config, ...changes } });
  const club = (changes) => config({ clubs: p.config.clubs.map((c, i) => (i === 1 ? { ...c, ...changes } : c)) });
  const fixture = (changes) => config({ fixtures: p.config.fixtures.map((f, i) => (i === 0 ? { ...f, ...changes } : f)) });
  const score = (changes) => withScores({ "c0t1-c1t1": { h1: half(1, 0, changes) } });
  const first = p.config.fixtures.find(({ id }) => id === "c0t1-c1t1");
  for (const wrong of [
    null, undefined, "zzz", 3, [], {},
    { ...p, id: undefined }, { ...p, owner: 3 }, { ...p, createdAt: "hier" }, { ...p, createdAt: 1e300 },
    { ...p, config: undefined }, { ...p, config: "zzz" }, { ...p, scores: "zzz" }, { ...p, scores: [] },
    config({ clubs: "zzz" }), config({ clubs: [n] }), config({ clubs: [n, null, c] }), config({ clubs: [...five, torcy] }),
    ...[2, 21, 7.5, "7", null, 0, html].map((halfMinutes) => config({ halfMinutes })),
    config({ terrains: html }), config({ terrains: "2" }), config({ terrains: 0 }), config({ terrains: 4 }), config({ sameClub: undefined }),
    club({ name: "" }), club({ name: 3 }), club({ name: "x".repeat(31) }), club({ teams: 3 }), club({ teams: "2" }),
    club({ color: "red" }), club({ key: 3 }), club({ key: "" }), club({ color: "#b91c1c;background:url(//x)" }), club({ color: "#b91c1c\n" }), club({ color: ["#b91c1c"] }),
    config({ fixtures: "zzz" }), config({ fixtures: [null] }), config({ fixtures: [first, first] }),
    config({ fixtures: [first, { id: "c1t1-c0t1", a: "c1t1", b: "c0t1", mode: "full" }] }),
    fixture({ id: `c0t1-c1t1${html}` }), fixture({ id: "c0t1-c1t2" }), fixture({ mode: "constructor" }), fixture({ mode: undefined }), fixture({ mode: ["full"] }),
    config({ fixtures: [{ id: "c0t1-c2t2", a: "c0t1", b: "c2t2", mode: "full" }] }), // équipe absente
    config({ fixtures: [{ id: "c0t1-c0t1", a: "c0t1", b: "c0t1", mode: "full" }] }),
    withScores({ "c0t1-c1t1": "zzz" }), withScores({ "c0t1-c1t1": { h1: "zzz" } }), withScores({ "c0t1-c1t1": { h3: half(1, 0) } }),
    score({ a: html }), score({ a: undefined }), score({ b: -1 }), score({ b: 1.5 }), score({ done: "oui" }),
    score({ by: undefined }), score({ at: "3" }), score({ doneBy: undefined }), score({ doneBy: {} }),
  ]) {
    assert.equal(isValidPlateau(wrong), false, JSON.stringify(wrong));
  }
});

// --- Saisies en attente ---

const bumpOp = (extra) => ({ type: "bump", fixtureId: "c2t1-c0t1", half: "h1", side: "a", delta: 1, by: "Léa", at: 50, ...extra });
const doneOp = (extra) => ({ type: "done", fixtureId: "c2t1-c0t1", half: "h1", done: true, by: "Léa", at: 60, ...extra });

test("applyPending ajoute les saisies en attente au miroir, dans l'ordre", () => {
  const p = withScores({ "c2t1-c0t1": { h1: half(1, 0, { done: false }) } });
  const next = applyPending(p, [bumpOp(), bumpOp({ at: 51 }), doneOp()], "u2");
  assert.deepEqual(next.scores["c2t1-c0t1"].h1, { a: 3, b: 0, done: true, by: "Léa", at: 51, uid: "u2", doneBy: "Léa" });
  assert.equal(p.scores["c2t1-c0t1"].h1.a, 1);
});

test("une saisie déjà enregistrée n'est pas comptée deux fois", () => {
  const p = withScores({ "c2t1-c0t1": { h1: half(1, 0, { done: false, by: "Léa", at: 50 }) } });
  assert.equal(applyPending(p, [bumpOp(), bumpOp({ at: 51 })], "u2").scores["c2t1-c0t1"].h1.a, 2);
});

test("une saisie en attente sur une mi-temps validée par un autre est ignorée", () => {
  const p = withScores({ "c2t1-c0t1": { h1: half(1, 0) } });
  assert.equal(applyToHalf(half(1, 0), bumpOp(), "u2", "owner"), undefined);
  assert.deepEqual(applyPending(p, [bumpOp()], "u2").scores, p.scores);
  assert.equal(applyPending(p, [bumpOp()], "owner").scores["c2t1-c0t1"].h1.a, 2);
});

const correctOp = (from, extra) => ({ type: "correct", fixtureId: "c2t1-c0t1", half: "h1", a: 2, b: 3, from, by: "Léa", at: 70, ...extra });

test("correction : une nouvelle validation en une fois, au nom de qui corrige", () => {
  const validated = half(2, 1);
  for (const uid of ["u1", "owner"]) {
    assert.deepEqual(applyToHalf(validated, correctOp(validated), uid, "owner"), { a: 2, b: 3, done: true, by: "Léa", at: 70, uid, doneBy: "Léa" });
  }
  assert.equal(applyToHalf(validated, correctOp(validated), "u2", "owner"), undefined);
});

test("correction : refusée si la mi-temps n'est plus celle d'où elle est partie", () => {
  const from = half(2, 1);
  for (const change of [{ a: 3 }, { b: 0 }, { at: 6 }, { by: "Nina" }, { uid: "u3" }, { doneBy: "Nina" }]) {
    assert.equal(applyToHalf({ ...from, ...change }, correctOp(from), "owner", "owner"), undefined, JSON.stringify(change));
  }
  for (const changed of [setDone(from, false, "Camille", "owner", 9), undefined, null]) {
    assert.equal(applyToHalf(changed, correctOp(from), "u1", "owner"), undefined);
  }
  const p = withScores({ "c2t1-c0t1": { h1: half(3, 1) } });
  assert.deepEqual(applyPending(p, [correctOp(from)], "u1").scores, p.scores);
  assert.deepEqual(explainRefusal(p, correctOp(from), "u1"), { reason: "La mi-temps a été modifiée sur un autre téléphone entre-temps." });
  assert.equal(explainRefusal(p, correctOp(half(3, 1)), "u1"), null);
});

test("correction : renvoyée après une réponse perdue, elle n'est ni refusée ni refaite ; deux de suite s'enchaînent", () => {
  const from = half(2, 1);
  const op = correctOp(from);
  const once = applyToHalf(from, op, "u1", "owner");
  assert.equal(applyToHalf(once, op, "u1", "owner"), once);
  assert.equal(explainRefusal(withScores({ "c2t1-c0t1": { h1: once } }), op, "u1"), null);
  const p = withScores({ "c2t1-c0t1": { h1: from } });
  const next = applyPending(p, [op, correctOp(once, { a: 5, at: 71 })], "u1").scores["c2t1-c0t1"].h1;
  assert.deepEqual([next.a, next.b, next.done], [5, 3, true]);
});

test("correction : suit la rencontre qui change de sens", () => {
  const p = withScores({ "c0t1-c2t1": { h1: half(1, 2) } }, { ...base, clubs: [n, neuilly, { ...c, teams: 2 }] });
  const next = applyPending(p, [correctOp(half(2, 1), { a: 2, b: 5 })], "u1").scores["c0t1-c2t1"].h1;
  assert.deepEqual([next.a, next.b, next.done], [5, 2, true]);
});

test("isValidOp : une correction porte deux scores permis et la mi-temps validée d'où elle part", () => {
  const op = correctOp(half(2, 1));
  assert.ok(isValidOp(op));
  for (const wrong of [{ a: -1 }, { b: 100 }, { a: 1.5 }, { b: undefined }, { from: undefined }, { from: null }, { from: "x" }, { from: half(1, 0, { done: false }) }]) {
    assert.ok(!isValidOp({ ...op, ...wrong }), JSON.stringify(wrong));
  }
});

test("locateOp suit la rencontre après un changement de mise en place", () => {
  const p = withScores({}, { ...base, clubs: [n, neuilly, { ...c, teams: 2 }] });
  const target = locateOp(p, bumpOp());
  assert.deepEqual([target.fixtureId, target.side], ["c0t1-c2t1", "b"]);
  assert.equal(applyPending(p, [bumpOp()], "u2").scores["c0t1-c2t1"].h1.b, 1);
});

test("locateOp : rencontre disparue ou mi-temps non jouée", () => {
  const p = withScores({});
  assert.equal(locateOp(p, bumpOp({ fixtureId: "c2t2-c0t1" })), null);
  assert.equal(locateOp(p, bumpOp({ fixtureId: "c2t1-c0t2", half: "h2" })), null); // half1
  assert.ok(locateOp(p, bumpOp({ fixtureId: "c2t1-c0t2", half: "h1" })));
});

// Saisies faites avant que Torcy (club 4) soit retiré : Meaux (club 5) prend sa place.
const marks = (clubs) => clubMarks({ config: { clubs } });
const torcyOp = (extra) => bumpOp({ fixtureId: "c3t1-c0t1", ...marks(five), ...extra });
const meauxOp = (extra) => bumpOp({ fixtureId: "c4t1-c0t1", ...marks(five), ...extra });
const located = (clubs, op) => {
  const target = locateOp(withScores({}, { ...base, clubs }), op);
  return target && [target.fixtureId, target.side].join(" ");
};

test("clubMarks : noms et repères de tous les clubs, null pour les trois premiers", () => {
  assert.deepEqual(marks(five), {
    clubs: ["Noisy-le-Grand", "Neuilly", "Champs", "Torcy", "Meaux"],
    keys: [null, null, null, "ktorcy", "kmeaux"],
  });
});

test("locateOp : une saisie suit son club, et ne passe jamais à un autre", () => {
  const four = [n, neuilly, c, meaux];
  assert.equal(located(five, torcyOp()), "c3t1-c0t1 a");
  assert.equal(located(four, torcyOp()), null);
  assert.equal(located(four, meauxOp()), "c0t1-c3t1 b"); // Meaux a deux équipes : la rencontre change de sens
  assert.equal(located([n, neuilly, c, { ...meaux, teams: 1 }], meauxOp()), "c3t1-c0t1 a");
});

test("locateOp : le nom ne compte pas, même s'il passe d'un club à l'autre", () => {
  // Clubs 4 et 5 sans nom : le survivant s'appelle « Club 4 », comme le club retiré.
  const named4 = { ...meaux, teams: 1, name: "Club 4" };
  assert.equal(located([n, neuilly, c, named4], torcyOp()), null);
  assert.equal(located([n, neuilly, c, named4], meauxOp()), "c3t1-c0t1 a");
  // Un club ajouté ensuite, sous le nom du club retiré.
  const added = [n, neuilly, c, { ...meaux, teams: 1 }, { ...torcy, key: "kautre" }];
  assert.equal(located(added, torcyOp()), null);
  assert.equal(located(added, meauxOp()), "c3t1-c0t1 a");
  // Renommé, et un autre retiré en même temps.
  assert.equal(located([n, neuilly, c, { ...meaux, teams: 1, name: "Meaux RC" }], meauxOp()), "c3t1-c0t1 a");
});

test("locateOp : les trois premiers clubs gardent leur place, comme les saisies sans repères", () => {
  assert.equal(located([n, { ...neuilly, name: "Champs" }, { ...c, name: "Neuilly" }], bumpOp({ ...marks(five) })), "c2t1-c0t1 a");
  assert.equal(located(five, torcyOp({ clubs: undefined, keys: undefined })), "c3t1-c0t1 a");
  assert.equal(located(five, torcyOp({ keys: undefined })), "c3t1-c0t1 a"); // version précédente : noms seulement
});

test("locateOp : la saisie retrouvée porte les repères actuels, elle ne se décale pas deux fois", () => {
  const four = withScores({}, { ...base, clubs: [n, neuilly, c, { ...meaux, teams: 1 }] });
  const once = locateOp(four, meauxOp());
  assert.deepEqual(once.keys, [null, null, null, "kmeaux"]);
  assert.deepEqual(locateOp(four, once), once);
});

test("explainRefusal : null si la saisie est permise, sinon le motif en français", () => {
  const p = withScores({ "c2t1-c0t1": { h1: half(1, 0, { by: "Camille" }) } });
  assert.equal(explainRefusal(p, bumpOp({ half: "h2" }), "u2"), null);
  assert.equal(explainRefusal(p, bumpOp(), "u1"), null);
  assert.equal(explainRefusal(p, bumpOp(), "owner"), null);
  assert.deepEqual(explainRefusal(p, bumpOp(), "u2"), {
    reason: "Mi-temps validée par Paul : seuls Paul et le créateur du plateau peuvent la modifier.",
    doneBy: "Paul",
  });
  assert.deepEqual(explainRefusal(p, bumpOp({ fixtureId: "c2t2-c0t1" }), "u2"), {
    reason: "Cette mi-temps ne fait plus partie du plateau.",
  });
  assert.deepEqual(explainRefusal(null, bumpOp(), "u2"), { reason: "Plateau introuvable." });
});

test("explainRefusal en match sec : « match », jamais « mi-temps »", () => {
  const p = withScores({ "c2t1-c0t1": { h1: half(1, 0) } });
  p.config = { ...p.config, fixtures: p.config.fixtures.map((fixture) => ({ ...fixture, mode: "half1" })) };
  assert.deepEqual(explainRefusal(p, bumpOp(), "u2"), {
    reason: "Match validé par Paul : seuls Paul et le créateur du plateau peuvent le modifier.",
    doneBy: "Paul",
  });
  assert.equal(explainRefusal(p, bumpOp({ half: "h2" }), "u2").reason, "Ce match ne fait plus partie du plateau.");
  assert.equal(explainRefusal(p, correctOp(half(3, 1)), "u1").reason, "Le match a été modifié sur un autre téléphone entre-temps.");
});

test("isOrphan : score enregistré sous une rencontre absente de la mise en place", () => {
  const target = { fixtureId: "c0t1-c2t1", half: "h1" };
  assert.equal(isOrphan(withScores({ "c0t1-c2t1": { h1: half(1, 0) } }), target), true);
  assert.equal(isOrphan(withScores({}), target), false); // déjà repris par applyConfig
  assert.equal(isOrphan(withScores({ "c2t1-c0t1": { h1: half(1, 0) } }), { fixtureId: "c2t1-c0t1", half: "h1" }), false);
  assert.equal(isOrphan(null, target), false);
});

test("isValidOp écarte une saisie malformée", () => {
  const bump = { type: "bump", fixtureId: "c0t1-c1t1", half: "h1", side: "a", delta: 1, by: "Paul", at: 5 };
  const done = { type: "done", fixtureId: "c0t1-c1t1", half: "h2", done: true, by: "Paul", at: 5 };
  assert.ok(isValidOp(bump) && isValidOp({ ...bump, side: "b", delta: -1 }) && isValidOp(done));
  for (const wrong of [
    { by: undefined }, { by: "" }, { by: "x".repeat(41) }, { side: "c" }, { side: undefined },
    { delta: 0 }, { delta: 1.5 }, { delta: NaN }, { delta: "1" }, { half: "h3" }, { fixtureId: undefined }, { at: null }, { type: "autre" },
  ]) {
    assert.ok(!isValidOp({ ...bump, ...wrong }), JSON.stringify(wrong));
  }
  assert.ok(!isValidOp({ ...done, done: "oui" }));
  assert.ok(isValidOp({ ...bump, clubs: ["Noisy-le-Grand", "Neuilly", "Champs"] }));
  for (const clubs of ["zzz", [1], null]) assert.ok(!isValidOp({ ...bump, clubs }));
  assert.ok(isValidOp({ ...bump, keys: [null, null, null, "k1"] }));
  for (const keys of ["zzz", [1], null]) assert.ok(!isValidOp({ ...bump, keys }));
  assert.ok(!isValidOp(null));
});
