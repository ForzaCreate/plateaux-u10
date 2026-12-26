// Écran : mise en place d'un plateau.

import { app, ignoreTaps, isOwner, show } from "../app.js";
import { NOISY_COLORS, PALETTE, buildTeams, everyoneMeets, generateFixtures, isAcrossLevels, isByLevel, isOwnClub, isPastOrder, orderFixtures } from "../fixtures.js";
import { isMatchSec } from "../standings.js";
import { MAX_CLUBS, MIN_CLUBS, TERRAINS, applyConfig, hasClubConflict, newPlateau, teamRenumbering, validateClubs, withKeys, withoutClub } from "../state.js";
import { CLUBS_CHANGED, createPlateau, randomId, saveConfig, userMessage } from "../store.js";
import {
  HALF_MATCH,
  buildProgram,
  canMove,
  carryAdjustments,
  contrastColor,
  duplicateIndex,
  durationText,
  escapeHtml as esc,
  fixtureChoice,
  lengthChanges,
  levelChanges,
  lostHalves,
  moveFixture,
  rememberNames,
  removeClubFrom,
  rotationCount,
  sameFixtures,
  sameOrder,
  scoreChanges,
  setFixtureChoice,
  switchFormat,
} from "../ui-helpers.js";
import {
  JERSEY,
  confirmDialog,
  fieldMinutes,
  halfMinutesOf,
  halfNote,
  lastMinutes,
  minutesField,
  noteMinutes,
  rememberMinutes,
  renderProgram,
  teamBar,
  teamStyle,
  teamsOf,
} from "./common.js";

const KNOWN_NAMES = "noms-clubs";
const NAME_MAX = 30;
const COLOR_NAMES = ["Rouge", "Orange", "Jaune", "Violet", "Rose", "Turquoise", "Vert pomme", "Bordeaux", "Marron", "Noir"];
// Couleurs des clubs ajoutés : la première encore libre, bien distincte de celles proposées au départ.
const ADDED_COLORS = ["Violet", "Noir", "Orange", "Rouge"].map((name) => PALETTE[COLOR_NAMES.indexOf(name)]);
const MANY_ROTATIONS = 8;
const CHOICES = [["full", "Complet"], ["half", `Une <span class="nowrap">mi-temps</span>`], ["off", "Supprimée"]];
const SEC_CHOICES = [["half", "Jouée"], ["off", "Supprimée"]];
const FORMATS = [
  ["aller-retour", `Aller-retour<br /><span class="nowrap">(2 mi-temps)</span>`],
  ["match-sec", `Match sec<br /><span class="nowrap">(1 mi-temps)</span>`],
];

const PAIRINGS = [["toutes", `Toutes <span class="nowrap">les équipes</span>`], ["par-niveau", "Par niveau"]];

const screen = document.querySelector("#screen");

// --- Brouillon : { clubs, terrains, sameClub, levels, halfMinutes, fixtures, adjusting, matchSec, notice, origins, startClubs, startFixtures, savedOrder, oldRule, hadShorts, handOrder, moved, beforeMoves, otherPairing, twoHalves } ---
// matchSec : le format, qui se lit dans les rencontres (voir isMatchSec) ; le brouillon ne le retient que pour ne pas
// en changer pendant que toutes les rencontres sont supprimées. Il n'est pas enregistré.
// startClubs, startFixtures : clubs et rencontres du plateau à l'ouverture de l'écran (absents pour un nouveau plateau) ; origins : pour
// chaque club du brouillon, sa place dans startClubs, ou null s'il est ajouté (voir teamRenumbering).
// savedOrder : l'ordre des rencontres est encore celui du plateau enregistré.
// handOrder : l'ordre a été choisi à la main, ici ou (d'après isReordered, à l'ouverture) avant ; il est gardé quand les
// équipes changent. moved : il l'a été ici, avec les flèches ; seul celui-là peut être dit perdu.
// beforeMoves : { fixtures, handOrder } d'avant le premier déplacement, tant que moved est vrai.
// oldRule : ce que la règle d'avant proposait autrement qu'aujourd'hui dans ce plateau (voir oldRuleOf).
// hadShorts : le plateau enregistré, en aller-retour, a déjà des rencontres d'une seule mi-temps.
// otherPairing : les rencontres de l'autre choix (« Toutes les équipes » ou « Par niveau »), telles qu'on les a quittées ;
// absent dès qu'une rencontre a changé depuis.
// twoHalves : pendant un passage par le match sec, les durées de l'aller-retour (remembered, voir switchFormat).

const LOST_ADJUSTMENTS = "Vos ajustements sur les rencontres retirées sont perdus. Vérifiez l’ordre des rencontres.";

export function newDraft() {
  const draft = {
    clubs: [
      { name: "Noisy-le-Grand", teams: 2, color: NOISY_COLORS.t1 },
      { name: "", teams: 1, color: PALETTE[0] },
      { name: "", teams: 1, color: PALETTE[2] },
    ],
    terrains: 2,
    sameClub: false,
    matchSec: false,
    halfMinutes: lastMinutes(),
    adjusting: false,
    origins: [null, null, null],
  };
  return { ...draft, fixtures: proposedFixtures(draft) };
}

export function draftFrom(plateau) {
  const draft = {
    ...structuredClone(plateau.config),
    matchSec: isMatchSec(plateau.config.fixtures),
    halfMinutes: halfMinutesOf(plateau),
    adjusting: false,
    fixtures: plateau.config.fixtures.filter((fixture) => !isByLevel(plateau.config) || !isAcrossLevels(fixture)), // voir applyConfig
    origins: plateau.config.clubs.map((_, index) => index),
    startClubs: plateau.config.clubs,
    startFixtures: plateau.config.fixtures,
  };
  return { ...draft, savedOrder: true, handOrder: isReordered(draft), oldRule: oldRuleOf(draft), hadShorts: !draft.matchSec && draft.fixtures.some(isShort) };
}

