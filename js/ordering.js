// Ordre des rencontres : le moins de rotations possible, puis des repos équitables (fonctions pures).
//
// Critères de l'organisateur, du plus au moins important ; un critère ne sert qu'à départager deux ordres que les
// précédents laissent à égalité (voir compareRatings) :
//   1. le moins de rotations dans chaque série, toujours ;
//   2. le même ordre dans les deux séries : aucun match complet n'y passe devant un autre dans une seule des deux.
//      Impossible sur quelques plateaux sans rotation de plus : le moins possible de paires inversées (« flips ») ;
//   3. la plus longue attente d'une équipe dans une série, la plus courte possible. Attendre son premier match ou la
//      fin de la série après le dernier, c'est attendre aussi ;
//   4. puis le moins de matchs d'affilée ;
//   5. puis des attentes qui se ressemblent : le plus petit écart entre les plus longues attentes des équipes, puis la
//      plus petite somme des carrés de toutes les attentes ;
//   6. puis les rencontres d'une seule mi-temps le plus tard possible dans leur série.
// Une vraie pause sépare les deux séries : ni une attente, ni un enchaînement ne passe de l'une à l'autre. Une équipe sans
// match dans une série n'y attend pas.
// À égalité sur tout cela : des terrains partagés, puis le moins d'enchaînements et de longues attentes au total.
//
// Les ordres possibles sont trop nombreux pour les essayer tous. Ceux des plateaux proposés par défaut ont été
// cherchés longuement, une fois pour toutes, par tools/orders.mjs : ils sont dans orders.js. Pour un plateau ajusté à
// la main, on part d'un ordre et on échange des rencontres, un nombre fixe de fois. Les tirages suivent toujours la
// même suite et, dans l'appli, tous les calculs sont entiers : même plateau, même ordre, sur tous les téléphones.

import { ORDERS } from "./orders.js";

const teamIds = (fixtures) => [...new Set(fixtures.flatMap(({ a, b }) => [a, b]))];

// Le moins de rotations possible pour ces rencontres, sans équipe jouant deux fois en même temps. Il en faut au
// moins une par groupe de « terrains » rencontres, et autant que l'équipe qui joue le plus. Un petit groupe
// d'équipes qui se rencontrent beaucoup peut en demander plus : à cinq, deux matchs au plus à la fois ; à trois, un
// seul. tests/ordering.test.js vérifie que cette borne est atteinte pour toutes les configurations de l'appli.
export function fewestRotations(fixtures, terrains) {
  const teams = teamIds(fixtures);
  const masks = fixtures.map(({ a, b }) => (1 << teams.indexOf(a)) | (1 << teams.indexOf(b)));
  const matches = teams.map((_, team) => masks.filter((mask) => mask & (1 << team)).length);
  let fewest = Math.max(0, Math.ceil(fixtures.length / terrains), ...matches);
  for (let group = 1; terrains > 1 && group < 1 << teams.length; group += 1) {
    const size = teams.filter((_, team) => group & (1 << team)).length;
    if (size < 3 || size % 2 === 0) continue;
    const inside = masks.filter((mask) => (mask & group) === mask).length;
    fewest = Math.max(fewest, Math.ceil(inside / ((size - 1) / 2)));
  }
  return fewest;
}

// --- Repos ---

// Les repos d'un plateau. series : les rotations de chaque série (voir scheduleRotations). Chaque série se mesure à
// part, à cause de la pause entre les deux.
//   wait : le plus de rotations d'affilée qu'une équipe passe sans jouer dans une série, début et fin compris ;
//   run : le plus de matchs d'affilée pour une équipe ;
//   waitGap : écart entre les plus longues attentes de l'équipe qui attend le plus et de celle qui attend le moins ;
//   waitSquares : somme des carrés de toutes les attentes de toutes les équipes.
export function restBalance(series, fixtures) {
  const byId = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
  const longest = new Map(); // de chaque équipe
  let [run, waitSquares] = [0, 0];
  for (const rotations of series) {
    const playing = rotations.map((rotation) => new Set(rotation.flatMap((id) => [byId.get(id).a, byId.get(id).b])));
    for (const team of new Set(playing.flatMap((teams) => [...teams]))) {
      const timeline = playing.map((teams) => (teams.has(team) ? "x" : ".")).join("");
      const waits = (timeline.match(/\.+/g) ?? []).map((text) => text.length);
      longest.set(team, Math.max(longest.get(team) ?? 0, ...waits));
      waitSquares += waits.reduce((sum, wait) => sum + wait * wait, 0);
      run = Math.max(run, ...timeline.match(/x+/g).map((text) => text.length));
    }
  }
  const waits = [...longest.values()];
  if (waits.length === 0) return { wait: 0, run: 0, waitGap: 0, waitSquares: 0 };
  return { wait: Math.max(...waits), run, waitGap: Math.max(...waits) - Math.min(...waits), waitSquares };
}

