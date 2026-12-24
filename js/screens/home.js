// Écran : accueil, et suppression d'un plateau (depuis la liste ou le menu du plateau).

import { app, ignoreTaps, show, showToast } from "../app.js";
import { deletePlateau, forgetPlateau, isDeleted, isLocalMode, myPlateaux, userMessage } from "../store.js";
import { escapeHtml as esc, formatTime } from "../ui-helpers.js";
import { clubNames, confirmDialog, splitTitle } from "./common.js";

export function renderHome() {
  const items = myPlateaux().map((item) => {
    const { id, label, createdAt, leftover } = item;
    const { day, clubs } = splitTitle(label);
    const [, prefix, date, year] = day.match(/^(.*?)([\d/]+)\/(\d+)$/);
    return `
      <li>
        <a class="plateau-link" href="#/p/${esc(id)}/matchs">
          <strong class="plateau-date"><span class="visually-hidden">${esc(prefix)}</span><b>${date}</b><wbr /><span class="year"><i>/</i>${year}</span></strong><span class="visually-hidden"> – </span>
          <strong class="plateau-clubs">${clubNames(clubs)}</strong>
          <span class="plateau-meta">Créé à ${formatTime(createdAt)}${leftover ? ", sur ce téléphone seulement" : ""}</span>
        </a>
        ${renderRemove(item)}
      </li>`;
  });
  return `
    <section class="hero" data-size="${items.length > 0 ? "short" : "tall"}">
      <div class="page">
        <h1>Plateau <span class="nowrap">EDR</span></h1>
        <p>Choisissez les équipes, l’appli prépare les rencontres.</p>
      </div>
      <a class="kickoff" href="#/nouveau"><span>Nouveau plateau</span></a>
    </section>
    <section class="page home">
      <h2>Mes plateaux</h2>
      ${
        items.length > 0
          ? `<ul class="plateau-list">${items.join("")}</ul>`
          : `<p class="hint empty">Vos plateaux apparaîtront ici, avec leurs scores et leurs classements.</p>`
      }
    </section>`;
}

// L'organisateur supprime le plateau pour tous ; les autres le retirent seulement de leur liste.
function renderRemove({ id, label, canDelete }) {
  const [action, text] = canDelete ? ["deletePlateau", "Supprimer ce plateau"] : ["forgetPlateau", "Retirer de ma liste"];
  return `
        <button type="button" class="plateau-remove" data-action="${action}" data-id="${esc(id)}">${text}<span class="visually-hidden"> : ${esc(label)}</span></button>`;
}

// --- Suppression ---

const TOAST = "suppression";
const inform = (message) => showToast(TOAST, message, { kind: "info" });

// L'heure distingue deux plateaux du même jour entre les mêmes clubs.
const nameOf = ({ label, createdAt }) => `<p><strong>${esc(label)}</strong>, créé à\u00a0${formatTime(createdAt)}.</p>`;

// La ligne touchée, ou null si le plateau a disparu entre-temps, par exemple dans un autre onglet.
function findItem(id) {
  const item = myPlateaux().find((other) => other.id === id);
  if (item) return item;
  leavePlateau(id);
  inform(isDeleted(id) ? "Ce plateau a déjà été supprimé." : "Ce plateau n’est plus dans votre liste.");
  return null;
}

async function confirmDelete({ id }) {
  if (app.removing) return;
  const item = findItem(id);
  if (!item) return;
  const onlyHere = isLocalMode() || item.leftover;
  const confirmed = await confirmDialog({
    title: "Supprimer ce plateau ?",
    body: `
      ${nameOf(item)}
      <p>${onlyHere ? "Il n’existe que sur ce téléphone : tous ses scores seront effacés." : "Tous ses scores seront effacés, pour tout le monde."} Vous ne pourrez pas revenir en arrière.</p>`,
    confirm: "Supprimer le plateau",
    danger: true,
  });
  if (!confirmed) return;
  ignoreTaps(400, "screen");
  app.removing = id;
  if (!onlyHere) inform("Suppression en cours…");
  try {
    await deletePlateau(id).catch((error) => {
      if (!isDeleted(id)) throw error; // sinon : supprimé, seule la réponse du serveur s'est perdue
    });
    leavePlateau(id);
    inform("Plateau supprimé.");
  } catch (error) {
    console.warn("Suppression impossible.", error);
    showToast(TOAST, `La suppression n’a pas abouti. ${userMessage(error, "Réessayez dans un instant.")}`);
  } finally {
    app.removing = null;
  }
}

async function confirmForget({ id }) {
  const item = findItem(id);
  if (!item) return;
  const confirmed = await confirmDialog({
    title: "Retirer de votre liste ?",
    body: `
      ${nameOf(item)}
      <p>Rien ne change pour les autres éducateurs. Pour le retrouver, rouvrez son lien.</p>`,
    confirm: "Retirer de ma liste",
  });
  if (!confirmed) return;
  ignoreTaps(400, "screen");
  try {
    forgetPlateau(id);
    leavePlateau(id);
    inform("Plateau retiré de votre liste.");
  } catch (error) {
    showToast(TOAST, userMessage(error, "Le plateau n’a pas pu être retiré. Réessayez dans un instant."));
  }
}

// « replace » : le bouton Retour ne ramène pas au plateau supprimé.
function leavePlateau(id) {
  if (app.route.id === id) location.replace("#/");
  else if (app.route.screen === "home") {
    show();
    document.querySelector("#screen").focus({ preventScroll: true }); // le bouton touché a disparu
  }
}

export const REMOVE_ACTIONS = { deletePlateau: confirmDelete, forgetPlateau: confirmForget };
