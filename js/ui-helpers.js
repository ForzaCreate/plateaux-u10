// Outils d'affichage (fonctions pures, sans accès à la page).

import { buildSeries, buildTeams, isAcrossLevels, isByLevel, luminance, scheduleRotations } from "./fixtures.js";
import { COMPARE, REQUIRED_HALVES, computeStandings, countsFor, isMatchSec, matchResult } from "./standings.js";
import { currentTeamId } from "./state.js";

// --- Texte et navigation ---

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => ENTITIES[char]);

export const HALF_NAMES = { h1: "1re mi-temps", h2: "2e mi-temps" };

// Titre de l'écran de saisie.
export const halfTitle = (fixtures, halfKey) => (isMatchSec(fixtures) ? "Match" : HALF_NAMES[halfKey]);

const PLATEAU_SCREENS = ["setup", "matchs", "classement", "resultats", "partage"];

// Écran demandé par l'adresse. Un lien sans écran connu ouvre les matchs.
// Saisie d'une mi-temps : #/p/{id}/matchs/{rencontre}/{h1|h2}.
export function parseRoute(hash) {
  const [, first, id, screen, fixtureId, half] = hash.split("/");
  if (first === "nouveau") return { screen: "new" };
  if (first === "admin") return { screen: "admin" };
  if (first !== "p" || !id) return { screen: "home" };
  if (screen === "matchs" && fixtureId?.includes("-") && HALF_NAMES[half]) {
    return { screen: "saisie", id, fixtureId, half };
  }
  return { screen: PLATEAU_SCREENS.includes(screen) ? screen : "matchs", id };
}

// --- Couleurs ---

export function contrastRatio(colorA, colorB) {
  const [dark, light] = [luminance(colorA), luminance(colorB)].sort((p, q) => p - q);
  return (light + 0.05) / (dark + 0.05);
}

// Noir ou blanc, selon ce qui se lit le mieux sur la couleur (#rrggbb).
export function contrastColor(background) {
  const [white, black] = ["#ffffff", "#000000"];
  return contrastRatio(background, white) >= contrastRatio(background, black) ? white : black;
}

// --- Ajustement des rencontres ---

// buildSeries met la rencontre « half2 » en série 2 à la place de la « half1 » en
// série 1 seulement si elles se suivent : cette paire forme donc un seul bloc.
function toBlocks(fixtures) {
  const blocks = [];
  for (const fixture of fixtures) {
    const previous = blocks.at(-1)?.at(-1);
    const paired =
      previous?.mode === "half1" &&
      fixture.mode === "half2" &&
      [fixture.a, fixture.b].some((team) => team === previous.a || team === previous.b);
    if (paired) blocks.at(-1).push(fixture);
    else blocks.push([fixture]);
  }
  return blocks;
}

const blockIndex = (blocks, id) => blocks.findIndex((block) => block.some((f) => f.id === id));

// direction : -1 pour monter, 1 pour descendre.
export function canMove(fixtures, id, direction) {
  const blocks = toBlocks(fixtures);
  return blocks[blockIndex(blocks, id) + direction] !== undefined;
}

export function moveFixture(fixtures, id, direction) {
  if (!canMove(fixtures, id, direction)) return fixtures;
  const blocks = toBlocks(fixtures);
  const from = blockIndex(blocks, id);
  const [block] = blocks.splice(from, 1);
  blocks.splice(from + direction, 0, block);
  return blocks.flat();
}

// choice : full | half | off. Une demi-rencontre déjà placée garde sa série ; choisie à la main, elle se joue dans
// celle de halfMode.
export function setFixtureChoice(fixtures, id, choice, halfMode = "half1") {
  return fixtures.map((fixture) => {
    if (fixture.id !== id || fixtureChoice(fixture) === choice) return fixture;
    return { ...fixture, mode: choice === "half" ? halfMode : choice };
  });
}

const isHalf = ({ mode }) => mode.startsWith("half");

export const fixtureChoice = (fixture) => (isHalf(fixture) ? "half" : fixture.mode);

export const sameOrder = (p, q) => p.length === q.length && p.every(({ id }, index) => id === q[index].id);

