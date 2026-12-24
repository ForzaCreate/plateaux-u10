// Écran : mise en place d'un plateau.

import { app, ignoreTaps, isOwner, show } from "../app.js";
import { NOISY_COLORS, PALETTE, buildTeams, generateFixtures } from "../fixtures.js";
import { MAX_CLUBS, MIN_CLUBS, applyConfig, hasClubConflict, newPlateau, teamRenumbering, validateClubs } from "../state.js";
import { CLUBS_CHANGED, createPlateau, randomId, saveConfig, userMessage } from "../store.js";
import {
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
  setFixtureChoice,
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

const screen = document.querySelector("#screen");

// --- Brouillon : { clubs, terrains, sameClub, halfMinutes, fixtures, adjusting, notice, origins, startClubs } ---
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
    halfMinutes: lastMinutes(),
    adjusting: false,
    origins: [null, null, null],
  };
  return { ...draft, fixtures: proposedFixtures(draft) };
}

export const draftFrom = (plateau) => ({
  ...structuredClone(plateau.config),
  halfMinutes: halfMinutesOf(plateau),
  adjusting: false,
  origins: plateau.config.clubs.map((_, index) => index),
  startClubs: plateau.config.clubs,
});

const draftTeams = (draft) => buildTeams(validateClubs(draft.clubs).clubs);
const proposedFixtures = (draft) => generateFixtures(draftTeams(draft), { sameClub: draft.sameClub });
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
        <label class="check">
          <input type="checkbox" id="same-club" data-action="toggleSameClub" ${draft.sameClub ? "checked" : ""} />
          <span>Faire se rencontrer les équipes d’un même club</span>
        </label>
        ${minutesField("half-minutes", draft.halfMinutes)}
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

function renderPreview({ terrains, fixtures, clubs }) {
  const plan = { terrains, fixtures, teams: buildTeams(validateClubs(clubs).clubs) };
  const program = buildProgram(plan);
  return `
    <h2>Ordre des rencontres</h2>
    ${clubs.length > MIN_CLUBS ? renderRotationCount(program) : ""}
    ${renderProgram(program, plan, (fixture, pitch) => renderPreviewMatch(fixture, pitch, plan))}`;
}

// Avec plus de trois clubs, la journée peut devenir trop longue.
function renderRotationCount(program) {
  const isLong = program.some(({ rotations }) => rotations.length > MANY_ROTATIONS);
  const advice = "C’est beaucoup : vous pouvez supprimer des rencontres dans « Ajuster les rencontres ».";
  return `
    <p class="rotation-count"><strong>${rotationCount(program)}</strong></p>
    ${isLong && app.draft ? `<p class="hint">${advice}</p>` : ""}`;
}

function renderPreviewMatch(fixture, pitch, { terrains, teams }) {
  const [a, b] = teamsOf(fixture, teams);
  return `
    <div class="match">
      ${terrains === 2 ? `<span class="match-pitch">Terrain ${pitch + 1}</span>` : ""}
      <div class="match-teams">${teamBar(a)}${teamBar(b)}</div>
      ${halfNote(fixture)}
    </div>`;
}

function renderAdjust(draft) {
  const teams = draftTeams(draft);
  return `
    <details class="adjust" ${draft.adjusting ? "open" : ""}>
      <summary id="adjust-summary">Ajuster les rencontres</summary>
      <p class="hint">Changez la place ou la durée d’une rencontre. L’aperçu au-dessus se met à jour.</p>
      ${draft.terrains === 2 ? `<p class="hint">Sur 2 terrains, l’appli rapproche les rencontres qui peuvent se jouer en même temps : une flèche peut donc ne rien changer à l’aperçu.</p>` : ""}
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
      ${segmented({ id: `mode-${fixture.id}`, label: `Durée, ${label}`, action: "setMode", value: fixtureChoice(fixture), options: CHOICES, data })}
      ${MODE_NOTES[fixture.mode] ? `<p class="fixture-note">${MODE_NOTES[fixture.mode]}</p>` : ""}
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
        <p>${config.terrains === 2 ? "2 terrains" : "1 terrain"}${config.sameClub ? ", les équipes d’un même club se rencontrent" : ""}</p>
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
  redrawSetup();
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

function confirmChange(plateau, config) {
  const teams = buildTeams(plateau.config.clubs);
  const teamName = (id) => esc(teams.find((team) => team.id === id)?.name ?? id);
  const renumber = teamRenumbering(plateau, config);
  const lost = lostHalves(plateau, applyConfig(plateau, config), renumber).map(({ fixtureId, half, a, b }) => {
    const [home, away] = fixtureId.split("-").map(teamName);
    return `<li>${home} – ${away} <span>${half === "h1" ? "1re" : "2e"} mi-temps, score ${esc(a)} – ${esc(b)}</span></li>`;
  });
  return confirmDialog({
    title: "Modifier la mise en place ?",
    body:
      lost.length > 0
        ? `<p>Avec vos changements, ces scores seront effacés :</p><ul class="lost-scores">${lost.join("")}</ul>`
        : `<p>Les scores déjà saisis sont conservés. Ceux d’une rencontre « Supprimée » reviennent si vous la rétablissez.</p>`,
    confirm: lost.length > 0 ? "Modifier et effacer ces scores" : "Modifier la mise en place",
    danger: lost.length > 0,
  });
}
