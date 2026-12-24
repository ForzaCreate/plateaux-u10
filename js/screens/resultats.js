// Écran : résultats, à recopier sur les feuilles de match. Imprimé (« Enregistrer en PDF »), il
// commence par le nom du plateau et les classements, masqués à l'écran.

import { app, refresh } from "../app.js";
import { buildTeams } from "../fixtures.js";
import { countsForFirsts, matchResult } from "../standings.js";
import {
  escapeHtml as esc,
  fileName,
  halfState,
  matchProgress,
  plateauName,
  playOrder,
  recapText,
  situation,
} from "../ui-helpers.js";
import { renderStandingTables } from "./classement.js";
import { createCopy, halfNote, plateauTitle, shareContent, teamBar, teamsOf } from "./common.js";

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
  return `
    <section class="page results">
      ${renderPrintHead(plateau)}
      <div class="page-head results-head">
        <h1>Résultats</h1>
        ${plateauTitle(plateau)}
        <p class="hint">${matchProgress(done, fixtures.length)}.${done < fixtures.length ? " Le total d’un match s’affiche une fois ses mi-temps validées." : ""}</p>
      </div>
      ${renderSave()}
      <ol class="sheets">
        ${fixtures.map((fixture, index) => renderSheet({ fixture, index, teams, scores, single })).join("")}
      </ol>
    </section>`;
}

const renderPrintHead = (plateau) => `
      <div class="print-only">
        <div class="print-title">
          <svg viewBox="34 0 292 360" aria-hidden="true"><image href="assets/logo.png" width="360" height="360" /></svg>
          <div>
            <h1>${esc(plateauName(plateau))}</h1>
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

function renderSheet({ fixture, index, teams, scores, single }) {
  const [a, b] = teamsOf(fixture, teams);
  const total = matchResult(fixture, scores);
  const cell = (halfKey, side) => {
    if (!isPlayed(fixture, halfKey)) return `<td class="unplayed"><span class="visually-hidden">Non jouée</span></td>`;
    const half = scores[fixture.id]?.[halfKey];
    return `<td data-state="${halfState(half)}">${half ? esc(half[side]) : "–"}</td>`;
  };
  const row = (team, side) => `
    <tr>
      <th scope="row">${teamBar(team)}</th>
      ${HALVES.map(([key]) => cell(key, side)).join("")}
      <td class="total" data-state="${total ? "done" : "todo"}">${total ? esc(total[side]) : "–"}</td>
    </tr>`;
  const excluded = countsForFirsts(fixture, teams)
    ? ""
    : `<p>ne compte pas au classement${single ? "" : " des équipes 1"}</p>`;
  return `
    <li class="sheet">
      <table>
        <thead>
          <tr>
            <th scope="col"><span class="sheet-number">Match ${index + 1}</span></th>
            ${HALVES.map(([, name]) => `<th scope="col">${name}<br /><span class="nowrap">mi-temps</span></th>`).join("")}
            <th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>${row(a, "a")}${row(b, "b")}</tbody>
        ${total ? "" : renderPending(fixture, scores)}
      </table>
      ${excluded || halfNote(fixture) ? `<div class="sheet-notes">${halfNote(fixture)}${excluded}</div>` : ""}
    </li>`;
}

// Sous chaque mi-temps pas encore validée, son état.
function renderPending(fixture, scores) {
  const states = HALVES.map(([key]) => {
    const state = halfState(scores[fixture.id]?.[key]);
    const pending = isPlayed(fixture, key) && PENDING[state];
    return `<td>${pending ? `<span class="pending" data-state="${state}">${pending}</span>` : ""}</td>`;
  });
  return `<tfoot><tr><td></td>${states.join("")}<td></td></tr></tfoot>`;
}
