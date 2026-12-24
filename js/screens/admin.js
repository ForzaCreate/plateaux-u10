// Écran : administration. Un téléphone qui connaît le mot de passe voit tous les plateaux du projet et peut
// les supprimer. Le mot de passe ne quitte le champ que pour le serveur (voir adminLogin, store.js).

import { app, ignoreTaps, refresh, showToast } from "../app.js";
import { AdminRefused, StoreError, adminDeletePlateau, adminListPlateaux, adminLogin, adminLogout, isAdmin, isLocalMode, userMessage } from "../store.js";
import { escapeHtml as esc, formatDay, formatTime, olderThan, progressText } from "../ui-helpers.js";
import { confirmDialog, nameLine, plateauLine } from "./common.js";

const OLD_DAYS = 30;
const CODE_MAX = 64; // comme dans database.rules.json
const TOAST = "administration";

const RETRY = "Réessayez dans un instant.";
const NOT_LOADED = `Les plateaux n’ont pas pu être chargés. ${RETRY}`;
const WRONG_CODE =
  "Accès refusé. Soit ce n’est pas le bon mot de passe (majuscules et minuscules comptent), soit aucun mot de passe n’a encore été créé dans Firebase (voir README, «\u00a0Mode administrateur\u00a0»).";

const tooLong = (length) => `Ce mot de passe est trop long : ${CODE_MAX} caractères au plus, le vôtre en a ${length}.`;

// step : checking, blocked (message), login (message) ou list (items).
let view = { step: "checking" };
let visit = 0; // une réponse arrivée après une nouvelle ouverture de l'écran est ignorée
let busy = ""; // ce qui est en cours, à afficher ; rien d'autre ne se lance pendant ce temps

function setView(next) {
  view = next;
  redraw();
}

function setBusy(text) {
  busy = text;
  redraw();
}

function redraw() {
  if (app.route.screen === "admin") refresh();
}

const inform = (message) => showToast(TOAST, message, { kind: "info" });
const warn = (message) => showToast(TOAST, message);

// Le bouton touché a disparu ou désigne maintenant une autre ligne.
function focusScreen() {
  if (app.route.screen === "admin") document.querySelector("#screen").focus({ preventScroll: true });
}

// --- Affichage ---

export function renderAdmin() {
  if (isLocalMode()) {
    return `
    <section class="page notice">
      <h1>Administration</h1>
      <p>Il n’y a rien à administrer : le partage n’est pas activé, chaque plateau reste sur le téléphone qui l’a créé. Les vôtres se suppriment depuis l’accueil.</p>
      <a class="button button-primary" href="#/">Retour à l’accueil</a>
    </section>`;
  }
  return { checking: renderChecking, blocked: renderBlocked, login: renderLogin, list: renderList }[view.step](view);
}

const renderChecking = () => `<p class="page notice" id="admin-checking" role="status">Chargement…</p>`;

const renderBlocked = ({ message }) => `
    <section class="page notice" id="admin-blocked">
      <h1>Administration</h1>
      <p role="alert">${esc(message)}</p>
      <button type="button" class="button button-primary" data-action="retryAdmin">Réessayer</button>
      <a class="button button-quiet" href="#/">Retour à l’accueil</a>
    </section>`;

// autocomplete="off" : un mot de passe commun, pas celui d'un compte à retenir.
const renderLogin = ({ message = "" }) => `
    <section class="page admin" id="admin-login">
      <div class="page-head">
        <h1>Administration</h1>
        <p class="hint">Réservée au responsable de l’appli.</p>
      </div>
      <form id="admin-form" novalidate>
        <label class="field">
          <span>Mot de passe</span>
          <input type="password" id="admin-code" required autocomplete="off" autocapitalize="none"
            spellcheck="false" enterkeyhint="go" aria-describedby="admin-error" ${message ? `aria-invalid="true"` : ""} />
        </label>
        <p class="error" id="admin-error" role="alert">${esc(message)}</p>
        <button class="button button-primary" ${busy ? "disabled" : ""}>${busy ? esc(busy) : "Entrer"}</button>
      </form>
    </section>`;

