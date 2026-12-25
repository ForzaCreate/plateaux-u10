// Enregistrement et synchronisation des plateaux.
//
// Deux modes, même interface :
// - local (firebase-config.js vaut null) : tout reste dans localStorage ;
// - Firebase : localStorage garde un miroir de chaque plateau et une file des
//   saisies pas encore confirmées par le serveur. Toute saisie passe par la file :
//   elle s'affiche aussitôt (miroir + file) et n'en sort qu'une fois enregistrée.
//   Elle survit donc à une coupure comme à un rechargement.

import firebaseConfig from "./firebase-config.js";
import {
  applyConfig,
  applyPending,
  applyToHalf,
  clubMarks,
  explainRefusal,
  hasClubConflict,
  isDate,
  isOrphan,
  isValidOp,
  isValidPlateau,
  locateOp,
  normalizePlateau,
} from "./state.js";
import { isByLevel } from "./fixtures.js";
import { isMatchSec } from "./standings.js";
import { halfProgress, plateauName } from "./ui-helpers.js";

const SDK = "https://www.gstatic.com/firebasejs/10.14.1";
const MIRROR = "plateau:";
const PENDING = "saisie:";
const DELETED = "supprime:"; // plateau connu de ce téléphone, puis supprimé
const TIMEOUT = 10_000;
const LIST_TIMEOUT = 30_000; // tous les plateaux d'un coup, parfois sur un réseau faible
const KNOWN_TIMEOUT = 2_000; // appareil déjà connu : son miroir est prêt, inutile de le faire attendre
const RETRY_DELAY = 5_000;
const MAX_ATTEMPTS = 5;
const ATTEMPT_DELAY = 500;
const MAX_FAILURES = 3;

const INVALID = "Saisie incomplète : rechargez la page, puis recommencez.";
const UNSENDABLE = "L’envoi a échoué plusieurs fois.";
const REFUSED = "Le serveur a refusé cette saisie.";
const NOT_FOUND = "Plateau introuvable.";
const OWNER_ONLY = "Seul le créateur du plateau peut modifier la mise en place.";
const DELETE_OWNER_ONLY = "Seul l’organisateur peut supprimer ce plateau.";
const DAMAGED = "Les données de ce plateau sont abîmées : l’appli ne peut pas le supprimer.";
const OLD_RULES = (what) => `Firebase a refusé ce plateau ${what} : rien n’est enregistré. Ses règles sont sans doute à mettre à jour (voir README, «\u00a0Passage à 2 clubs et à 3 terrains\u00a0»).`;
const UNSENT = "Des saisies de ce plateau ne sont pas encore envoyées. Réessayez au retour du réseau.";
const READ_ONLY = "Ce plateau, créé avant l’activation du partage, ne se modifie plus.";
export const CLUBS_CHANGED = "Les clubs de ce plateau ont été changés ailleurs entre-temps. Rechargez la page, puis refaites vos changements.";
const SIGN_IN_REFUSED = "Firebase refuse la connexion anonyme : activez la méthode « Anonyme » dans Authentication, puis rechargez.";
// Réponses de Firebase quand la connexion anonyme, ou toute la partie Authentication, n'est pas activée.
const SIGN_IN_CODES = ["auth/admin-restricted-operation", "auth/operation-not-allowed", "auth/configuration-not-found"];
const OFFLINE = "Pas de connexion : réessayez dès que le réseau revient.";
const ADMIN_NOT_ENABLED = "Le mode administrateur n’est pas encore activé sur ce projet : les règles Firebase sont à mettre à jour (voir README, «\u00a0Mode administrateur\u00a0»).";
const ADMIN_REFUSED = "Ce téléphone n’a plus l’accès administrateur : le mot de passe a sans doute été changé.";

const watchers = new Map(); // id du plateau -> { callbacks: Set, detach }
const rejectionListeners = new Set();
const connectionListeners = new Set();
const reloadListeners = new Set();
const waiting = new Map(); // clé de saisie -> { resolve, reject }
const unsaved = new Map(); // id du plateau -> dernière valeur du serveur, quand localStorage est plein
const failures = new Map(); // clé de saisie -> nombre d'échecs qui ne viennent pas du réseau
const deleting = new Set(); // plateaux que ce téléphone est en train de supprimer