// Ce qu'aucun ordre ne peut améliorer pour une série jouée dans ce nombre de rotations : { wait, run }, bornes basses, pas
// toujours atteignables.
//   - Une équipe qui a m matchs a au plus m + 1 attentes, à se partager les rotations où elle ne joue pas ; ses m matchs
//     font au plus un enchaînement de plus qu'elle n'a de rotations de repos.
//   - Si aucune attente ne dépasse w, chaque équipe joue au moins une fois dans w + 1 rotations qui se suivent : il y faut
//     assez de places. S'il y en a juste assez, chacune y joue exactement une fois, donc les mêmes équipes reviennent
//     ensemble toutes les w + 1 rotations, et aucune n'en rencontre d'autres que celles-là.
export function restBounds(matches, rotations, terrains) {
  const teams = teamIds(matches);
  const counts = teams.map((team) => matches.filter(({ a, b }) => a === team || b === team).length);
  const worst = (bound) => Math.max(0, ...counts.map(bound));
  const isPossible = (wait) => {
    const places = 2 * terrains * (wait + 1);
    if (wait + 1 >= rotations) return true;
    return places > teams.length || (places === teams.length && worst((count) => count) < 2 * terrains);
  };
  let wait = worst((count) => Math.ceil((rotations - count) / (count + 1)));
  while (!isPossible(wait)) wait += 1;
  return { wait, run: worst((count) => Math.ceil(count / (rotations - count + 1))) };
}

// --- Recherche ---

const ALL_TRIED = 7; // jusqu'à sept rencontres, tous les ordres sont essayés : le résultat est le meilleur
// Au-delà, pour un plateau ajusté à la main : 35 à 103 ms mesurés dans Chromium, processeur ralenti quatre fois.
const LIVE = { steps: 4_000, runs: [{ seed: 1 }] };
const START_MARGIN = 600; // au début, un échange qui dégrade l'ordre est accepté jusqu'à cette marge ; à la fin, aucun

// Négatif si p est meilleur que q, 0 si aucun des six critères ne les départage.
export const compareRatings = (p, q) =>
  p.extra - q.extra ||
  p.flips - q.flips ||
  p.wait - q.wait ||
  p.run - q.run ||
  p.waitGap - q.waitGap || p.waitSquares - q.waitSquares ||
  p.early - q.early;

const compareAll = (p, q) => compareRatings(p, q) || p.uneven - q.uneven || p.effort - q.effort;

// La même préférence en un seul nombre, pour comparer deux ordres voisins pendant la recherche. weights : ce que pèse
// chaque critère ; selon les plateaux, l'un ou l'autre dosage mène plus loin. effort guide la recherche : il baisse
// avant même que la plus longue attente ou le plus long enchaînement diminue.
const DEFAULT_WEIGHTS = { flips: 700, wait: 600, run: 200, waitGap: 40, waitSquares: 1, early: 4, effort: 1, over: 0 };
const cost = ({ extra, flips, wait, run, waitGap, waitSquares, early, uneven, effort, over }, weights) =>
  40_000 * extra + weights.flips * flips + weights.wait * wait + weights.run * run + weights.waitGap * waitGap +
  weights.waitSquares * waitSquares + weights.early * early + uneven + weights.effort * effort + weights.over * over;

const NO_GOAL = { wait: Infinity, run: Infinity };

