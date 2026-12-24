// Écran : liste des matchs.

import { app, isOwner, refresh, showToast } from "../app.js";
import { buildTeams } from "../fixtures.js";
import { saveConfig, userMessage } from "../store.js";
import { buildProgram, currentRotation, escapeHtml as esc, formatRange, halfState, plateauName, programDuration } from "../ui-helpers.js";
import {
  clubNames,
  confirmDialog,
  fieldMinutes,
  halfMinutesOf,
  halfNote,
  isUnshared,
  leftoverNotice,
  matchesUrl,
  minutesField,
  noteMinutes,
  pitchLine,
  rememberMinutes,
  renderProgram,
  splitTitle,
  stateTag,
  teamBar,
  teamsOf,
} from "./common.js";

export function renderMatches(plateau) {
  const { config, scores } = plateau;
  const plan = { ...config, teams: buildTeams(config.clubs) };
  const program = buildProgram(config);
  const halves = program.flatMap(({ half, rotations }) => rotations.flat().map((id) => scores[id]?.[half]));
  const done = halves.filter((half) => half?.done).length;
  const progress =
    done === halves.length
      ? "Toutes les mi-temps sont validées."
      : `${done} mi-temps ${done > 1 ? "validées" : "validée"} sur ${halves.length}`;
  const { day, clubs } = splitTitle(plateauName(plateau));
  return `
    <section class="page matches">
      <div class="page-head">
        <h1 class="plateau-title"><span class="day">${esc(day)}</span><span class="visually-hidden"> – </span><span class="clubs-names">${clubNames(clubs)}</span></h1>
        <div class="progress">
          <div class="hint">
            <p>${progress}</p>
            ${renderDuration(plateau, program)}
          </div>
          ${isOwner(plateau) ? renderDurationButton(plateau) : ""}
        </div>
        ${pitchLine(done, halves.length)}
      </div>
      ${leftoverNotice(plateau)}
      ${renderProgram(
        program,
        plan,
        (fixture, pitch, half) => renderMatchLink(fixture, pitch, half, plan, scores),
        currentRotation(program, scores),
      )}
    </section>`;
}

function renderDuration(plateau, program) {
  const minutes = halfMinutesOf(plateau);
  if (!minutes) return "";
  const { count, total, left } = programDuration(program, plateau.scores, minutes);
  if (count === 0) return "";
  const range = (value) => `<span class="nowrap">${formatRange(value)}</span>`;
  return `
            <p>Durée estimée : ${range(total)}</p>
            ${left ? `<p>reste environ ${range(left)}</p>` : ""}
            ${isUnshared(plateau) ? `<p>sur ce téléphone seulement</p>` : ""}`;
}

// Réservé à l'organisateur, comme toute la mise en place.
const renderDurationButton = (plateau) =>
  `<button type="button" class="text-button" id="edit-duration" data-action="editDuration">${
    halfMinutesOf(plateau) ? `Modifier<span class="visually-hidden"> la durée d’une mi-temps</span>` : "Estimer la durée"
  }</button>`;

async function editDuration() {
  const confirmed = await confirmDialog({
    title: "Durée estimée",
    body: `
      ${minutesField("dialog-minutes", halfMinutesOf(app.plateau))}
      <p>L’appli ajoute 3 à 5 minutes de battement entre deux rotations. Tous les éducateurs voient l’estimation.</p>`,
    confirm: "Enregistrer la durée",
  });
  if (!confirmed) return;
  const halfMinutes = fieldMinutes(document.querySelector("#dialog-minutes"));
  const { id, config } = app.plateau;
  const previous = { clubs: config.clubs, origins: config.clubs.map((_, index) => index) };
  try {
    noteMinutes(id, halfMinutes, await saveConfig(id, { ...config, halfMinutes, previous }));
    rememberMinutes(halfMinutes);
    if (app.route.id === id) refresh();
  } catch (error) {
    console.warn("Durée non enregistrée.", error);
    showToast("duree", userMessage(error, "La durée n’a pas pu être enregistrée. Réessayez dans un instant."));
  }
}

export const MATCHES_ACTIONS = { editDuration };

function renderMatchLink(fixture, pitch, halfKey, { terrains, teams }, scores) {
  const half = scores[fixture.id]?.[halfKey];
  const [a, b] = teamsOf(fixture, teams);
  // Validée : le score le plus haut ressort, l'autre s'efface.
  const result = (side, other) => (half?.done && half[side] < half[other] ? "behind" : "");
  const score = (side, other) => `<span class="team-score" data-result="${result(side, other)}" ${half?.[side] > 9 ? "data-wide" : ""}>${half ? esc(half[side]) : "–"}</span>`;
  return `
    <a class="match match-link" data-state="${halfState(half)}" id="match-${esc(fixture.id)}-${halfKey}" href="${matchesUrl()}/${esc(fixture.id)}/${halfKey}">
      <span class="match-head">
        ${terrains === 2 ? `<span>Terrain ${pitch + 1}</span>` : ""}
        ${stateTag(half)}
      </span>
      <span class="match-teams">${teamBar(a, score("a", "b"))}${teamBar(b, score("b", "a"))}</span>
      ${halfNote(fixture)}
    </a>`;
}
