// Écran : résultats, à recopier sur les feuilles de match. Imprimé (« Enregistrer en PDF »), il
// commence par le nom du plateau et les classements, masqués à l'écran.

import { app, refresh } from "../app.js";
import { buildTeams, isAcrossLevels, isByLevel } from "../fixtures.js";
import { countsFor, isMatchSec, matchResult } from "../standings.js";
import {
  escapeHtml as esc,
  fileName,
  halfState,
  matchProgress,
  playOrder,
  recapText,
  situation,
} from "../ui-helpers.js";
import { renderStandingTables } from "./classement.js";
import { createCopy, halfNote, plateauTitle, shareContent, teamBar, teamsOf, titleText } from "./common.js";

const HALVES = [["h1", "1re"], ["h2", "2e"]];
const PENDING = { todo: "À jouer", live: "En cours" };

const APP_TITLE = document.title;
const recap = createCopy("resultats");

const isPlayed = ({ mode }, halfKey) => mode === "full" || mode === (halfKey === "h1" ? "half1" : "half2");

export function renderResults(plateau) {
  const { config, scores } = plateau;
  const teams = buildTeams(config.clubs);
  const fixtures = playOrder(config);
  const done = fixtures.filter((fixture) => matchResult(fixture, scores)).length;
  const single = teams.every((team) => team.isFirst);
  const matchSec = isMatchSec(config.fixtures);
  const byLevel = isByLevel(config);
  const rule = matchSec ? "Un match compte une fois son score validé." : "Le total d’un match s’affiche une fois ses mi-temps validées.";
  return `
    <section class="page results">
      ${renderPrintHead(plateau)}
      <div class="page-head results-head">
        <h1>Résultats</h1>
        ${plateauTitle(plateau)}
        <p class="hint">${matchProgress(done, fixtures.length)}.${done < fixtures.length ? ` ${rule}` : ""}</p>
      </div>
      ${renderSave()}
      <ol class="sheets" role="list">
        ${fixtures.map((fixture, index) => renderSheet({ fixture, index, teams, scores, single, byLevel, matchSec })).join("")}
      </ol>
    </section>`;
}

const renderPrintHead = (plateau) => `
      <div class="print-only">
        <div class="print-title">
          <svg viewBox="34 0 292 360" aria-hidden="true"><image href="assets/logo.png" width="360" height="360" /></svg>
          <div>
            <h1>${titleText(plateau)}</h1>
            <p>${situation(Date.now())}</p>
          </div>
        </div>
        <h2>Classement</h2>
        <div class="print-standings">${renderStandingTables(plateau)}</div>
      </div>`;

// Le navigateur intégré à certaines messageries n'a pas d'impression : le bouton ne ferait rien.
const canPrint = () => typeof window.print === "function";

const PRINT_HINT = "L’écran d’impression du téléphone s’ouvre : choisissez-y l’enregistrement en PDF.";
const NO_PRINT_HINT =
  "Ce navigateur n’enregistre pas en PDF : touchez « Copier le récapitulatif », ou ouvrez le plateau dans Safari ou Chrome.";

const copyMessage = () =>
  ({
    "": "",
    done: "Collez-le dans un message.",
    failed: `La copie n’a pas fonctionné : ${canPrint() ? "enregistrez plutôt en PDF" : "ouvrez le plateau dans Safari ou Chrome"}.`,
  })[recap.status()];

function renderSave() {
  return `
      <div class="save">
        <div class="save-buttons">
          ${canPrint() ? `<button type="button" class="button button-primary" id="save-pdf" data-action="savePdf">Enregistrer en PDF</button>` : ""}
          <button type="button" class="button button-quiet" id="copy-recap" data-action="copyRecap">${recap.status() === "done" ? "Récapitulatif copié" : "Copier le récapitulatif"}</button>
          ${navigator.share ? `<button type="button" class="button button-quiet" id="share-recap" data-action="shareRecap">Partager<span class="visually-hidden"> le récapitulatif</span></button>` : ""}
        </div>
        <p class="hint">${canPrint() ? PRINT_HINT : NO_PRINT_HINT}</p>
        <p class="hint" role="status">${copyMessage()}</p>
      </div>`;
}

export const RESULTS_ACTIONS = {
  // Safari n'ouvre l'impression que pendant la touche : rien d'asynchrone avant print().
  savePdf: () => {
    refresh(); // l'heure de la situation est celle de la touche
    document.title = fileName(app.plateau); // nom proposé pour le fichier
    // Sur iPhone, « afterprint » arrive avant la fermeture de l'écran d'impression. La page, elle,
    // ne reçoit une touche qu'une fois cet écran fermé : on attend ce moment pour rendre le titre.
    document.addEventListener("pointerdown", restoreTitle, { once: true });
    window.print();
  },
  copyRecap: () => recap.copy(recapText(app.plateau, Date.now())),
  shareRecap: () => shareContent({ text: recapText(app.plateau, Date.now()) }),
};

