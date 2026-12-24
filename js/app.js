// Navigation, en-tête, onglets et état partagé. Chaque écran a son module dans screens/.
//
// Chaque écran est une fonction render…(plateau) qui renvoie du HTML. Les contrôles
// portent « data-action » : le clic appelle la fonction du même nom dans ACTIONS.
//
// Les écrans importent ce module et réciproquement : ils ne doivent s'en servir que dans
// leurs fonctions, jamais au chargement.

import { isMatchSec } from "./standings.js";
import { SignInRefused, canDelete, initStore, isDeleted, isUnreadable, onConnection, onRejected, onReloadNeeded, watchPlateau } from "./store.js";
import { FIRST_NAME_MAX, cleanFirstName, deletedMessage, entryMatch, escapeHtml as esc, parseRoute, refusalMessage } from "./ui-helpers.js";
import { ADMIN_ACTIONS, openAdmin, renderAdmin, submitAdminLogin } from "./screens/admin.js";
import { renderStandings } from "./screens/classement.js";
import { REMOVE_ACTIONS, renderHome } from "./screens/home.js";
import { MATCHES_ACTIONS, renderMatches } from "./screens/matchs.js";
import { SHARE_ACTIONS, loadQrLibrary, renderShare } from "./screens/partage.js";
import { RESULTS_ACTIONS, renderResults } from "./screens/resultats.js";
import { SCORING_ACTIONS, hasUnsavedDraft, renderScoring, settleDraft } from "./screens/saisie.js";
import { SETUP_ACTIONS, draftFrom, newDraft, onMinutesInput, onNameInput, renderSetup, submitSetup } from "./screens/setup.js";

const FIRST_NAME = "prenom";

const screen = document.querySelector("#screen");
const dialog = document.querySelector("#dialog");
const menu = document.querySelector("#menu");
const tabs = document.querySelector("#tabs");
const toasts = document.querySelector("#toasts");

export const app = {
  uid: null,
  route: { screen: "home" },
  plateau: undefined, // undefined : en chargement ; null : introuvable ou illisible
  draft: null, // mise en place en cours de modification
  stopWatching: null,
  openedFromList: false, // la liste des matchs est juste avant cette page dans l'historique
  wasOpen: false, // le plateau de l'adresse a été affiché depuis son ouverture
  removing: null, // identifiant du plateau que l'utilisateur est en train de supprimer
};

// ============================================================
// Navigation
// ============================================================

const SCREENS = {
  home: renderHome,
  new: renderSetup,
  setup: renderSetup,
  matchs: renderMatches,
  saisie: renderScoring,
  classement: renderStandings,
  resultats: renderResults,
  partage: renderShare,
  admin: renderAdmin,
};

function render(route, plateau) {
  if (route.id && plateau === undefined) return `<p class="page notice">Chargement du plateau…</p>`;
  if (route.id && plateau === null) return renderMissing(route.id);
  return SCREENS[route.screen](plateau);
}

export function show() {
  screen.innerHTML = render(app.route, app.plateau);
  showChrome();
}

// Met l'écran à jour sans recréer les boutons : un score venu d'un autre téléphone
// ne doit ni avaler la touche en cours, ni déplacer la page.
export function refresh() {
  patch(screen, render(app.route, app.plateau));
  showChrome();
}

function patch(target, html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  syncChildren(target, template.content);
}

