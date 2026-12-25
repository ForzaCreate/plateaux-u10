// Éléments d'affichage communs à plusieurs écrans.

import { app, ignoreTaps, refresh, showToast } from "../app.js";
import { restingTeams } from "../fixtures.js";
import { HALF_MINUTES } from "../state.js";
import { isLocalLeftover } from "../store.js";
import { contrastColor, escapeHtml as esc, formatTime, halfState, plateauName } from "../ui-helpers.js";

// --- Équipes ---

// La couleur va dans un attribut style : esc n'y suffirait pas, isValidPlateau (state.js) n'admet que #rrggbb.
export const teamStyle = (color) => `--team:${esc(color)};--on-team:${contrastColor(color)}`;

// Un nom long est coupé, mais jamais le numéro qui distingue les deux équipes du club.
// Au-delà, le nom passe à la coupe la plus étroite de la police.
const LONG_NAME = 14;

export function teamName({ name, num }) {
  const suffix = name.endsWith(` ${num}`) ? ` ${num}` : "";
  const club = suffix ? name.slice(0, -suffix.length) : name;
  return `<span class="team-name" ${club.length > LONG_NAME ? "data-long" : ""}>${esc(club)}</span>${suffix && `<span>${suffix}</span>`}`;
}

// Le maillot : la marque d'une équipe partout dans l'appli. Son numéro est posé en CSS (data-num) : le nom,
// à côté, le dit déjà en toutes lettres.
export const JERSEY = {
  body: "M17.5 3 7 7.5 1 19l8.5 4.5L13 19v23h24V19l3.5 4.5L49 19 43 7.5 32.5 3Q25 9.5 17.5 3Z",
  collar: "M17.5 3Q25 9.5 32.5 3l2.6 1.1Q25 14 14.9 4.1Z",
};

export const shirt = ({ name, num }) => `
  <span class="shirt" ${name.endsWith(` ${num}`) ? `data-num="${esc(num)}"` : ""} aria-hidden="true"><svg viewBox="0 0 50 44"><path d="${JERSEY.body}" /></svg></span>`;

export const teamBar = (team, score = "") =>
  `<span class="team" style="${teamStyle(team.color)}">${shirt(team)}${teamName(team)}${score}</span>`;

export const teamsOf = (fixture, teams) => [fixture.a, fixture.b].map((id) => teams.find((team) => team.id === id));

// --- Programme ---

