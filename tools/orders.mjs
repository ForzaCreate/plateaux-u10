// Cherche longuement le meilleur ordre des rencontres de chaque plateau que l'appli propose par défaut, et écrit
// js/orders.js. À relancer quand les rencontres proposées, leur ordre de départ (sortByRank) ou les critères
// (js/ordering.js) changent. Usage : npm run orders
// Pour ne chercher de nouveau que certains plateaux, par exemple après un ajout à seed-orders.mjs :
//   npm run orders -- "2+2+1 1T" "2+2+1 matchSec 2T"       (noms affichés dans js/orders.js)
// Les autres lignes de js/orders.js restent telles quelles. Le résultat est celui d'un passage complet, si rien d'autre
// n'a changé depuis.
// Le résultat ne dépend ni de la machine, ni du nombre de processeurs.
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { buildTeams, pairFixtures, sortByRank } from "../js/fixtures.js";
import { boardKey, decodeOrder, describeBoard, encodeOrder, fewestRotations, restBounds, searchOrder } from "../js/ordering.js";
import { TERRAINS } from "../js/state.js";
import { SEEDS } from "./seed-orders.mjs";

const ALL_TRIED = 12; // jusqu'à ce nombre de rencontres, tous les ordres sont essayés : le meilleur est prouvé
const STEPS = 300_000;
const TRIES = 24; // essais avant de renoncer à une attente ou à un enchaînement plus court
const POLISHES = 36; // essais pour des attentes qui se ressemblent et la place des demies

// Dosages (voir cost, js/ordering.js), du premier ordre trouvé jusqu'aux derniers critères.
const FIRST = [
  { weights: { flips: 1500, wait: 1500, run: 300, waitGap: 30, waitSquares: 1, early: 4, effort: 1, over: 0 }, startMargin: 1200 },
  { weights: { flips: 1500, wait: 3000, run: 1000, waitGap: 100, waitSquares: 3, early: 6, effort: 0.3, over: 0 }, startMargin: 800 },
];
const none = { wait: 0, run: 0, waitGap: 0, waitSquares: 0, early: 0 };
const TO_GOAL = [
  { weights: { ...none, flips: 100, effort: 0, over: 100 }, startMargin: 200 },
  { weights: { ...none, flips: 50, effort: 0.05, over: 50 }, startMargin: 120 },
  { weights: { ...none, flips: 50, effort: 0, over: 50 }, startMargin: 100 },
];
const TO_POLISH = [
  { weights: { ...none, flips: 100, waitGap: 25, waitSquares: 0.5, early: 0.25, effort: 0, over: 100 }, startMargin: 100 },
  { weights: { ...none, flips: 100, waitGap: 60, waitSquares: 2, early: 1, effort: 0, over: 100 }, startMargin: 150 },
  { weights: { ...none, flips: 200, waitGap: 150, waitSquares: 5, early: 2, effort: 0, over: 200 }, startMargin: 200 },
];

// La pire des deux séries, au nombre minimal de rotations (voir restBounds).
function bestPossible(fixtures, terrains) {
  const series = ["half1", "half2"].map((half) => fixtures.filter(({ mode }) => mode === "full" || mode === half)).filter((matches) => matches.length > 0);
  const bounds = series.map((matches) => restBounds(matches, fewestRotations(matches, terrains), terrains));
  return { wait: Math.max(...bounds.map(({ wait }) => wait)), run: Math.max(...bounds.map(({ run }) => run)) };
}

// Une recherche par critère : viser une attente plus courte d'une rotation tant qu'on y arrive, puis un enchaînement plus
// court d'un match, puis tout le reste sans perdre ce qui est acquis. Renvoie { order, rating, isProven }.
// start : un ordre déjà connu, à dépasser ; firstSeed : pour une autre suite de tirages.
export function longSearch({ fixtures, terrains, label }, { start = SEEDS[label], firstSeed = 0 } = {}) {
  if (fixtures.length <= ALL_TRIED) return { ...searchOrder(fixtures, terrains, { runs: [], allTried: ALL_TRIED }), isProven: true };
  let seed = firstSeed;
  let best = { order: fixtures.map((_, index) => index) };
  const search = (recipes, count, goal, isDone = () => false) => {
    for (let i = 0; i < count; i += 1) {
      seed += 1;
      const run = { seed, from: i % 3 === 2 ? "best" : "shuffled", ...recipes[i % recipes.length] };
      best = searchOrder(fixtures, terrains, { steps: STEPS, runs: [run], seeds: [best.order], goal });
      if (isDone()) return true;
    }
    return false;
  };
  if (start) best = searchOrder(fixtures, terrains, { runs: [], seeds: [decodeOrder(start)] });
  search(FIRST, 2 * FIRST.length);
  const bounds = bestPossible(fixtures, terrains);
  for (const criterion of ["wait", "run"]) {
    const aim = () => {
      const { wait, run } = best.rating;
      const goal = criterion === "wait" ? { wait: wait - 1, run: Infinity } : { wait, run: run - 1 };
      return search(TO_GOAL, TRIES, goal, () => best.rating[criterion] <= goal[criterion]);
    };
    while (best.rating[criterion] > bounds[criterion] && aim());
  }
  search(TO_POLISH, POLISHES, { wait: best.rating.wait, run: best.rating.run });
  return { ...best, isProven: false };
}