// Mêmes rencontres, mêmes modes, même ordre. Firebase rend les champs dans un autre ordre :
// on ne compare donc pas le texte JSON.
export const sameFixtures = (p, q) => sameOrder(p, q) && p.every(({ mode }, index) => mode === q[index].mode);

// Même clé pour « c2t1-c0t1 » et « c0t1-c2t1 ».
const teamsKey = (fixtureId) => fixtureId.split("-").sort().join("-");

// Les équipes changent : reporte sur le nouvel ordre proposé (after) ce que l'utilisateur avait
// changé (previous) par rapport à l'ancien (before). Un mode choisi à la main suit sa rencontre.
//   reordered : l'ordre a été choisi à la main. Il est alors gardé, et chaque nouvelle rencontre se place après
//     celle qui la précède dans l'ordre proposé ;
//   moved : cet ordre-là compte comme un ajustement perdu (faux si l'on sait seulement qu'il n'est pas l'ordre proposé) ;
//   arrange : sinon, donne l'ordre proposé pour les rencontres avec leurs modes choisis ;
//   placed : clés des demies qui avaient déjà leur place, même si before ne le dit pas (voir switchFormat).
// lost : des ajustements ont disparu avec leurs rencontres : une durée, une suppression, ou un ordre fait à la main.
export function carryAdjustments(previous, before, after, { reordered = !sameOrder(previous, before), moved = reordered, arrange = (fixtures) => fixtures, placed = [] } = {}) {
  const keys = (fixtures) => fixtures.map(({ id }) => teamsKey(id));
  const modes = new Map(before.map(({ id, mode }) => [teamsKey(id), mode]));
  const chosen = new Map(
    previous.map(({ id, mode }) => [teamsKey(id), mode]).filter(([key, mode]) => mode !== modes.get(key)),
  );
  const adjusted = new Map(
    after.map((fixture) => [teamsKey(fixture.id), { ...fixture, mode: chosen.get(teamsKey(fixture.id)) ?? fixture.mode }]),
  );

  const wanted = keys(after);
  const removed = keys(previous).filter((key) => !wanted.includes(key));
  const isAdjusted = (key) => chosen.has(key) && fixtureChoice({ mode: chosen.get(key) }) !== fixtureChoice({ mode: modes.get(key) ?? "" });
  const lost = removed.length > 0 && (moved || removed.some(isAdjusted));
  if (!reordered) return { fixtures: arrange(wanted.map((key) => adjusted.get(key))), lost };

  const order = keys(previous).filter((key) => wanted.includes(key));
  wanted.forEach((key, index) => {
    if (!order.includes(key)) order.splice(order.indexOf(wanted[index - 1]) + 1, 0, key);
  });
  // Une rencontre que la proposition réduit à une mi-temps garde la place que l'utilisateur lui a donnée ; si elle
  // vient de l'être, elle ferme les séries, comme dans l'ordre proposé. En match sec, rien n'est réduit.
  const wasShort = (key) => !isMatchSec(before) && isHalf({ mode: modes.get(key) ?? "full" });
  const shortened = isMatchSec(after) ? [] : keys(after.filter(isHalf)).filter((key) => !chosen.has(key) && !placed.includes(key) && !wasShort(key));
  const inOrder = [...order.filter((key) => !shortened.includes(key)), ...shortened];
  return { fixtures: inOrder.map((key) => adjusted.get(key)), lost };
}

// Change de format. before, after : rencontres proposées dans l'ancien et dans le nouveau. Les rencontres supprimées
// sont gardées ; une durée choisie n'a de sens que dans son format. remembered : en revenant à l'aller-retour, les
// durées qu'on y avait laissées, { id, mode, chosen (à la main) }. options : voir carryAdjustments. lost : un « Complet »
// choisi à la main a disparu.
export function switchFormat(previous, before, after, { remembered = [], ...options } = {}) {
  const chosenModes = new Map(remembered.filter(({ chosen }) => chosen).map(({ id, mode }) => [teamsKey(id), mode]));
  const wanted = after.map((fixture) => ({ ...fixture, mode: chosenModes.get(teamsKey(fixture.id)) ?? fixture.mode }));
  const placed = remembered.filter(isHalf).map(({ id }) => teamsKey(id));
  const single = (fixtures) => fixtures.map((fixture) => (fixture.mode === "off" ? fixture : { ...fixture, mode: "half1" }));
  const { fixtures } = carryAdjustments(single(previous), single(before), wanted, { ...options, placed });
  const chosenFull = previous.filter(({ id, mode }) => mode === "full" && before.find((other) => other.id === id)?.mode !== "full");
  return { fixtures, lost: chosenFull.length > 0 };
}

