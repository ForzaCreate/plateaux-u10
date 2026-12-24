// Écran : accueil.

import { myPlateaux } from "../store.js";
import { escapeHtml as esc, formatTime } from "../ui-helpers.js";

export function renderHome() {
  const items = myPlateaux().map(
    ({ id, label, createdAt, leftover }) => `
      <li><a class="plateau-link" href="#/p/${esc(id)}/matchs">
        <strong>${esc(label)}</strong>
        <span>Créé à ${formatTime(createdAt)}${leftover ? ", sur ce téléphone seulement" : ""}</span>
      </a></li>`,
  );
  return `
    <section class="hero">
      <div class="page">
        <h1>Trois clubs, un plateau</h1>
        <p>Choisissez les équipes, l’appli prépare les rencontres.</p>
        <a class="button button-primary" href="#/nouveau">Nouveau plateau</a>
      </div>
    </section>
    <section class="page">
      <h2>Mes plateaux</h2>
      ${
        items.length > 0
          ? `<ul class="plateau-list">${items.join("")}</ul>`
          : `<p class="hint">Vos plateaux apparaîtront ici, avec leurs scores et leurs classements.</p>`
      }
    </section>`;
}
