// Écran : mise en place d'un plateau.

import { app, ignoreTaps, isOwner, show } from "../app.js";
import { NOISY_COLORS, PALETTE, buildTeams, generateFixtures } from "../fixtures.js";
import { isMatchSec } from "../standings.js";
import { MAX_CLUBS, MIN_CLUBS, applyConfig, hasClubConflict, newPlateau, teamRenumbering, validateClubs } from "../state.js";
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
  lostHalves,
  moveFixture,
  rememberNames,
  removeClubFrom,
  rotationCount,
  sameFixtures,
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

const screen = document.querySelector("#screen");

// --- Brouillon : { clubs, terrains, sameClub, halfMinutes, fixtures, adjusting, matchSec, notice, origins, startClubs } ---
// matchSec : le format, qui se lit dans les rencontres (voir isMatchSec) ; le brouillon ne le retient que pour ne pas
// en changer pendant que toutes les rencontres sont supprimées. Il n'est pas enregistré.
// startClubs : clubs du plateau à l'ouverture de l'écran (absent pour un nouveau plateau) ; origins : pour
// chaque club du brouillon, sa place dans startClubs, ou null s'il est ajouté (voir teamRenumbering).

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

export const draftFrom = (plateau) => ({
  ...structuredClone(plateau.config),
  matchSec: isMatchSec(plateau.config.fixtures),
  halfMinutes: halfMinutesOf(plateau),
  adjusting: false,
  origins: plateau.config.clubs.map((_, index) => index),
  startClubs: plateau.config.clubs,
});

const draftTeams = (draft) => buildTeams(validateClubs(draft.clubs).clubs);
const proposedFixtures = (draft, matchSec = draft.matchSec) =>
  generateFixtures(draftTeams(draft), { sameClub: draft.sameClub, matchSec });
const isAdjusted = (draft) => !sameFixtures(draft.fixtures, proposedFixtures(draft));

const draftConfig = ({ clubs, terrains, sameClub, halfMinutes, fixtures, origins, startClubs }) => ({
  clubs: validateClubs(clubs).clubs,
  terrains,
  sameClub,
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
          options: [[1, "1 terrain"], [2, "2 terrains"]],
        })}
        <h2>Format</h2>
        ${segmented({
          id: "format",
          label: "Format des rencontres",
          action: "setFormat",
          value: matchSec ? "match-sec" : "aller-retour",
          options: FORMATS,
        })}
        <label class="check">
          <input type="checkbox" id="same-club" data-action="toggleSameClub" ${draft.sameClub ? "checked" : ""} />
          <span>Faire se rencontrer les équipes d’un même club</span>
        </label>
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
      ${index < MIN_CLUBS ? "" : `<button type="button" class="text-button" id="remove-club-${index}" data-action="removeClub" ${data}>Retirer ce club<span class="visually-hidden"> (${title})</span></button>`}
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

function renderPreview({ terrains, fixtures, clubs, matchSec = isMatchSec(fixtures) }) {
  if (matchSec && fixtures.every(({ mode }) => mode === "off")) return `<h2>Ordre des rencontres</h2><p class="hint">Aucun match à jouer.</p>`;
  const plan = { terrains, fixtures, teams: buildTeams(validateClubs(clubs).clubs), matchSec };
  const program = buildProgram(plan);
  return `
    <h2>Ordre des rencontres</h2>
    ${clubs.length > MIN_CLUBS ? renderRotationCount(program, matchSec) : ""}
    ${renderProgram(program, plan, (fixture, pitch) => renderPreviewMatch(fixture, pitch, plan))}`;
}

// Avec plus de trois clubs, la journée peut devenir trop longue. En match sec, l'unique série peut durer
// autant que les deux d'un aller-retour.
function renderRotationCount(program, matchSec) {
  const most = matchSec ? 2 * MANY_ROTATIONS : MANY_ROTATIONS;
  const isLong = program.some(({ rotations }) => rotations.length > most);
  const advice = "C’est beaucoup : vous pouvez supprimer des rencontres dans « Ajuster les rencontres ».";
  return `
    <p class="rotation-count"><strong>${rotationCount(program, matchSec)}</strong></p>
    ${isLong && app.draft ? `<p class="hint">${advice}</p>` : ""}`;
}