const draftTeams = (draft) => buildTeams(validateClubs(draft.clubs).clubs);
const proposedFixtures = (draft, matchSec = draft.matchSec) =>
  generateFixtures(draftTeams(draft), { sameClub: draft.sameClub, levels: draft.levels, matchSec, terrains: draft.terrains });
const isAdjusted = (draft) => !sameFixtures(draft.fixtures, proposedFixtures(draft));

const isShort = (fixture) => fixtureChoice(fixture) === "half";

// Les mêmes rencontres, avec leurs durées et leurs suppressions, dans l'ordre proposé.
const arrangeFor = (draft) => (fixtures) => orderFixtures(fixtures, draftTeams(draft), draft.terrains);
// Vrai si l'ordre n'est aucun de ceux que l'appli propose, ou proposait. Un plateau garde son ordre quand son nombre de
// terrains ou son format change : les autres réglages comptent donc aussi.
const isReordered = (draft) => {
  const { fixtures } = draft;
  const isSame = (list) => sameOrder(fixtures, list);
  const isProposed = TERRAINS.some((terrains) => [false, true].some((matchSec) => isSame(proposedFixtures({ ...draft, terrains }, matchSec))));
  return !isProposed && !isSame(arrangeFor(draft)(fixtures)) && !isPastOrder(fixtures, draftTeams(draft));
};
// L'ordre d'un plateau enregistré ne change qu'avec ses équipes, ou à la demande (« Revenir à l'ordre proposé »).
const keepsOrder = (draft) => draft.savedOrder || draft.handOrder;

// Jusqu'au 26 décembre 2026, dès trois clubs, chaque club à une équipe jouait une seule mi-temps contre chaque équipe 2, et
// deux équipes d'un même club ne se rencontraient que sur demande. Dans un plateau de cette époque, ces demies et ces
// absences n'ont pas été choisies à la main. Renvoie { halves: demies par rencontre, isOwnClubApart }.
function oldRuleOf(draft) {
  const proposed = new Map(proposedFixtures(draft).map(({ id, mode }) => [id, mode]));
  const isAlone = (id) => draft.clubs[id[1]].teams === 1;
  const isOwnClubApart = !draft.sameClub && !draft.fixtures.some(isOwnClub);
  const wereShort = draft.fixtures.filter(({ id, a, b }) => draft.clubs.length > 2 && proposed.get(id) === "full" && isAlone(a) && b.endsWith("t2"));
  // Une seule de ces rencontres en « Complet », et les autres demies ont pu être choisies à la main. Jusqu'à 4 équipes, le
  // match absent entre équipes d'un club suffit à reconnaître un plateau d'avant.
  const isOld = !draft.matchSec && ((isOwnClubApart && everyoneMeets(draftTeams(draft))) || wereShort.every(({ mode }) => mode !== "full"));
  const halves = isOld ? wereShort.filter(isShort) : [];
  return { halves: new Map(halves.map(({ id, mode }) => [id, mode])), isOwnClubApart };
}

// Ce que proposait l'appli qui a enregistré ce plateau : ce à quoi se compare un ajustement. Essayer un autre format puis
// revenir rend ainsi le plateau tel qu'il était.
function initialProposal(draft, matchSec = draft.matchSec) {
  const proposed = proposedFixtures(draft, matchSec);
  if (!draft.oldRule) return proposed;
  const { halves, isOwnClubApart } = draft.oldRule;
  return proposed
    .filter((fixture) => !isOwnClubApart || !isOwnClub(fixture))
    .map((fixture) => (matchSec ? fixture : { ...fixture, mode: halves.get(fixture.id) ?? fixture.mode }));
}

const draftConfig = ({ clubs, terrains, sameClub, levels, halfMinutes, fixtures, origins, startClubs }) => ({
  clubs: withKeys(validateClubs(clubs).clubs),
  terrains,
  sameClub,
  levels,
  fixtures,
  halfMinutes,
  ...(startClubs && { previous: { clubs: startClubs, origins } }),
});

function setupError(draft) {
  const { ok, error } = validateClubs(draft.clubs);
  if (!ok) return error;
  if (draft.fixtures.every((f) => f.mode === "off")) return "Gardez au moins une rencontre";
  return "";
}

// Par niveau, la seule équipe 2 du plateau : elle n'a personne à rencontrer.
function loneSecond(draft) {
  const seconds = draftTeams(draft).filter((team) => !team.isFirst);
  return isByLevel(draft) && seconds.length === 1 ? seconds[0] : null;
}

// Les équipes qui n'ont aucune rencontre à jouer.
function idleTeams(draft) {
  const playing = new Set(draft.fixtures.filter(({ mode }) => mode !== "off").flatMap(({ a, b }) => [a, b]));
  return draftTeams(draft).filter(({ id }) => !playing.has(id));
}

// --- Affichage ---

export function renderSetup(plateau) {
  if (!app.draft) return renderSetupReadOnly(plateau);
  const { draft } = app;
  const { matchSec } = draft;
  return `
    <form class="page setup" id="setup" novalidate>
      <h1 class="page-head">${plateau ? "Modifier la mise en place" : "Nouveau plateau"}</h1>
      <div class="clubs">${draft.clubs.map(renderClub).join("")}</div>
      ${draft.clubs.length < MAX_CLUBS ? `<button type="button" class="text-button" id="add-club" data-action="addClub">Ajouter un club</button>` : ""}
      <datalist id="noms-connus">${knownNames().map((name) => `<option value="${esc(name)}"></option>`).join("")}</datalist>

      <section class="block">
        <h2>Terrains</h2>
        ${segmented({
          id: "terrains",
          label: "Nombre de terrains",
          action: "setTerrains",
          value: draft.terrains,
          options: TERRAINS.map((count) => [count, terrainCount(count)]),
        })}
        <h2>Rencontres</h2>
        ${segmented({
          id: "pairing",
          label: "Qui se rencontre",
          action: "setPairing",
          value: isByLevel(draft) ? "par-niveau" : "toutes",
          options: PAIRINGS,
        })}
        ${renderPairing(draft)}
        <h2>Format</h2>
        ${segmented({
          id: "format",
          label: "Format des rencontres",
          action: "setFormat",
          value: matchSec ? "match-sec" : "aller-retour",
          options: FORMATS,
        })}
        ${minutesField("half-minutes", draft.halfMinutes, matchSec)}
        <p class="duration" id="duration" role="status">${renderDuration(draft)}</p>
      </section>

      <section class="block" id="preview">${renderPreview(draft)}</section>
      <section class="block" id="adjust">${renderAdjust(draft)}</section>

      <div class="actionbar">
        ${draft.notice ? `<p class="hint" role="status">${draft.notice}</p>` : ""}
        <p class="error" id="setup-error" role="alert">${setupError(draft)}</p>
        <button type="submit" class="button button-primary">
          ${plateau ? "Enregistrer la mise en place" : "Lancer le plateau"}
        </button>
      </div>
    </form>`;
}