function renderList({ items }) {
  const old = olderThan(items, OLD_DAYS, Date.now());
  const count = items.length === 0 ? "Aucun plateau enregistré" : `${plateaux(items.length)} ${items.length > 1 ? "enregistrés" : "enregistré"}`;
  return `
    <section class="page admin" id="admin-list">
      <div class="page-head admin-head">
        <div>
          <h1>Administration</h1>
          <p class="hint" role="status">${busy ? esc(busy) : count}</p>
        </div>
        <button type="button" class="text-button" data-action="refreshAdmin" ${busy ? "disabled" : ""}>Actualiser</button>
      </div>
      ${
        old.length > 0
          ? `<button type="button" class="button button-quiet delete-old" id="delete-old" data-action="deleteOldPlateaux" ${busy ? "disabled" : ""}>Supprimer les plateaux créés il y a plus de ${OLD_DAYS}\u00a0jours</button>`
          : `<p class="hint" id="nothing-old">Aucun plateau créé il y a plus de ${OLD_DAYS}\u00a0jours.</p>`
      }
      ${items.length > 0 ? `<ul class="plateau-list">${items.map(renderItem).join("")}</ul>` : ""}
      <button type="button" class="button button-quiet" id="leave-admin" data-action="leaveAdmin" ${busy ? "disabled" : ""}>Quitter le mode administrateur</button>
    </section>`;
}

const plateaux = (count) => `${count} ${count > 1 ? "plateaux" : "plateau"}`;

// Un plateau illisible a peut-être encore sa date de création.
const UNREADABLE = "Plateau illisible";
const labelOf = ({ name, createdAt }) => name ?? (createdAt === null ? UNREADABLE : `Plateau du ${formatDay(createdAt)} – ${UNREADABLE}`);

function renderItem(item) {
  const { id, name, createdAt, doneHalves, totalHalves, matchSec, isOwn } = item;
  const line = createdAt === null ? `<span class="plateau-date" aria-hidden="true"><b>–</b></span><strong class="plateau-clubs">${UNREADABLE}</strong>` : plateauLine(labelOf(item));
  const details = [
    createdAt === null ? "Date de création inconnue" : `Créé à ${formatTime(createdAt)}`,
    ...(name === null ? [] : [progressText({ done: doneHalves, total: totalHalves }, matchSec).replace(/ (?=\d+$)/, "\u00a0")]),
  ];
  const content = `${line}
          <span class="plateau-meta">${details.join("<br />")}${isOwn ? `<b class="plateau-own">Créé sur ce téléphone</b>` : ""}</span>`;
  return `
      <li>
        ${name === null ? `<div class="plateau-link">${content}</div>` : `<a class="plateau-link" href="#/p/${esc(id)}/matchs">${content}</a>`}
        <button type="button" class="plateau-remove" data-action="adminDelete" data-id="${esc(id)}" ${busy ? "disabled" : ""}>Supprimer<span class="visually-hidden"> : ${esc(labelOf(item))}</span></button>
      </li>`;
}

// --- Ouverture et mot de passe ---

const loadView = async () => ((await isAdmin()) ? { step: "list", items: await adminListPlateaux() } : { step: "login" });

export async function openAdmin() {
  if (isLocalMode()) return;
  visit += 1;
  const current = visit;
  setView({ step: "checking" });
  let next;
  try {
    next = await loadView();
  } catch (error) {
    next = viewAfter(error, { step: "blocked", message: userMessage(error, NOT_LOADED) });
  }
  if (current === visit) setView(next);
}

// L'accès retiré entre-temps ramène au mot de passe ; une autre erreur, à la vue fallback.
function viewAfter(error, fallback) {
  if (error instanceof AdminRefused) return { step: "login", message: error.message };
  console.warn("Administration indisponible.", error);
  return fallback;
}

export async function submitAdminLogin(form) {
  if (busy) return;
  const input = form.querySelector("#admin-code");
  const code = input.value;
  if (!code || code.length > CODE_MAX) {
    setView({ step: "login", message: code ? tooLong(code.length) : "Entrez le mot de passe." });
    input.focus();
    return;
  }
  setBusy("Vérification…");
  let message = WRONG_CODE;
  try {
    if (await adminLogin(code)) message = "";
  } catch (error) {
    console.warn("Vérification impossible.", error);
    message = userMessage(error, `La vérification n’a pas abouti. ${RETRY}`);
  }
  busy = "";
  input.value = "";
  if (message) {
    setView({ step: "login", message });
    input.focus();
    return;
  }
  ignoreTaps(400, "screen");
  await openAdmin();
}

async function leaveAdmin() {
  if (busy) return;
  setBusy("Un instant…");
  try {
    await adminLogout();
    view = { step: "checking" };
    inform("Ce téléphone n’est plus administrateur.");
    if (app.route.screen === "admin") location.hash = "#/";
  } catch (error) {
    console.warn("Sortie du mode administrateur impossible.", error);
    warn(`Ce téléphone est toujours administrateur. ${userMessage(error, RETRY)}`);
  }
  setBusy("");
}

async function refreshList() {
  if (busy) return;
  setBusy("Chargement…");
  try {
    view = await loadView();
  } catch (error) {
    view = viewAfter(error, view);
    if (view.step === "list") warn(userMessage(error, NOT_LOADED));
  }
  setBusy("");
}

// --- Suppression ---