// Renvoie la fonction qui juge un ordre : une liste de places dans fixtures. Les rotations sont celles de
// scheduleRotations. Appelée des milliers de fois, elle réutilise ses tableaux. goal : attente et enchaînement visés ;
// rating.over additionne ce qui les dépasse, pour guider une recherche longue.
export function createJudge(fixtures, terrains, goal = NO_GOAL) {
  const teams = teamIds(fixtures);
  const home = fixtures.map(({ a }) => teams.indexOf(a));
  const away = fixtures.map(({ b }) => teams.indexOf(b));
  const isShort = fixtures.map(({ mode }) => mode !== "full");
  const hasShort = isShort.includes(true) && isShort.includes(false); // en match sec, aucune rencontre n'est plus courte que les autres
  const series = ["half1", "half2"]
    .map((half) => fixtures.map(({ mode }) => mode === "full" || mode === half))
    .filter((isPlayed) => isPlayed.includes(true))
    .map((isPlayed) => ({
      masks: fixtures.map((_, index) => (isPlayed[index] ? (1 << home[index]) | (1 << away[index]) : 0)), // un bit par équipe
      fewest: fewestRotations(fixtures.filter((_, index) => isPlayed[index]), terrains),
    }));
  const isRepeated = series.length === 2 && !isShort.includes(true); // la seconde série est la même que la première
  const distinct = isRepeated ? series.slice(0, 1) : series;
  const [last, inARow, longest] = Array.from({ length: 3 }, () => new Int32Array(teams.length)); // longest : -1 sans match
  const pitches = new Int32Array(teams.length * terrains); // matchs de chaque équipe sur chaque terrain
  const placed = new Uint8Array(fixtures.length);
  const slots = distinct.map(() => new Int32Array(fixtures.length)); // rotation de chaque rencontre, série par série
  const inBoth = fixtures.map((_, index) => index).filter((index) => !isShort[index]);
  const shorts = fixtures.map((_, index) => index).filter((index) => hasShort && isShort[index]);

  function addWait(team, wait, rating) {
    if (wait > longest[team]) longest[team] = wait;
    if (wait === 0) return;
    rating.waitSquares += wait * wait;
    rating.effort += 2 * wait * wait * wait;
    if (wait > goal.wait) rating.over += wait - goal.wait;
  }

  function addMatch(team, rotation, rating) {
    const wait = rotation - last[team] - 1; // depuis le début de la série pour le premier match
    inARow[team] = wait === 0 && last[team] !== -1 ? inARow[team] + 1 : 1;
    if (inARow[team] > 1) rating.effort += 3 * inARow[team] * inARow[team] * inARow[team];
    if (inARow[team] > rating.run) rating.run = inARow[team];
    if (inARow[team] > goal.run) rating.over += 1;
    addWait(team, wait, rating);
    last[team] = rotation;
  }

  // Joue une série et ajoute ses mesures à rating.
  function playSeries({ masks, fewest }, slot, order, rating) {
    const count = order.length;
    placed.fill(0);
    last.fill(-1);
    let rotation = 0;
    for (let i = 0; i < count; i += 1) {
      let playing = 0;
      let pitch = 0;
      for (let j = i; pitch < terrains && j < count; j += 1) {
        const index = order[j];
        const mask = masks[index];
        if (placed[j] === 1 || mask === 0 || (playing & mask) !== 0) {
          if (j === i) break; // déjà jouée, ou absente de cette série
          continue;
        }
        placed[j] = 1;
        slot[index] = rotation;
        playing |= mask;
        addMatch(home[index], rotation, rating);
        addMatch(away[index], rotation, rating);
        pitches[home[index] * terrains + pitch] += 1;
        pitches[away[index] * terrains + pitch] += 1;
        pitch += 1;
      }
      if (pitch > 0) rotation += 1;
    }
    rating.extra += rotation - fewest;
    for (let team = 0; team < teams.length; team += 1) if (last[team] !== -1) addWait(team, rotation - 1 - last[team], rating);
    for (let i = 0; i < shorts.length; i += 1) if (masks[shorts[i]] !== 0) rating.early += rotation - 1 - slot[shorts[i]];
  }

  // Paires de rencontres jouées dans un ordre en première série et dans l'autre en seconde.
  function countFlips() {
    if (distinct.length < 2) return 0;
    const [first, second] = slots;
    let flips = 0;
    for (let i = 1; i < inBoth.length; i += 1) {
      const p = inBoth[i];
      for (let j = 0; j < i; j += 1) {
        const q = inBoth[j];
        if ((first[p] - first[q]) * (second[p] - second[q]) < 0) flips += 1;
      }
    }
    return flips;
  }

  return (order) => {
    // extra : rotations au-delà du minimum ; wait, run, waitGap, waitSquares : voir restBalance ; early : rotations jouées
    // après les demies, additionnées ; uneven : écarts de chaque équipe entre ses terrains.
    const rating = { extra: 0, flips: 0, wait: 0, run: 0, waitGap: 0, waitSquares: 0, early: 0, uneven: 0, effort: 0, over: 0 };
    longest.fill(-1);
    pitches.fill(0);
    for (let i = 0; i < distinct.length; i += 1) playSeries(distinct[i], slots[i], order, rating);
    rating.flips = countFlips();
    if (isRepeated) rating.waitSquares *= 2;
    let least = Infinity;
    for (let team = 0; team < teams.length; team += 1) {
      if (longest[team] > rating.wait) rating.wait = longest[team];
      if (longest[team] < least) least = longest[team];
    }
    if (teams.length > 0) rating.waitGap = rating.wait - least;
    for (let team = 0; terrains > 1 && team < teams.length; team += 1) {
      let [fewest, highest] = [Infinity, 0];
      for (let pitch = 0; pitch < terrains; pitch += 1) {
        const count = pitches[team * terrains + pitch];
        if (count < fewest) fewest = count;
        if (count > highest) highest = count;
      }
      rating.uneven += highest - fewest;
    }
    return rating;
  };
}