let uid = null;
let remote = null; // fonctions de firebase-database et « db », une fois connecté
let connected = false;
let caughtUp = false; // les plateaux suivis sont à jour depuis la dernière connexion
let sending = false;
let retryTimer = null;
let networkReturned = false; // le navigateur a retrouvé le réseau depuis le début du dernier essai
let retryNow = () => {};
let lastTime = 0;

// --- Erreurs ---

// Erreur dont le message, en français, est fait pour être montré à l'utilisateur.
export class StoreError extends Error {}

// Le projet Firebase est mal réglé : le réseau n'y est pour rien, réessayer ne sert à rien.
export class SignInRefused extends StoreError {}

// Ce téléphone n'est pas, ou n'est plus, administrateur.
export class AdminRefused extends StoreError {}

// Les autres erreurs (navigateur, SDK Firebase) sont en anglais : fallback les remplace.
export const userMessage = (error, fallback) => (error instanceof StoreError ? error.message : fallback);

// Refus des règles Firebase ; selon l'opération, le SDK le dit dans le code ou dans le message.
const isDenied = (error) => /permission.denied/i.test(`${error.code} ${error.message}`);

// --- Outils ---

const readJson = (key) => JSON.parse(localStorage.getItem(key));

// Une erreur dans l'affichage ne doit arrêter ni l'enregistrement, ni l'envoi des saisies.
function callAll(callbacks, getValue) {
  for (const cb of [...callbacks]) {
    try {
      cb(getValue());
    } catch (error) {
      console.error("Erreur pendant l'affichage.", error);
    }
  }
}

const writeJson = (key, value) => localStorage.setItem(key, JSON.stringify(value));
// Firebase refuse les champs « undefined ».
const plain = (value) => JSON.parse(JSON.stringify(value));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms = TIMEOUT) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new StoreError(OFFLINE)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Identifiant de 20 caractères, impossible à deviner (plateau, appareil, saisie).
export function randomId() {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789"; // 32 caractères
  return [...crypto.getRandomValues(new Uint8Array(20))].map((byte) => alphabet[byte % 32]).join("");
}

// Heure qui identifie la saisie (voir applyToHalf) : strictement croissante, avec une
// fraction de milliseconde au hasard pour distinguer deux téléphones au même prénom.
function nextTime() {
  lastTime = Math.max(Date.now(), Math.floor(lastTime) + 1) + Math.random();
  return lastTime;
}

function storedId(key) {
  const id = localStorage.getItem(key) ?? randomId();
  localStorage.setItem(key, id);
  return id;
}

// --- Miroir, file d'attente et affichage ---

// Dernière valeur connue, telle quelle ; {} si elle n'est même pas du JSON.
function rawMirror(id) {
  if (unsaved.has(id)) return unsaved.get(id);
  try {
    return readJson(MIRROR + id);
  } catch {
    return {};
  }
}

// Seule entrée des plateaux dans l'appli : un plateau illisible n'arrive jamais jusqu'aux écrans.
function readable(id, raw) {
  const plateau = normalizePlateau(raw);
  return isValidPlateau(plateau) && plateau.id === id ? plateau : null;
}

const readMirror = (id) => readable(id, rawMirror(id));

// Vrai si le plateau existe mais que son contenu n'est pas celui d'un plateau.
export const isUnreadable = (id) => Boolean(rawMirror(id)) && !readMirror(id);

const keysOf = (prefix) => Object.keys(localStorage).filter((key) => key.startsWith(prefix));

// File des saisies, de la plus ancienne à la plus récente. Une clé par saisie :
// deux onglets peuvent ajouter et retirer sans s'écraser.
const readQueue = () =>
  keysOf(PENDING).map(readJson).filter(isValidOp).sort((p, q) => p.at - q.at);

const pendingOps = (id) => readQueue().filter((op) => op.plateauId === id);

function currentPlateau(id) {
  const plateau = readMirror(id);
  return plateau && applyPending(plateau, pendingOps(id), uid);
}

function notify(id) {
  callAll(watchers.get(id)?.callbacks ?? [], () => currentPlateau(id));
}

// Vrai tant que Firebase n'est pas configuré : rien ne quitte ce téléphone.
export const isLocalMode = () => !firebaseConfig;

