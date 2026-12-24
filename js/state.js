// Opérations sur l'état d'un plateau (fonctions pures : rien n'est modifié sur place).

import { buildTeams, generateFixtures } from "./fixtures.js";

const NOISY_NAME = "Noisy-le-Grand";
const NAME_MAX = 30;
export const SCORE_MAX = 99; // comme dans database.rules.json
const EMPTY_HALF = { a: 0, b: 0, done: false };
// Mi-temps jouées selon le mode de la rencontre.
const PLAYED_HALVES = { full: ["h1", "h2"], half1: ["h1"], half2: ["h2"], off: [] };

// --- Mise en place ---

export function validateClubs(clubs) {
  const cleaned = clubs.map((club, index) => {
    const typed = String(club.name ?? "").trim().slice(0, NAME_MAX).trim();
    return { ...club, name: index === 0 ? NOISY_NAME : typed || `Club ${index + 1}` };
  });
  const names = new Set(cleaned.map((club) => club.name.toLowerCase()));
  if (names.size < cleaned.length) {
    return { ok: false, clubs: cleaned, error: "Deux clubs portent le même nom" };
  }
  return { ok: true, clubs: cleaned };
}

// Les rencontres fournies (ajustées à la main) sont reprises telles quelles.
function buildConfig({ clubs, terrains, sameClub, fixtures }) {
  return {
    clubs,
    terrains,
    sameClub,
    fixtures: fixtures ?? generateFixtures(buildTeams(clubs), { sameClub }),
  };
}

export function newPlateau(config, owner, id, now) {
  return { id, owner, createdAt: now, config: buildConfig(config), scores: {} };
}

// Même clé pour « c2t1-c0t1 » et « c0t1-c2t1 ».
const pairKey = (a, b) => [a, b].sort().join("-");

const flipHalves = (halves) =>
  Object.fromEntries(Object.entries(halves).map(([key, half]) => [key, { ...half, a: half.b, b: half.a }]));

// Change la mise en place. Une rencontre qui existe encore garde toutes ses mi-temps, même
// celles que son nouveau mode ne joue pas : les classements les ignorent.
export function applyConfig(plateau, newConfig) {
  const config = buildConfig(newConfig);
  const previous = new Map(plateau.config.fixtures.map((f) => [pairKey(f.a, f.b), f]));
  const scores = {};
  for (const fixture of config.fixtures) {
    const old = previous.get(pairKey(fixture.a, fixture.b));
    const oldHalves = old && plateau.scores[old.id];
    if (!oldHalves) continue;
    const flipped = old.a !== fixture.a;
    scores[fixture.id] = flipped ? flipHalves(oldHalves) : oldHalves;
  }
  return { ...plateau, config, scores };
}

// Firebase n'enregistre ni objet ni tableau vide : on les rétablit à la lecture.
export function normalizePlateau(raw) {
  if (!raw) return null;
  return {
    ...raw,
    config: { ...raw.config, fixtures: raw.config?.fixtures ?? [] },
    scores: raw.scores ?? {},
  };
}

// --- Plateau lisible ---

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string";
const isDate = (value) => typeof value === "number" && !Number.isNaN(new Date(value).getTime());

const isValidClub = (club) =>
  isRecord(club) &&
  isText(club.name) && club.name !== "" && club.name.length <= NAME_MAX &&
  [1, 2].includes(club.teams) &&
  isText(club.color) && /^#[0-9a-f]{6}$/.test(club.color);

const isValidFixture = (fixture, teamIds) =>
  isRecord(fixture) &&
  fixture.a !== fixture.b &&
  [fixture.a, fixture.b].every((id) => teamIds.includes(id)) &&
  fixture.id === `${fixture.a}-${fixture.b}` &&
  isText(fixture.mode) && Object.hasOwn(PLAYED_HALVES, fixture.mode);

// Jamais plus strict que les règles du serveur : sinon, une saisie qu'elles acceptent
// rendrait le plateau illisible pour tous.
const isValidHalf = (half) =>
  isRecord(half) &&
  [half.a, half.b].every((score) => Number.isInteger(score) && score >= 0) &&
  typeof half.done === "boolean" &&
  isText(half.by) &&
  typeof half.at === "number" &&
  (!half.done || isText(half.doneBy));

const isValidScores = (scores) =>
  isRecord(scores) &&
  Object.values(scores).every(
    (halves) =>
      isRecord(halves) && Object.entries(halves).every(([key, half]) => ["h1", "h2"].includes(key) && isValidHalf(half)),
  );

// Vrai si le plateau (après normalizePlateau) peut s'afficher. Un plateau vient d'un lien : n'importe
// qui a pu l'écrire. Tout ce que les écrans insèrent dans la page ou dans un style est vérifié ici.
export function isValidPlateau(plateau) {
  if (!isRecord(plateau) || !isText(plateau.id) || !isText(plateau.owner) || !isDate(plateau.createdAt)) return false;
  const { config, scores } = plateau;
  if (!isRecord(config) || ![1, 2].includes(config.terrains) || typeof config.sameClub !== "boolean") return false;
  const { clubs, fixtures } = config;
  if (!Array.isArray(clubs) || clubs.length !== 3 || !clubs.every(isValidClub)) return false;
  const teamIds = buildTeams(clubs).map((team) => team.id);
  if (!Array.isArray(fixtures) || !fixtures.every((fixture) => isValidFixture(fixture, teamIds))) return false;
  const pairs = new Set(fixtures.map(({ a, b }) => pairKey(a, b)));
  return pairs.size === fixtures.length && isValidScores(scores);
}