function renderPreviewMatch(fixture, pitch, { terrains, teams, matchSec }) {
  const [a, b] = teamsOf(fixture, teams);
  return `
    <div class="match">
      ${terrains === 2 ? `<span class="match-pitch">Terrain ${pitch + 1}</span>` : ""}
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
      ${draft.terrains === 2 ? `<p class="hint">Sur 2 terrains, l’appli rapproche les rencontres qui peuvent se jouer en même temps : une flèche peut donc ne rien changer à l’aperçu.</p>` : ""}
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

function renderSetupReadOnly({ config }) {
  const teams = buildTeams(config.clubs);
  return `
    <div class="page setup">
      <h1 class="page-head">Mise en place</h1>
      <p class="info">Seul l’éducateur qui a créé ce plateau peut modifier la mise en place, depuis le téléphone utilisé pour le créer.</p>
      <section class="block">
        <h2>Équipes</h2>
        <div class="team-list">${teams.map((team) => teamBar(team)).join("")}</div>
        <p>${config.terrains === 2 ? "2 terrains" : "1 terrain"}${isMatchSec(config.fixtures) ? ", match sec (1 mi-temps)" : ""}${config.sameClub ? ", les équipes d’un même club se rencontrent" : ""}</p>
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
// removed : place du club retiré, s'il y en a un.
function updateDraft(changes, { teamsChanged = false, removed = null } = {}) {
  const { draft } = app;
  const before = teamsChanged && proposedFixtures(draft);
  Object.assign(draft, { notice: "" }, changes);
  if (teamsChanged) {
    const [chosen, proposed] = [draft.fixtures, before].map((list) => (removed === null ? list : removeClubFrom(list, removed)));
    const { fixtures, lost } = carryAdjustments(chosen, proposed, proposedFixtures(draft));
    Object.assign(draft, { fixtures, notice: lost ? LOST_ADJUSTMENTS : "" });
  }
  if (draft.fixtures.some(({ mode }) => mode !== "off")) draft.matchSec = isMatchSec(draft.fixtures);
  redrawSetup();
}

const LOST_FULL = "Toute rencontre que vous aviez passée en « Complet » se joue maintenant en match sec, comme les autres.";

function setFormat({ value }) {
  const { draft } = app;
  const matchSec = value === "match-sec";
  if (matchSec === draft.matchSec) return;
  const { fixtures, lost } = switchFormat(draft.fixtures, proposedFixtures(draft), proposedFixtures(draft, matchSec));
  updateDraft({ fixtures, matchSec, notice: lost ? LOST_FULL : "" });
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
  const isKept = (_, index) => index !== removed;
  // Un club resté sans nom prend celui de sa nouvelle place.
  const renamed = clubs.map((club, index) => (index > removed && club.name === `Club ${index + 1}` ? { ...club, name: "" } : club));
  updateDraft({ clubs: renamed.filter(isKept), origins: origins.filter(isKept) }, { teamsChanged: true, removed });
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
  setTerrains: ({ value }) => updateDraft({ terrains: Number(value) }),
  toggleSameClub: () => updateDraft({ sameClub: !app.draft.sameClub }, { teamsChanged: true }),
  setMode: ({ fixture, value }) => updateDraft({ fixtures: setFixtureChoice(app.draft.fixtures, fixture, value) }),
  moveFixture: ({ fixture, value }) =>
    updateDraft({ fixtures: moveFixture(app.draft.fixtures, fixture, Number(value)) }),
  resetFixtures: () => updateDraft({ fixtures: proposedFixtures(app.draft) }),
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
  if (plateau && Object.keys(plateau.scores).length > 0 && !(await confirmChange(plateau, config))) return;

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

// Ce que deviennent les scores déjà saisis, dit avant d'enregistrer : le format s'il change, les matchs à ressaisir,
// ceux qui attendent une mi-temps, puis ce qui est effacé ou gardé.
function confirmChange(plateau, config) {
  const teams = buildTeams(plateau.config.clubs);
  const teamName = (id) => esc(teams.find((team) => team.id === id)?.name ?? id);
  const matchName = (fixtureId) => fixtureId.split("-").map(teamName).join(" – ");
  const score = ({ a, b }) => `${esc(a)} – ${esc(b)}`;
  const list = (items) => `<ul class="lost-scores">${items.join("")}</ul>`;
  const renumber = teamRenumbering(plateau, config);
  const after = applyConfig(plateau, config);
  const [wasSec, isSec] = [plateau, after].map(({ config: { fixtures } }) => isMatchSec(fixtures));
  const { replay, swapped, hidden, returned, unfinished } = scoreChanges(plateau, after, renumber);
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
  if (lost.length > 0) parts.push(`<p>Avec vos changements, ${lost.length > 1 ? "ces scores seront effacés" : "ce score sera effacé"} :</p>${list(lost)}`);
  parts.push(`<p>${keptText(hidden, wasSec !== isSec, lost.length > 0)}</p>`);
  return confirmDialog({
    title: "Modifier la mise en place ?",
    body: parts.join(""),
    confirm: lost.length > 0 ? `Modifier et effacer ${lost.length > 1 ? "ces scores" : "ce score"}` : "Modifier la mise en place",
    danger: lost.length > 0,
  });
}

// Une seule phrase pour ce qui est gardé. hidden : nombre de scores gardés sans compter (voir scoreChanges).
function keptText(hidden, isNewFormat, hasLost) {
  if (hidden === 0) {
    return `${hasLost ? "Les autres scores" : "Les scores déjà saisis"} sont conservés. Ceux d’une rencontre « Supprimée » reviennent si vous la rétablissez.`;
  }
  const many = hidden > 1;
  const back = isNewFormat ? "si vous reprenez le format précédent" : `si vous rétablissez ${many ? "leurs mi-temps" : "sa mi-temps"}`;
  return `${hasLost ? "Rien d’autre n’est effacé" : "Rien n’est effacé"} : ${hidden}\u00a0${many ? "scores ne comptent plus mais restent enregistrés, et reviendront" : "score ne compte plus mais reste enregistré, et reviendra"} ${back}.`;
}