function restoreTitle() {
  document.title = APP_TITLE;
}

// Une ligne par match, comme dans la presse : le total entre les deux équipes, les mi-temps dessous. En match
// sec, un seul score : dessous, seulement celui d'un match en cours.
function renderSheet({ fixture, index, teams, scores, single, byLevel, matchSec }) {
  const [a, b] = teamsOf(fixture, teams);
  const total = matchResult(fixture, scores);
  const outcome = (side, other) => (total && total[side] > total[other] ? "won" : "");
  const team = (row, side, other) => `<span class="sheet-team" data-side="${side}" data-outcome="${outcome(side, other)}">${teamBar(row)}</span>`;
  const notes = [halfNote(fixture, matchSec)];
  // Le classement du niveau des deux équipes ; celui des équipes 1 si le plateau mélange les niveaux.
  const [scope, level] = byLevel && !isAcrossLevels(fixture) && !a.isFirst ? ["seconds", "équipes 2"] : ["firsts", "équipes 1"];
  if (!matchSec && !countsFor(scope, fixture, teams)) notes.push(`<span>ne compte pas au classement${single ? "" : ` des ${level}`}</span>`);
  const note = notes.filter(Boolean).join(`<span class="visually-hidden">, </span>`);
  const halves = matchSec ? renderLive(fixture, scores) : renderHalves(fixture, scores, total);
  return `
    <li class="sheet">
      <p class="visually-hidden">${spokenResult({ fixture, index, a, b, total, scores, matchSec })}</p>
      <p class="sheet-number" aria-hidden="true">Match ${index + 1}</p>
      <div class="sheet-line" aria-hidden="true">
        ${team(a, "a", "b")}
        ${total ? renderTotal(total) : renderPending(fixture, scores)}
        ${team(b, "b", "a")}
      </div>
      ${halves ? `<p class="sheet-halves" aria-hidden="true">${halves}</p>` : ""}
      ${note ? `<p class="sheet-notes">${note}</p>` : ""}
    </li>`;
}

// La même ligne dite par un lecteur d'écran : à l'œil, la place du score suffit à dire à qui il est.
function spokenResult({ fixture, index, a, b, total, scores, matchSec }) {
  const [first, second] = [a, b].map((team) => esc(team.name));
  const tries = (count) => `${esc(count)} ${count > 1 ? "essais" : "essai"}`;
  const state = total ? "terminé" : PENDING[pendingState(fixture, scores)].toLowerCase();
  const teams = total ? `${first}, ${tries(total.a)} ; ${second}, ${tries(total.b)}` : `${first} contre ${second}`;
  const halves = HALVES.filter(([key]) => isPlayed(fixture, key)).map(([key, name]) => {
    const half = scores[fixture.id]?.[key];
    const score = half ? `${esc(half.a)} à ${esc(half.b)}${half.done ? "" : ", en cours"}` : "à jouer";
    if (matchSec) return half && !half.done ? `Score : ${esc(half.a)} à ${esc(half.b)}.` : "";
    return `${name} mi-temps : ${score}.`;
  });
  return `Match ${index + 1}, ${state} : ${teams}. ${halves.join(" ")}`.trim();
}

const renderTotal = ({ a, b }) => `<strong class="total" data-state="done">${esc(a)} – ${esc(b)}</strong>`;

// Pas de total tant qu'une mi-temps n'est pas validée : son état prend la place du score.
const pendingState = (fixture, scores) =>
  HALVES.some(([key]) => isPlayed(fixture, key) && halfState(scores[fixture.id]?.[key]) === "live") ? "live" : "todo";

function renderPending(fixture, scores) {
  const state = pendingState(fixture, scores);
  return `<span class="pending" data-state="${state}">${PENDING[state]}</span>`;
}

const renderLive = (fixture, scores) =>
  HALVES.map(([key]) => isPlayed(fixture, key) && scores[fixture.id]?.[key])
    .filter((half) => half && !half.done)
    .map((half) => `<span class="nowrap" data-state="live">${esc(half.a)}–${esc(half.b)}</span>`)
    .join("");

// « 2–1, 1–1 » une fois le match terminé ; sinon chaque mi-temps est nommée, avec son état.
function renderHalves(fixture, scores, total) {
  const isFull = fixture.mode === "full";
  return HALVES.filter(([key]) => isPlayed(fixture, key))
    .map(([key, name]) => {
      const half = scores[fixture.id]?.[key];
      const state = halfState(half);
      const score = half ? `${esc(half.a)}–${esc(half.b)}` : "";
      const label = total && isFull ? "" : `${name} mi-temps `;
      const text = { done: score, live: `${score} en cours`, todo: "à jouer" }[state];
      return `<span class="nowrap" data-state="${state}">${label}${text}</span>`;
    })
    .join(", ");
}
