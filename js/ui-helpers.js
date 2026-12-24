// Outils d'affichage (fonctions pures, sans accès à la page).

import { buildSeries, buildTeams, luminance, scheduleRotations } from "./fixtures.js";
import { COMPARE, REQUIRED_HALVES, computeStandings, countsForFirsts, matchResult } from "./standings.js";
import { currentTeamId } from "./state.js";

// --- Texte et navigation ---

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => ENTITIES[char]);

export const HALF_NAMES = { h1: "1re mi-temps", h2: "2e mi-temps" };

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

// choice : full | half | off. Une demi-rencontre déjà placée garde sa série ;
// choisie à la main, elle se joue dans la première.
export function setFixtureChoice(fixtures, id, choice) {
  return fixtures.map((fixture) => {
    if (fixture.id !== id || fixtureChoice(fixture) === choice) return fixture;
    return { ...fixture, mode: choice === "half" ? "half1" : choice };
  });
}

export const fixtureChoice = ({ mode }) => (mode.startsWith("half") ? "half" : mode);

// Mêmes rencontres, mêmes modes, même ordre. Firebase rend les champs dans un autre ordre :
// on ne compare donc pas le texte JSON.
export function sameFixtures(p, q) {
  return p.length === q.length && p.every(({ id, mode }, index) => id === q[index].id && mode === q[index].mode);
}

// Même clé pour « c2t1-c0t1 » et « c0t1-c2t1 ».
const teamsKey = (fixtureId) => fixtureId.split("-").sort().join("-");