// Plateau créé sur ce téléphone avant l'activation de Firebase. Le serveur ne le connaît pas :
// il reste ici, en lecture seule.
export const isLocalLeftover = (plateau) =>
  Boolean(firebaseConfig && plateau) && plateau.owner === localStorage.getItem("uid-local");

function saveMirror(id, plateau) {
  if (!plateau) {
    if (!isLocalLeftover(readMirror(id))) onMissing(id); // sinon : absent du serveur, mais pas perdu
    return;
  }
  unsaved.delete(id);
  try {
    writeJson(MIRROR + id, plateau);
  } catch (error) {
    if (!firebaseConfig) throw error; // sans serveur, ce serait perdu : la saisie est annoncée comme refusée
    console.warn("Mémoire du téléphone pleine : plateau gardé jusqu'à la fermeture de la page.", error);
    unsaved.set(id, plateau);
  }
  notify(id);
}

// Le serveur n'a pas ce plateau. S'il est connu ici, c'est qu'il a été supprimé, par l'organisateur ou par
// un administrateur : rien ne dit lequel. Ses saisies en attente ne partiront plus ; une seule annonce pour toutes.
function onMissing(id) {
  const ops = pendingOps(id);
  if (rawMirror(id) || ops.length > 0) {
    const plateau = readMirror(id);
    removeDeleted(id);
    if (ops.length > 0 && !deleting.has(id)) {
      callAll(rejectionListeners, () => ({ plateauId: id, deletedPlateau: plateau && plateauName(plateau) }));
    }
  }
  notify(id);
}

// Efface de ce téléphone un plateau supprimé et ses saisies en attente, et retient qu'il l'a été.
function removeDeleted(id) {
  try {
    localStorage.setItem(DELETED + id, "1"); // avant le miroir : les autres onglets relisent dès son retrait
  } catch (error) {
    console.warn("Mémoire du téléphone pleine : ce plateau s'affichera comme introuvable.", error);
  }
  for (const op of pendingOps(id)) dequeue(op);
  removeMirror(id);
}

function removeMirror(id) {
  unsaved.delete(id);
  localStorage.removeItem(MIRROR + id);
}

// Vrai si ce téléphone a connu ce plateau et sait qu'il a été supprimé. Un téléphone qui ne l'a jamais
// ouvert ne peut pas distinguer un plateau supprimé d'un lien faux.
export const isDeleted = (id) => localStorage.getItem(DELETED + id) !== null;

// Un autre onglet de ce téléphone a écrit dans localStorage.
function onStorage({ key }) {
  if (key?.startsWith(MIRROR)) notify(key.slice(MIRROR.length));
  else if (key === null || key.startsWith(PENDING)) [...watchers.keys()].forEach(notify);
}

// --- Connexion ---

export async function initStore() {
  window.addEventListener("storage", onStorage);
  if (!firebaseConfig) {
    uid = storedId("uid-local");
    return { uid, online: false };
  }

  window.addEventListener("online", () => {
    networkReturned = true;
    retryNow();
  });
  removeInvalidOps();
  uid = localStorage.getItem("uid-firebase");
  const attempt = connect();
  try {
    await withTimeout(attempt, uid ? KNOWN_TIMEOUT : TIMEOUT);
  } catch (error) {
    // Sans réseau, un appareil déjà connu continue sur son miroir ;
    // la connexion se fait en arrière-plan.
    if (!uid && SIGN_IN_CODES.includes(error.code)) throw new SignInRefused(SIGN_IN_REFUSED, { cause: error });
    if (!uid) throw new StoreError("Connexion impossible : vérifiez le réseau puis rechargez la page.", { cause: error });
    keepConnecting(attempt);
  }
  return { uid, online: connected };
}

// Safari garde en mémoire l'échec d'un import() : tant que la page n'est pas rechargée, chaque nouvel
// essai échoue alors sans toucher au réseau. sw.js l'évite en servant le SDK depuis le téléphone ; s'il
// ne l'a pas, on le voit à l'échec d'un essai lancé après le retour du réseau, et on demande de recharger.
async function keepConnecting(attempt) {
  const afterReturn = networkReturned;
  networkReturned = false;
  try {
    await attempt;
  } catch (error) {
    console.warn("Connexion à Firebase impossible, nouvel essai.", error);
    if (afterReturn) callAll(reloadListeners, () => undefined);
    await new Promise((resolve) => {
      retryNow = resolve;
      setTimeout(resolve, networkReturned ? 0 : RETRY_DELAY);
    });
    keepConnecting(connect());
  }
}