function syncChildren(target, source) {
  const current = [...target.childNodes];
  const wanted = [...source.childNodes];
  wanted.forEach((node, index) => {
    const old = current[index];
    if (!old) target.append(node);
    else if (old.nodeName !== node.nodeName || old.id !== node.id) old.replaceWith(node);
    else if (node.nodeType !== Node.ELEMENT_NODE) old.nodeValue = node.nodeValue;
    else {
      for (const { name } of [...old.attributes]) if (!node.hasAttribute(name)) old.removeAttribute(name);
      for (const { name, value } of node.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
      syncChildren(old, node);
    }
  });
  current.slice(wanted.length).forEach((node) => node.remove());
}

const isList = (route, id) => route.screen === "matchs" && route.id === id;

function onRoute() {
  const route = parseRoute(location.hash);
  if (dialog.open) dialog.close();
  app.draft = null;
  if (route.id !== app.route.id) {
    app.stopWatching?.();
    app.stopWatching = null;
    app.plateau = undefined;
    app.wasOpen = false;
  }
  // Chaque page de l'historique retient si la liste de ce plateau est juste avant elle. Sans état : nouvelle page.
  if (!history.state) history.replaceState({ fromList: isList(app.route, route.id) }, "");
  app.openedFromList = history.state.fromList;
  app.route = { ...route, url: location.hash };
  if (route.screen === "new") app.draft = newDraft();
  if (route.screen === "setup" && isOwner(app.plateau)) app.draft = draftFrom(app.plateau);
  show();
  window.scrollTo(0, 0);
  if (route.id && !app.stopWatching) app.stopWatching = watchPlateau(route.id, onPlateau);
  else onPlateauShown();
  if (route.screen === "admin") openAdmin();
}

// Le plateau vient d'apparaître à l'écran : après un changement d'écran ou un chargement.
function onPlateauShown() {
  askMissingName();
  if (app.plateau && app.route.screen === "partage") loadQrLibrary();
  const current = app.route.screen === "matchs" && screen.querySelector(".rotation.is-current");
  // Au début du plateau, la rotation en cours est déjà en haut.
  if (current && screen.querySelector("[data-state=done]")) current.scrollIntoView({ block: "center" });
}

// L'adresse a changé : bouton Retour du téléphone, lien, adresse tapée. Tant qu'une correction n'est ni validée
// ni annulée, l'écran reste affiché ; si l'on y reste, il retrouve son adresse.
async function onHashChange() {
  if (app.route.screen === "saisie" && location.hash === app.route.url) return; // adresse retrouvée
  if (hasUnsavedDraft() && !(await settleDraft())) {
    restoreUrl();
    return;
  }
  ignoreTaps(400, "screen");
  onRoute();
}

// Nouvelle page (adresse tapée) : on la quitte par où l'on est venu. Page déjà vue (bouton Retour) : la saisie
// reprend sa place juste après elle.
function restoreUrl() {
  const { id, url } = app.route;
  if (location.hash === url) return;
  if (history.state) history.pushState({ fromList: isList(parseRoute(location.hash), id) }, "", url);
  else history.back();
  app.openedFromList = history.state?.fromList ?? app.openedFromList;
}

// Les liens hors de l'écran de saisie (en-tête, menu, onglets) : la question est posée avant de partir.
async function leaveByLink(link) {
  if (await settleDraft()) location.hash = link.hash;
}

// Une touche doublée ne doit pas atteindre le bouton qui vient d'apparaître sous le doigt.
// scope : "screen" (tout, onglets compris) ou "actionbar" (les boutons du bas seulement, sauf si tout l'est déjà).
let quietTimer;
export function ignoreTaps(duration, scope) {
  clearTimeout(quietTimer);
  if (document.body.dataset.quiet !== "screen") document.body.dataset.quiet = scope;
  quietTimer = setTimeout(() => delete document.body.dataset.quiet, duration);
}

function filterTap(event) {
  const { quiet } = document.body.dataset;
  if (!quiet || (quiet === "actionbar" && !event.target.closest(".actionbar"))) return;
  event.preventDefault();
  event.stopPropagation();
}

function onPlateau(plateau) {
  if (!plateau) app.route.draft = null; // plus rien à corriger, ni à demander en partant
  if (!plateau && app.removing === app.route.id && isDeleted(app.removing)) return; // retour à l'accueil imminent
  const wasShown = Boolean(app.plateau);
  const editing = plateau && app.draft;
  app.plateau = plateau;
  if (plateau) app.wasOpen = true;
  // Un score saisi ailleurs ne doit pas effacer la mise en place en cours de modification.
  if (editing) return;
  app.draft = app.route.screen === "setup" && isOwner(plateau) ? draftFrom(plateau) : null;
  if (wasShown && plateau && app.route.screen !== "setup") {
    refresh();
    return;
  }
  if (!plateau && dialog.open) dialog.close(); // rien à confirmer ni à scanner sur un plateau disparu
  show();
  onPlateauShown();
}

export const isOwner = (plateau) => Boolean(plateau) && plateau.owner === app.uid;

function renderMissing(id) {
  if (isUnreadable(id)) return renderUnreadable();
  if (isDeleted(id)) return renderDeleted();
  return app.wasOpen ? renderForgotten() : renderNotFound();
}

function renderDeleted() {
  return `
    <section class="page notice deleted">
      <h1>Ce plateau a été supprimé</h1>
      <p>Ses scores et ses classements ne sont plus consultables.</p>
      <a class="button button-primary" href="#/">Retour à l’accueil</a>
    </section>`;
}

// Le plateau était affiché et n'est plus sur ce téléphone, sans avoir été supprimé : retiré de la liste
// dans un autre onglet. Recharger la page le redemande au serveur.
function renderForgotten() {
  return `
    <section class="page notice">
      <h1>Plateau retiré de ce téléphone</h1>
      <p>Il a été retiré de la liste de ce téléphone. Rien n’a changé pour les autres éducateurs.</p>
      <button type="button" class="button button-primary" data-action="reload">Rouvrir le plateau</button>
      <a class="button button-quiet" href="#/">Retour à l’accueil</a>
    </section>`;
}

// Sur un téléphone qui n'a jamais ouvert ce plateau, rien ne dit s'il a existé.
function renderNotFound() {
  return `
    <section class="page notice">
      <h1>Plateau introuvable</h1>
      <p>Le lien est incomplet, ou ce plateau a été supprimé. Vérifiez le lien, ou demandez-le à nouveau à l’éducateur qui a créé le plateau.</p>
      <a class="button button-primary" href="#/">Retour à l’accueil</a>
    </section>`;
}

// Contenu abîmé, ou fabriqué par quelqu'un d'autre : on n'en affiche rien (voir isValidPlateau).
function renderUnreadable() {
  return `
    <section class="page notice">
      <h1>Plateau illisible</h1>
      <p>Les données de ce plateau sont abîmées, l’appli ne peut pas l’afficher. Demandez à l’éducateur qui l’a créé d’en préparer un nouveau.</p>
      <a class="button button-primary" href="#/">Retour à l’accueil</a>
    </section>`;
}

// ============================================================
// Prénom, menu et onglets
// ============================================================

export const firstName = () => cleanFirstName(localStorage.getItem(FIRST_NAME) ?? "");

function askName() {
  const name = firstName();
  dialog.innerHTML = `
    <form method="dialog" id="name-form" novalidate>
      <h2 id="dialog-title">Votre prénom</h2>
      <p>Il s’affiche à côté des scores que vous saisissez.</p>
      <label class="field">
        <span>Prénom</span>
        <input type="text" id="first-name" value="${esc(name)}" maxlength="${FIRST_NAME_MAX}" required
          autocomplete="given-name" autocapitalize="words" enterkeyhint="done" aria-describedby="name-error" />
      </label>
      <p class="error" id="name-error" role="alert"></p>
      <button class="button button-primary">${name ? "Enregistrer" : "Continuer"}</button>
      ${name ? `<button type="button" class="button button-quiet" data-action="closeDialog">Annuler</button>` : ""}
    </form>`;
  dialog.showModal();
}

function askMissingName() {
  if (app.plateau && !firstName() && !dialog.open) askName();
}

function submitName() {
  const input = dialog.querySelector("#first-name");
  const name = cleanFirstName(input.value);
  if (!name) {
    input.setAttribute("aria-invalid", "true");
    dialog.querySelector("#name-error").textContent = "Entrez votre prénom pour continuer.";
    input.focus();
    return;
  }
  localStorage.setItem(FIRST_NAME, name);
  dialog.close();
  showChrome();
}

const TABS = [["matchs", "Matchs"], ["classement", "Classement"], ["resultats", "Résultats"], ["partage", "Partage"]];

// Menu de l'en-tête et onglets du bas.
function showChrome() {
  const { route, plateau } = app;
  // À l'accueil, le blason de l'en-tête passe entre les poteaux (section 4 de style.css).
  const hero = screen.querySelector(".hero");
  if (hero) document.body.dataset.hero = hero.dataset.size;
  else delete document.body.dataset.hero;
  tabs.hidden = !plateau || !TABS.some(([name]) => name === route.screen);
  tabs.innerHTML = tabs.hidden
    ? ""
    : TABS.map(
        ([name, label]) =>
          `<a href="#/p/${esc(route.id)}/${name}" ${name === route.screen ? `aria-current="page"` : ""}>${label}</a>`,
      ).join("");
  menu.hidden = !plateau;
  if (menu.hidden) return;
  // Un score reçu ne doit pas refermer le menu ouvert.
  const isOpen = menu.querySelector("details")?.open;
  patch(
    menu,
    `<details class="menu" ${isOpen ? "open" : ""}>
      <summary><span class="visually-hidden">Menu, </span><span class="menu-name">${esc(firstName() || "Menu")}</span></summary>
      <div class="menu-items">
        <button type="button" data-action="changeName">Changer de prénom</button>
        ${isOwner(plateau) ? `<a href="#/p/${esc(route.id)}/setup">Mise en place</a>` : ""}
        ${canDelete(plateau) ? `<button type="button" class="menu-danger" data-action="deletePlateau" data-id="${esc(plateau.id)}">Supprimer ce plateau</button>` : ""}
      </div>
    </details>`,
  );
}

const closeMenu = () => menu.querySelector("details")?.removeAttribute("open");

const CHROME_ACTIONS = {
  changeName: askName,
  closeDialog: () => dialog.close(),
  closeToast: (_, event) => removeToast(event.target.closest(".toast")),
  reload: () => location.reload(),
};

// ============================================================
// Messages, saisies refusées et connexion
// ============================================================

// Un seul message à la fois, le temps de le lire : les suivants attendent leur tour.
const TOAST_DELAY = 6_000;
let toastTimer;

export function showToast(key, message, { action = "closeToast", label = "Fermer", kind = "error" } = {}) {
  let toast = [...toasts.children].find((item) => item.dataset.key === key);
  if (!toast) {
    toast = document.createElement("div");
    toast.className = "toast";
    toast.dataset.key = key;
    toast.innerHTML = `<p></p><button type="button" data-action="${action}">${label}</button>`;
    toasts.append(toast);
  }
  toast.dataset.kind = kind;
  toast.firstElementChild.textContent = message;
  if (toast === toasts.firstElementChild) startToastTimer();
}

function startToastTimer(delay = TOAST_DELAY) {
  clearTimeout(toastTimer);
  const toast = toasts.firstElementChild;
  if (!toast) return;
  toastTimer = setTimeout(() => {
    // Encore utilisé, ou resté au-dessus de la partie visible de la page : on attend.
    const isUnread = toast.getBoundingClientRect().bottom <= 0;
    if (isUnread || toast.matches(":hover, :focus-within")) startToastTimer(1_000);
    else removeToast(toast);
  }, delay);
}

function removeToast(toast) {
  toast.remove();
  startToastTimer();
}

export function plateauById(id) {
  if (app.plateau?.id === id) return app.plateau;
  let known = null;
  watchPlateau(id, (plateau) => (known = plateau))(); // appelé tout de suite si le plateau est connu
  return known;
}

// Un seul message par mi-temps, même si plusieurs touches ont été refusées.
// deletedPlateau : nom du plateau supprimé avec toutes ses saisies en attente (null s'il n'est plus connu).
export function reportRefusal({ plateauId, deletedPlateau, fixtureId, clubs, keys, half, reason, doneBy }) {
  if (deletedPlateau !== undefined) {
    showToast(plateauId, deletedMessage(deletedPlateau));
    return;
  }
  const plateau = plateauById(plateauId);
  const match = entryMatch(plateau, { fixtureId, clubs, keys });
  const matchSec = Boolean(plateau) && isMatchSec(plateau.config.fixtures);
  showToast(`${plateauId}/${match}/${half}`, refusalMessage({ match, half, reason, doneBy, matchSec }));
}

// Une coupure sans déconnexion franche met du temps à se voir : une saisie qui attend
// depuis quelques secondes (clés « saisie: » de store.js) la révèle plus tôt.
const UNSENT_DELAY = 5_000;

function hasUnsentEntry() {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith("saisie:"))
    .some((key) => Date.now() - JSON.parse(localStorage.getItem(key))?.at > UNSENT_DELAY);
}

