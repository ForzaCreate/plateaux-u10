// Éléments d'affichage communs à plusieurs écrans.

import { app, refresh } from "../app.js";
import { restingTeams } from "../fixtures.js";
import { isLocalLeftover } from "../store.js";
import { contrastColor, escapeHtml as esc, halfState, plateauName } from "../ui-helpers.js";

// --- Équipes ---

// La couleur va dans un attribut style : esc n'y suffirait pas, isValidPlateau (state.js) n'admet que #rrggbb.
export const teamStyle = (color) => `--team:${esc(color)};--on-team:${contrastColor(color)}`;

// Un nom long est coupé, mais jamais le numéro qui distingue les deux équipes du club.
export function teamBar({ name, num, color }, score = "") {
  const suffix = name.endsWith(` ${num}`) ? ` ${num}` : "";
  const club = suffix ? name.slice(0, -suffix.length) : name;
  return `<span class="team" style="${teamStyle(color)}"><span class="team-name">${esc(club)}</span>${suffix && `<span>${suffix}</span>`}${score}</span>`;
}

export const teamsOf = (fixture, teams) => [fixture.a, fixture.b].map((id) => teams.find((team) => team.id === id));

// --- Programme ---

// Les deux séries et leurs rotations, communes à l'aperçu et à la liste des matchs.
// renderMatch(rencontre, terrain, mi-temps) ; current : rotation à mettre en avant.
export function renderProgram(program, plan, renderMatch, current = null) {
  const series = program.map(
    ({ half, title, note, rotations }) => `
      <div class="series">
        <h3>${title} <small>${note}</small></h3>
        ${
          rotations.length === 0
            ? `<p class="hint">Aucune rencontre dans cette série.</p>`
            : `<ol class="rotations" data-terrains="${esc(plan.terrains)}">
                ${rotations
                  .map((rotation, index) => {
                    const isCurrent = current?.half === half && current.index === index;
                    return renderRotation(rotation, plan, (fixture, pitch) => renderMatch(fixture, pitch, half), isCurrent);
                  })
                  .join("")}
              </ol>`
        }
      </div>`,
  );
  return `<div class="series-list">${series.join("")}</div>`;
}

function renderRotation(rotation, { terrains, fixtures, teams }, renderMatch, isCurrent) {
  const resting = restingTeams(rotation, fixtures, teams).map((team) => esc(team.name).replace(/ (\d)$/, "\u00a0$1"));
  const free = terrains === 2 && rotation.length === 1 ? `<div class="match match-free">Terrain 2 libre</div>` : "";
  const matches = rotation.map((id, pitch) => renderMatch(fixtures.find((f) => f.id === id), pitch));
  return `
    <li class="rotation ${isCurrent ? "is-current" : ""}" ${isCurrent ? `aria-current="step"` : ""}>
      ${isCurrent ? `<h4>À jouer maintenant</h4>` : ""}
      <div class="pitches">${matches.join("")}${free}</div>
      ${resting.length > 0 ? `<p class="resting">Au repos : ${resting.join(", ")}</p>` : ""}
    </li>`;
}

export const halfNote = ({ mode }) => (mode === "full" ? "" : `<span class="match-half">une seule mi-temps</span>`);

// --- Mi-temps ---

const STATE_NAMES = { todo: "À jouer", live: "En cours", done: "Validée" };

export const stateTag = (half) => `<span class="state" data-state="${halfState(half)}">${STATE_NAMES[halfState(half)]}</span>`;

// Plateau créé avant l'activation de Firebase : dit pourquoi il ne se modifie plus.
export const leftoverNotice = (plateau) =>
  isLocalLeftover(plateau)
    ? `<p class="info">Ce plateau a été créé avant l’activation du partage. Il reste sur ce téléphone, en lecture seule. Pour saisir à plusieurs, créez un nouveau plateau.</p>`
    : "";

export const matchesUrl = () => `#/p/${esc(app.route.id)}/matchs`;

export const plateauTitle = (plateau) => `<p class="plateau-name">${esc(plateauName(plateau))}</p>`;

// Le terrain vu de dessus, à l'échelle : 100 m entre les lignes d'essai (x = 8 à 108), en-buts de 8 m, lignes
// tiretées des 5 et des 10 m, pleines des 22 et médiane. Le ballon avance de l'une à l'autre avec les
// validations ; tout est validé quand il est dans l'en-but. Le texte voisin dit la même chose.
export function pitchLine(done, total) {
  const ball = done === total ? 112 : 8 + (100 * done) / total;
  const line = (x, dashed) => `<line x1="${x}" x2="${x}" y1="0" y2="20" ${dashed ? `class="dashed"` : ""} />`;
  return `
    <div class="pitch-line" aria-hidden="true">
      <svg viewBox="0 0 116 20" preserveAspectRatio="none">
        <rect width="116" height="20" />
        ${[8, 30, 58, 86, 108].map((x) => line(x)).join("")}${[13, 48, 68, 103].map((x) => line(x, true)).join("")}
      </svg>
      <span class="ball" style="--ball:${((100 * ball) / 116).toFixed(1)}%"></span>
    </div>`;
}

// Petit rebond d'un élément qui vient de changer à la touche ; il ne retarde rien.
export function nudge(element) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  element?.animate([{ scale: 1.14 }, { scale: 1 }], { duration: 160, easing: "ease-out" });
}

// --- Copie dans le presse-papiers ---

const COPIED_DELAY = 3_000;

// Copie un texte et garde quelques secondes le résultat, à afficher par l'écran screenName.
// status() : "" | done | failed.
export function createCopy(screenName) {
  let status = "";
  let timer;
  const show = (value) => {
    clearTimeout(timer);
    status = value;
    if (value) timer = setTimeout(() => show(""), COPIED_DELAY);
    if (app.route.screen === screenName) refresh();
  };
  return {
    status: () => status,
    copy: async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        show("done");
      } catch (error) {
        console.warn("Copie impossible.", error);
        show("failed");
      }
    },
  };
}

export async function shareContent(content) {
  try {
    await navigator.share(content);
  } catch (error) {
    if (error.name !== "AbortError") console.warn("Partage impossible.", error); // AbortError : partage annulé
  }
}

// --- Confirmation ---

const dialog = document.querySelector("#dialog");

const READ_DELAY = 500; // la seconde touche d'un double appui ne doit pas répondre à la question

// Résolue à true si l'utilisateur confirme. danger : ce qui est confirmé ne se rattrape pas.
export function confirmDialog({ title, body, confirm, danger = false }) {
  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="dialog-title">${title}</h2>
      ${body}
      <button class="button ${danger ? "button-danger" : "button-primary"}" value="confirm">${confirm}</button>
      <button class="button button-quiet" value="cancel" autofocus>Annuler</button>
    </form>`;
  dialog.returnValue = "";
  dialog.showModal();
  const openedAt = performance.now();
  // timeStamp : l'heure de la touche elle-même, même si la page tarde à la traiter.
  dialog.firstElementChild.addEventListener("click", (event) => {
    if (event.timeStamp - openedAt < READ_DELAY) event.preventDefault();
  });
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
  });
}
