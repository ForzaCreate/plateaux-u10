// Opérations sur l'état d'un plateau (fonctions pures : rien n'est modifié sur place).

import { buildTeams, generateFixtures, isAcrossLevels, isByLevel } from "./fixtures.js";
import { isMatchSec } from "./standings.js";

const NOISY_NAME = "Noisy-le-Grand";
const NAME_MAX = 30;
export const MIN_CLUBS = 2; // comme dans database.rules.json
export const MAX_CLUBS = 5; // comme dans database.rules.json
export const TERRAINS = [1, 2, 3]; // comme dans database.rules.json
export const SCORE_MAX = 99; // comme dans database.rules.json
export const HALF_MINUTES = { min: 3, max: 20 }; // durée d'une mi-temps, comme dans database.rules.json
const EMPTY_HALF = { a: 0, b: 0, done: false };
// Mi-temps jouées selon le mode de la rencontre.
const PLAYED_HALVES = { full: ["h1", "h2"], half1: ["h1"], half2: ["h2"], off: [] };

// --- Mise en place ---
//
// club : { name, teams, color, key }. key, le repère du club, le suit quand il change de place parce qu'un autre
// est retiré ; un nom, lui, peut passer d'un club à l'autre. Un club ajouté en reçoit un au hasard. Un club de départ
// n'en a pas tant que la mise en place n'est pas enregistrée (voir withKeys) : sa place en tient lieu.

const isClubCount = (count) => count >= MIN_CLUBS && count <= MAX_CLUBS;

const clubKey = (club, index) => club.key ?? `c${index}`;

// Les mêmes clubs, chacun avec son repère écrit, celui qui vaut déjà par défaut. Une version précédente de l'appli s'en
// remet à la place d'un club sans repère : ses saisies en attente iraient au club qui a pris cette place.
export const withKeys = (clubs) => clubs.map((club, index) => ({ ...club, key: clubKey(club, index) }));

// Les clubs restants quand celui de la place removed est retiré. Ceux qui remontent emportent leur repère.
export const withoutClub = (clubs, removed) =>
  clubs
    .map((club, index) => (index > removed ? { ...club, key: clubKey(club, index) } : club))
    .filter((_, index) => index !== removed);

export function validateClubs(clubs) {
  const cleaned = clubs.map((club, index) => {
    const typed = String(club.name ?? "").trim().slice(0, NAME_MAX).trim();
    return { ...club, name: index === 0 ? NOISY_NAME : typed || `Club ${index + 1}` };
  });
  if (!isClubCount(clubs.length)) {
    return { ok: false, clubs: cleaned, error: `Il faut de ${MIN_CLUBS} à ${MAX_CLUBS} clubs` };
  }
  const names = new Set(cleaned.map((club) => club.name.toLowerCase()));
  if (names.size < cleaned.length) {
    return { ok: false, clubs: cleaned, error: "Deux clubs portent le même nom" };
  }
  return { ok: true, clubs: cleaned };
}

// Les rencontres fournies (ajustées à la main) sont reprises telles quelles. halfMinutes, facultatif, n'est
// écrit que s'il est choisi : des règles Firebase publiées avant son ajout le refusent. De même pour levels (par
// niveau, voir isByLevel).
function buildConfig({ clubs, terrains, sameClub, levels, fixtures, halfMinutes }) {
  return {
    clubs,
    terrains,
    sameClub,
    ...(isByLevel({ levels }) && { levels }),
    fixtures: fixtures ?? generateFixtures(buildTeams(clubs), { sameClub, terrains, levels }),
    ...(halfMinutes && { halfMinutes }),
  };
}

export function newPlateau(config, owner, id, now) {
  return { id, owner, createdAt: now, config: buildConfig(config), scores: {} };
}

// Même clé pour « c2t1-c0t1 » et « c0t1-c2t1 ».
const pairKey = (a, b) => [a, b].sort().join("-");

const flipHalves = (halves) =>
  Object.fromEntries(Object.entries(halves).map(([key, half]) => [key, { ...half, a: half.b, b: half.a }]));

const sameClubs = (p, q) =>
  p.length === q.length && p.every((club, i) => ["name", "teams", "color", "key"].every((key) => club[key] === q[i][key]));

// Vrai si les clubs du plateau ne sont ni ceux de départ, ni les nouveaux : ils ont été changés ailleurs
// pendant la modification, et on ne sait plus quel club a pris la place de quel autre.
export const hasClubConflict = ({ config }, { clubs, previous }) =>
  Boolean(previous) && !sameClubs(previous.clubs, config.clubs) && !sameClubs(clubs, config.clubs);