function watchConnection() {
  let online = true;
  const showConnection = () => {
    document.querySelector("#offline").hidden = online && !hasUnsentEntry();
  };
  onConnection((value) => {
    online = value;
    showConnection();
  });
  setInterval(showConnection, 2_000);
}

// ============================================================
// Démarrage
// ============================================================

const ACTIONS = { ...SETUP_ACTIONS, ...MATCHES_ACTIONS, ...SCORING_ACTIONS, ...SHARE_ACTIONS, ...RESULTS_ACTIONS, ...REMOVE_ACTIONS, ...ADMIN_ACTIONS, ...CHROME_ACTIONS };

screen.addEventListener("click", filterTap, true);
tabs.addEventListener("click", filterTap, true);

document.addEventListener("click", (event) => {
  if (!event.target.closest(".menu summary")) closeMenu();
  const control = event.target.closest("[data-action]");
  const link = event.target.closest(`a[href^="#"]`);
  if (link && !control && hasUnsavedDraft()) {
    event.preventDefault();
    leaveByLink(link);
  }
  if (!control) return;
  // Safari ne donne pas le focus au bouton touché.
  control.focus({ preventScroll: true });
  ACTIONS[control.dataset.action](control.dataset, event);
});

document.addEventListener("keydown", ({ key }) => {
  if (key === "Escape") closeMenu();
});

