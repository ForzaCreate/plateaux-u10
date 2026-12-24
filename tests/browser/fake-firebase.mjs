// Faux Firebase : une base commune à plusieurs « téléphones », qui applique
// database.rules.json, et des coupures de réseau commandées par le test.
import { canRead, canWrite, getAt, prune, setAt } from "../rules/evaluator.mjs";

// Module servi à la place de firebase-database.js. window.__net(false) coupe le réseau.
const DATABASE_SDK = `
let online = !window.__startOffline;
const subscriptions = new Set();
const cache = {}; // plateau suivi -> dernière valeur connue
const uid = () => localStorage.getItem("fake-uid");
const under = (value, keys) => keys.reduce((node, key) => node?.[key] ?? null, value ?? null);
const splitPath = (path) => { const keys = path.split("/"); return [keys.slice(0, 2).join("/"), keys.slice(2)]; };
const fire = (s) => s.cb({ val: () => structuredClone(cache[s.path] ?? null) });
const isSpecial = (path) => path.startsWith(".");
async function pull(path) {
  const reply = await __read(path, uid());
  const targets = [...subscriptions].filter((s) => s.path === path);
  if (reply.denied) return targets.forEach((s) => s.onError?.(new Error("permission_denied")));
  if (!online || (path in cache && JSON.stringify(cache[path]) === JSON.stringify(reply.value))) return;
  cache[path] = reply.value;
  targets.forEach(fire);
}
window.__push = () => {
  if (online) new Set([...subscriptions].map((s) => s.path).filter((path) => !isSpecial(path))).forEach(pull);
};
window.__net = (value) => {
  online = value;
  subscriptions.forEach((s) => isSpecial(s.path) && s.cb({ val: () => value }));
  window.__push();
};
const whenOnline = async () => { while (!online) await new Promise((r) => setTimeout(r, 20)); };
const rejectUndefined = (value) => {
  if (value === undefined) throw new Error("undefined");
  if (value && typeof value === "object") Object.values(value).forEach(rejectUndefined);
};
export const getDatabase = () => ({});
export const ref = (_, path) => path;
export function onValue(path, cb, onError) {
  const s = { path, cb, onError };
  subscriptions.add(s);
  if (isSpecial(path)) setTimeout(() => cb({ val: () => online }));
  else if (path in cache) setTimeout(() => subscriptions.has(s) && fire(s));
  else if (online) pull(path);
  return () => {
    subscriptions.delete(s);
    if (![...subscriptions].some((other) => other.path === path)) delete cache[path];
  };
}
export async function set(path, value) {
  rejectUndefined(value);
  await whenOnline();
  if ((await __write(path, null, value, uid(), true)).denied) throw new Error("permission_denied");
  await pull(path);
}
export async function runTransaction(path, update, { applyLocally }) {
  if (applyLocally !== false) throw new Error("applyLocally");
  if (window.__breakTransactions?.(path)) throw new Error("maxretry");
  const [top, keys] = splitPath(path);
  let current = structuredClone(under(cache[top], keys));
  for (;;) {
    const next = update(current);
    if (next === undefined) return { committed: false };
    rejectUndefined(next);
    await whenOnline();
    const reply = await __write(path, current, next, uid(), false);
    if (reply.denied) throw new Error("permission_denied");
    if (reply.ok) { await pull(top); return { committed: true }; }
    current = reply.value;
  }
}`;

// signInError : code avec lequel Firebase refuse la connexion anonyme.
const authSdk = (uid, signInError) => `
export const getAuth = () => ({
  authStateReady: async () => {},
  get currentUser() { const uid = localStorage.getItem("fake-uid"); return uid && { uid }; },
});
export const signInAnonymously = async () => {
  if (${JSON.stringify(signInError)}) throw Object.assign(new Error("Firebase: Error"), { code: ${JSON.stringify(signInError)} });
  localStorage.setItem("fake-uid", "${uid}"); return { user: { uid: "${uid}" } }; };`;

// rules : règles publiées sur le projet, si ce ne sont pas celles de database.rules.json.
export function createFakeFirebase(browser, { rules } = {}) {
  const pages = new Set();
  const firebase = {
    db: {},
    rules,
    errors: [], // erreurs JavaScript non rattrapées, toutes pages confondues
    beforeNextScore: null, // fonction appelée juste avant la prochaine écriture d'un score
    loseNextReply: false, // la prochaine écriture est faite, mais sa réponse se perd
    get: (path) => getAt(firebase.db, path),
    write(path, value) {
      firebase.db = setAt(firebase.db, path, value);
      for (const page of pages) page.evaluate(() => window.__push?.()).catch(() => {}); // page en cours de chargement
    },
    phone,
  };

  function write(path, expected, value, uid, force) {
    if (firebase.beforeNextScore && path.includes("/scores/")) {
      const change = firebase.beforeNextScore;
      firebase.beforeNextScore = null;
      change();
    }
    const current = firebase.get(path);
    if (!force && JSON.stringify(current) !== JSON.stringify(prune(expected))) return { value: current };
    if (!canWrite(firebase.db, path, value, uid, firebase.rules)) return { denied: true };
    firebase.write(path, value);
    if (!firebase.loseNextReply) return { ok: true };
    firebase.loseNextReply = false;
    return new Promise(() => {});
  }

  async function phone(name, options = {}) {
    // Sans service worker : Playwright n'intercepterait pas ce qu'il sert.
    const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 390, height: 844 }, ...options });
    const device = { context, sdkDown: false, sdkSilent: false, signInError: null, open };
    await context.exposeFunction("__read", (path, uid) =>
      canRead(firebase.db, path, uid, firebase.rules) ? { value: firebase.get(path) } : { denied: true },
    );
    await context.exposeFunction("__write", write);
    await context.route("**/firebase-config.js", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "export default { projectId: 'test' };" }),
    );
    await context.route("https://www.gstatic.com/**", (route) => {
      if (device.sdkDown) return route.abort();
      if (device.sdkSilent) return; // réseau trop faible : aucune réponse
      const url = route.request().url();
      const body = url.includes("-app") ? "export const initializeApp = (config) => config;" : url.includes("-auth") ? authSdk(`u-${name}`, device.signInError) : DATABASE_SDK;
      return route.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body });
    });
    async function open() {
      const page = await context.newPage();
      pages.add(page);
      page.on("pageerror", (error) => firebase.errors.push(`${name} : ${error.message}`));
      return page;
    }
    device.page = await open();
    return device;
  }

  return firebase;
}

export const setNetwork = (page, online) => page.evaluate((value) => window.__net(value), online);