// Suite de nombres au hasard, toujours la même pour une graine (xorshift).
function createDraw(seed) {
  let state = seed;
  return (count) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % count;
  };
}

// Échange deux rencontres, ou deux rotations entières ; le refaire l'annule.
function swap(order, i, j, size) {
  for (let k = 0; k < size; k += 1) {
    const moved = order[i + k];
    order[i + k] = order[j + k];
    order[j + k] = moved;
  }
}

// Retourne la partie de l'ordre qui va de i à j ; le refaire l'annule.
function reverse(order, i, j) {
  for (let [low, high] = [Math.min(i, j), Math.max(i, j)]; low < high; low += 1, high -= 1) swap(order, low, high, 1);
}

// Déplace une rencontre de la place i à la place j ; l'inverse l'annule.
function move(order, i, j) {
  const moved = order[i];
  const step = i < j ? 1 : -1;
  for (let k = i; k !== j; k += step) order[k] = order[k + step];
  order[j] = moved;
}

// Appelle visit pour chaque ordre possible.
function visitAll(order, visit, from = 0) {
  if (from >= order.length - 1) {
    visit(order);
    return;
  }
  for (let i = from; i < order.length; i += 1) {
    swap(order, from, i, 1);
    visitAll(order, visit, from + 1);
    swap(order, from, i, 1);
  }
}

// Change l'ordre au hasard, en gardant surtout les changements qui l'améliorent : deux rencontres ou deux rotations
// échangées, une rencontre déplacée, une partie retournée. consider : juge un ordre et retient le meilleur.
function improve(order, consider, terrains, steps, draw, weights, startMargin) {
  const count = order.length;
  let current = cost(consider(order), weights);
  for (let step = 0; step < steps; step += 1) {
    const kind = draw(4);
    const size = kind < 2 && terrains > 1 && draw(3) === 0 ? terrains : 1;
    const i = Math.floor(draw(count) / size) * size;
    const j = Math.floor(draw(count) / size) * size;
    if (i === j || Math.max(i, j) + size > count) continue;
    if (kind < 2) swap(order, i, j, size);
    else if (kind === 2) move(order, i, j);
    else reverse(order, i, j);
    const next = cost(consider(order), weights);
    const margin = Math.floor((startMargin * (steps - step)) / steps);
    if (next <= current + draw(margin + 1)) current = next;
    else if (kind < 2) swap(order, i, j, size);
    else if (kind === 2) move(order, j, i);
    else reverse(order, i, j);
  }
}

function shuffle(order, draw) {
  for (let i = order.length - 1; i > 0; i -= 1) swap(order, i, draw(i + 1), 1);
  return order;
}