dialog.addEventListener("submit", (event) => {
  if (event.target.id !== "name-form") return;
  event.preventDefault();
  submitName();
});

// Le prénom est obligatoire : la demande ne se ferme pas sans réponse.
dialog.addEventListener("cancel", (event) => {
  if (dialog.querySelector("#name-form") && !firstName()) event.preventDefault();
});
dialog.addEventListener("close", askMissingName);

screen.addEventListener("input", ({ target }) => {
  if (target.id.startsWith("name-")) onNameInput(target);
  if (target.id === "half-minutes") onMinutesInput(target);
});

// « toggle » ne remonte pas : on l'écoute à la descente.
screen.addEventListener(
  "toggle",
  ({ target }) => {
    if (app.draft && target.matches(".adjust")) app.draft.adjusting = target.open;
  },
  true,
);

screen.addEventListener("submit", (event) => {
  event.preventDefault();
  if (event.target.id === "admin-form") submitAdminLogin(event.target);
  else submitSetup(event.target);
});

// Entrée dans un champ ferme le clavier au lieu de lancer le plateau.
screen.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || !event.target.matches("input[type=text]")) return;
  event.preventDefault();
  event.target.blur();
});

// Le logo remplace « RCN » dès que le fichier existe. S'il manque, on ne le redemande pas
// avant la prochaine ouverture de l'appli : le navigateur note chaque échec dans sa console.
const NO_LOGO = "sans-logo";