// --- Scores d'une mi-temps ---

export function bumpScore(half, side, delta, by, now) {
  const current = half ?? EMPTY_HALF;
  return { ...current, [side]: Math.min(SCORE_MAX, Math.max(0, current[side] + delta)), by, at: now };
}

// « by » et « at » : dernière modification du score ; valider ou rouvrir n'y touche pas, sauf
// pour un 0-0 jamais saisi. « uid » et « doneBy » : celui qui a validé (après réouverture,
// « uid » est celui qui a rouvert et « doneBy » disparaît).
export function setDone(half, done, by, uid, now) {
  const { doneBy, ...current } = half ?? EMPTY_HALF;
  const next = { by, at: now, ...current, done };
  if (!done) return { ...next, uid };
  return current.done ? { ...next, doneBy } : { ...next, uid, doneBy: by };
}

// Une mi-temps validée n'est modifiable que par son validateur et le créateur du plateau.
export function canEdit(half, uid, owner) {
  if (!half?.done) return true;
  return uid != null && (uid === half.uid || uid === owner);
}

// --- Saisies (« op ») : { type: "bump", side, delta } ou { type: "done", done },
// avec { fixtureId, half: "h1"|"h2", by, at } ---

const AUTHOR_MAX = 40; // comme dans database.rules.json

// Faux pour une saisie malformée, que le serveur refuserait toujours.
export function isValidOp(op) {
  if (!op || !["h1", "h2"].includes(op.half) || !Number.isFinite(op.at)) return false;
  if (typeof op.fixtureId !== "string" || !op.fixtureId.includes("-")) return false;
  if (typeof op.by !== "string" || op.by === "" || op.by.length > AUTHOR_MAX) return false;
  if (op.type === "done") return typeof op.done === "boolean";
  return op.type === "bump" && ["a", "b"].includes(op.side) && Number.isInteger(op.delta) && op.delta !== 0;
}

// Retrouve la rencontre visée dans la mise en place actuelle, même si son sens
// a changé depuis la saisie. null si cette mi-temps ne se joue plus.
export function locateOp(plateau, op) {
  const [a, b] = op.fixtureId.split("-");
  const fixture = plateau.config.fixtures.find((f) => pairKey(f.a, f.b) === pairKey(a, b));
  if (!fixture || !PLAYED_HALVES[fixture.mode].includes(op.half)) return null;
  const located = { ...op, fixtureId: fixture.id };
  if (op.type === "bump" && fixture.a !== a) located.side = op.side === "a" ? "b" : "a";
  return located;
}

// Applique une saisie à une mi-temps ; undefined si elle est verrouillée.
// L'auteur et l'heure identifient la dernière touche + ou − : renvoyée après une coupure alors
// qu'elle était déjà enregistrée, elle n'est pas comptée deux fois.
export function applyToHalf(half, op, uid, owner) {
  if (half && half.at === op.at && half.by === op.by) return half;
  if (!canEdit(half, uid, owner)) return undefined;
  return op.type === "bump"
    ? bumpScore(half, op.side, op.delta, op.by, op.at)
    : setDone(half, op.done, op.by, uid, op.at);
}

// Vrai si le score visé est enregistré sous une rencontre absente de la mise en place :
// elle a changé pendant l'envoi, et applyConfig n'a pas pu reprendre ce score.
export function isOrphan(plateau, { fixtureId, half }) {
  if (!plateau?.scores[fixtureId]?.[half]) return false;
  return !plateau.config.fixtures.some((f) => f.id === fixtureId);
}

// Pourquoi une saisie ne peut pas être enregistrée : { reason, doneBy? }, ou null si elle peut l'être.
export function explainRefusal(plateau, op, uid) {
  if (!plateau) return { reason: "Plateau introuvable." };
  const target = locateOp(plateau, op);
  if (!target) return { reason: "Cette mi-temps ne fait plus partie du plateau." };
  const half = plateau.scores[target.fixtureId]?.[target.half];
  if (canEdit(half, uid, plateau.owner)) return null;
  const { doneBy } = half;
  return {
    reason: `Mi-temps validée par ${doneBy} : seuls ${doneBy} et le créateur du plateau peuvent la modifier.`,
    doneBy,
  };
}

// Plateau tel qu'il sera une fois les saisies en attente envoyées.
export function applyPending(plateau, ops, uid) {
  return ops.reduce((current, op) => {
    const target = locateOp(current, op);
    if (!target) return current;
    const halves = current.scores[target.fixtureId];
    const half = applyToHalf(halves?.[target.half], target, uid, current.owner);
    if (!half) return current;
    return {
      ...current,
      scores: { ...current.scores, [target.fixtureId]: { ...halves, [target.half]: half } },
    };
  }, plateau);
}