// Les rencontres après le retrait d'un club, telles que carryAdjustments les attend : les clubs
// suivants remontent d'une place, et les rencontres du club retiré ne correspondent plus à rien.
export function removeClubFrom(fixtures, removed) {
  const rename = (_, digit) => {
    const club = Number(digit);
    return club === removed ? `x${club}` : `c${club > removed ? club - 1 : club}`;
  };
  return fixtures.map((fixture) => ({ ...fixture, id: fixture.id.replace(/c(\d)/g, rename) }));
}

// --- Scores perdus par un changement de mise en place ---

// renumber : nouvel identifiant d'une équipe, si des clubs ont changé de place (voir teamRenumbering).
export function lostHalves(before, after, renumber = (id) => id) {
  const kept = new Map(Object.entries(after.scores).map(([id, halves]) => [teamsKey(id), halves]));
  return Object.entries(before.scores).flatMap(([fixtureId, halves]) =>
    Object.entries(halves)
      .filter(([half]) => !kept.get(teamsKey(fixtureId.split("-").map(renumber).join("-")))?.[half])
      .map(([half, { a, b }]) => ({ fixtureId, half, a, b })),
  );
}

// Ce que deviennent les scores des rencontres encore jouées après un changement de mise en place. Rien n'est effacé
// ici (voir lostHalves), et un score ne change jamais de mi-temps. renumber : voir lostHalves.
//   replay : rencontres dont le score saisi est celui d'une mi-temps qui ne se joue plus, à ressaisir ;
//   swapped : rencontres jouées dans l'autre mi-temps, où un score plus ancien attendait. { a, b } ne compte plus,
//     next, { half, a, b, done }, prend sa place (dans le même sens) ;
//   hidden : nombre de scores qui ne comptent plus, ceux de replay et swapped compris ; ils reviennent avec leur mi-temps ;
//   returned : nombre d'autres mi-temps enregistrées auparavant qui se jouent de nouveau ;
//   unfinished : nombre d'autres rencontres terminées qui attendent maintenant une mi-temps.
export function scoreChanges(before, after, renumber = (id) => id) {
  const next = new Map(after.config.fixtures.map((fixture) => [teamsKey(fixture.id), fixture]));
  const changes = { replay: [], swapped: [], hidden: 0, returned: 0, unfinished: 0 };
  for (const fixture of before.config.fixtures) {
    const target = next.get(teamsKey(`${renumber(fixture.a)}-${renumber(fixture.b)}`));
    if (!target || target.mode === "off" || fixture.mode === "off") continue;
    const required = REQUIRED_HALVES[target.mode];
    const halves = before.scores[fixture.id];
    const kept = after.scores[target.id];
    const returned = required.filter((half) => kept?.[half] && !REQUIRED_HALVES[fixture.mode].includes(half));
    const hidden = REQUIRED_HALVES[fixture.mode].filter((half) => halves?.[half] && !required.includes(half));
    changes.hidden += hidden.length;
    const { a, b } = halves?.[hidden[0]] ?? {};
    if (hidden.length > 0 && !required.some((half) => kept?.[half])) {
      changes.replay.push({ fixtureId: fixture.id, a, b });
      continue;
    }
    if (hidden.length > 0 && returned.length > 0) {
      const [half] = returned;
      const flipped = target.a !== renumber(fixture.a);
      const { [flipped ? "b" : "a"]: nextA, [flipped ? "a" : "b"]: nextB, done } = kept[half];
      changes.swapped.push({ fixtureId: fixture.id, a, b, next: { half, a: nextA, b: nextB, done } });
      continue;
    }
    changes.returned += returned.length;
    if (matchResult(fixture, before.scores) && !matchResult(target, after.scores)) changes.unfinished += 1;
  }
  return changes;
}