// Sous le choix des rencontres : l'option qui va avec, ou ce que « Par niveau » veut dire pour ces équipes.
function renderPairing(draft) {
  if (!isByLevel(draft)) {
    if (everyoneMeets(draftTeams(draft))) {
      // Un plateau d'avant cette règle garde ses rencontres : la phrase serait fausse.
      if (draft.oldRule?.isOwnClubApart && draftTeams(draft).some((team) => !team.isFirst)) return "";
      return `
        <p class="hint" id="everyone-meets">Jusqu’à 4 équipes, tout le monde se rencontre, même les équipes d’un même club.</p>`;
    }
    return `
        <label class="check">
          <input type="checkbox" id="same-club" data-action="toggleSameClub" ${draft.sameClub ? "checked" : ""} />
          <span>Faire se rencontrer les équipes d’un même club</span>
        </label>`;
  }
  return `
        <p class="hint">Les équipes 1 se rencontrent entre elles, les équipes 2 entre elles.</p>
        <div class="lone-second" id="lone-second">${renderLoneSecond(draft)}</div>`;
}

function renderLoneSecond(draft) {
  const second = loneSecond(draft);
  if (!second) return "";
  return `
          <p role="status"><b>${esc(second.name)}</b> est la seule équipe 2 : par niveau, elle n’a aucune rencontre.</p>
          <button type="button" class="text-button" id="all-teams" data-action="setPairing" data-value="toutes">Revenir à «\u00a0Toutes les équipes\u00a0»</button>`;
}

function renderClub(club, index) {
  const { draft } = app;
  const teams = draftTeams(draft).filter((t) => t.club === index);
  const title = index === 0 ? "Noisy-le-Grand" : `Club ${index + 1}`;
  const data = `data-club="${index}"`;
  const duplicate = duplicateIndex(validateClubs(draft.clubs).clubs) === index;
  const nameField = `
    <label class="field">
      <span>Nom du club</span>
      <input type="text" id="name-${index}" ${data} value="${esc(club.name)}" placeholder="Club ${index + 1}"
        maxlength="${NAME_MAX}" list="noms-connus" autocomplete="off" autocapitalize="words" enterkeyhint="done"
        aria-invalid="${duplicate}" aria-describedby="setup-error" />
    </label>`;
  return `
    <section class="block club" id="club-${index}" style="${teamStyle(teams[0].color)}">
      <h2><span>${title}</span>${teams.map((team) => renderJersey(team, teams.length)).join("")}</h2>
      ${index === 0 ? "" : nameField}
      ${segmented({
        id: `teams-${index}`,
        label: `Nombre d’équipes, ${title}`,
        action: "setTeams",
        value: club.teams,
        options: [[1, "1 équipe"], [2, "2 équipes"]],
        data,
      })}
      ${index === 0 ? "" : renderPalette(club, index)}
      ${index === 0 || draft.clubs.length <= MIN_CLUBS ? "" : `<button type="button" class="text-button" id="remove-club-${index}" data-action="removeClub" ${data}>Retirer ce club<span class="visually-hidden"> (${title})</span></button>`}
    </section>`;
}

// Le maillot de l'équipe, à sa couleur, avec son numéro dans le dos si le club en a deux.
const renderJersey = ({ num, color }, count) => `
  <svg class="jersey" viewBox="0 0 50 46" style="--shirt:${esc(color)};--number:${contrastColor(color)}" aria-hidden="true">
    <path d="${JERSEY.body}" /><path class="collar" d="${JERSEY.collar}" />
    ${count > 1 ? `<text x="25" y="35">${num}</text>` : ""}
  </svg>`;

function renderPalette(club, index) {
  const taken = app.draft.clubs.filter((_, other) => other !== 0 && other !== index).map((other) => other.color);
  // Un plateau créé avec une palette précédente garde sa couleur, proposée après les autres.
  const { startClubs, origins } = app.draft;
  const initial = startClubs?.[origins[index]]?.color;
  const former = initial && !PALETTE.includes(initial) ? [initial] : [];
  const swatches = [...PALETTE, ...former].map((color, rank) => {
    const isTaken = taken.includes(color);
    return `<button type="button" class="swatch" id="color-${index}-${rank}" style="${teamStyle(color)}"
      data-action="setColor" data-club="${index}" data-value="${color}" aria-pressed="${club.color === color}"
      aria-label="${COLOR_NAMES[rank] ?? "Couleur d’origine"}${isTaken ? ", déjà prise par un autre club" : ""}" ${isTaken ? "disabled" : ""}></button>`;
  });
  return `<div class="palette" role="group" aria-label="Couleur du club ${index + 1}">${swatches.join("")}</div>`;
}

const renderDuration = (config) => (config.halfMinutes ? durationText(buildProgram(config), config.halfMinutes) : "");

const terrainCount = (count) => `${count} ${count > 1 ? "terrains" : "terrain"}`;