// Tout ce qui change les rencontres ou leur ordre, en plus des équipes : une ligne par réglage de la mise en place.
export const DIMENSIONS = {
  sameClub: [false, true],
  matchSec: [false, true],
  levels: [false, true],
  terrains: TERRAINS,
};

// Nombre d'équipes de 2 à 5 clubs, les clubs à deux équipes d'abord : l'ordre de saisie ne change rien.
const SIZES = [2, 3, 4, 5].flatMap((count) =>
  Array.from({ length: count + 1 }, (_, singles) => Array.from({ length: count }, (_, club) => (club < count - singles ? 2 : 1))),
);

const combinations = (dimensions) =>
  Object.entries(dimensions).reduce((all, [name, values]) => all.flatMap((one) => values.map((value) => ({ ...one, [name]: value }))), [{}]);

// Les plateaux par défaut : { label, terrains, fixtures (dans l'ordre de départ), key }. Deux plateaux où les
// mêmes rencontres se jouent (1+1+1+1 et 2+2 « même club », par exemple) n'en font qu'un.
export function defaultBoards() {
  const boards = new Map();
  for (const sizes of SIZES) {
    const teams = buildTeams(sizes.map((count, club) => ({ name: `Club ${club + 1}`, teams: count, color: "#000000" })));
    for (const { terrains, ...pairing } of combinations(DIMENSIONS)) {
      const fixtures = sortByRank(pairFixtures(teams, pairing), teams);
      const key = boardKey(fixtures, terrains);
      const content = describeBoard(fixtures, terrains);
      const twin = boards.get(key);
      if (twin && twin.content !== content) throw new Error(`Deux plateaux ont le même repère : ${key}`);
      const settings = Object.entries(pairing).filter(([, value]) => value).map(([name]) => ` ${name}`);
      if (!twin) boards.set(key, { key, content, terrains, fixtures, label: `${sizes.join("+")}${settings.join("")} ${terrains}T` });
    }
  }
  return [...boards.values()];
}

async function searchAll(boards) {
  const orders = new Map();
  const queue = [...boards].sort((p, q) => q.fixtures.length - p.fixtures.length);
  const byKey = new Map(boards.map((board) => [board.key, board]));
  await Promise.all(
    Array.from({ length: Math.min(availableParallelism(), boards.length) }, () => {
      const worker = new Worker(fileURLToPath(import.meta.url));
      return new Promise((resolve, reject) => {
        const next = () => (queue.length > 0 ? worker.postMessage(queue.shift().key) : resolve(worker.terminate()));
        worker.on("error", reject);
        worker.on("message", ({ key, order, rating, isProven }) => {
          const { label, fixtures, terrains } = byKey.get(key);
          orders.set(key, { order, isProven });
          const bounds = bestPossible(fixtures, terrains);
          const { flips, wait, run, waitGap, waitSquares, early } = rating;
          const figures = `inversions ${flips}, attente ${wait}${wait === bounds.wait ? " (minimum)" : ""}, affilée ${run}, écart d'attente ${waitGap}, carrés ${waitSquares}, avance des demies ${early}`;
          console.log(`${orders.size}/${boards.length} ${label} : ${figures}, ${isProven ? "le meilleur (prouvé)" : "le meilleur trouvé"}`);
          next();
        });
        next();
      });
    }),
  );
  return orders;
}

const TABLE = new URL("../js/orders.js", import.meta.url);

// orders : les ordres trouvés ; un plateau absent garde le sien.
function writeTable(boards, orders) {
  const kept = new Map([...readFileSync(TABLE, "utf8").matchAll(/^  "(\w+)": "(\w+)",.*?(prouvé)?$/gm)].map(([, key, order, proven]) => [key, { order, isProven: Boolean(proven) }]));
  const missing = boards.filter(({ key }) => !orders.has(key) && !kept.has(key)).map(({ label }) => `"${label}"`);
  if (missing.length > 0) throw new Error(`Rien n'est écrit : ces plateaux n'ont pas encore d'ordre dans js/orders.js, nommez-les aussi : ${missing.join(" ")}`);
  const lines = boards.map(({ key, label }) => {
    const { order, isProven } = orders.get(key) ?? kept.get(key);
    return `  "${key}": "${order}", // ${label}${isProven ? ", prouvé" : ""}`;
  });
  const text = `// Généré par tools/orders.mjs (npm run orders) : ne pas modifier à la main.
// Le meilleur ordre trouvé pour chaque plateau proposé par défaut : son repère (boardKey, ordering.js), puis une lettre
// par rencontre (encodeOrder). « prouvé » : tous les ordres ont été essayés.
export const ORDERS = {
${lines.join("\n")}
};
`;
  writeFileSync(TABLE, text);
  console.log(`js/orders.js : ${boards.length} plateaux, ${(text.length / 1024).toFixed(1)} Ko`);
}

if (!isMainThread) {
  const boards = defaultBoards();
  parentPort.on("message", (key) => {
    const { order, rating, isProven } = longSearch(boards.find((board) => board.key === key));
    parentPort.postMessage({ key, order: encodeOrder(order), rating, isProven });
  });
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const boards = defaultBoards();
  const names = process.argv.slice(2);
  const unknown = names.filter((name) => !boards.some(({ label }) => label === name));
  if (unknown.length > 0) throw new Error(`Plateaux inconnus : ${unknown.join(", ")}`);
  writeTable(boards, await searchAll(names.length > 0 ? boards.filter(({ label }) => names.includes(label)) : boards));
}