// Les séries et leurs rotations (une seule série, sans titre, en match sec), communes à l'aperçu et à la liste des matchs.
// À partir de deux terrains, chacun est nommé. renderMatch(rencontre, terrain, mi-temps) ; current : rotation à mettre en avant.
export function renderProgram(program, plan, renderMatch, current = null) {
  const series = program.map(
    ({ half, title, note, rotations }) => `
      <div class="series">
        ${title ? `<h3>${title} <small>${note}</small></h3>` : ""}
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
  const free = Array.from({ length: terrains - rotation.length }, (_, index) => `<div class="match match-free">Terrain ${rotation.length + index + 1} libre</div>`).join("");
  const matches = rotation.map((id, pitch) => renderMatch(fixtures.find((f) => f.id === id), pitch));
  return `
    <li class="rotation ${isCurrent ? "is-current" : ""}" ${isCurrent ? `aria-current="step"` : ""}>
      ${isCurrent ? `<h4>À jouer maintenant</h4>` : ""}
      <div class="pitches">${matches.join("")}${free}</div>
      ${resting.length > 0 ? `<p class="resting">Au repos : ${resting.join(", ")}</p>` : ""}
    </li>`;
}

// En match sec, une seule période est la règle : rien à signaler.
export const halfNote = ({ mode }, matchSec) => (mode === "full" || matchSec ? "" : `<span class="match-half">une seule mi-temps</span>`);

// --- Mi-temps ---

export function stateTag(half, matchSec) {
  const state = halfState(half);
  const names = { todo: "À jouer", live: "En cours", done: matchSec ? "Validé" : "Validée" };
  return `<span class="state" data-state="${state}">${names[state]}</span>`;
}

// Plateau créé avant l'activation de Firebase : dit pourquoi il ne se modifie plus.
export const leftoverNotice = (plateau) =>
  isLocalLeftover(plateau)
    ? `<p class="info">Ce plateau a été créé avant l’activation du partage. Il reste sur ce téléphone, en lecture seule. Pour saisir à plusieurs, créez un nouveau plateau.</p>`
    : "";

export const matchesUrl = () => `#/p/${esc(app.route.id)}/matchs`;

// « Plateau du 24/12/2026 – Noisy-le-Grand, Neuilly » : la date et les clubs, pour les présenter séparément.
export function splitTitle(label) {
  const [day, ...clubs] = label.split(" – ");
  return { day, clubs: clubs.join(" – ") };
}

// Le nom d'un club passe entier à la ligne : « Noisy-le-Grand » ne se coupe pas sur ses traits d'union.
export const clubNames = (clubs) =>
  clubs
    .split(/(?<=,) /)
    .map((name) => `<span class="club-name">${esc(name)}</span>`)
    .join(" ");

// Une ligne d'agenda : le jour et le mois en grand, l'année dessous, puis les clubs.
export function plateauLine(label) {
  const { day, clubs } = splitTitle(label);
  const [, prefix, date, year] = day.match(/^(.*?)([\d/]+)\/(\d+)$/);
  return `
          <strong class="plateau-date"><span class="visually-hidden">${esc(prefix)}</span><b>${date}</b><wbr /><span class="year"><i>/</i>${year}</span></strong><span class="visually-hidden"> – </span>
          <strong class="plateau-clubs">${clubNames(clubs)}</strong>`;
}

// Le plateau nommé dans une confirmation. L'heure distingue deux plateaux du même jour entre les mêmes clubs.
export const nameLine = ({ label, createdAt }) => `<p><strong>${esc(label)}</strong>, créé à\u00a0${formatTime(createdAt)}.</p>`;

export const plateauTitle = (plateau) => `<p class="plateau-name">${titleText(plateau)}</p>`;

export function titleText(plateau) {
  const { day, clubs } = splitTitle(plateauName(plateau));
  return `${esc(day)} – ${clubNames(clubs)}`;
}

// Le terrain vu de dessus, à l'échelle : 100 m entre les lignes d'essai (x = 8 à 108), en-buts de 8 m, lignes
// tiretées des 5 et des 10 m, pleines des 22 et médiane. Le ballon avance de l'une à l'autre avec les
// validations ; tout est validé quand il est dans l'en-but. Le texte voisin dit la même chose.
export function pitchLine(done, total) {
  const ball = done === total ? 112 : 8 + (100 * done) / total;
  const line = (x, dashed) => `<line x1="${x}" x2="${x}" y1="0" y2="20" ${dashed ? `class="dashed"` : ""} />`;
  return `
    <div class="pitch-line" aria-hidden="true">
      <svg viewBox="0 0 116 20" preserveAspectRatio="none">
        <rect class="gained" width="${ball}" height="20" />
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

// --- Durée d'une mi-temps ---

// Choisie par l'organisateur et partagée avec le plateau (config.halfMinutes). La dernière choisie est
// proposée pour son prochain plateau.
const LAST_MINUTES = "derniere-duree";

// Durées que les règles Firebase, pas encore mises à jour, ont refusées (voir writeConfig, store.js) :
// l'organisateur garde son estimation jusqu'à la fermeture de la page.
const unshared = new Map(); // id du plateau -> minutes

export const isUnshared = ({ id }) => unshared.has(id);

// null : pas d'estimation.
export const halfMinutesOf = ({ id, config }) => unshared.get(id) ?? config.halfMinutes ?? null;

// Après un enregistrement. isShared : ce que renvoient createPlateau et saveConfig.
export function noteMinutes(id, minutes, isShared) {
  if (isShared) {
    unshared.delete(id);
    return;
  }
  unshared.set(id, minutes);
  showToast(
    "duree",
    "Plateau enregistré, mais la durée n’a pas pu être partagée : les règles Firebase sont à mettre à jour (voir README). En attendant, l’estimation reste visible sur ce téléphone.",
    { kind: "info" },
  );
}

export function lastMinutes() {
  try {
    const minutes = Number(localStorage.getItem(LAST_MINUTES));
    return Number.isInteger(minutes) && minutes >= HALF_MINUTES.min && minutes <= HALF_MINUTES.max ? minutes : null;
  } catch {
    return null;
  }
}

export function rememberMinutes(minutes) {
  try {
    localStorage.setItem(LAST_MINUTES, minutes ?? "");
  } catch (error) {
    console.warn("Dernière durée non retenue.", error);
  }
}

// Une période : la mi-temps, ou le match entier en match sec.
export const periodName = (matchSec) => (matchSec ? "d’un match" : "d’une mi-temps");

export function minutesField(id, minutes, matchSec) {
  const values = Array.from({ length: HALF_MINUTES.max - HALF_MINUTES.min + 1 }, (_, index) => HALF_MINUTES.min + index);
  return `
    <label class="field">
      <span>Durée ${periodName(matchSec)} <small>(facultatif)</small></span>
      <select id="${id}">
        <option value="">Pas d’estimation</option>
        ${values.map((value) => `<option value="${value}" ${value === minutes ? "selected" : ""}>${value} minutes</option>`).join("")}
      </select>
    </label>`;
}

export const fieldMinutes = ({ value }) => (value ? Number(value) : null);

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
export async function confirmDialog({ title, body, confirm, danger = false }) {
  const choices = [
    { value: "confirm", label: confirm, style: danger ? "button-danger" : "button-primary" },
    { value: "cancel", label: "Annuler", style: "button-quiet" },
  ];
  return (await choiceDialog({ title, body, choices })) === "confirm";
}

// Résolue à la valeur du bouton choisi, ou à "" si la question est refermée sans réponse. Le dernier choix,
// qui a le focus, est celui qui ne change rien. quietAfter : dès la réponse, ignorer un instant les touches de
// l'écran ; une touche doublée atteindrait le bouton qui se trouvait sous la question.
export async function choiceDialog({ title, body, choices, quietAfter = false }) {
  if (dialog.open) {
    await new Promise((resolve) => {
      dialog.addEventListener("close", resolve, { once: true });
      dialog.close();
    });
  }
  dialog.innerHTML = `
    <form method="dialog">
      <h2 id="dialog-title">${title}</h2>
      ${body}
      ${choices
        .map(({ value, label, style }, index) => `<button class="button ${style}" value="${value}" ${index === choices.length - 1 ? "autofocus" : ""}>${label}</button>`)
        .join("")}
    </form>`;
  dialog.returnValue = "";
  dialog.showModal();
  const openedAt = performance.now();
  // timeStamp : l'heure de la touche elle-même, même si la page tarde à la traiter.
  dialog.firstElementChild.addEventListener("click", (event) => {
    if (event.timeStamp - openedAt < READ_DELAY) event.preventDefault();
  });
  if (quietAfter) dialog.firstElementChild.addEventListener("submit", () => ignoreTaps(600, "screen"));
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
  });
}