function renderPreview({ terrains, fixtures, clubs, matchSec = isMatchSec(fixtures) }) {
  if (matchSec && fixtures.every(({ mode }) => mode === "off")) return `<h2>Ordre des rencontres</h2><p class="hint">Aucun match à jouer.</p>`;
  const plan = { terrains, fixtures, teams: buildTeams(validateClubs(clubs).clubs), matchSec };
  const program = buildProgram(plan);
  return `
    <h2>Ordre des rencontres</h2>
    ${renderRotationCount(program, matchSec)}
    ${renderProgram(program, plan, (fixture, pitch) => renderPreviewMatch(fixture, pitch, plan))}`;
}

// Avec beaucoup d'équipes, la journée peut devenir trop longue. En match sec, l'unique série peut durer autant que
// les deux d'un aller-retour.
function renderRotationCount(program, matchSec) {
  const most = matchSec ? 2 * MANY_ROTATIONS : MANY_ROTATIONS;
  const isLong = program.some(({ rotations }) => rotations.length > most);
  const advice = "C’est beaucoup : vous pouvez supprimer des rencontres dans « Ajuster les rencontres ».";
  return `
    <p class="rotation-count"><strong>${rotationCount(program, matchSec)}</strong></p>
    ${isLong && app.draft ? `<p class="hint">${advice}</p>` : ""}
    ${app.draft ? renderReorder(app.draft, program) : ""}`;
}

// Un ordre choisi à la main, ou gardé d'un plateau enregistré, peut demander plus de rotations que nécessaire.
function renderReorder(draft, program) {
  const count = (series) => series.flatMap(({ rotations }) => rotations).length;
  const saved = count(program) - count(buildProgram({ ...draft, fixtures: arrangeFor(draft)(draft.fixtures) }));
  if (saved <= 0) return "";
  return `
    <p class="hint">Dans un autre ordre, ces rencontres demandent ${saved}\u00a0${saved > 1 ? "rotations" : "rotation"} de moins au total.</p>
    <button type="button" class="text-button" id="reorder" data-action="reorderFixtures">Réordonner pour moins de rotations</button>`;
}

function renderPreviewMatch(fixture, pitch, { terrains, teams, matchSec }) {
  const [a, b] = teamsOf(fixture, teams);
  return `
    <div class="match">
      ${terrains > 1 ? `<span class="match-pitch">Terrain ${pitch + 1}</span>` : ""}
      <div class="match-teams">${teamBar(a)}${teamBar(b)}</div>
      ${halfNote(fixture, matchSec)}
    </div>`;
}

function renderAdjust(draft) {
  const teams = draftTeams(draft);
  // En match sec, pas de « Complet » : jouer deux mi-temps, c'est changer de format.
  const action = draft.matchSec ? "Changez la place d’une rencontre, ou supprimez-la." : "Changez la place ou la durée d’une rencontre.";
  const hasHalfMatch = !draft.matchSec && teams.some((team) => !team.isFirst) && draft.fixtures.some((fixture) => fixtureChoice(fixture) === "half");
  return `
    <details class="adjust" ${draft.adjusting ? "open" : ""}>
      <summary id="adjust-summary">Ajuster les rencontres</summary>
      <p class="hint">${action} L’aperçu au-dessus se met à jour.</p>
      ${draft.terrains > 1 ? `<p class="hint">Sur ${terrainCount(draft.terrains)}, l’appli rapproche les rencontres qui peuvent se jouer en même temps : une flèche peut donc ne rien changer à l’aperçu.</p>` : ""}
      ${hasHalfMatch ? `<p class="hint">Au classement général : ${HALF_MATCH.charAt(0).toLowerCase()}${HALF_MATCH.slice(1)}</p>` : ""}
      <ol class="fixtures">${draft.fixtures.map((fixture) => renderFixture(fixture, draft, teams)).join("")}</ol>
      ${
        isAdjusted(draft)
          ? `<button type="button" class="button button-quiet" id="reset" data-action="resetFixtures">Revenir à l’ordre proposé</button>`
          : ""
      }
    </details>`;
}

const MODE_NOTES = { half1: "Première série seulement", half2: "Deuxième série seulement", off: "Supprimée, ne sera pas jouée" };

function renderFixture(fixture, draft, teams) {
  const { matchSec } = draft;
  const note = matchSec && fixture.mode !== "off" ? "" : MODE_NOTES[fixture.mode];
  const [a, b] = teamsOf(fixture, teams);
  const label = `${a.name} – ${b.name}`;
  const data = `data-fixture="${esc(fixture.id)}"`;
  const arrow = (direction, verb, path) => `
    <button type="button" class="arrow" id="${verb}-${esc(fixture.id)}" data-action="moveFixture" data-value="${direction}" ${data}
      aria-label="${verb === "up" ? "Monter" : "Descendre"} ${esc(label)}" ${canMove(draft.fixtures, fixture.id, direction) ? "" : "disabled"}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}" /></svg>
    </button>`;
  return `
    <li class="fixture" data-mode="${esc(fixtureChoice(fixture))}">
      <div class="fixture-head">
        <div class="fixture-teams">${teamBar(a)}${teamBar(b)}</div>
        ${arrow(-1, "up", "M5 15l7-7 7 7")}${arrow(1, "down", "M5 9l7 7 7-7")}
      </div>
      ${segmented({ id: `mode-${fixture.id}`, label: `${matchSec ? "Rencontre" : "Durée"}, ${label}`, action: "setMode", value: fixtureChoice(fixture), options: matchSec ? SEC_CHOICES : CHOICES, data })}
      ${note ? `<p class="fixture-note">${note}</p>` : ""}
    </li>`;
}

function pairingText(config) {
  if (isByLevel(config)) return ", rencontres par niveau";
  return config.fixtures.some((fixture) => fixture.mode !== "off" && isOwnClub(fixture)) ? ", les équipes d’un même club se rencontrent" : "";
}

