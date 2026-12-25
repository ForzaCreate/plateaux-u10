// Écran : classements.

import {
  FIRSTS_ONLY,
  escapeHtml as esc,
  excludedTitle,
  formatAverage,
  formatCount,
  formatSigned,
  plateauStandings,
  teamForm,
} from "../ui-helpers.js";
import { plateauTitle, shirt, teamName, teamStyle, teamsOf } from "./common.js";

const DASH = "–";

// Colonnes de chiffres : abréviation, nom complet, valeur, largeur (classe de style.css).
const POINTS = { short: "Pts", long: "points", value: (row) => formatCount(row.pts), width: "col-2" };
const AVERAGE = {
  short: "Moy.",
  long: "points par match",
  value: (row) => (row.played > 0 ? formatAverage(row.avg) : DASH),
  width: "col-average",
};
const COUNTS = [
  { short: "J", long: "joués", value: (row) => formatCount(row.played), width: "col-1" },
  { short: "G", long: "gagnés", value: (row) => formatCount(row.won), width: "col-1" },
  { short: "N", long: "nuls", value: (row) => formatCount(row.drawn), width: "col-1" },
  { short: "P", long: "perdus", value: (row) => formatCount(row.lost), width: "col-1" },
  { short: "E+", long: "essais marqués", value: (row) => row.tf, width: "col-2" },
  { short: "E−", long: "essais encaissés", value: (row) => row.ta, width: "col-2" },
  { short: "Diff", long: "différence d’essais", value: (row) => formatSigned(row.diff), width: "col-diff" },
];

// Forme : une pastille par match compté, la même pour un demi-match : sa taille dit déjà victoire, nul ou défaite.
// La forme de la pastille change aussi, pas seulement sa couleur.
const OUTCOMES = { won: "victoire", drawn: "nul", lost: "défaite" };
const dot = (outcome) =>
  `<svg class="dot" data-outcome="${outcome}" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="${{ won: 5, drawn: 3, lost: 4 }[outcome]}" /></svg>`;

const renderForm = (outcomes) =>
  outcomes.length === 0
    ? DASH
    : `<span class="form" role="img" aria-label="${outcomes.map((outcome) => OUTCOMES[outcome]).join(", ")}">${outcomes.map(dot).join("")}</span>`;

// La première colonne est la valeur qui classe les équipes : elle est mise en avant.
const SCOPES = { firsts: [POINTS, ...COUNTS], seconds: [POINTS, ...COUNTS], all: [AVERAGE, POINTS, ...COUNTS] };

export function renderStandings(plateau) {
  return `
    <section class="page standings">
      <div class="page-head">
        <h1>Classement</h1>
        ${plateauTitle(plateau)}
      </div>
      ${renderStandingTables(plateau)}
    </section>`;
}

// Tableaux et règles, repris tels quels à l'impression (écran Résultats).
export function renderStandingTables(plateau) {
  const { tables, ...rules } = plateauStandings(plateau);
  return tables.map((table) => renderTable(table, teamForm(plateau, table.scope))).join("") + renderRules(rules);
}

// Des demi-matchs : les colonnes de chiffres doivent tenir « 2,5 ». De même pour cent essais (data-hundreds).
const hasHalf = (row) => [row.pts, row.played, row.won, row.drawn, row.lost].some((value) => !Number.isInteger(value));

function renderTable({ scope, title, rows, ranks, progress }, form) {
  const columns = SCOPES[scope];
  const keyClass = (index) => (index === 0 ? `class="key"` : "");
  // Une seule ligne par équipe, comme dans un journal : chaque colonne se lit de haut en bas.
  const line = (row, index) => `
          <tr>
            <td class="rank">${ranks[index] ?? DASH}</td>
            <th scope="row"><span class="standing-team" style="${teamStyle(row.team.color)}">${shirt(row.team)}${teamName(row.team)}</span></th>
            ${columns.map(({ value }, column) => `<td ${keyClass(column)}>${esc(value(row))}</td>`).join("")}
            <td class="form-cell">${renderForm(form.get(row.team.id))}</td>
          </tr>`;
  const heading = ({ short, long }, column) => `<th scope="col" ${keyClass(column)}><abbr title="${long}">${short}</abbr></th>`;
  return `
    <div class="standing">
      <div class="standing-head">
        ${title ? `<h2 id="title-${scope}">${title}</h2>` : ""}
        <p class="hint">${progress}</p>
      </div>
      <table data-scope="${scope}" ${rows.some(hasHalf) ? "data-halves" : ""} ${rows.some(({ tf, ta }) => tf > 99 || ta > 99) ? "data-hundreds" : ""} ${title ? `aria-labelledby="title-${scope}"` : `aria-label="Classement"`}>
        <colgroup><col class="col-rank" /><col />${columns.map(({ width }) => `<col class="${width}" />`).join("")}<col class="col-form" /></colgroup>
        <thead>
          <tr>
            <th scope="col"><span class="visually-hidden">Rang</span></th>
            <th scope="col">Équipe</th>
            ${columns.map(heading).join("")}
            <th scope="col">Forme</th>
          </tr>
        </thead>
        <tbody>${rows.map(line).join("")}</tbody>
      </table>
    </div>`;
}

function renderRules({ single, hasSeconds, matchSec, excluded, teams, halfMatchNote }) {
  const legend = SCOPES[single ? "firsts" : "all"].map(({ short, long }) => `<span class="nowrap"><b>${short}</b> ${long}</span>`).join(", ");
  return `
    <div class="rules">
      <p>${legend}.</p>
      <p><b>Forme</b> ${Object.entries(OUTCOMES)
        .map(([outcome, name]) => `<span class="nowrap">${dot(outcome)} ${name}</span>`)
        .join(", ")}, dans l’ordre des matchs.</p>
      <p>Victoire 3 points, nul 1, défaite 0. ${
        matchSec ? "Un match compte dès qu’il est validé." : "Un match additionne ses deux mi-temps et compte dès qu’elles sont validées."
      }${halfMatchNote ? ` ${halfMatchNote}` : ""}
        En cas d’égalité : différence d’essais, puis essais marqués, puis essais encaissés${single ? "" : " (par match dans le classement à la moyenne)"}.</p>
      ${excluded.length > 0 ? (matchSec ? `<p>${FIRSTS_ONLY}</p>` : renderExcluded({ single, hasSeconds, excluded, teams })) : ""}
    </div>`;
}

function renderExcluded({ single, hasSeconds, excluded, teams }) {
  const items = excluded.map((fixture) => {
    const names = teamsOf(fixture, teams).map((team) => esc(team.name));
    return `<li>${names.join(" – ")}${fixture.mode === "full" ? "" : ` <span class="nowrap">(une seule mi-temps)</span>`}</li>`;
  });
  return `
    <p>${excludedTitle({ single, hasSeconds })}</p>
    <ul>${items.join("")}</ul>`;
}
