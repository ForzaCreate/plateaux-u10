// Évalue database.rules.json sans Firebase, assez fidèlement pour nos règles : .read, .write,
// .validate, variables « $ » et les méthodes de snapshot utilisées. Ce n'est pas le vrai
// moteur : le simulateur de règles de la console Firebase reste la référence.
import { readFileSync } from "node:fs";

const { rules } = JSON.parse(readFileSync(new URL("../../database.rules.json", import.meta.url)));

// Seul un objet a des enfants : « "abc"["0"] » n'existe pas dans la base.
const childOf = (value, key) => (value !== null && typeof value === "object" && Object.hasOwn(value, key) ? value[key] : null);
const read = (root, path) => path.reduce(childOf, root ?? null) ?? null;

class Snapshot {
  constructor(root, path) {
    this.root = root;
    this.path = path;
  }
  val() { return read(this.root, this.path); }
  exists() { return this.val() !== null; }
  child(path) { return new Snapshot(this.root, [...this.path, ...String(path).split("/")]); }
  parent() { return new Snapshot(this.root, this.path.slice(0, -1)); }
  isNumber() { return typeof this.val() === "number"; }
  isString() { return typeof this.val() === "string"; }
  isBoolean() { return typeof this.val() === "boolean"; }
  hasChildren(keys) {
    if (!keys) return this.val() !== null && typeof this.val() === "object";
    return keys.every((key) => this.child(key).exists());
  }
}

// Firebase n'enregistre ni null, ni objet vide.
export function prune(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.length > 0 ? value.map(prune) : null;
  const entries = Object.entries(value).map(([key, child]) => [key, prune(child)]).filter(([, child]) => child !== null);
  return entries.length > 0 ? Object.fromEntries(entries) : null;
}

// Copie de la base où value remplace ce qui se trouve à cet endroit.
export function setAt(root, path, value) {
  const copy = structuredClone(root ?? {});
  const keys = path.split("/");
  let node = copy;
  for (const key of keys.slice(0, -1)) node = node[key] ??= {};
  node[keys.at(-1)] = value;
  return prune(copy) ?? {};
}

export const getAt = (root, path) => read(root, path.split("/"));

// Comme Firebase, une règle qui échoue à l'exécution vaut « false ». « matches » n'existe pas en
// JavaScript : « match » donne le même résultat pour les expressions simples de nos règles.
function evaluate(rule, scope) {
  if (typeof rule === "boolean") return rule;
  try {
    const source = rule.replaceAll(".matches(", ".match(");
    return Boolean(new Function(...Object.keys(scope), `return (${source});`)(...Object.values(scope)));
  } catch {
    return false;
  }
}

function descend(node, key, variables) {
  if (node && key in node) return [node[key], variables];
  const wildcard = node && Object.keys(node).find((name) => name.startsWith("$"));
  return wildcard ? [node[wildcard], { ...variables, [wildcard]: key }] : [null, variables];
}

// ruleset : d'autres règles que celles du projet, par exemple une version précédente.
export function canRead(db, path, uid, ruleset = rules) {
  const auth = uid ? { uid } : null;
  const root = new Snapshot(db, []);
  let node = ruleset;
  let variables = {};
  let snapshot = root;
  for (const key of path.split("/")) {
    [node, variables] = descend(node, key, variables);
    snapshot = snapshot.child(key);
    if (node?.[".read"] !== undefined && evaluate(node[".read"], { ...variables, auth, data: snapshot, root })) return true;
  }
  return false;
}

export function canWrite(db, path, value, uid, ruleset = rules) {
  const auth = uid ? { uid } : null;
  const after = setAt(db, path, value);
  const allows = (node, rule, keys, variables) =>
    evaluate(node[rule], { ...variables, auth, data: new Snapshot(db, keys), newData: new Snapshot(after, keys), root: new Snapshot(db, []) });
  // .validate ne s'applique qu'à ce qui existe après l'écriture, et à rien du tout quand on efface :
  // seul .write protège alors les données, même au-dessus de ce qui est effacé.
  const isValid = (node, keys, variables) =>
    prune(value) === null || node?.[".validate"] === undefined || read(after, keys) === null || allows(node, ".validate", keys, variables);

  const keys = path.split("/");
  let node = ruleset;
  let variables = {};
  let granted = false;
  for (const [index, key] of keys.entries()) {
    [node, variables] = descend(node, key, variables);
    const here = keys.slice(0, index + 1);
    if (node?.[".write"] !== undefined && allows(node, ".write", here, variables)) granted = true;
    if (!isValid(node, here, variables)) return false;
  }

  const childrenAreValid = (parent, parentKeys, parentVariables) => {
    const current = read(after, parentKeys);
    if (!parent || current === null || typeof current !== "object") return true;
    return Object.keys(current).every((key) => {
      const [child, childVariables] = descend(parent, key, parentVariables);
      const here = [...parentKeys, key];
      return isValid(child, here, childVariables) && childrenAreValid(child, here, childVariables);
    });
  };
  return granted && childrenAreValid(node, keys, variables);
}