function renderSetupReadOnly({ config }) {
  const teams = buildTeams(config.clubs);
  return `
    <div class="page setup">
      <h1 class="page-head">Mise en place</h1>
      <p class="info">Seul l’éducateur qui a créé ce plateau peut modifier la mise en place, depuis le téléphone utilisé pour le créer.</p>
      <section class="block">
        <h2>Équipes</h2>
        <div class="team-list">${teams.map((team) => teamBar(team)).join("")}</div>
        <p>${terrainCount(config.terrains)}${isMatchSec(config.fixtures) ? ", match sec (1 mi-temps)" : ""}${pairingText(config)}</p>
        <p class="duration">${renderDuration(config)}</p>
      </section>
      <section class="block">${renderPreview(config)}</section>
      <a class="button button-quiet" href="#/p/${esc(app.route.id)}/matchs">Voir les matchs</a>
    </div>`;
}

// Choix exclusif entre quelques boutons. options : [[valeur, libellé], …]
function segmented({ id, label, action, value, options, data = "" }) {
  const buttons = options.map(
    ([option, text]) =>
      `<button type="button" id="${esc(id)}-${option}" data-action="${action}" data-value="${option}" ${data}
        aria-pressed="${option === value}">${text}</button>`,
  );
  return `<div class="segmented" role="group" aria-label="${esc(label)}">${buttons.join("")}</div>`;
}

// --- Modifications du brouillon ---

// teamsChanged : les rencontres possibles changent ; les ajustements à la main sont gardés.
// lostText : ce qui est dit quand des ajustements disparaissent avec leurs rencontres.
// removed : place du club retiré, s'il y en a un. newHalves : annoncer les demies proposées, que le plateau n'avait pas.
function updateDraft(changes, { teamsChanged = false, removed = null, newHalves = false, lostText = LOST_ADJUSTMENTS } = {}) {
  const { draft } = app;
  if (teamsChanged || changes.fixtures) delete draft.otherPairing;
  const before = teamsChanged && initialProposal(draft);
  Object.assign(draft, { notice: "" }, changes);
  if (teamsChanged) {
    const [chosen, proposed] = [draft.fixtures, before].map((list) => (removed === null ? list : removeClubFrom(list, removed)));
    const { fixtures, lost } = carryAdjustments(chosen, proposed, proposedFixtures(draft), { reordered: Boolean(draft.handOrder), moved: Boolean(draft.moved), arrange: arrangeFor(draft) });
    const lengths = lengthNotices(draft, fixtures);
    if (lengths.length === 0 && newHalves && !draft.matchSec && fixtures.some(isShort)) lengths.push(NEW_HALVES);
    if (draft.twoHalves && removed !== null) draft.twoHalves = removeClubFrom(draft.twoHalves, removed);
    Object.assign(draft, { fixtures, savedOrder: false, oldRule: null, notice: [lost && lostText, ...lengths].filter(Boolean).join(" ") });
  }
  if (draft.fixtures.some(({ mode }) => mode !== "off")) draft.matchSec = isMatchSec(draft.fixtures);
  redrawSetup();
}

const NEW_HALVES = "Le club à une équipe joue maintenant une seule mi-temps contre chaque équipe 2. « Ajuster les rencontres » permet de remettre « Complet ».";

// Les matchs du plateau enregistré que la règle, et non l'organisateur, joue sur une autre durée depuis que les équipes
// changent. Rien en match sec : tout y dure une mi-temps.
function lengthNotices(draft, fixtures) {
  if (!draft.startFixtures || draft.matchSec || isMatchSec(draft.startFixtures)) return [];
  const key = (ids) => [...ids].sort().join("-");
  const current = (id) => `c${draft.origins.indexOf(Number(id[1]))}${id.slice(2)}`;
  const saved = new Map(draft.startFixtures.map((fixture) => [key([fixture.a, fixture.b].map(current)), fixtureChoice(fixture)]));
  const proposed = new Map(proposedFixtures(draft).map(({ id, mode }) => [id, mode]));
  const count = (from, to) =>
    fixtures.filter((fixture) => fixtureChoice(fixture) === to && fixture.mode === proposed.get(fixture.id) && saved.get(key([fixture.a, fixture.b])) === from).length;
  const matches = (n) => (n > 1 ? `${n}\u00a0matchs déjà prévus se jouent` : `${n}\u00a0match déjà prévu se joue`);
  const [shorter, longer] = [count("full", "half"), count("half", "full")];
  return [
    shorter > 0 && `${matches(shorter)} maintenant en une seule mi-temps : le club à une équipe joue une seule mi-temps contre chaque équipe 2. « Ajuster les rencontres » permet de remettre « Complet ».`,
    longer > 0 && `${matches(longer)} maintenant en « Complet », sur ${longer > 1 ? "leurs" : "ses"} deux mi-temps.`,
  ].filter(Boolean);
}

// Une durée ou un nombre de terrains qui change : l'ordre proposé suit, un ordre à garder ne bouge pas.
function rearrange(changes) {
  const { draft } = app;
  const next = { ...draft, ...changes };
  updateDraft({ ...changes, fixtures: keepsOrder(draft) ? next.fixtures : arrangeFor(next)(next.fixtures) });
}

function setMode({ fixture, value }) {
  const { draft } = app;
  const proposed = initialProposal(draft).find(({ id }) => id === fixture);
  const halfMode = proposed && fixtureChoice(proposed) === "half" ? proposed.mode : "half1";
  rearrange({ fixtures: setFixtureChoice(draft.fixtures, fixture, value, halfMode) });
}

const NOT_MOVED = { handOrder: false, moved: false, beforeMoves: null };

// Une rencontre déplacée est un choix, même si l'ordre obtenu est celui que l'appli propose pour d'autres réglages. Ce
// n'en est plus un si l'on retrouve l'ordre d'avant, ou l'ordre proposé pour ceux-ci.
function moveMatch({ fixture, value }) {
  const { draft } = app;
  const beforeMoves = draft.beforeMoves ?? { fixtures: draft.fixtures, handOrder: draft.handOrder };
  const fixtures = moveFixture(draft.fixtures, fixture, Number(value));
  const isProposed = [proposedFixtures(draft), arrangeFor(draft)(fixtures)].some((list) => sameOrder(fixtures, list));
  if (isProposed) updateDraft({ fixtures, ...NOT_MOVED });
  else if (sameOrder(fixtures, beforeMoves.fixtures)) updateDraft({ fixtures, ...NOT_MOVED, handOrder: beforeMoves.handOrder });
  else updateDraft({ fixtures, handOrder: true, moved: true, beforeMoves });
}