// En aller-retour, les matchs commencés qui passent de deux mi-temps à une seule, ou l'inverse. Ceux dont le score est
// à ressaisir n'y sont pas (voir scoreChanges). renumber : voir lostHalves. Pour chacun, { fixtureId, isShorter, … } :
//   dropped, back : scores, { a, b }, des mi-temps qui ne comptent plus, ou qui comptent de nouveau ;
//   isWaiting : terminé, il attend maintenant une mi-temps.
export function lengthChanges(before, after, renumber = (id) => id) {
  const next = new Map(after.config.fixtures.map((fixture) => [teamsKey(fixture.id), fixture]));
  return before.config.fixtures.flatMap((fixture) => {
    const target = next.get(teamsKey(`${renumber(fixture.a)}-${renumber(fixture.b)}`));
    const saved = before.scores[fixture.id];
    if (!saved || !target || target.mode === "off" || fixture.mode === "off" || isHalf(fixture) === isHalf(target)) return [];
    const [played, required] = [fixture, target].map(({ mode }) => REQUIRED_HALVES[mode]);
    const scoresOf = (halves, others) => halves.filter((half) => saved[half] && !others.includes(half)).map((half) => ({ a: saved[half].a, b: saved[half].b }));
    const [dropped, back] = [scoresOf(played, required), scoresOf(required, played)];
    const isWaiting = matchResult(fixture, before.scores) !== null && !matchResult(target, after.scores);
    if (isHalf(target) && !saved[required[0]]) return [];
    return dropped.length + back.length > 0 || isWaiting ? [{ fixtureId: fixture.id, isShorter: isHalf(target), dropped, back, isWaiting }] : [];
  });
}

// Ce que deviennent les scores entre niveaux quand le plateau passe par niveau, ou en revient. Rien n'est effacé
// (voir applyConfig). renumber : voir lostHalves. Identifiants et scores sont ceux d'avant le changement.
//   withdrawn : rencontres retirées dont le score ne compte plus, { fixtureId, halves: [{ a, b }] } ;
//   restored : rencontres rétablies dont le score compte de nouveau, de même ;
//   replay : rencontres rétablies, mais dont le score est celui d'une mi-temps qui ne se joue plus, { fixtureId, a, b } ;
//   hidden : nombre de scores des rencontres rétablies qui restent enregistrés sans compter.
export function levelChanges(before, after, renumber = (id) => id) {
  const changes = { withdrawn: [], restored: [], replay: [], hidden: 0 };
  const [wasByLevel, isNowByLevel] = [before, after].map(({ config }) => isByLevel(config));
  if (wasByLevel === isNowByLevel) return changes;
  const next = new Map(after.config.fixtures.map((fixture) => [teamsKey(fixture.id), fixture]));
  for (const fixture of before.config.fixtures) {
    const saved = before.scores[fixture.id];
    const target = next.get(teamsKey(`${renumber(fixture.a)}-${renumber(fixture.b)}`));
    if (!saved || !target || !isAcrossLevels(fixture)) continue;
    const required = REQUIRED_HALVES[(isNowByLevel ? fixture : target).mode];
    if (!required) continue; // supprimée à la main
    const counted = required.filter((half) => saved[half]).map((half) => ({ a: saved[half].a, b: saved[half].b }));
    if (counted.length > 0) changes[isNowByLevel ? "withdrawn" : "restored"].push({ fixtureId: fixture.id, halves: counted });
    if (isNowByLevel) continue;
    const others = Object.keys(saved).filter((half) => !required.includes(half));
    changes.hidden += others.length;
    if (counted.length === 0) changes.replay.push({ fixtureId: fixture.id, a: saved[others[0]].a, b: saved[others[0]].b });
  }
  return changes;
}

// --- Noms des clubs ---

