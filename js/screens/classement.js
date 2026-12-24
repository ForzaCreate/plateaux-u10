// Écran : classements.

import { escapeHtml as esc, excludedTitle, formatAverage, formatSigned, plateauStandings } from "../ui-helpers.js";
import { plateauTitle, teamBar, teamsOf } from "./common.js";

const DASH = "–";

// Colonnes sous le nom de l'équipe : [abréviation, nom complet, valeur].
const COLUMNS = [
  ["J", "joués", (row) => row.played],
  ["G", "gagnés", (row) => row.won],
  ["N", "nuls", (row) => row.drawn],
  ["P", "perdus", (row) => row.lost],
  ["E+", "essais marqués", (row) => row.tf],
  ["E−", "essais encaissés", (row) => row.ta],
  ["Diff", "différence d’essais", (row) => formatSigned(row.diff)],
];
const POINTS = ["Pts", "points", (row) => row.pts];
const AVERAGE = ["Moy.", "points par match", (row) => (row.played > 0 ? formatAverage(row.avg) : DASH)];

// La valeur qui classe les équipes (key) est affichée en grand, à droite.
const SCOPES = {
  firsts: { columns: COLUMNS, key: POINTS },
  all: { columns: [...COLUMNS, POINTS], key: AVERAGE },
};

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
  return tables.map(renderTable).join("") + renderRules(rules);
}

function renderTable({ scope, title, rows, ranks, progress }) {
  const { columns, key } = SCOPES[scope];
  const heading = ([short, long]) => `<th scope="col"><abbr title="${long}">${short}</abbr></th>`;
  // Deux lignes par équipe : son nom, puis ses chiffres. Tout tient ainsi sur un petit écran.
  const team = (row, index) => `
    <tbody>
      <tr>
        <td class="rank" rowspan="2">${ranks[index] ?? DASH}</td>
        <th scope="rowgroup" colspan="${columns.length}">${teamBar(row.team)}</th>
        <td class="key" rowspan="2">${esc(key[2](row))}</td>
      </tr>
      <tr class="figures">${columns.map(([, , value]) => `<td>${esc(value(row))}</td>`).join("")}</tr>
    </tbody>`;
  return `
    <div class="standing">
      ${title ? `<h2 id="title-${scope}">${title}</h2>` : ""}
      <p class="hint">${progress}</p>
      <table data-scope="${scope}" ${title ? `aria-labelledby="title-${scope}"` : `aria-label="Classement"`}>
        <thead>
          <tr>
            <th scope="col"><span class="visually-hidden">Rang</span></th>
            ${columns.map(heading).join("")}
            ${heading(key)}
          </tr>
        </thead>
        ${rows.map(team).join("")}
      </table>
    </div>`;
}

function renderRules({ single, excluded, teams }) {
  const columns = [...COLUMNS, POINTS, ...(single ? [] : [AVERAGE])];
  const legend = columns.map(([short, long]) => `<span class="nowrap"><b>${short}</b> ${long}</span>`).join(", ");
  return `
    <div class="rules">
      <p>${legend}.</p>
      <p>Victoire 3 points, nul 1, défaite 0. Un match additionne ses deux mi-temps et compte dès qu’elles sont validées.
        En cas d’égalité : différence d’essais, puis essais marqués, puis essais encaissés${single ? "" : " (par match dans le classement à la moyenne)"}.</p>
      ${excluded.length > 0 ? renderExcluded({ single, excluded, teams }) : ""}
    </div>`;
}

function renderExcluded({ single, excluded, teams }) {
  const items = excluded.map((fixture) => {
    const names = teamsOf(fixture, teams).map((team) => esc(team.name));
    return `<li>${names.join(" – ")}${fixture.mode === "full" ? "" : ` <span class="nowrap">(une seule mi-temps)</span>`}</li>`;
  });
  return `
    <p>${excludedTitle(single)}</p>
    <ul>${items.join("")}</ul>`;
}