const LOST_FULL = "Toute rencontre que vous aviez passée en « Complet » se joue maintenant en match sec, comme les autres.";
const FORGOTTEN_LENGTHS = "Les durées choisies à la main ne reviennent avec « Aller-retour » que si vous n’enregistrez pas le plateau en match sec entre-temps.";

function setFormat({ value }) {
  const { draft } = app;
  const matchSec = value === "match-sec";
  if (matchSec === draft.matchSec) return;
  const proposed = new Map(initialProposal(draft).map(({ id, mode }) => [id, mode]));
  const twoHalves = matchSec && draft.fixtures.filter(({ mode }) => mode !== "off").map(({ id, mode }) => ({ id, mode, chosen: mode !== proposed.get(id) }));
  const options = { reordered: keepsOrder(draft), arrange: arrangeFor(draft), remembered: draft.twoHalves || [] };
  const { fixtures, lost } = switchFormat(draft.fixtures, initialProposal(draft), initialProposal(draft, matchSec), options);
  // Un plateau enregistré sans demies en reçoit : on le dit.
  const isNewRule = draft.startClubs && !draft.hadShorts && !matchSec && fixtures.some(isShort);
  const isForgotten = twoHalves && twoHalves.some(({ chosen }) => chosen);
  updateDraft({ fixtures, matchSec, twoHalves, notice: [lost && LOST_FULL, isForgotten && FORGOTTEN_LENGTHS, isNewRule && NEW_HALVES].filter(Boolean).join(" ") });
}

const SET_ASIDE = "Vos ajustements sur les rencontres retirées ne comptent plus. Pour les retrouver, revenez à « Toutes les équipes » avant d’enregistrer ou de changer autre chose.";

// Un plateau par niveau modifié depuis une version de l'appli qui ne connaît pas ce choix redevient « Toutes les équipes »,
// sans ses rencontres entre niveaux. Personne ne les a retirées à la main : l'appli garde toujours une rencontre supprimée.
function hasLostItsLevels(draft) {
  const across = draft.fixtures.filter(isAcrossLevels);
  return across.every(({ mode }) => mode === "off") && across.length < proposedFixtures(draft).filter(isAcrossLevels).length;
}

// Revenir aussitôt au choix précédent rend les rencontres telles qu'elles étaient, ajustements compris.
function setPairing({ value }) {
  const { draft } = app;
  const levels = value === "par-niveau";
  if (levels === isByLevel(draft)) return;
  // Le bouton « Revenir à « Toutes les équipes » » disparaît : le focus et la place à l'écran passent à ce choix.
  document.getElementById(`pairing-${value}`).focus({ preventScroll: true });
  const { fixtures, matchSec, savedOrder, oldRule, handOrder, moved, beforeMoves, otherPairing } = draft;
  if (otherPairing) updateDraft({ levels, ...otherPairing });
  else {
    if (levels && hasLostItsLevels(draft)) draft.fixtures = fixtures.filter((fixture) => !isAcrossLevels(fixture));
    updateDraft({ levels }, { teamsChanged: true, newHalves: draft.startClubs && !draft.hadShorts, lostText: SET_ASIDE });
  }
  draft.otherPairing = { fixtures, matchSec, savedOrder, oldRule, handOrder, moved, beforeMoves };
}

const updateClub = (index, changes, options) =>
  updateDraft({ clubs: app.draft.clubs.map((club, i) => (i === index ? { ...club, ...changes } : club)) }, options);

const TAP_GUARD = 400; // une touche doublée ne doit pas retirer aussi le club suivant

function addClub() {
  const { clubs, origins } = app.draft;
  const color = ADDED_COLORS.find((candidate) => clubs.every((club) => club.color !== candidate));
  updateDraft({ clubs: [...clubs, { name: "", teams: 1, color, key: randomId() }], origins: [...origins, null] }, { teamsChanged: true });
  ignoreTaps(TAP_GUARD, "screen");
  const section = document.getElementById(`club-${clubs.length}`);
  section.scrollIntoView({ block: "center" });
  section.querySelector("input").focus({ preventScroll: true });
}

function removeClub(removed) {
  const { clubs, origins } = app.draft;
  // Un club resté sans nom prend celui de sa nouvelle place.
  const renamed = clubs.map((club, index) => (index > removed && club.name === `Club ${index + 1}` ? { ...club, name: "" } : club));
  updateDraft({ clubs: withoutClub(renamed, removed), origins: origins.filter((_, index) => index !== removed) }, { teamsChanged: true, removed });
  ignoreTaps(TAP_GUARD, "screen");
  const add = document.getElementById("add-club");
  add.scrollIntoView({ block: "center" });
  add.focus({ preventScroll: true });
}

// Redessine en gardant le focus et le contrôle touché au même endroit de l'écran.
function redrawSetup() {
  const { id } = document.activeElement;
  const top = document.activeElement.getBoundingClientRect().top;
  show();
  const control = id && document.getElementById(id);
  if (!control) return;
  control.focus({ preventScroll: true });
  window.scrollBy({ top: control.getBoundingClientRect().top - top, behavior: "instant" });
}

// Pendant la frappe, le champ de saisie n'est pas redessiné : le clavier resterait instable.
export function onNameInput(input) {
  const { draft } = app;
  draft.clubs[Number(input.dataset.club)].name = input.value;
  screen.querySelector("#preview").innerHTML = renderPreview(draft);
  screen.querySelector("#adjust").innerHTML = renderAdjust(draft);
  if (isByLevel(draft)) screen.querySelector("#lone-second").innerHTML = renderLoneSecond(draft);
  screen.querySelector("#setup-error").textContent = setupError(draft);
  const duplicate = duplicateIndex(validateClubs(draft.clubs).clubs);
  for (const field of screen.querySelectorAll("#setup input[type=text]")) {
    field.setAttribute("aria-invalid", Number(field.dataset.club) === duplicate);
  }
}

