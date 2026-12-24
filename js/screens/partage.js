// Écran : partage du plateau par lien ou QR code.

import { app, refresh } from "../app.js";
import { isLocalLeftover, isLocalMode } from "../store.js";
import { escapeHtml as esc, plateauName } from "../ui-helpers.js";
import { createCopy, leftoverNotice, plateauTitle, shareContent } from "./common.js";

const QR_LIBRARY = "js/vendor/qrcode-generator.js";
const QR_TIMEOUT = 8_000;

const dialog = document.querySelector("#dialog");

let qrStatus = "loading"; // loading | ready | failed
const link = createCopy("partage");

// Un plateau que le serveur ne connaît pas serait introuvable sur un autre téléphone.
const isShareable = (plateau) => !isLocalMode() && !isLocalLeftover(plateau);

const shareUrl = () => `${location.origin}${location.pathname}#/p/${app.route.id}/matchs`;

// Charge le générateur de QR code, un script classique qui crée la fonction globale « qrcode ».
// Appelée à chaque ouverture de l'écran : un échec est donc retenté.
export function loadQrLibrary() {
  if (!isShareable(app.plateau)) return;
  if (qrStatus === "ready" || document.querySelector("#qr-library")) return;
  qrStatus = "loading";
  const script = document.createElement("script");
  const settle = (status) => {
    clearTimeout(timer);
    qrStatus = status;
    if (status === "failed") script.remove();
    if (app.route.screen === "partage") refresh();
  };
  const timer = setTimeout(() => settle("failed"), QR_TIMEOUT);
  Object.assign(script, { src: QR_LIBRARY, id: "qr-library" });
  script.onload = () => settle("ready");
  script.onerror = () => settle("failed");
  document.head.append(script);
}

function qrSvg() {
  const qr = window.qrcode(0, "M"); // 0 : la plus petite taille qui contient le lien
  qr.addData(shareUrl());
  qr.make();
  // Marge blanche de 4 modules, nécessaire à la lecture.
  return qr.createSvgTag({ cellSize: 1, margin: 4, scalable: true, title: "QR code du plateau" });
}

export function renderShare(plateau) {
  return `
    <section class="page share">
      <div class="page-head">
        <h1>Partage</h1>
        ${plateauTitle(plateau)}
      </div>
      ${isShareable(plateau) ? renderShareTools() : renderNotShared(plateau)}
    </section>`;
}

const renderNotShared = (plateau) =>
  leftoverNotice(plateau) ||
  `<p class="info">Ce plateau reste sur ce téléphone. Pour saisir à plusieurs, activez Firebase (voir le mode d’emploi).</p>`;

function renderShareTools() {
  return `
      ${renderQr()}
      <div class="share-link">
        <p class="share-url">${esc(shareUrl())}</p>
        <div class="share-buttons">
          <button type="button" class="button button-primary" id="copy" data-action="copyLink">${link.status() === "done" ? "Lien copié" : "Copier le lien"}</button>
          ${navigator.share ? `<button type="button" class="button button-quiet" id="share" data-action="shareLink">Partager</button>` : ""}
        </div>
        <p class="hint" role="status">${COPY_MESSAGES[link.status()]}</p>
      </div>
      <p>Toute personne qui a ce lien peut saisir les scores ; seul l’organisateur peut modifier la mise en place et corriger les scores validés par les autres.</p>`;
}

const COPY_MESSAGES = {
  "": "",
  done: "Collez-le dans un message aux autres éducateurs.",
  failed: "La copie n’a pas fonctionné : appuyez longuement sur le lien pour le copier.",
};

function renderQr() {
  if (qrStatus === "failed") {
    return `<p class="info">Le QR code n’a pas pu se charger. Envoyez le lien ci-dessous, ou revenez sur cet écran pour réessayer.</p>`;
  }
  if (qrStatus === "loading") return `<div class="share-qr"><div class="qr qr-loading"><p>Préparation du QR code…</p></div></div>`;
  return `
    <div class="share-qr">
      <div class="qr">${qrSvg()}</div>
      <button type="button" class="button button-quiet" id="enlarge" data-action="showQr">Afficher en plein écran</button>
    </div>`;
}

export const SHARE_ACTIONS = {
  copyLink: () => link.copy(shareUrl()),
  shareLink: () => shareContent({ title: plateauName(app.plateau), url: shareUrl() }),
  showQr: () => {
    dialog.innerHTML = `
      <div class="qr-full">
        <h2 id="dialog-title">Scannez pour saisir les scores</h2>
        <div class="qr">${qrSvg()}</div>
        <button type="button" class="button button-primary" data-action="closeDialog">Fermer</button>
      </div>`;
    dialog.classList.add("dialog-full");
    dialog.addEventListener("close", () => dialog.classList.remove("dialog-full"), { once: true });
    dialog.showModal();
  },
};
