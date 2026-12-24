// store.js en mode local, avec un localStorage simulé. Le mode Firebase est vérifié
// dans un vrai navigateur : voir tests/browser/.
import { register } from "node:module";
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { newPlateau } from "../js/state.js";

// Mode local quel que soit le contenu de js/firebase-config.js : store.js reçoit « null » à la place.
const hooks = `export const resolve = (specifier, context, next) =>
  specifier.endsWith("/firebase-config.js") ? { url: "data:text/javascript,export default null", shortCircuit: true } : next(specifier, context);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);
const { StoreError, bump, createPlateau, deletePlateau, initStore, isDeleted, myPlateaux, userMessage, watchPlateau } = await import("../js/store.js");

class FakeStorage {
  getItem(key) { return this[key] ?? null; }
  setItem(key, value) { this[key] = String(value); }
  removeItem(key) { delete this[key]; }
}

const config = {
  clubs: [
    { name: "Noisy-le-Grand", teams: 1, color: "#0072cf" },
    { name: "Neuilly", teams: 1, color: "#b91c1c" },
    { name: "Champs", teams: 1, color: "#facc15" },
  ],
  terrains: 1,
  sameClub: false,
};

let uid;
beforeEach(async () => {
  globalThis.localStorage = new FakeStorage();
  globalThis.window = { addEventListener() {} };
  ({ uid } = await initStore());
  await createPlateau(newPlateau(config, uid, "p1", 1));
});

test("une saisie malformée est refusée en français et rien n'est enregistré", async () => {
  const before = localStorage.getItem("plateau:p1");
  for (const args of [["c", 1, "Paul"], ["a", 0, "Paul"], ["a", 1, ""], ["a", 1, undefined]]) {
    await assert.rejects(bump("p1", "c0t1-c1t1", "h1", ...args), (error) => error instanceof StoreError);
  }
  assert.equal(localStorage.getItem("plateau:p1"), before);
});

test("une erreur d'affichage n'empêche ni l'enregistrement ni les autres écrans", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const seen = [];
  let broken = false;
  const stops = [
    watchPlateau("p1", () => { if (broken) throw new Error("écran cassé"); }),
    watchPlateau("p1", (plateau) => seen.push(plateau)),
  ];
  broken = true;
  await bump("p1", "c0t1-c1t1", "h1", "a", 1, "Paul");
  assert.equal(seen.at(-1).scores["c0t1-c1t1"].h1.a, 1);
  assert.equal(logged.mock.callCount(), 1);
  stops.forEach((stop) => stop());
});

test("supprimer en mode local : le plateau disparaît du téléphone, les écrans ouverts sont prévenus", async () => {
  await createPlateau(newPlateau(config, uid, "p2", 2));
  const seen = [];
  const stop = watchPlateau("p1", (plateau) => seen.push(plateau?.id ?? null));
  await deletePlateau("p1");
  assert.deepEqual(seen, ["p1", null]);
  assert.equal(localStorage.getItem("plateau:p1"), null);
  assert.deepEqual([isDeleted("p1"), isDeleted("p2"), isDeleted("inconnu")], [true, false, false]);
  assert.deepEqual(myPlateaux().map(({ id, canDelete }) => [id, canDelete]), [["p2", true]]);
  stop();
});

test("supprimer en mode local : réservé au créateur", async () => {
  await createPlateau(newPlateau(config, "quelqu'un d'autre", "p3", 3));
  await assert.rejects(deletePlateau("p3"), /Seul l’organisateur/);
  assert.ok(localStorage.getItem("plateau:p3"));
});

test("userMessage : seuls les messages de store.js sont montrés tels quels", () => {
  assert.equal(userMessage(new StoreError("Plateau introuvable."), "Réessayez."), "Plateau introuvable.");
  assert.equal(userMessage(new TypeError("Failed to fetch"), "Réessayez."), "Réessayez.");
});