// Seule l'estimation change : la liste ouverte sur le téléphone n'est pas redessinée.
export function onMinutesInput(select) {
  app.draft.halfMinutes = fieldMinutes(select);
  screen.querySelector("#duration").textContent = renderDuration(app.draft);
}

export const SETUP_ACTIONS = {
  setTeams: ({ club, value }) => {
    if (app.draft.clubs[club].teams !== Number(value)) {
      updateClub(Number(club), { teams: Number(value) }, { teamsChanged: true });
    }
  },
  addClub,
  removeClub: ({ club }) => removeClub(Number(club)),
  setColor: ({ club, value }) => updateClub(Number(club), { color: value }),
  setFormat,
  setPairing,
  setTerrains: ({ value }) => rearrange({ terrains: Number(value) }),
  toggleSameClub: () => updateDraft({ sameClub: !app.draft.sameClub }, { teamsChanged: true }),
  setMode,
  moveFixture: moveMatch,
  reorderFixtures: () => updateDraft({ fixtures: arrangeFor(app.draft)(app.draft.fixtures), savedOrder: false, ...NOT_MOVED }),
  resetFixtures: () => updateDraft({ fixtures: proposedFixtures(app.draft), savedOrder: false, oldRule: null, ...NOT_MOVED }),
};

// --- Enregistrement ---

const knownNames = () => JSON.parse(localStorage.getItem(KNOWN_NAMES)) ?? [];

function saveNames(clubs) {
  const names = clubs.slice(1).map((club) => club.name);
  localStorage.setItem(KNOWN_NAMES, JSON.stringify(rememberNames(knownNames(), names)));
}

export async function submitSetup(form) {
  const { draft, plateau, route } = app;
  if (setupError(draft)) {
    const field = form.querySelector("[aria-invalid=true]");
    field?.scrollIntoView({ block: "center" });
    field?.focus({ preventScroll: true });
    return;
  }
  const config = draftConfig(draft);
  if (plateau && hasClubConflict(plateau, config)) {
    form.querySelector("#setup-error").textContent = CLUBS_CHANGED;
    return;
  }
  const idle = idleTeams(draft);
  const hasScores = plateau && Object.keys(plateau.scores).length > 0;
  if (hasScores && !(await confirmChange(plateau, config, idle))) return;
  if (!hasScores && idle.length > 0 && !(await confirmIdle(draft, idle))) return;

  const button = form.querySelector("[type=submit]");
  button.disabled = true;
  try {
    const id = plateau ? plateau.id : randomId();
    const isShared = plateau
      ? await saveConfig(id, config)
      : await createPlateau(newPlateau(config, app.uid, id, Date.now()));
    noteMinutes(id, draft.halfMinutes, isShared);
    if (draft.halfMinutes || !plateau) rememberMinutes(draft.halfMinutes);
    saveNames(config.clubs);
    // « replace » : le bouton Retour ramène à l'accueil, pas au formulaire déjà envoyé.
    if (app.route === route) location.replace(`#/p/${id}/matchs`);
  } catch (error) {
    console.error(error);
    form.querySelector("#setup-error").textContent = userMessage(
      error,
      "L’enregistrement n’a pas fonctionné. Réessayez dans un instant.",
    );
    button.disabled = false;
  }
}

function idleText(idle) {
  const names = idle.map(({ name }) => `<b>${esc(name)}</b>`).join(", ").replace(/, (?!.*, )/, " et ");
  return `<p>${names} ${idle.length > 1 ? "n’ont" : "n’a"} aucune rencontre à jouer.</p>`;
}

// Personne ne doit découvrir au bord du terrain qu'une équipe ne joue pas.
const confirmIdle = (draft, idle) =>
  confirmDialog({
    title: idle.length > 1 ? "Des équipes ne jouent pas" : "Une équipe ne joue pas",
    body: `${idleText(idle)}<p>${loneSecond(draft) ? "Pour en donner à l’équipe 2, touchez «\u00a0Annuler\u00a0», puis choisissez «\u00a0Toutes les équipes\u00a0»." : "Les rencontres se rétablissent dans «\u00a0Ajuster les rencontres\u00a0»."}</p>`,
    confirm: draft.startClubs ? "Enregistrer quand même" : "Lancer quand même",
  });