const sameName = (p, q) => p.toLowerCase() === q.toLowerCase();

// Position du club dont le nom est déjà pris par un club précédent, ou -1.
export function duplicateIndex(clubs) {
  return clubs.findIndex((club, index) => clubs.slice(0, index).some((other) => sameName(other.name, club.name)));
}

const NAMES_MAX = 30;

// Noms à proposer la prochaine fois, du plus récent au plus ancien.
export function rememberNames(known, used) {
  const fresh = used.filter((name) => !/^club \d$/i.test(name));
  const older = known.filter((name) => !fresh.some((other) => sameName(name, other)));
  return [...fresh, ...older].slice(0, NAMES_MAX);
}

// --- Programme et saisie des scores ---

// Les deux séries dans l'ordre de jeu, avec leurs rotations. En match sec, une seule, sans titre ; la seconde ne
// reste que si des rencontres d'une seule mi-temps, choisies à la main, y ont été placées.
export function buildProgram({ fixtures, terrains }) {
  const { serie1, serie2 } = buildSeries(fixtures);
  const program = [
    { half: "h1", title: "Première série", note: "1res mi-temps", rotations: scheduleRotations(serie1, fixtures, terrains) },
    { half: "h2", title: "Deuxième série", note: "2es mi-temps", rotations: scheduleRotations(serie2, fixtures, terrains) },
  ];
  if (!isMatchSec(fixtures)) return program;
  return program.filter(({ rotations }) => rotations.length > 0).map((serie) => ({ ...serie, title: "", note: "" }));
}

// « 7 rotations par série » ; les deux nombres diffèrent si des rencontres sont réduites à une mi-temps.
// En match sec, leur nombre tout court.
export function rotationCount(program, matchSec = false) {
  const [first, second] = program.map(({ rotations }) => rotations.length);
  const text = (count) => `${count} ${count > 1 ? "rotations" : "rotation"}`;
  if (matchSec) return text(first + (second ?? 0));
  const count = text(first);
  return first === second ? `${count} par série` : `${count} en première série, ${second} en deuxième`;
}

const isFinished = (rotation, half, scores) => rotation.every((id) => scores[id]?.[half]?.done);

// Première rotation dont une mi-temps n'est pas validée ; null quand tout est joué.
export function currentRotation(program, scores) {
  for (const { half, rotations } of program) {
    const index = rotations.findIndex((rotation) => !isFinished(rotation, half, scores));
    if (index !== -1) return { half, index };
  }
  return null;
}

// Mi-temps validées, et mi-temps à jouer dans tout le plateau.
export function halfProgress({ config, scores }) {
  const halves = config.fixtures.flatMap(({ id, mode }) => (REQUIRED_HALVES[mode] ?? []).map((key) => scores[id]?.[key]));
  return { done: halves.filter((half) => half?.done).length, total: halves.length };
}

export function progressText({ done, total }, matchSec = false) {
  if (matchSec) return `${done} ${done > 1 ? "matchs validés" : "match validé"} sur ${total}`;
  return `${done} mi-temps ${done > 1 ? "validées" : "validée"} sur ${total}`;
}

// --- Durée estimée ---

const BREAK = { min: 3, max: 5 }; // minutes entre deux rotations

// Durée totale, en minutes. Une rotation dure une mi-temps, quel que soit le nombre de terrains.
export function estimateDuration(rotationsCount, halfMinutes) {
  const breaks = Math.max(0, rotationsCount - 1);
  const played = rotationsCount * halfMinutes;
  return { min: played + breaks * BREAK.min, max: played + breaks * BREAK.max };
}

// Total des rotations des deux séries, et temps restant : null tant qu'aucune rotation n'est terminée, et
// quand toutes le sont. Le battement avant la prochaine rotation est à venir : il compte dans le reste.
export function programDuration(program, scores, halfMinutes) {
  const states = program.flatMap(({ half, rotations }) => rotations.map((rotation) => isFinished(rotation, half, scores)));
  const left = states.filter((finished) => !finished).length;
  const isUnderway = left > 0 && left < states.length;
  return {
    count: states.length,
    total: estimateDuration(states.length, halfMinutes),
    left: isUnderway ? { min: left * (halfMinutes + BREAK.min), max: left * (halfMinutes + BREAK.max) } : null,
  };
}