// L'identifiant d'une équipe contient la place de son club : quand le club 2 est retiré, le club 3
// prend cette place. Renvoie la fonction qui donne le nouvel identifiant, ou null pour un club retiré.
// clubs, previous : la nouvelle mise en place (voir applyConfig). previous vaut { clubs, origins } : les
// clubs de départ et, pour chaque nouveau club, sa place d'avant (null s'il est ajouté). Si le plateau a
// déjà les nouveaux clubs, la modification est déjà enregistrée (réponse du serveur perdue, puis nouvel
// envoi) : on ne décale pas une seconde fois.
export function teamRenumbering(plateau, { clubs, previous }) {
  if (hasClubConflict(plateau, { clubs, previous })) throw new Error("Les clubs du plateau ont changé.");
  if (!previous || !sameClubs(previous.clubs, plateau.config.clubs)) return (id) => id;
  return (id) => {
    const index = previous.origins.indexOf(Number(id[1]));
    return index === -1 ? null : `c${index}${id.slice(2)}`;
  };
}

// Change la mise en place. previous : voir teamRenumbering ; vérifier hasClubConflict d'abord.
// Une rencontre qui existe encore garde toutes ses mi-temps, même celles que son nouveau mode ne
// joue pas : les classements les ignorent. Par niveau, une rencontre entre niveaux qui a un score reste elle aussi,
// supprimée (« off ») : sans elle, les règles du serveur refuseraient ce score, qui revient avec « Toutes les équipes ».
export function applyConfig(plateau, { previous, ...newConfig }) {
  const config = buildConfig(newConfig);
  const renumber = teamRenumbering(plateau, { clubs: config.clubs, previous });
  if (isByLevel(config)) config.fixtures = [...config.fixtures, ...scoredAcrossLevels(plateau, config, renumber)];
  const oldFixtures = new Map(
    plateau.config.fixtures.map(({ id, ...f }) => {
      const [a, b] = [renumber(f.a), renumber(f.b)];
      return [pairKey(a, b), { id, a }];
    }),
  );
  const scores = {};
  for (const fixture of config.fixtures) {
    const old = oldFixtures.get(pairKey(fixture.a, fixture.b));
    const oldHalves = old && plateau.scores[old.id];
    if (!oldHalves) continue;
    const flipped = old.a !== fixture.a;
    scores[fixture.id] = flipped ? flipHalves(oldHalves) : oldHalves;
  }
  return { ...plateau, config, scores };
}