const FOR_EVERYONE = "pour tout le monde. Vous ne pourrez pas revenir en arrière.";

async function confirmDelete({ id }) {
  const item = view.items?.find((other) => other.id === id);
  if (busy || !item) return;
  const label = labelOf(item);
  const confirmed = await confirmDialog({
    title: "Supprimer ce plateau ?",
    body: `
      ${item.createdAt === null ? `<p><strong>${esc(label)}</strong>, date de création inconnue.</p>` : nameLine({ label, createdAt: item.createdAt })}
      <p>Tous ses scores seront effacés, ${FOR_EVERYONE}</p>`,
    confirm: "Supprimer le plateau",
    danger: true,
  });
  if (confirmed) await deleteAll([item]);
}

// « , dont 2 créés sur ce téléphone et 1 illisible » ; pour un seul plateau, « , sur ce téléphone, illisible ».
function detailsOf(items) {
  const own = items.filter(({ isOwn }) => isOwn).length;
  const unreadable = items.filter(({ name }) => name === null).length;
  if (items.length === 1) return `${own ? ", sur ce téléphone" : ""}${unreadable ? ", illisible" : ""}`;
  const parts = [
    ...(own > 0 ? [`${own} ${own > 1 ? "créés" : "créé"} sur ce téléphone`] : []),
    ...(unreadable > 0 ? [`${unreadable} ${unreadable > 1 ? "illisibles" : "illisible"}`] : []),
  ];
  return parts.length > 0 ? `, dont ${parts.join(" et ")}` : "";
}

async function confirmDeleteOld() {
  if (busy || view.step !== "list") return;
  const old = olderThan(view.items, OLD_DAYS, Date.now());
  if (old.length === 0) return;
  const [newest, oldest] = [old[0], old.at(-1)].map(({ createdAt }) => formatDay(createdAt)); // la liste est triée
  const single = old.length === 1;
  const confirmed = await confirmDialog({
    title: `Supprimer ${plateaux(old.length)} ?`,
    body: `
      <p>${
        single
          ? `Un seul plateau a été créé il y a plus de ${OLD_DAYS}\u00a0jours, le <strong>${oldest}</strong>${detailsOf(old)}.`
          : `<strong>${plateaux(old.length)}</strong> ont été créés il y a plus de ${OLD_DAYS}\u00a0jours${detailsOf(old)}. Le plus ancien date du <strong>${oldest}</strong>, le plus récent du <strong>${newest}</strong>.`
      }</p>
      <p>Tous ${single ? "ses" : "leurs"} scores seront effacés, ${FOR_EVERYONE}</p>`,
    confirm: single ? "Supprimer le plateau" : `Supprimer les ${plateaux(old.length)}`,
    danger: true,
  });
  if (confirmed) await deleteAll(old);
}

// Un par un : un échec n'empêche pas les autres, sauf si la cause vaut pour tous (réseau, accès retiré).
async function deleteAll(items) {
  if (busy) return;
  ignoreTaps(400, "screen");
  inform("Suppression en cours…");
  const deleted = new Set();
  let failure = null;
  for (const [index, { id }] of items.entries()) {
    setBusy(items.length > 1 ? `Suppression : ${index + 1} sur ${items.length}…` : "Suppression…");
    try {
      await adminDeletePlateau(id);
      deleted.add(id);
    } catch (error) {
      console.warn("Suppression impossible.", error);
      failure = error;
      if (error instanceof StoreError) break;
    }
  }
  // Après un échec, la liste relue dit ce qui reste : la suppression a pu se faire et sa réponse se perdre.
  let next = view.step === "list" ? { ...view, items: view.items.filter(({ id }) => !deleted.has(id)) } : view;
  if (failure) {
    try {
      next = await loadView();
      if (next.step === "list") for (const { id } of items) if (!next.items.some((item) => item.id === id)) deleted.add(id);
    } catch (error) {
      next = viewAfter(error, next);
    }
  }
  busy = "";
  setView(next);
  focusScreen();
  report(deleted.size, items.length - deleted.size, failure);
}

function report(deleted, failed, error) {
  const done = deleted > 1 ? `${plateaux(deleted)} supprimés.` : "Plateau supprimé.";
  if (failed === 0) {
    inform(done);
    return;
  }
  const reason = userMessage(error, RETRY);
  if (deleted === 0) warn(`La suppression n’a pas abouti. ${reason}`);
  else warn(`${done} ${failed > 1 ? `${failed} n’ont` : "1 n’a"} pas pu l’être. ${reason}`);
}

export const ADMIN_ACTIONS = {
  retryAdmin: openAdmin,
  refreshAdmin: refreshList,
  leaveAdmin,
  adminDelete: confirmDelete,
  deleteOldPlateaux: confirmDeleteOld,
};