// 45 min, 1 h 17, 2 h.
export function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest > 0 ? ` ${String(rest).padStart(2, "0")}` : ""}`;
}

export const formatRange = ({ min, max }) =>
  min === max ? formatDuration(min) : `${formatDuration(min)} à ${formatDuration(max)}`;

// Sous le réglage de la mise en place.
export function durationText(program, halfMinutes) {
  const { count, total } = programDuration(program, {}, halfMinutes);
  if (count === 0) return "";
  const detail =
    count === 1
      ? `1 rotation de ${halfMinutes} min`
      : `${count} rotations de ${halfMinutes} min, ${BREAK.min} à ${BREAK.max} min de battement entre deux`;
  return `Durée estimée : environ ${formatRange(total)} (${detail})`;
}

// Une mi-temps jamais touchée n'a pas d'entrée dans les scores.
export function halfState(half) {
  if (!half) return "todo";
  return half.done ? "done" : "live";
}

export const FIRST_NAME_MAX = 20;

export const cleanFirstName = (text) => text.replace(/\s+/g, " ").trim().slice(0, FIRST_NAME_MAX).trim();

// 14 h 32, avec des espaces insécables.
export function formatTime(time) {
  const date = new Date(time);
  return `${date.getHours()}\u00a0h\u00a0${String(date.getMinutes()).padStart(2, "0")}`;
}

// Affiché à ceux qui ne peuvent pas corriger une mi-temps validée.
export function lockNotice({ doneBy, uid }, owner, matchSec = false) {
  const allowed =
    uid === owner ? `Seul ${doneBy}, l’organisateur, peut` : `Seuls ${doneBy} et l’organisateur peuvent`;
  return matchSec ? `Validé par ${doneBy}. ${allowed} le corriger.` : `Validée par ${doneBy}. ${allowed} la corriger.`;
}

// La rencontre d'une saisie refusée, avec les noms que la personne a vus (clubs, keys : voir clubMarks, state.js).
export function entryMatch(plateau, { fixtureId, clubs, keys }) {
  const teams = plateau ? buildTeams(plateau.config.clubs) : [];
  const name = (id) => {
    const current = plateau && currentTeamId(plateau, id, keys);
    const team = teams.find((other) => other.id === current);
    if (team) return team.name;
    const club = clubs?.[Number(id[1])];
    if (!club) return "équipe retirée";
    const seen = id.endsWith("t2") ? `${club} 2` : club;
    if (!plateau) return seen;
    return `${seen} (${current ? "équipe retirée" : "club retiré"})`;
  };
  return fixtureId.split("-").map(name).join(" – ");
}

export function refusalMessage({ match, half, doneBy, reason, matchSec = false }) {
  const cause = doneBy ? `${matchSec ? "match validé" : "mi-temps validée"} par ${doneBy}.` : reason.charAt(0).toLowerCase() + reason.slice(1);
  return `Votre saisie sur ${match}${matchSec ? "" : ` (${HALF_NAMES[half]})`} n’a pas été enregistrée : ${cause}`;
}

export const deletedMessage = (plateau) =>
  `${plateau ?? "Un plateau"} a été supprimé : vos saisies pas encore envoyées n’ont pas été enregistrées.`;

// --- Classements et résultats ---

export const formatAverage = (value) => value.toFixed(2).replace(".", ",");

// 3, ou 2,5 quand des rencontres d'une seule mi-temps comptent pour un demi-match.
export const formatCount = (value) => String(value).replace(".", ",");

// +3, 0 ou −3, avec le vrai signe moins.
export function formatSigned(value) {
  if (value === 0) return "0";
  return `${value > 0 ? "+" : "\u2212"}${Math.abs(value)}`;
}

// Rang de chaque ligne de computeStandings ; le même pour des équipes que rien ne départage,
// null pour une équipe sans match.
export function standingRanks(rows, scope) {
  const played = rows.filter((row) => row.played > 0);
  return rows.map((row) =>
    row.played === 0 ? null : played.findIndex((other) => COMPARE[scope](other, row) === 0) + 1,
  );
}

// Rencontres jouées, dans l'ordre de leur première mi-temps.
export function playOrder(config) {
  const ids = new Set(buildProgram(config).flatMap(({ rotations }) => rotations.flat()));
  return [...ids].map((id) => config.fixtures.find((fixture) => fixture.id === id));
}

export function matchProgress(done, total) {
  if (done === total) return total === 1 ? "Le match est terminé" : `Les ${total} matchs sont terminés`;
  return done > 1 ? `${done} matchs sur ${total} terminés` : `${done} match sur ${total} terminé`;
}

export const HALF_MATCH = "Une rencontre d’une seule mi-temps compte pour un demi-match.";

const TITLES = { firsts: "Équipes 1", seconds: "Équipes 2", all: "Général à la moyenne" };

// Les classements à montrer, à l'écran comme sur papier : « Équipes 1 » et « Général » dès qu'un club a deux
// équipes, un seul sans titre sinon. Par niveau, « Équipes 2 » entre les deux, s'il y a au moins deux équipes 2.
// excluded : rencontres qui ne comptent que dans « Général » (dans aucun, s'il n'y en a qu'un) ; hasSeconds : « Équipes
// 2 » y est ; halfMatchNote : l'explication du demi-match, "" si rien n'y compte pour un demi.
export function plateauStandings({ config, scores }) {
  const teams = buildTeams(config.clubs);
  const fixtures = config.fixtures.filter((fixture) => fixture.mode !== "off");
  const matchSec = isMatchSec(fixtures);
  const single = teams.every((team) => team.isFirst);
  const hasSeconds = isByLevel(config) && teams.filter((team) => !team.isFirst).length > 1;
  const levels = hasSeconds ? ["firsts", "seconds"] : ["firsts"];
  const excluded = fixtures.filter((fixture) => !levels.some((scope) => countsFor(scope, fixture, teams, matchSec)));
  const tables = (single ? levels : [...levels, "all"]).map((scope) => {
    const rows = computeStandings(teams, fixtures, scores, scope);
    const played = fixtures.filter((fixture) => countsFor(scope, fixture, teams, matchSec));
    return { scope, title: single ? "" : TITLES[scope], rows, ranks: standingRanks(rows, scope), progress: standingProgress(played, scores) };
  });
  const hasHalfMatch = !single && !matchSec && fixtures.some(({ mode }) => mode !== "full");
  return { teams, single, hasSeconds, matchSec, excluded, tables, halfMatchNote: hasHalfMatch ? HALF_MATCH : "" };
}

// Forme : pour chaque équipe, l'issue (won, drawn ou lost) de ses matchs comptés dans le classement
// « scope », dans l'ordre où ils se jouent.
export function teamForm({ config, scores }, scope) {
  const teams = buildTeams(config.clubs);
  const matchSec = isMatchSec(config.fixtures);
  const form = new Map(teams.map((team) => [team.id, []]));
  for (const fixture of playOrder(config)) {
    const result = matchResult(fixture, scores);
    if (!result || !countsFor(scope, fixture, teams, matchSec)) continue;
    const outcome = Math.sign(result.a - result.b);
    form.get(fixture.a).push(["lost", "drawn", "won"][outcome + 1]);
    form.get(fixture.b).push(["won", "drawn", "lost"][outcome + 1]);
  }
  return form;
}

function standingProgress(fixtures, scores) {
  if (fixtures.length === 0) return "Aucun match complet ne compte ici.";
  const done = fixtures.filter((fixture) => matchResult(fixture, scores)).length;
  return `${matchProgress(done, fixtures.length)}.`;
}

// En match sec, la règle suffit : la liste de tous les autres matchs n'apprendrait rien.
export const FIRSTS_ONLY = "« Équipes 1 » ne compte que les matchs entre équipes 1.";

export function excludedTitle({ single, hasSeconds }) {
  if (hasSeconds) return "Ne comptent ni dans « Équipes 1 », ni dans « Équipes 2 » :";
  return `Ne comptent pas dans ${single ? "le classement" : "« Équipes 1 »"} :`;
}

// --- Enregistrer un plateau ---

// 24/12/2026, à la date du téléphone.
export const formatDay = (time) =>
  new Date(time).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });

export const plateauName = ({ createdAt, config }) =>
  `Plateau du ${formatDay(createdAt)} – ${config.clubs.map((club) => club.name).join(", ")}`;

// Le même nom, sans les caractères qu'un téléphone ou un ordinateur refuse dans un nom de fichier.
export const fileName = (plateau) =>
  plateauName(plateau)
    .replace(/[\\/]/g, "-")
    .replace(/[:*?"<>|\u0000-\u001f\u007f]/g, "")
    .replace(/ +/g, " ")
    .trim();

export const situation = (now) => `Situation à ${formatTime(now)} le ${formatDay(now)}`;

// Texte brut à coller dans une messagerie : une ligne par équipe, une ligne par match.
export function recapText(plateau, now) {
  const { config, scores } = plateau;
  const { teams, single, hasSeconds, matchSec, excluded, tables, halfMatchNote } = plateauStandings(plateau);
  const names = ({ a, b }) => [a, b].map((id) => teams.find((team) => team.id === id).name).join(" – ");
  // Dit quelle colonne de la feuille de match remplir.
  const half = ({ mode }) => (mode === "full" || matchSec ? "" : ` (${HALF_NAMES[REQUIRED_HALVES[mode][0]]} seulement)`);
  const blocks = [
    [plateauName(plateau), situation(now)],
    ...tables.map(({ scope, title, rows, ranks, progress }) => [
      title ? `Classement « ${title} »` : "Classement",
      progress,
      ...(scope === "all" && halfMatchNote ? [halfMatchNote] : []),
      ...rows.map((row, index) => recapRow(row, ranks[index], scope)),
    ]),
    ["Résultats", ...playOrder(config).map((fixture) => `${names(fixture)} : ${recapScore(fixture, scores)}${half(fixture)}`)],
  ];
  if (excluded.length > 0 && matchSec) blocks.push([FIRSTS_ONLY]);
  else if (excluded.length > 0) blocks.push([excludedTitle({ single, hasSeconds }), ...excluded.map((fixture) => names(fixture) + half(fixture))]);
  return blocks.map((lines) => lines.join("\n")).join("\n\n");
}

function recapRow(row, rank, scope) {
  if (rank === null) return `${row.team.name} : pas encore de match`;
  const figures = [
    ...(scope === "all" ? [`moyenne ${formatAverage(row.avg)}`] : []),
    `${formatCount(row.pts)} ${row.pts >= 2 ? "pts" : "pt"}`, // 1,5 pt : le pluriel commence à 2
    `${formatCount(row.played)} ${row.played >= 2 ? "joués" : "joué"} (${formatCount(row.won)} G, ${formatCount(row.drawn)} N, ${formatCount(row.lost)} P)`,
    `essais ${row.tf}-${row.ta}`,
    `diff ${formatSigned(row.diff)}`,
  ];
  return `${rank}${rank === 1 ? "er" : "e"} ${row.team.name} : ${figures.join(", ")}`;
}

// 2-1, 1-1 → 3-2 ; sans total tant qu'une mi-temps n'est pas validée.
function recapScore(fixture, scores) {
  const halves = REQUIRED_HALVES[fixture.mode].map((key) => scores[fixture.id]?.[key]);
  if (!halves.some(Boolean)) return "à jouer";
  const texts = halves.map((half) => (half ? `${half.a}-${half.b}${half.done ? "" : " en cours"}` : "–"));
  const total = halves.length > 1 && matchResult(fixture, scores);
  return texts.join(", ") + (total ? ` → ${total.a}-${total.b}` : "");
}

// --- Administration ---

// Plateaux créés il y a plus de « days » jours. createdAt vaut null si la date est illisible.
export const olderThan = (items, days, now) =>
  items.filter(({ createdAt }) => createdAt !== null && createdAt < now - days * 24 * 60 * 60 * 1000);