// Les rencontres entre niveaux du plateau qui ont un score et dont les équipes sont encore là, absentes de config.
function scoredAcrossLevels({ config: { fixtures }, scores }, config, renumber) {
  const teamIds = buildTeams(config.clubs).map(({ id }) => id);
  const known = new Set(config.fixtures.map(({ a, b }) => pairKey(a, b)));
  return fixtures
    .filter((fixture) => scores[fixture.id] && isAcrossLevels(fixture))
    .map((fixture) => [renumber(fixture.a), renumber(fixture.b)])
    .filter(([a, b]) => teamIds.includes(a) && teamIds.includes(b) && !known.has(pairKey(a, b)))
    .map(([a, b]) => ({ id: `${a}-${b}`, a, b, mode: "off" }));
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
export const isDate = (value) => typeof value === "number" && !Number.isNaN(new Date(value).getTime());

const isValidClub = (club) =>
  isRecord(club) &&
  isText(club.name) && club.name !== "" && club.name.length <= NAME_MAX &&
  [1, 2].includes(club.teams) &&
  isText(club.color) && /^#[0-9a-f]{6}$/.test(club.color) &&
  (club.key === undefined || (isText(club.key) && club.key !== ""));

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

const isValidMinutes = (minutes) =>
  minutes === undefined || (Number.isInteger(minutes) && minutes >= HALF_MINUTES.min && minutes <= HALF_MINUTES.max);

// Vrai si le plateau (après normalizePlateau) peut s'afficher. Un plateau vient d'un lien : n'importe
// qui a pu l'écrire. Tout ce que les écrans insèrent dans la page ou dans un style est vérifié ici.
export function isValidPlateau(plateau) {
  if (!isRecord(plateau) || !isText(plateau.id) || !isText(plateau.owner) || !isDate(plateau.createdAt)) return false;
  const { config, scores } = plateau;
  if (!isRecord(config) || !TERRAINS.includes(config.terrains) || typeof config.sameClub !== "boolean") return false;
  if (!isValidMinutes(config.halfMinutes) || !["undefined", "boolean"].includes(typeof config.levels)) return false;
  const { clubs, fixtures } = config;
  if (!Array.isArray(clubs) || !isClubCount(clubs.length) || !clubs.every(isValidClub)) return false;
  const teamIds = buildTeams(clubs).map((team) => team.id);
  if (!Array.isArray(fixtures) || !fixtures.every((fixture) => isValidFixture(fixture, teamIds))) return false;
  const pairs = new Set(fixtures.map(({ a, b }) => pairKey(a, b)));
  return pairs.size === fixtures.length && isValidScores(scores);
}

// --- Scores d'une mi-temps ---

const isScore = (score) => Number.isInteger(score) && score >= 0 && score <= SCORE_MAX;

export const addTries = (score, delta) => Math.min(SCORE_MAX, Math.max(0, score + delta));

export function bumpScore(half, side, delta, by, now) {
  const current = half ?? EMPTY_HALF;
  return { ...current, [side]: addTries(current[side], delta), by, at: now };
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

const HALF_FIELDS = ["a", "b", "done", "by", "at", "uid", "doneBy"];

export const sameHalf = (p, q) => HALF_FIELDS.every((field) => p?.[field] === q?.[field]);

// Correction d'une mi-temps validée, écrite en une fois : une nouvelle validation, au nom de qui corrige.
// undefined si la mi-temps n'est plus celle d'où la correction est partie (from).
function correctHalf(half, { a, b, from, by, at }, uid) {
  if (!half?.done || !sameHalf(half, from)) return undefined;
  return { a, b, done: true, by, at, uid, doneBy: by };
}

// --- Saisies (« op ») : { type: "bump", side, delta }, { type: "done", done } ou { type: "correct", a, b, from },
// avec { fixtureId, half: "h1"|"h2", by, at, clubs, keys }. clubs, keys : voir clubMarks, au moment de la
// saisie, car fixtureId ne contient que la place des clubs (absents des saisies d'une version précédente) ---

const AUTHOR_MAX = 40; // comme dans database.rules.json

// Faux pour une saisie malformée, que le serveur refuserait toujours.
export function isValidOp(op) {
  if (!op || !["h1", "h2"].includes(op.half) || !Number.isFinite(op.at)) return false;
  if (typeof op.fixtureId !== "string" || !op.fixtureId.includes("-")) return false;
  if (op.clubs !== undefined && !(Array.isArray(op.clubs) && op.clubs.every(isText))) return false;
  if (op.keys !== undefined && !(Array.isArray(op.keys) && op.keys.every((key) => key === null || isText(key)))) return false;
  if (typeof op.by !== "string" || op.by === "" || op.by.length > AUTHOR_MAX) return false;
  if (op.type === "done") return typeof op.done === "boolean";
  if (op.type === "correct") return isScore(op.a) && isScore(op.b) && isValidHalf(op.from) && op.from.done;
  return op.type === "bump" && ["a", "b"].includes(op.side) && Number.isInteger(op.delta) && op.delta !== 0;
}

// Ce qu'une saisie retient des clubs : leurs noms, pour en parler, et leurs repères, pour les retrouver.
export const clubMarks = ({ config }) => ({
  clubs: config.clubs.map((club) => club.name),
  keys: config.clubs.map((club) => club.key ?? null),
});

// Identifiant actuel d'une équipe désignée quand les clubs avaient ces repères (null : pas encore de repère) ;
// null si son club est retiré. Sans keys, la saisie date d'une version où aucun club ne changeait de place.
export function currentTeamId(plateau, teamId, keys) {
  if (!keys) return teamId;
  const place = Number(teamId[1]);
  const key = clubKey({ key: keys[place] }, place);
  const index = plateau.config.clubs.findIndex((club, current) => clubKey(club, current) === key);
  return index === -1 ? null : `c${index}${teamId.slice(2)}`;
}

// Retrouve la rencontre visée dans la mise en place actuelle, même si son sens ou la place de ses
// clubs a changé depuis la saisie. null si cette mi-temps ne se joue plus.
export function locateOp(plateau, op) {
  const [a, b] = op.fixtureId.split("-").map((id) => currentTeamId(plateau, id, op.keys));
  if (!a || !b) return null;
  const fixture = plateau.config.fixtures.find((f) => pairKey(f.a, f.b) === pairKey(a, b));
  if (!fixture || !PLAYED_HALVES[fixture.mode].includes(op.half)) return null;
  const located = { ...op, fixtureId: fixture.id, ...clubMarks(plateau) };
  if (fixture.a === a) return located;
  if (op.type === "bump") located.side = op.side === "a" ? "b" : "a";
  if (op.type === "correct") Object.assign(located, { a: op.b, b: op.a, from: { ...op.from, a: op.from.b, b: op.from.a } });
  return located;
}

// Applique une saisie à une mi-temps ; undefined si elle est verrouillée, ou si elle a changé sous une correction.
// L'auteur et l'heure identifient la dernière touche + ou −, ou la dernière correction : renvoyée après une coupure alors
// qu'elle était déjà enregistrée, elle n'est pas comptée deux fois.
export function applyToHalf(half, op, uid, owner) {
  if (half && half.at === op.at && half.by === op.by) return half;
  if (!canEdit(half, uid, owner)) return undefined;
  if (op.type === "correct") return correctHalf(half, op, uid);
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
  const matchSec = isMatchSec(plateau.config.fixtures);
  const target = locateOp(plateau, op);
  if (!target) return { reason: `${matchSec ? "Ce match" : "Cette mi-temps"} ne fait plus partie du plateau.` };
  const half = plateau.scores[target.fixtureId]?.[target.half];
  if (canEdit(half, uid, plateau.owner)) {
    if (applyToHalf(half, target, uid, plateau.owner)) return null;
    return { reason: `${matchSec ? "Le match a été modifié" : "La mi-temps a été modifiée"} sur un autre téléphone entre-temps.` };
  }
  const { doneBy } = half;
  return {
    reason: `${matchSec ? "Match validé" : "Mi-temps validée"} par ${doneBy} : seuls ${doneBy} et le créateur du plateau peuvent ${matchSec ? "le" : "la"} modifier.`,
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