// Le meilleur ordre trouvé pour ces rencontres (aucune supprimée) : { order, rating }, order étant une liste de places
// dans fixtures. runs : les recherches à mener, { seed, from (partir de l'ordre de départ, d'un
// ordre au hasard, « shuffled », ou du meilleur trouvé jusque-là, « best »), weights et startMargin (voir cost, improve) },
// de « steps » changements chacune ; seeds : ordres déjà connus, à dépasser ; allTried : jusqu'à ce nombre de rencontres,
// tous les ordres sont essayés.
export function searchOrder(fixtures, terrains, { steps, runs, seeds = [], allTried = ALL_TRIED, goal } = LIVE) {
  const judge = createJudge(fixtures, terrains, goal);
  const start = fixtures.map((_, index) => index);
  const initial = judge(start);
  let best = { order: start, rating: initial };
  const consider = (order) => {
    const rating = judge(order);
    if (compareAll(rating, best.rating) < 0) best = { order: [...order], rating };
    return rating;
  };
  seeds.forEach(consider);
  if (fixtures.length <= allTried) visitAll([...start], consider);
  else {
    for (const { seed, from = "start", weights = DEFAULT_WEIGHTS, startMargin = START_MARGIN } of runs) {
      const draw = createDraw(seed);
      const order = from === "best" ? [...best.order] : [...start];
      improve(from === "shuffled" ? shuffle(order, draw) : order, consider, terrains, steps, draw, weights, startMargin);
    }
  }

  // Une demie dans chaque série : l'ordre de départ est celui que l'organisateur a donné pour 2 + 2 + 1. On n'en
  // change que pour gagner sur un critère annoncé.
  const count = (mode) => fixtures.filter((fixture) => fixture.mode === mode).length;
  const isReference = count("half1") === 1 && count("half2") === 1;
  if (isReference && compareRatings(initial, best.rating) === 0) return { order: start, rating: initial };
  return { ...best, order: pairShorts(best.order, fixtures) };
}

// Des demies qui se suivent dans la liste : une de chaque série à tour de rôle, sans changer l'ordre d'aucune série.
// Deux demies voisines de la même équipe se déplacent alors ensemble (voir toBlocks, ui-helpers.js).
function pairShorts(order, fixtures) {
  const paired = [];
  let shorts = [];
  const flush = () => {
    const [first, second] = ["half1", "half2"].map((mode) => shorts.filter((index) => fixtures[index].mode === mode));
    while (first.length + second.length > 0) paired.push(...first.splice(0, 1), ...second.splice(0, 1));
    shorts = [];
  };
  for (const index of order) {
    if (fixtures[index].mode === "full") {
      flush();
      paired.push(index);
    } else shorts.push(index);
  }
  flush();
  return paired;
}

// --- Table des plateaux par défaut ---

// Ce qui distingue un plateau, quels que soient ses clubs : qui rencontre qui, pendant combien de temps, sur combien
// de terrains. Quand tous les matchs ont la même durée, elle ne change rien : le même ordre convient au match sec et à
// l'aller-retour. Les équipes y sont numérotées dans l'ordre de leur première rencontre.
export function describeBoard(fixtures, terrains) {
  const teams = teamIds(fixtures);
  const isUniform = fixtures.every(({ mode }) => mode === fixtures[0].mode);
  return `${terrains}${fixtures.map(({ a, b, mode }) => `${teams.indexOf(a)}${teams.indexOf(b)}${isUniform ? "" : mode}`).join("")}`;
}

// Un texte en quelques caractères (FNV-1a, 32 bits).
export function shortHash(text) {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return (hash >>> 0).toString(36);
}

// Le repère d'un plateau ; tools/orders.mjs vérifie que tous diffèrent.
export const boardKey = (fixtures, terrains) => shortHash(describeBoard(fixtures, terrains));

// Un ordre s'écrit en une lettre par rencontre : sa place dans l'ordre de départ (A à Z, puis a à s).
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
export const encodeOrder = (order) => order.map((index) => LETTERS[index]).join("");
export const decodeOrder = (text) => [...text].map((letter) => LETTERS.indexOf(letter));

// La mise en place redemande le même ordre à chaque lettre tapée : on garde les derniers cherchés.
const known = new Map();
const KNOWN_MAX = 40;

function findOrder(fixtures, terrains) {
  const key = boardKey(fixtures, terrains);
  if (ORDERS[key]?.length === fixtures.length) return decodeOrder(ORDERS[key]);
  if (!known.has(key)) {
    if (known.size >= KNOWN_MAX) known.clear();
    known.set(key, searchOrder(fixtures, terrains).order);
  }
  return known.get(key);
}

// Les rencontres dans le meilleur ordre ; les supprimées à la fin. fixtures : dans l'ordre de départ, dont dépend le
// résultat (voir orderFixtures, fixtures.js).
export function arrange(fixtures, terrains) {
  const played = fixtures.filter(({ mode }) => mode !== "off");
  return [...findOrder(played, terrains).map((index) => played[index]), ...fixtures.filter(({ mode }) => mode === "off")];
}
