// Écran : saisie d'une mi-temps.

import { app, firstName, ignoreTaps, plateauById, refresh, reportRefusal, showToast } from "../app.js";
import { buildTeams } from "../fixtures.js";
import { isMatchSec } from "../standings.js";
import { SCORE_MAX, addTries, canEdit, clubMarks, explainRefusal, locateOp, sameHalf } from "../state.js";
import { bump, correctHalf, isLocalLeftover, markDone, userMessage } from "../store.js";
import { buildProgram, escapeHtml as esc, formatTime, halfTitle, lockNotice } from "../ui-helpers.js";
import { choiceDialog, matchesUrl, nudge, stateTag, teamBar, teamStyle, teamsOf } from "./common.js";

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

// --- Correction d'une mi-temps validée ---
//
// app.route.draft : un brouillon { fixtureId, half, clubs, keys, type: "correct", a, b, from }, sur ce téléphone et
// pour cette visite de l'écran seulement. from : la mi-temps validée d'où il part. Rien n'est écrit avant
// « Valider la correction », et la mi-temps reste validée pour tous.

export const hasUnsavedDraft = () => {
  const { draft } = app.route;
  return Boolean(draft) && (draft.a !== draft.from.a || draft.b !== draft.from.b);
};

// Le brouillon suit sa rencontre dans la mise en place. Si la mi-temps a changé sous lui, ou ne se joue plus, il est
// abandonné : il ne doit ni cacher ce que les autres ont saisi, ni l'écraser.
function syncDraft(plateau, half) {
  const { route } = app;
  if (!route.draft) return null;
  route.draft = locateOp(plateau, route.draft);
  if (route.draft && sameHalf(half, route.draft.from)) return route.draft;
  const cause = route.draft
    ? "Le score a été modifié sur un autre téléphone"
    : `L’organisateur a retiré ${isMatchSec(plateau.config.fixtures) ? "ce match" : "cette mi-temps"} du plateau`;
  route.draft = null;
  ignoreTaps(600, "screen"); // une touche déjà partie ne doit pas compter dans le nouvel état
  showToast("correction", `${cause}, votre correction a été abandonnée.`);
  const dialog = document.querySelector("#dialog");
  if (dialog.open && dialog.querySelector(".about-correction")) dialog.close();
  return null;
}

function setDraft(draft) {
  ignoreTaps(600, "actionbar");
  app.route.draft = draft;
  refresh();
}

function startCorrection() {
  const { fixture, halfKey, half } = openHalf();
  setDraft({ type: "correct", fixtureId: fixture.id, half: halfKey, ...clubMarks(app.plateau), a: half.a, b: half.b, from: half });
}

function saveCorrection() {
  const { draft } = app.route;
  const isChanged = hasUnsavedDraft();
  setDraft(null);
  if (isChanged) saveHalf((id, fixtureId, half, by) => correctHalf(id, fixtureId, half, draft, by));
}

const scoreText = ({ a, b }) => `<span class="nowrap">${esc(a)} – ${esc(b)}</span>`;

let leaving = null; // question en cours : une seule, même si l'on touche encore Retour

// À appeler avant de quitter l'écran. Résolue à true s'il ne reste pas de correction à enregistrer, à false
// si l'on reste.
export function settleDraft() {
  if (!hasUnsavedDraft()) return Promise.resolve(true);
  leaving ??= askAboutDraft().finally(() => (leaving = null));
  return leaving;
}

async function askAboutDraft() {
  const { draft } = app.route;
  const choice = await choiceDialog({
    title: "Correction non enregistrée",
    quietAfter: true,
    body: `
      <p class="about-correction">Merci de valider ou d’annuler votre correction.</p>
      <p>Score validé : ${scoreText(draft.from)}. Votre correction : <strong>${scoreText(draft)}</strong>.</p>`,
    choices: [
      { value: "save", label: "Valider la correction", style: "button-primary" },
      { value: "discard", label: "Annuler la correction", style: "button-quiet" },
      { value: "stay", label: "Continuer la correction", style: "button-quiet" },
    ],
  });
  if (!app.route.draft || !["save", "discard"].includes(choice)) return false;
  if (choice === "save") saveCorrection();
  else setDraft(null);
  return true;
}

async function cancelValidation() {
  const matchSec = isMatchSec(app.plateau.config.fixtures);
  const choice = await choiceDialog({
    title: "Annuler la validation ?",
    quietAfter: true,
    body: `<p class="about-correction">${
      matchSec
        ? "Le match repassera « en cours » et ne comptera plus au classement tant qu’il n’est pas validé de nouveau."
        : "La mi-temps repassera « en cours » et ne comptera plus au classement tant qu’elle n’est pas validée de nouveau."
    }</p>`,
    choices: [
      { value: "reopen", label: "Annuler la validation", style: "button-primary" },
      { value: "stay", label: "Garder la validation", style: "button-quiet" },
    ],
  });
  if (choice !== "reopen" || !app.route.draft) return;
  app.route.draft = null;
  setHalfDone(false);
}