// Prévient quand le réseau est revenu mais que seule la page rechargée pourra se connecter.
export function onReloadNeeded(cb) {
  reloadListeners.add(cb);
  return () => reloadListeners.delete(cb);
}

// Résolue quand le serveur répond pour la première fois.
async function connect() {
  const [{ initializeApp }, { getAuth, signInAnonymously }, database] = await Promise.all([
    import(`${SDK}/firebase-app.js`),
    import(`${SDK}/firebase-auth.js`),
    import(`${SDK}/firebase-database.js`),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  await auth.authStateReady();
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  uid = user.uid;
  localStorage.setItem("uid-firebase", uid);

  remote = { ...database, db: database.getDatabase(app) };
  for (const id of watchers.keys()) attach(id);
  await new Promise((resolve) => {
    remote.onValue(remote.ref(remote.db, ".info/connected"), (snapshot) => {
      connected = snapshot.val() === true;
      caughtUp = false;
      callAll(connectionListeners, () => connected);
      if (connected) {
        resolve();
        sendQueue();
      } else {
        settleAll(); // les saisies en cours sont à l'abri dans la file
      }
    });
  });
}

// Appelle cb(true ou false) tout de suite puis à chaque changement ; toujours vrai en mode local.
export function onConnection(cb) {
  connectionListeners.add(cb);
  cb(!firebaseConfig || connected);
  return () => connectionListeners.delete(cb);
}

const plateauRef = (id, path = "") => remote.ref(remote.db, `plateaux/${id}${path}`);

// Lit une seule fois. Si rien ne suit déjà cet endroit, la réponse vient du serveur.
async function readOnce(ref) {
  let detach;
  try {
    const snapshot = await new Promise((resolve, reject) => {
      detach = remote.onValue(ref, resolve, reject);
    });
    return snapshot.val();
  } finally {
    detach?.();
  }
}

// --- Lecture ---

export function watchPlateau(id, cb) {
  if (!watchers.has(id)) {
    watchers.set(id, { callbacks: new Set(), detach: null });
    if (remote) attach(id);
  }
  const { callbacks } = watchers.get(id);
  callbacks.add(cb);

  // Avec Firebase, un plateau absent du miroir existe peut-être : on attend le serveur.
  const known = currentPlateau(id);
  if (known || !firebaseConfig || isUnreadable(id) || isDeleted(id)) cb(known);

  return () => {
    callbacks.delete(cb);
    const watcher = watchers.get(id);
    if (watcher?.callbacks === callbacks && callbacks.size === 0) {
      watchers.delete(id);
      watcher.detach?.();
    }
  };
}

function attach(id) {
  watchers.get(id).detach = remote.onValue(
    plateauRef(id),
    (snapshot) => saveMirror(id, snapshot.val()),
    (error) => {
      console.error("Lecture du plateau refusée.", error);
      notify(id);
    },
  );
}

// Plateaux ouverts sur ce téléphone, du plus récent au plus ancien. Un plateau illisible est passé.
// canDelete : supprimable avec ses scores (voir deletePlateau) ; les autres se retirent de la liste.
export function myPlateaux() {
  return keysOf(MIRROR)
    .map((key) => readMirror(key.slice(MIRROR.length)))
    .filter(Boolean)
    .map((plateau) => ({
      id: plateau.id,
      label: plateauName(plateau),
      createdAt: plateau.createdAt,
      leftover: isLocalLeftover(plateau),
      canDelete: canDelete(plateau),
    }))
    .sort((p, q) => q.createdAt - p.createdAt);
}

// --- Mise en place (réseau nécessaire avec Firebase) ---

// Des règles Firebase publiées avant l'ajout de la durée d'une mi-temps refusent toute la mise en place qui
// la contient : on l'enregistre alors sans elle. Renvoie false si la durée n'a pas pu être partagée.
async function writeConfig(config, write) {
  try {
    await write(config);
    return true;
  } catch (error) {
    if (!isDenied(error)) throw error;
    const { halfMinutes, ...accepted } = config;
    if (!halfMinutes) throw explainDenial(config, error);
    await writeConfig(accepted, write);
    return false;
  }
}

// Des règles Firebase publiées avant leur ajout refusent deux clubs, trois terrains et les rencontres par niveau : rien
// à faire dans l'appli.
function explainDenial(config, error) {
  const news = [config.clubs.length < 3 && "à 2 clubs", config.terrains > 2 && "sur 3 terrains", isByLevel(config) && "par niveau"].filter(Boolean);
  if (news.length === 0) return error;
  const what = news.length > 1 ? `${news.slice(0, -1).join(", ")} et ${news.at(-1)}` : news[0];
  return new StoreError(OLD_RULES(what), { cause: error });
}

// Comme saveConfig, renvoie false si le plateau est enregistré sans sa durée (voir writeConfig).
export async function createPlateau(plateau) {
  let saved = plateau;
  let isDurationShared = true;
  if (firebaseConfig) {
    if (!connected) throw new StoreError(OFFLINE);
    isDurationShared = await withTimeout(
      writeConfig(plateau.config, (config) => {
        saved = { ...plateau, config };
        return remote.set(plateauRef(plateau.id), plain(saved));
      }),
    );
  }
  saveMirror(plateau.id, saved);
  return isDurationShared;
}

export async function saveConfig(id, newConfig) {
  if (!firebaseConfig) {
    const plateau = readMirror(id);
    if (!plateau) throw new StoreError(NOT_FOUND);
    if (plateau.owner !== uid) throw new StoreError(OWNER_ONLY);
    if (hasClubConflict(plateau, newConfig)) throw new StoreError(CLUBS_CHANGED);
    saveMirror(id, applyConfig(plateau, newConfig));
    return true;
  }
  if (isLocalLeftover(readMirror(id))) throw new StoreError(READ_ONLY);
  if (!connected) throw new StoreError(OFFLINE);
  return withTimeout(
    withLoadedPlateau(id, async (plateau) => {
      if (!plateau) throw new StoreError(NOT_FOUND);
      if (plateau.owner !== uid) throw new StoreError(OWNER_ONLY);
      return writeConfig(newConfig, async (config) => {
        // Sur tout le plateau : un score saisi au même moment n'est pas écrasé.
        let conflict = false;
        await remote.runTransaction(
          plateauRef(id),
          (raw) => {
            const current = normalizePlateau(raw);
            conflict = Boolean(current) && hasClubConflict(current, config);
            if (conflict) return undefined; // abandonne : une erreur levée ici serait perdue par le SDK
            return current && plain(applyConfig(current, config));
          },
          { applyLocally: false },
        );
        if (conflict) throw new StoreError(CLUBS_CHANGED);
      });
    }),
  );
}

// --- Suppression ---

export const canDelete = (plateau) => plateau.owner === uid || isLocalLeftover(plateau);

// Supprime le plateau et ses scores, pour tout le monde. Un plateau qui n'existe que sur ce téléphone
// (mode local, ou créé avant l'activation de Firebase) s'efface sans réseau.
export async function deletePlateau(id) {
  if (isUnreadable(id)) throw new StoreError(DAMAGED);
  const known = readMirror(id);
  if (known && !canDelete(known)) throw new StoreError(DELETE_OWNER_ONLY);
  if (!firebaseConfig || isLocalLeftover(known)) {
    removeDeleted(id);
    notify(id);
    return;
  }
  if (!connected) throw new StoreError(OFFLINE);
  deleting.add(id);
  try {
    await withTimeout(
      withLoadedPlateau(id, async (plateau) => {
        if (isUnreadable(id)) throw new StoreError(DAMAGED);
        if (!plateau) return; // déjà supprimé
        if (plateau.owner !== uid) throw new StoreError(DELETE_OWNER_ONLY);
        await overwrite(plateauRef(id), null);
        saveMirror(id, null);
      }),
    );
  } finally {
    deleting.delete(id);
  }
}

// Une transaction plutôt qu'une simple écriture : après une coupure, le SDK renverrait plus tard une
// écriture que l'utilisateur a vu échouer.
const overwrite = (ref, value) => remote.runTransaction(ref, () => value, { applyLocally: false });

// Retire un plateau de la liste de ce téléphone ; rien ne change pour les autres, et son lien le
// fait revenir. Une saisie pas encore envoyée l'interdit : son envoi remettrait le plateau dans la liste.
export function forgetPlateau(id) {
  if (pendingOps(id).length > 0) throw new StoreError(UNSENT);
  removeMirror(id);
  notify(id);
}

// --- Administration ---
//
// admin/code : le mot de passe, créé à la main dans la console Firebase ; aucun téléphone ne peut le lire.
// admins/{uid} : ce que ce téléphone a saisi. Les règles n'acceptent que le bon mot de passe. Rien n'en est
// gardé dans localStorage, ni écrit dans un message.

const adminRef = () => remote.ref(remote.db, `admins/${uid}`);

function requireConnection() {
  if (!connected) throw new StoreError(OFFLINE);
}

// Résolue à false si les règles refusent ; les autres erreurs passent.
async function isAccepted(writing) {
  try {
    await writing;
    return true;
  } catch (error) {
    if (isDenied(error)) return false;
    throw error;
  }
}

// Ce que ce téléphone a saisi, ou null. Chacun a le droit de lire sa propre entrée : un refus veut donc
// dire que les règles publiées datent d'avant le mode administrateur.
async function readAdminEntry() {
  requireConnection();
  try {
    return await withTimeout(readOnce(adminRef()));
  } catch (error) {
    throw isDenied(error) ? new StoreError(ADMIN_NOT_ENABLED, { cause: error }) : error;
  }
}

// Vrai si ce téléphone est administrateur. Le mot de passe a pu changer depuis la saisie : réécrire la même
// entrée fait vérifier au serveur qu'elle est toujours la bonne.
export async function isAdmin() {
  const entry = await readAdminEntry();
  return entry !== null && isAccepted(withTimeout(overwrite(adminRef(), entry)));
}

// Faux si le mot de passe est refusé, ou s'il n'y en a pas dans Firebase : le serveur ne dit pas lequel.
export async function adminLogin(code) {
  await readAdminEntry();
  const isRight = (value) => isAccepted(withTimeout(overwrite(adminRef(), value)));
  if (await isRight(code)) return true;
  // Un mot de passe fait de chiffres : la console Firebase a pu l'enregistrer comme un nombre, sans les
  // zéros du début.
  return /^\d+$/.test(code) && isRight(Number(code));
}

export async function adminLogout() {
  requireConnection();
  await withTimeout(overwrite(adminRef(), null));
}

// Tous les plateaux du projet, du plus récent au plus ancien, sans date à la fin. Le contenu d'un plateau
// illisible n'est pas transmis : name vaut null.
export async function adminListPlateaux() {
  requireConnection();
  try {
    const plateaux = await withTimeout(readOnce(remote.ref(remote.db, "plateaux")), LIST_TIMEOUT);
    return Object.entries(plateaux ?? {})
      .filter(([, raw]) => raw !== null) // des identifiants numériques donnent un tableau à trous
      .map(([id, raw]) => summarize(id, raw))
      .sort((p, q) => (q.createdAt ?? -Infinity) - (p.createdAt ?? -Infinity));
  } catch (error) {
    throw isDenied(error) ? new AdminRefused(ADMIN_REFUSED, { cause: error }) : error;
  }
}

function summarize(id, raw) {
  const plateau = readable(id, raw);
  const { done, total } = plateau ? halfProgress(plateau) : { done: 0, total: 0 };
  return {
    id,
    name: plateau && plateauName(plateau),
    createdAt: isDate(raw.createdAt) ? raw.createdAt : null,
    doneHalves: done,
    totalHalves: total,
    matchSec: Boolean(plateau) && isMatchSec(plateau.config.fixtures),
    clubs: plateau ? plateau.config.clubs.map((club) => club.name) : [],
    isOwn: raw.owner === uid,
  };
}

// Supprime n'importe quel plateau, même illisible. Il n'est pas chargé d'abord, contrairement à
// deletePlateau : il entrerait dans la liste de ce téléphone.
export async function adminDeletePlateau(id) {
  requireConnection();
  deleting.add(id);
  try {
    if (!(await isAccepted(withTimeout(overwrite(plateauRef(id), null))))) throw new AdminRefused(ADMIN_REFUSED);
    saveMirror(id, null);
  } finally {
    deleting.delete(id);
  }
}

// Appelle fn une fois le plateau chargé, et garde le miroir à jour pendant ce temps.
// Juste après une coupure, si le plateau est déjà suivi, c'est la dernière valeur connue
// du SDK, pas forcément celle du serveur : fn doit vérifier le résultat de ses écritures.
async function withLoadedPlateau(id, fn) {
  let detach;
  try {
    const plateau = await new Promise((resolve, reject) => {
      const onChange = (snapshot) => {
        resolve(readable(id, snapshot.val())); // fn commence après l'écriture du miroir
        saveMirror(id, snapshot.val());
      };
      detach = remote.onValue(plateauRef(id), onChange, reject);
    });
    return await fn(plateau);
  } finally {
    detach?.();
  }
}

// --- Saisie des scores ---

export function bump(id, fixtureId, half, side, delta, by) {
  return submit(id, { type: "bump", fixtureId, half, side, delta, by });
}

export function markDone(id, fixtureId, half, done, by) {
  return submit(id, { type: "done", fixtureId, half, done, by });
}

// Enregistre en une fois le score corrigé d'une mi-temps validée. from : la mi-temps d'où part la correction ;
// si elle a changé entre-temps, la correction est refusée.
export function correctHalf(id, fixtureId, half, { a, b, from }, by) {
  return submit(id, { type: "correct", fixtureId, half, a, b, from, by });
}

// Résolue quand la saisie est enregistrée, ou mise à l'abri dans la file si le
// réseau manque ; rejetée si la mi-temps est verrouillée, ou a changé sous une correction.
async function submit(id, input) {
  const plateau = currentPlateau(id);
  if (!plateau) throw new StoreError(NOT_FOUND);
  if (isLocalLeftover(plateau)) throw new StoreError(READ_ONLY); // jamais dans la file du serveur
  const op = { ...input, key: randomId(), plateauId: id, at: nextTime(), ...clubMarks(plateau) };
  if (!isValidOp(op)) throw new StoreError(INVALID);
  const refusal = explainRefusal(plateau, op, uid);
  if (refusal) throw new StoreError(refusal.reason);

  if (!firebaseConfig) {
    saveMirror(id, applyPending(plateau, [op], uid));
    return;
  }
  writeJson(PENDING + op.key, op);
  notify(id);
  if (!connected) return;
  const settled = new Promise((resolve, reject) => waiting.set(op.key, { resolve, reject }));
  sendQueue();
  await settled;
}

// Prévient quand une saisie mise en file est finalement refusée, par exemple parce
// qu'un autre a validé la mi-temps pendant une coupure. S'abonner avant initStore :
// la file repart dès la connexion.
export function onRejected(cb) {
  rejectionListeners.add(cb);
  return () => rejectionListeners.delete(cb);
}

function announceRejection(op, refusal) {
  const plateau = readMirror(op.plateauId);
  const { fixtureId, clubs, keys } = (plateau && locateOp(plateau, op)) ?? op;
  callAll(rejectionListeners, () => ({ plateauId: op.plateauId, fixtureId, clubs, keys, half: op.half, ...refusal }));
}

function settle(key, error) {
  const promise = waiting.get(key);
  waiting.delete(key);
  if (error) promise?.reject(error);
  else promise?.resolve();
}

const settleAll = () => [...waiting.keys()].forEach((key) => settle(key));

// Un seul onglet envoie à la fois : la file est commune à tout le téléphone.
const exclusive = (fn) => (navigator.locks ? navigator.locks.request("envoi-des-saisies", fn) : fn());

// Saisies illisibles laissées par une version précédente ou un stockage abîmé.
function removeInvalidOps() {
  for (const key of keysOf(PENDING)) {
    let op = null;
    try {
      op = readJson(key);
    } catch {
      // texte abîmé : rien à récupérer
    }
    if (isValidOp(op)) continue;
    localStorage.removeItem(key);
    console.warn("Saisie illisible retirée de la file.", op);
    if (op?.plateauId && isValidOp({ ...op, type: "done", done: true, by: "?", at: 0 })) announceRejection(op, { reason: INVALID });
  }
}

function dequeue(op, error) {
  localStorage.removeItem(PENDING + op.key);
  failures.delete(op.key);
  settle(op.key, error);
}

// Retire une saisie de la file ; refusal : pourquoi elle n'est pas enregistrée.
function leaveQueue(op, refusal) {
  if (localStorage.getItem(PENDING + op.key) === null) return; // partie avec son plateau (voir onMissing)
  dequeue(op, refusal && new StoreError(refusal.reason));
  notify(op.plateauId);
  if (refusal) announceRejection(op, refusal);
}

// Une panne de réseau laisse la saisie en file aussi longtemps qu'il le faut. Une autre erreur
// reviendrait sans fin et bloquerait les saisies suivantes : après quelques essais, on l'écarte.
function keepAfterFailure(op, error) {
  if (!connected || error instanceof StoreError) return true; // StoreError : délai dépassé
  failures.set(op.key, (failures.get(op.key) ?? 0) + 1);
  return failures.get(op.key) < MAX_FAILURES;
}

// Juste après une coupure, le miroir date encore d'avant : une saisie partirait à la place d'un club
// retiré entre-temps, prise par un autre. À la reconnexion, le SDK redemande d'abord les plateaux suivis,
// et le serveur répond dans l'ordre : quand il a répondu à une lecture de plus, le miroir est à jour.
// Le plateau « - » n'existe pas ; toute personne connectée peut le constater.
async function catchUp() {
  if (caughtUp) return;
  await readOnce(plateauRef("-"));
  caughtUp = true;
}

// Envoie les saisies une par une, dans l'ordre.
async function sendQueue() {
  if (sending) return;
  sending = true;
  clearTimeout(retryTimer);
  let interrupted = false;
  await exclusive(async () => {
    while (connected && !interrupted) {
      const [op] = readQueue();
      if (!op) break;
      try {
        await withTimeout(catchUp());
        const saved = await withTimeout(send(op));
        // Le miroir vient d'être mis à jour par le serveur : il donne le motif du refus.
        const refusal = saved ? null : (explainRefusal(readMirror(op.plateauId), op, uid) ?? { reason: REFUSED });
        leaveQueue(op, refusal);
      } catch (error) {
        interrupted = keepAfterFailure(op, error);
        console.warn(`Envoi interrompu, la saisie ${interrupted ? "reste en attente" : "est écartée"}.`, error);
        if (!interrupted) leaveQueue(op, { reason: UNSENDABLE });
      }
    }
  });
  sending = false;
  if (!connected) return;
  if (interrupted) {
    settleAll();
    retryTimer = setTimeout(sendQueue, RETRY_DELAY);
  } else if (readQueue().length > 0) {
    sendQueue(); // arrivée entre la fin de la boucle et ici
  } else {
    settleAll(); // envoyées par un autre onglet
  }
}

// Vrai si la saisie est enregistrée, faux si elle est refusée ; erreur si le réseau a manqué.
// La mise en place connue peut dater d'avant une coupure ou changer pendant l'envoi. La
// réponse du serveur arrive après le plateau à jour : on relit alors le miroir et, si la
// rencontre a changé d'identifiant, on renvoie la saisie au bon endroit.
function send(op) {
  return withLoadedPlateau(op.plateauId, async () => {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const plateau = readMirror(op.plateauId);
      const target = plateau && locateOp(plateau, op);
      if (!target) return false;
      const committed = await writeHalf(target, plateau.owner);
      const updated = readMirror(op.plateauId);
      if (committed && !isOrphan(updated, target)) return true;
      if (!committed) {
        if (explainRefusal(updated, op, uid)) return false;
        await pause(ATTEMPT_DELAY); // refus inexpliqué : le miroir est peut-être en retard
      }
    }
    return false;
  });
}

// Vrai si la transaction est enregistrée, faux si applyToHalf refuse la saisie ou si le serveur refuse l'écriture.
async function writeHalf(target, owner) {
  try {
    const { committed } = await remote.runTransaction(
      plateauRef(target.plateauId, `/scores/${target.fixtureId}/${target.half}`),
      (half) => applyToHalf(half, target, uid, owner),
      { applyLocally: false },
    );
    return committed;
  } catch (error) {
    if (isDenied(error)) return false;
    throw error;
  }
}