// Ce que deviennent les scores déjà saisis, dit avant d'enregistrer : le format s'il change, les matchs à ressaisir,
// ceux qui attendent une mi-temps, les rencontres entre niveaux retirées ou rétablies, puis ce qui est effacé ou gardé.
// idle : les équipes qui n'ont plus aucune rencontre.
function confirmChange(plateau, config, idle) {
  const teams = buildTeams(plateau.config.clubs);
  const teamName = (id) => esc(teams.find((team) => team.id === id)?.name ?? id);
  const matchName = (fixtureId) => fixtureId.split("-").map(teamName).join(" – ");
  const score = ({ a, b }) => `${esc(a)} – ${esc(b)}`;
  const list = (items) => `<ul class="lost-scores">${items.join("")}</ul>`;
  const renumber = teamRenumbering(plateau, config);
  const after = applyConfig(plateau, config);
  const [wasSec, isSec] = [plateau, after].map(({ config: { fixtures } }) => isMatchSec(fixtures));
  const { swapped, ...changes } = scoreChanges(plateau, after, renumber);
  const { withdrawn, restored, ...reinstated } = levelChanges(plateau, after, renumber);
  const lengths = wasSec || isSec ? [] : lengthChanges(plateau, after, renumber);
  const replay = [...changes.replay, ...reinstated.replay];
  const hidden = changes.hidden + reinstated.hidden;
  const returned = changes.returned - lengths.flatMap(({ back }) => back).length;
  const unfinished = changes.unfinished - lengths.filter(({ isWaiting }) => isWaiting).length;
  const lost = lostHalves(plateau, after, renumber).map(
    ({ fixtureId, half, ...tries }) =>
      `<li>${matchName(fixtureId)} <span>${wasSec ? "" : `${half === "h1" ? "1re" : "2e"} mi-temps, `}score ${score(tries)}</span></li>`,
  );

  const parts = [];
  if (wasSec !== isSec) {
    const rule = isSec
      ? "Le plateau passe en match sec : le score de la 1re mi-temps devient celui du match"
      : "Le plateau passe en aller-retour : le score du match devient celui de la 1re mi-temps";
    const exceptions = replay.length + swapped.length;
    parts.push(`<p>${rule}${exceptions > 0 ? `, sauf pour ${exceptions > 1 ? "les matchs" : "le match"} ci-dessous` : ""}.</p>`);
  }
  if (swapped.length > 0) {
    const items = swapped.map(({ fixtureId, next, ...tries }) => {
      const names = { h1: "de la 1re mi-temps", h2: "de la 2e mi-temps" };
      const from = isSec ? "saisi auparavant" : names[next.half];
      const old = wasSec ? "saisi en match sec" : names[next.half === "h1" ? "h2" : "h1"];
      const comeback = next.done ? "comptera de nouveau" : "reviendra, à valider";
      return `<li>${matchName(fixtureId)} : le score ${from} (${score(next)}) ${comeback} <span>celui ${old} (${score(tries)}) ne comptera plus</span></li>`;
    });
    parts.push(list(items));
  }
  if (replay.length > 0) {
    const items = replay.map(({ fixtureId, ...tries }) => `<li>${matchName(fixtureId)} : score à ressaisir <span>${score(tries)}, saisi dans une mi-temps qui ne se joue plus</span></li>`);
    parts.push(list(items));
  }
  if (lengths.length > 0) {
    const consequence = ({ dropped, back, isWaiting }) =>
      [
        ...dropped.map((tries) => `le score ${score(tries)} ne compte plus`),
        ...back.map((tries) => `le score ${score(tries)} compte de nouveau`),
        isWaiting && "comptera au classement une fois ses deux mi-temps validées",
      ].filter(Boolean).join(", ");
    const items = lengths.map((change) => `<li>${matchName(change.fixtureId)} : ${change.isShorter ? "une seule" : "deux"} <b class="nowrap">mi-temps</b> <span>${consequence(change)}</span></li>`);
    parts.push(`<p>${lengths.length > 1 ? "Ces matchs changent" : "Ce match change"} de durée :</p>${list(items)}`);
  }
  if (returned > 0) {
    parts.push(`<p>${returned}\u00a0${returned > 1 ? "scores de mi-temps déjà enregistrés reviennent" : "score de mi-temps déjà enregistré revient"}.</p>`);
  }
  if (unfinished > 0) {
    parts.push(
      unfinished > 1
        ? `<p>${unfinished}\u00a0matchs terminés ne compteront de nouveau au classement qu’une fois leurs deux mi-temps validées.</p>`
        : "<p>1\u00a0match terminé ne comptera de nouveau au classement qu’une fois ses deux mi-temps validées.</p>",
    );
  }
  if (withdrawn.length > 0) {
    const [verb, comeback] = withdrawn.length > 1 ? ["Ces scores ne comptent plus", "ils reviendront"] : ["Ce score ne compte plus", "il reviendra"];
    const items = withdrawn.map(({ fixtureId, halves }) => `<li>${matchName(fixtureId)} <span>${halves.map(score).join(", ")}</span></li>`);
    parts.push(`<p>Les rencontres entre équipe 1 et équipe 2 sont retirées. ${verb}, sans être ${withdrawn.length > 1 ? "effacés" : "effacé"} : ${comeback} si vous rétablissez «\u00a0Toutes les équipes\u00a0».</p>${list(items)}`);
  }
  if (restored.length > 0) {
    parts.push(`<p>Les rencontres entre équipe 1 et équipe 2 reviennent : ${restored.length > 1 ? `${restored.length}\u00a0matchs retrouvent leur score déjà saisi` : "1\u00a0match retrouve son score déjà saisi"}.</p>`);
  }
  if (lost.length > 0) parts.push(`<p>Avec vos changements, ${lost.length > 1 ? "ces scores seront effacés" : "ce score sera effacé"} :</p>${list(lost)}`);
  parts.push(`<p>${keptText({ hidden, isNewFormat: wasSec !== isSec, hasLost: lost.length > 0, hasWithdrawn: withdrawn.length > 0 })}</p>`);
  if (idle.length > 0) parts.push(idleText(idle));
  return confirmDialog({
    title: "Modifier la mise en place ?",
    body: parts.join(""),
    confirm: lost.length > 0 ? `Modifier et effacer ${lost.length > 1 ? "ces scores" : "ce score"}` : "Modifier la mise en place",
    danger: lost.length > 0,
  });
}

// Une seule phrase pour ce qui est gardé. hidden : nombre de scores gardés sans compter (voir scoreChanges), en plus de
// ceux des rencontres entre niveaux retirées (hasWithdrawn), déjà nommés.
function keptText({ hidden, isNewFormat, hasLost, hasWithdrawn }) {
  if (hidden === 0) {
    return `${hasLost || hasWithdrawn ? "Les autres scores" : "Les scores déjà saisis"} sont conservés. Ceux d’une rencontre « Supprimée » reviennent si vous la rétablissez.`;
  }
  const many = hidden > 1;
  const back = isNewFormat ? "si vous reprenez le format précédent" : `si vous rétablissez ${many ? "leurs mi-temps" : "sa mi-temps"}`;
  return `${hasLost ? "Rien d’autre n’est effacé" : "Rien n’est effacé"} : ${hidden}\u00a0${hasWithdrawn ? `${many ? "autres" : "autre"} ` : ""}${many ? "scores ne comptent plus mais restent enregistrés, et reviendront" : "score ne compte plus mais reste enregistré, et reviendra"} ${back}.`;
}