// Les équipes changent : reporte sur le nouvel ordre proposé (after) ce que l'utilisateur avait
// changé (previous) par rapport à l'ancien (before). Un mode choisi à la main suit sa rencontre ;
// un ordre choisi à la main est gardé, et chaque nouvelle rencontre se place après celle qui la
// précède dans l'ordre proposé. lost : des ajustements ont disparu avec leurs rencontres.
export function carryAdjustments(previous, before, after) {
  const keys = (fixtures) => fixtures.map(({ id }) => teamsKey(id));
  const modes = new Map(before.map(({ id, mode }) => [teamsKey(id), mode]));
  const chosen = new Map(
    previous.map(({ id, mode }) => [teamsKey(id), mode]).filter(([key, mode]) => mode !== modes.get(key)),
  );
  const reordered = String(keys(previous)) !== String(keys(before));

  const wanted = keys(after);
  const removed = keys(previous).filter((key) => !wanted.includes(key));
  const lost = removed.length > 0 && (reordered || removed.some((key) => chosen.has(key)));

  let order = wanted;
  if (reordered) {
    order = keys(previous).filter((key) => wanted.includes(key));
    wanted.forEach((key, index) => {
      if (!order.includes(key)) order.splice(order.indexOf(wanted[index - 1]) + 1, 0, key);
    });
  }
  // Les deux rencontres d'une mi-temps proposées forment un bloc (voir toBlocks). Il garde la place que
  // l'utilisateur lui a donnée ; s'il vient d'apparaître, il ferme les séries, comme dans l'ordre proposé.
  const [first, second] = after.filter((fixture) => fixtureChoice(fixture) === "half").map(({ id }) => teamsKey(id));
  if (reordered && second && !chosen.has(first) && !chosen.has(second)) {
    const wasBlock = [first, second].every((key) => modes.get(key)?.startsWith("half"));
    order = order.filter((key) => key !== second && (wasBlock || key !== first));
    if (wasBlock) order.splice(order.indexOf(first) + 1, 0, second);
    else order.push(first, second);
  }

  const adjusted = new Map(
    after.map((fixture) => [teamsKey(fixture.id), { ...fixture, mode: chosen.get(teamsKey(fixture.id)) ?? fixture.mode }]),
  );
  return { fixtures: order.map((key) => adjusted.get(key)), lost };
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

// Les deux séries dans l'ordre de jeu, avec leurs rotations.
export function buildProgram({ fixtures, terrains }) {
  const { serie1, serie2 } = buildSeries(fixtures);
  return [
    { half: "h1", title: "Première série", note: "1res mi-temps", rotations: scheduleRotations(serie1, fixtures, terrains) },
    { half: "h2", title: "Deuxième série", note: "2es mi-temps", rotations: scheduleRotations(serie2, fixtures, terrains) },
  ];
}

// « 7 rotations par série » ; les deux nombres diffèrent si des rencontres sont réduites à une mi-temps.
export function rotationCount(program) {
  const [first, second] = program.map(({ rotations }) => rotations.length);
  const count = `${first} ${first > 1 ? "rotations" : "rotation"}`;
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

export const progressText = ({ done, total }) => `${done} mi-temps ${done > 1 ? "validées" : "validée"} sur ${total}`;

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
export function lockNotice({ doneBy, uid }, owner) {
  const allowed =
    uid === owner ? `Seul ${doneBy}, l’organisateur, peut` : `Seuls ${doneBy} et l’organisateur peuvent`;
  return `Validée par ${doneBy}. ${allowed} la corriger.`;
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

export function refusalMessage({ match, half, doneBy, reason }) {
  const cause = doneBy ? `mi-temps validée par ${doneBy}.` : reason.charAt(0).toLowerCase() + reason.slice(1);
  return `Votre saisie sur ${match} (${HALF_NAMES[half]}) n’a pas été enregistrée : ${cause}`;
}

export const deletedMessage = (plateau) =>
  `${plateau ?? "Un plateau"} a été supprimé : vos saisies pas encore envoyées n’ont pas été enregistrées.`;

// --- Classements et résultats ---

export const formatAverage = (value) => value.toFixed(2).replace(".", ",");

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

// Les classements à montrer, à l'écran comme sur papier : « Équipes 1 » et « Général » dès qu'un
// club a deux équipes, un seul sans titre sinon. excluded : rencontres hors du premier classement.
export function plateauStandings({ config, scores }) {
  const teams = buildTeams(config.clubs);
  const fixtures = config.fixtures.filter((fixture) => fixture.mode !== "off");
  const counted = fixtures.filter((fixture) => countsForFirsts(fixture, teams));
  const excluded = fixtures.filter((fixture) => !counted.includes(fixture));
  const single = teams.every((team) => team.isFirst);
  const table = (scope, title, played) => {
    const rows = computeStandings(teams, fixtures, scores, scope);
    return { scope, title, rows, ranks: standingRanks(rows, scope), progress: standingProgress(played, scores) };
  };
  const tables = single
    ? [table("firsts", "", counted)]
    : [table("firsts", "Équipes 1", counted), table("all", "Général à la moyenne", fixtures)];
  return { teams, single, excluded, tables };
}

// Forme : pour chaque équipe, l'issue (won, drawn ou lost) de ses matchs comptés dans le classement
// « scope », dans l'ordre où ils se jouent.
export function teamForm({ config, scores }, scope) {
  const teams = buildTeams(config.clubs);
  const form = new Map(teams.map((team) => [team.id, []]));
  for (const fixture of playOrder(config)) {
    const result = matchResult(fixture, scores);
    if (!result || (scope === "firsts" && !countsForFirsts(fixture, teams))) continue;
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

export const excludedTitle = (single) => `Ne comptent pas dans ${single ? "le classement" : "« Équipes 1 »"} :`;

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
  const { teams, single, excluded, tables } = plateauStandings(plateau);
  const names = ({ a, b }) => [a, b].map((id) => teams.find((team) => team.id === id).name).join(" – ");
  // Dit quelle colonne de la feuille de match remplir.
  const half = ({ mode }) => (mode === "full" ? "" : ` (${HALF_NAMES[REQUIRED_HALVES[mode][0]]} seulement)`);
  const blocks = [
    [plateauName(plateau), situation(now)],
    ...tables.map(({ scope, title, rows, ranks, progress }) => [
      title ? `Classement « ${title} »` : "Classement",
      progress,
      ...rows.map((row, index) => recapRow(row, ranks[index], scope)),
    ]),
    ["Résultats", ...playOrder(config).map((fixture) => `${names(fixture)} : ${recapScore(fixture, scores)}${half(fixture)}`)],
  ];
  if (excluded.length > 0) blocks.push([excludedTitle(single), ...excluded.map((fixture) => names(fixture) + half(fixture))]);
  return blocks.map((lines) => lines.join("\n")).join("\n\n");
}

function recapRow(row, rank, scope) {
  if (rank === null) return `${row.team.name} : pas encore de match`;
  const figures = [
    ...(scope === "all" ? [`moyenne ${formatAverage(row.avg)}`] : []),
    `${row.pts} ${row.pts > 1 ? "pts" : "pt"}`,
    `${row.played} ${row.played > 1 ? "joués" : "joué"} (${row.won} G, ${row.drawn} N, ${row.lost} P)`,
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
