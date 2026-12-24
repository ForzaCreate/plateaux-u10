import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyConfig,
  applyPending,
  applyToHalf,
  bumpScore,
  canEdit,
  explainRefusal,
  isOrphan,
  isValidOp,
  isValidPlateau,
  locateOp,
  newPlateau,
  normalizePlateau,
  setDone,
  validateClubs,
} from "../js/state.js";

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

test("normalizePlateau rétablit ce que Firebase n'enregistre pas (vides)", () => {
  assert.equal(normalizePlateau(null), null);
  const p = normalizePlateau({ id: "p1", config: { clubs: [n] } });
  assert.deepEqual([p.scores, p.config.fixtures], [{}, []]);
});

// --- Plateau lisible ---

test("isValidPlateau accepte tout ce que l'appli enregistre", () => {
  for (const teams of [[1, 1, 1], [2, 1, 1], [2, 2, 1], [2, 2, 2]]) {
    for (const sameClub of [false, true]) {
      const clubs = base.clubs.map((club, i) => ({ ...club, teams: teams[i] }));
      assert.equal(isValidPlateau(newPlateau({ clubs, terrains: 1, sameClub }, "owner", "p1", 100)), true);
    }
  }
  const open = { a: 1, b: 0, done: false, by: "Léa", at: 1.5 };
  assert.ok(isValidPlateau(withScores({ "c0t1-c1t1": { h1: half(1, 0), h2: { ...open, uid: "u1" } }, "c2t1-c0t1": { h2: open } })));
  // Score d'une rencontre retirée pendant l'envoi : voir isOrphan.
  assert.ok(isValidPlateau(withScores({ "c0t2-c2t2": { h1: half(1, 0) } })));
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
  const [first] = p.config.fixtures;
  for (const wrong of [
    null, undefined, "zzz", 3, [], {},
    { ...p, id: undefined }, { ...p, owner: 3 }, { ...p, createdAt: "hier" }, { ...p, createdAt: 1e300 },
    { ...p, config: undefined }, { ...p, config: "zzz" }, { ...p, scores: "zzz" }, { ...p, scores: [] },
    config({ clubs: "zzz" }), config({ clubs: p.config.clubs.slice(1) }), config({ clubs: [n, null, c] }),
    config({ terrains: html }), config({ terrains: "2" }), config({ sameClub: undefined }),
    club({ name: "" }), club({ name: 3 }), club({ name: "x".repeat(31) }), club({ teams: 3 }), club({ teams: "2" }),
    club({ color: "red" }), club({ color: "#b91c1c;background:url(//x)" }), club({ color: "#b91c1c\n" }), club({ color: ["#b91c1c"] }),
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
  assert.ok(!isValidOp(null));
});
