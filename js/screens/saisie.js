// Écran : saisie d'une mi-temps.

import { app, firstName, ignoreTaps, plateauById, reportRefusal } from "../app.js";
import { buildTeams } from "../fixtures.js";
import { SCORE_MAX, canEdit, clubMarks, explainRefusal, locateOp } from "../state.js";
import { bump, isLocalLeftover, markDone, userMessage } from "../store.js";
import { HALF_NAMES, buildProgram, escapeHtml as esc, formatTime, lockNotice } from "../ui-helpers.js";
import { matchesUrl, nudge, stateTag, teamBar, teamStyle, teamsOf } from "./common.js";

// La mi-temps demandée par l'adresse, ou null si elle ne se joue plus. Après un changement
// de mise en place, la rencontre peut avoir changé de sens ou d'identifiant : locateOp la retrouve, et
// route retient les repères des clubs pour ne pas passer, sous le doigt, à la rencontre d'un autre club.
function openHalf() {
  const { route, plateau } = app;
  const target = locateOp(plateau, { fixtureId: route.fixtureId, half: route.half, keys: route.keys });
  if (!target) return null;
  Object.assign(route, { fixtureId: target.fixtureId, keys: target.keys });
  const fixture = plateau.config.fixtures.find((f) => f.id === target.fixtureId);
  return { fixture, halfKey: route.half, half: plateau.scores[fixture.id]?.[route.half] };
}

const backLink = (className, text) =>
  `<a class="${className}" id="back" href="${matchesUrl()}" data-action="backToMatches">${text}</a>`;

export function renderScoring(plateau) {
  const { config, owner } = plateau;
  const readOnly = isLocalLeftover(plateau);
  const open = openHalf();
  if (!open) {
    return `
      <section class="page notice">
        <h1>Mi-temps retirée</h1>
        <p>L’organisateur a changé la mise en place : cette mi-temps ne se joue plus.</p>
        ${backLink("button button-primary", "Retour aux matchs")}
      </section>`;
  }
  const { fixture, halfKey, half } = open;
  const [a, b] = teamsOf(fixture, buildTeams(config.clubs));
  const { rotations } = buildProgram(config).find((serie) => serie.half === halfKey);
  const rotation = rotations.findIndex((ids) => ids.includes(fixture.id));
  const place = [
    `Rotation ${rotation + 1}`,
    config.terrains === 2 && `terrain ${rotations[rotation].indexOf(fixture.id) + 1}`,
    fixture.mode !== "full" && "une seule mi-temps",
  ];
  return `
    <section class="page scoring">
      <div class="scoring-head">
        ${backLink("back", `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg><span class="visually-hidden">Retour aux matchs</span>`)}
        <div>
          <h1>${HALF_NAMES[halfKey]}</h1>
          <p class="hint">${place.filter(Boolean).join(", ")}</p>
        </div>
        ${stateTag(half)}
      </div>
      <div class="counters" ${readOnly || half?.done ? "data-locked" : ""}>${renderCounter(a, "a", half, readOnly)}${renderCounter(b, "b", half, readOnly)}</div>
      ${renderAuthor(half)}
      <div class="actionbar">${readOnly ? `<p>Plateau en lecture seule.</p>${backLink("button button-primary", "Retour aux matchs")}` : renderScoringActions(half, owner)}</div>
    </section>`;
}

// La ligne garde sa place avant le premier essai : en apparaissant, elle déplacerait les touches sous le doigt.
const renderAuthor = (half) =>
  `<p class="hint author" ${half?.done ? "data-done" : ""}>${
    half ? `Saisi par ${esc(half.by)} à ${formatTime(half.at)}${half.done ? ` · Validée par ${esc(half.doneBy)}` : ""}` : "&nbsp;"
  }</p>`;

function renderCounter(team, side, half, readOnly) {
  const locked = readOnly || half?.done;
  const score = half?.[side] ?? 0;
  const button = (delta, sign, label, disabled) => `
    <button type="button" class="step" id="step-${side}${delta}" data-action="bump" data-side="${side}" data-delta="${delta}"
      aria-label="${label} pour ${esc(team.name)}" ${disabled ? "disabled" : ""}>${sign}</button>`;
  return `
    <div class="counter" style="${teamStyle(team.color)}" role="group" aria-label="${esc(team.name)}">
      <h2>${teamBar(team)}</h2>
      ${button(-1, "−", "Retirer un essai", locked || score === 0)}
      <output class="score" ${score > 9 ? "data-wide" : ""}>${esc(score)}</output>
      ${button(1, "+", "Ajouter un essai", locked || score >= SCORE_MAX)}
    </div>`;
}

function renderScoringActions(half, owner) {
  if (!half?.done) {
    return `<button type="button" class="button button-primary" id="validate" data-action="validate">Valider la mi-temps</button>`;
  }
  const locked = !canEdit(half, app.uid, owner);
  return `
    ${locked ? `<p>${esc(lockNotice(half, owner))}</p>` : ""}
    <div class="button-row">
      <button type="button" class="button button-quiet" id="reopen" data-action="reopen" ${locked ? "disabled" : ""}>Corriger</button>
      ${backLink("button button-primary", "Retour aux matchs")}
    </div>`;
}

// save(plateauId, rencontre, mi-temps, prénom) : la saisie s'affiche aussitôt, sans attendre l'envoi.
async function saveHalf(save) {
  const open = openHalf();
  if (!open) return;
  const plateauId = app.plateau.id;
  const { fixture, halfKey } = open;
  const marks = clubMarks(app.plateau);
  try {
    await save(plateauId, fixture.id, halfKey, firstName());
  } catch (error) {
    // L'écran a pu changer depuis la touche : on relit la mi-temps visée, pas celle affichée.
    const target = { plateauId, fixtureId: fixture.id, half: halfKey, ...marks };
    const refusal = explainRefusal(plateauById(plateauId), target, app.uid);
    reportRefusal({ ...target, reason: userMessage(error, "L’enregistrement n’a pas fonctionné, réessayez."), ...refusal });
  }
}

function setHalfDone(done) {
  ignoreTaps(600, "actionbar");
  saveHalf((id, fixtureId, half, by) => markDone(id, fixtureId, half, done, by));
  nudge(document.querySelector(".scoring-head .state"));
}

export const SCORING_ACTIONS = {
  bump: ({ side, delta }, event) => {
    saveHalf((id, fixtureId, half, by) => bump(id, fixtureId, half, side, Number(delta), by));
    nudge(event.target.closest(".counter")?.querySelector(".score"));
  },
  validate: () => setHalfDone(true),
  reopen: () => setHalfDone(false),
  // Revenir en arrière plutôt qu'avancer : le bouton Retour du téléphone ne repasse pas par chaque saisie.
  backToMatches: (_, event) => {
    event.preventDefault();
    ignoreTaps(400, "screen"); // une double touche reculerait deux fois
    if (app.openedFromList) history.back();
    else location.replace(matchesUrl());
  },
};