function loadLogo() {
  if (sessionStorage.getItem(NO_LOGO)) return;
  const logo = new Image();
  logo.alt = "";
  logo.onload = () => document.querySelector("#brand-mark").replaceChildren(logo);
  logo.onerror = () => sessionStorage.setItem(NO_LOGO, "1");
  logo.src = "assets/logo.png";
}

// L'appli s'ouvre sans réseau grâce à sw.js, qui explique aussi les mises à jour.
function registerServiceWorker() {
  const { serviceWorker } = navigator;
  if (!serviceWorker) return; // page ouverte sans https
  let hasVersion = Boolean(serviceWorker.controller); // faux à la toute première visite
  serviceWorker.addEventListener("controllerchange", () => {
    if (hasVersion) showToast("version", "Nouvelle version disponible, rechargez.", { action: "reload", label: "Recharger", kind: "info" });
    hasVersion = true;
  });
  serviceWorker
    .register("sw.js")
    .then((registration) => {
      // Une appli laissée ouverte plusieurs jours cherche aussi les mises à jour à son retour.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") registration.update().catch(() => {}); // sans réseau : la prochaine fois
      });
    })
    .catch((error) => console.warn("Ouverture sans réseau indisponible.", error));
}

// Faux si le navigateur bloque ou a épuisé son espace de stockage : l'appli ne peut alors rien garder.
function canStore() {
  try {
    for (const storage of [localStorage, sessionStorage]) {
      storage.setItem("essai", "1");
      storage.removeItem("essai");
    }
    return true;
  } catch {
    return false;
  }
}

function showStartError(title, advice) {
  screen.innerHTML = `
    <section class="page notice">
      <h1>${title}</h1>
      <p>${advice}</p>
      <a class="button button-primary" href="">Recharger la page</a>
    </section>`;
}

async function start() {
  onRejected(reportRefusal);
  onReloadNeeded(() =>
    showToast("reseau", "Réseau revenu, rechargez.", { action: "reload", label: "Recharger", kind: "info" }),
  );
  try {
    loadLogo();
    registerServiceWorker();
    app.uid = (await initStore()).uid;
  } catch (error) {
    console.error(error);
    if (error instanceof SignInRefused) showStartError("Connexion refusée", error.message);
    else if (canStore()) showStartError("Connexion impossible", "Vérifiez le réseau, puis rechargez la page.");
    else {
      showStartError(
        "Stockage bloqué",
        "Ce navigateur empêche l’appli d’enregistrer ses données. Quittez la navigation privée ou autorisez les cookies pour ce site, puis rechargez la page.",
      );
    }
    return;
  }
  watchConnection();
  window.addEventListener("hashchange", onHashChange);
  onRoute();
}

start();