// --- Affichage ---

const backLink = (className, text) =>
  `<a class="${className}" id="back" href="${matchesUrl()}" data-action="backToMatches">${text}</a>`;

export function renderScoring(plateau) {
  const { config, owner } = plateau;
  const matchSec = isMatchSec(config.fixtures);
  const readOnly = isLocalLeftover(plateau);
  const open = openHalf();
  const draft = syncDraft(plateau, open?.half);
  if (!open) {
    return `
      <section class="page notice">
        <h1>${matchSec ? "Match retiré" : "Mi-temps retirée"}</h1>
        <p>L’organisateur a changé la mise en place : ${matchSec ? "ce match" : "cette mi-temps"} ne se joue plus.</p>
        ${backLink("button button-primary", "Retour aux matchs")}
      </section>`;
  }
  const { fixture, halfKey } = open;
  const half = draft ? { ...open.half, a: draft.a, b: draft.b } : open.half;
  const locked = readOnly || (half?.done && !draft);
  const [a, b] = teamsOf(fixture, buildTeams(config.clubs));
  const { rotations } = buildProgram(config).find((serie) => serie.half === halfKey);
  const rotation = rotations.findIndex((ids) => ids.includes(fixture.id));
  const place = [
    `Rotation ${rotation + 1}`,
    config.terrains === 2 && `terrain ${rotations[rotation].indexOf(fixture.id) + 1}`,
    fixture.mode !== "full" && !matchSec && "une seule mi-temps",
  ];
  return `
    <section class="page scoring" ${draft ? "data-correcting" : ""}>
      <div class="scoring-head">
        ${backLink("back", `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg><span class="visually-hidden">Retour aux matchs</span>`)}
        <div>
          <h1>${halfTitle(config.fixtures, halfKey)}</h1>
          <p class="hint">${draft ? "Correction non enregistrée" : place.filter(Boolean).join(", ")}</p>
        </div>
        ${draft ? `<button type="button" class="text-button" id="cancel-validation" data-action="cancelValidation">Annuler la validation</button>` : stateTag(half, matchSec)}
      </div>
      <div class="counters" ${locked ? "data-locked" : ""}>${renderCounter(a, "a", half, locked)}${renderCounter(b, "b", half, locked)}</div>
      ${draft ? `<p class="author">Score validé : ${scoreText(draft.from)}</p>` : renderAuthor(half, matchSec)}
      <div class="actionbar">${readOnly ? `<p>Plateau en lecture seule.</p>${backLink("button button-primary", "Retour aux matchs")}` : renderScoringActions(half, { owner, draft, matchSec })}</div>
    </section>`;
}

// La ligne garde sa place avant le premier essai : en apparaissant, elle déplacerait les touches sous le doigt.
const renderAuthor = (half, matchSec) =>
  `<p class="hint author" ${half?.done ? "data-done" : ""}>${
    half ? `Saisi par ${esc(half.by)} à ${formatTime(half.at)}${half.done ? ` · ${matchSec ? "Validé" : "Validée"} par ${esc(half.doneBy)}` : ""}` : "&nbsp;"
  }</p>`;

function renderCounter(team, side, half, locked) {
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

function renderScoringActions(half, { owner, draft, matchSec }) {
  if (!half?.done) {
    return `<button type="button" class="button button-primary" id="validate" data-action="validate">Valider ${matchSec ? "le match" : "la mi-temps"}</button>`;
  }
  if (draft) {
    return `
    <div class="button-row">
      <button type="button" class="button button-quiet" id="cancel-correction" data-action="cancelCorrection">Annuler</button>
      <button type="button" class="button button-primary" id="save-correction" data-action="saveCorrection">Valider la correction</button>
    </div>`;
  }
  const locked = !canEdit(half, app.uid, owner);
  return `
    ${locked ? `<p>${esc(lockNotice(half, owner, matchSec))}</p>` : ""}
    <div class="button-row">
      <button type="button" class="button button-quiet" id="correct" data-action="correct" ${locked ? "disabled" : ""}>Corriger</button>
      ${backLink("button button-primary", "Retour aux matchs")}
    </div>`;
}

// --- Enregistrement ---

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
    const { draft } = app.route;
    if (draft) {
      app.route.draft = { ...draft, [side]: addTries(draft[side], Number(delta)) };
      refresh();
    } else saveHalf((id, fixtureId, half, by) => bump(id, fixtureId, half, side, Number(delta), by));
    nudge(event.target.closest(".counter")?.querySelector(".score"));
  },
  validate: () => setHalfDone(true),
  correct: startCorrection,
  cancelCorrection: () => setDraft(null),
  saveCorrection,
  cancelValidation,
  // Revenir en arrière plutôt qu'avancer : le bouton Retour du téléphone ne repasse pas par chaque saisie.
  backToMatches: async (_, event) => {
    event.preventDefault();
    if (!(await settleDraft())) return;
    ignoreTaps(400, "screen"); // une double touche reculerait deux fois
    if (app.openedFromList) history.back();
    else location.replace(matchesUrl());
  },
};
