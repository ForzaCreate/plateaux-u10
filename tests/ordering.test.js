import test from "node:test";
import assert from "node:assert/strict";
import { buildSeries, buildTeams, generateFixtures, orderFixtures, scheduleRotations, sortByRank } from "../js/fixtures.js";
import { boardKey, compareRatings, createJudge, decodeOrder, encodeOrder, fewestRotations, restBalance, restBounds, searchOrder } from "../js/ordering.js";
import { ORDERS } from "../js/orders.js";
import { TERRAINS } from "../js/state.js";
import { defaultBoards } from "../tools/orders.mjs";
import { SEEDS } from "../tools/seed-orders.mjs";

// --- Toutes les configurations de l'appli ---

const squad = (sizes) => buildTeams(sizes.map((teams, i) => ({ name: `Club ${i + 1}`, teams, color: "#000000" })));
// 1 ou 2 équipes pour chacun des 2 à 5 clubs, dans tous les ordres de saisie.
const SIZES = [2, 3, 4, 5].flatMap((count) =>
  Array.from({ length: 2 ** count }, (_, bits) => Array.from({ length: count }, (_, i) => ((bits >> i) & 1) + 1)),
);
const CONFIGS = SIZES.flatMap((sizes) =>
  [false, true].flatMap((sameClub) =>
    [false, true].flatMap((matchSec) => TERRAINS.map((terrains) => ({ sizes, sameClub, levels: false, matchSec, terrains }))),
  ).concat([false, true].flatMap((matchSec) => TERRAINS.map((terrains) => ({ sizes, sameClub: false, levels: true, matchSec, terrains })))),
);
const isSorted = ({ sizes }) => sizes.every((size, i) => i === 0 || size <= sizes[i - 1]);
const label = ({ sizes, sameClub, levels, matchSec, terrains }) =>
  `${sizes.join("+")}${sameClub ? " même club" : ""}${levels ? " par niveau" : ""}, ${matchSec ? "match sec" : "aller-retour"}, ${terrains} terrain(s)`;
const propose = ({ sizes, ...options }) => generateFixtures(squad(sizes), options);
const PROPOSED = new Map(CONFIGS.map((config) => [config, propose(config)])); // calculées une fois pour tous les tests

// Les séries jouées : { matches, rotations }.
function seriesOf(fixtures, terrains) {
  const { serie1, serie2 } = buildSeries(fixtures);
  return [serie1, serie2]
    .filter((serie) => serie.length > 0)
    .map((serie) => ({
      matches: serie.map((id) => fixtures.find((fixture) => fixture.id === id)),
      rotations: scheduleRotations(serie, fixtures, terrains),
    }));
}

function assertPlayable({ matches, rotations }, terrains, text) {
  assert.deepEqual(rotations.flat().sort(), matches.map(({ id }) => id).sort(), text);
  for (const rotation of rotations) {
    assert.ok(rotation.length <= terrains, text);
    assert.equal(new Set(rotation.flatMap((id) => id.split("-"))).size, 2 * rotation.length, text);
  }
}

// --- Le moins de rotations possible ---

// Vrai si ces matchs tiennent dans « count » rotations : essaie toutes les répartitions, sans rien savoir de
// l'algorithme de l'appli. Deux rotations encore vides se valent : on n'en essaie qu'une.
function fits(matches, count, terrains) {
  const rotations = Array.from({ length: count }, () => ({ games: 0, teams: new Set() }));
  const place = (index) => {
    if (index === matches.length) return true;
    const { a, b } = matches[index];
    for (const rotation of rotations) {
      if (rotation.games < terrains && !rotation.teams.has(a) && !rotation.teams.has(b)) {
        rotation.games += 1;
        rotation.teams.add(a).add(b);
        if (place(index + 1)) return true;
        rotation.games -= 1;
        rotation.teams.delete(a);
        rotation.teams.delete(b);
      }
      if (rotation.games === 0) return false;
    }
    return false;
  };
  return place(0);
}

// Une rotation de moins est-elle possible ? Deux bornes suffisent presque toujours ; sinon, on essaie tout.
function canSaveOne({ matches, rotations }, terrains) {
  const count = rotations.length - 1;
  const games = Map.groupBy(matches.flatMap(({ a, b }) => [a, b]), (id) => id);
  if (count < Math.ceil(matches.length / terrains) || count < Math.max(...[...games.values()].map((list) => list.length))) return false;
  return fits(matches, count, terrains);
}

test(`le moins de rotations possible : ${CONFIGS.length} configurations, minimum vérifié à part`, () => {
  for (const config of CONFIGS) {
    for (const serie of seriesOf(PROPOSED.get(config), config.terrains)) {
      assertPlayable(serie, config.terrains, label(config));
      assert.equal(serie.rotations.length, fewestRotations(serie.matches, config.terrains), label(config));
      assert.equal(canSaveOne(serie, config.terrains), false, label(config));
    }
  }
});

test("fewestRotations : bornes connues", () => {
  const all = (count) => propose({ sizes: Array(count).fill(1), sameClub: false, matchSec: true, terrains: 1 });
  assert.equal(fewestRotations([], 2), 0);
  assert.equal(fewestRotations(all(3), 2), 3, "trois équipes : un match à la fois");
  assert.equal(fewestRotations(all(4), 3), 3, "quatre équipes : deux matchs à la fois");
  assert.equal(fewestRotations(all(5), 3), 5, "cinq équipes : deux matchs à la fois et une au repos");
  assert.equal(fewestRotations(all(5), 1), 10);
});

// Hasard reproductible.
function createDraw(state = 7) {
  return (count) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor(state / 65536) % count;
  };
}

test("rencontres supprimées ou réduites à la main : toujours le minimum de rotations", () => {
  const draw = createDraw();
  for (let round = 0; round < 600; round += 1) {
    const config = { ...CONFIGS[draw(CONFIGS.length)], matchSec: false };
    const share = 1 + draw(6);
    const fixtures = propose(config).map((fixture) => (draw(8) < share ? { ...fixture, mode: ["full", "half1", "off"][draw(3)] } : fixture));
    const ordered = orderFixtures(fixtures, squad(config.sizes), config.terrains);
    const text = `${label(config)} ${JSON.stringify(ordered.map(({ id, mode }) => `${id}:${mode}`))}`;
    for (const serie of seriesOf(ordered, config.terrains)) {
      assertPlayable(serie, config.terrains, text);
      assert.equal(serie.rotations.length, fewestRotations(serie.matches, config.terrains), text);
    }
  }
});

// --- Repos équitables ---

function* permutations(list, start = 0) {
  if (start === list.length) yield list;
  for (let i = start; i < list.length; i += 1) {
    [list[start], list[i]] = [list[i], list[start]];
    yield* permutations(list, start + 1);
    [list[start], list[i]] = [list[i], list[start]];
  }
}

test("restBalance : attente (début et fin de série compris), matchs d'affilée, écart d'attente, carrés", () => {
  const fixtures = ["A-B", "A-C", "B-C", "D-E"].map((id) => ({ id, a: id[0], b: id[2] }));
  // A : xx.. ; B : x..x ; C : .x.x ; D et E : ..x.
  assert.deepEqual(restBalance([[["A-B"], ["A-C"], ["D-E"], ["B-C"]]], fixtures), { wait: 2, run: 2, waitGap: 1, waitSquares: 4 + 4 + 2 + 5 + 5 });
  // A : xx. ; B : x.x ; C : .xx ; D et E : x..
  assert.deepEqual(restBalance([[["A-B", "D-E"], ["A-C"], ["B-C"]]], fixtures), { wait: 2, run: 2, waitGap: 1, waitSquares: 1 + 1 + 1 + 4 + 4 });
  assert.deepEqual(restBalance([[["D-E"]]], fixtures), { wait: 0, run: 1, waitGap: 0, waitSquares: 0 });
  assert.deepEqual(restBalance([], fixtures), { wait: 0, run: 0, waitGap: 0, waitSquares: 0 });
});

const wholeBalance = (fixtures, terrains) => restBalance(seriesOf(fixtures, terrains).map(({ rotations }) => rotations), fixtures);

test("la pause entre les deux séries : ni attente, ni enchaînement ne la traverse ; sans match dans une série, une équipe n'y attend pas", () => {
  const fixtures = ["A-B", "C-D"].map((id) => ({ id, a: id[0], b: id[2] }));
  // C et D jouent juste avant et juste après la pause ; A et B attendent une rotation avant, une autre après.
  assert.deepEqual(restBalance([[["A-B"], ["C-D"]], [["C-D"], ["A-B"]]], fixtures), { wait: 1, run: 1, waitGap: 0, waitSquares: 8 });
  assert.deepEqual(restBalance([[["A-B"], ["C-D"]], [["A-B"]]], fixtures), { wait: 1, run: 1, waitGap: 0, waitSquares: 4 });
});

// La plus longue attente, mesurée sans restBalance ni le juge : pour chaque équipe et chaque série, les rotations où
// elle joue, avec une rotation fictive juste avant et juste après la série.
function longestWait(fixtures, terrains) {
  return Math.max(
    ...seriesOf(fixtures, terrains).flatMap(({ matches, rotations }) =>
      [...new Set(matches.flatMap(({ a, b }) => [a, b]))].map((team) => {
        const played = [-1, ...rotations.flatMap((rotation, index) => (rotation.join("-").includes(team) ? [index] : [])), rotations.length];
        return Math.max(...played.slice(1).map((index, i) => index - played[i] - 1));
      }),
    ),
  );
}

// Sur 1 terrain, avec n équipes qui jouent autant l'une que l'autre, chacune joue une rotation sur n/2 : une attente de
// n/2 rotations suffit, à peine plus que l'attente moyenne (n/2 - 1). C'est aussi le minimum (voir restBounds).
test("sur 1 terrain, aucune équipe n'attend longtemps, ni avant son premier match, ni après le dernier", () => {
  for (const [sizes, levels, most] of [[[2, 2, 2], false, 3], [[2, 2, 2, 2], false, 4], [[2, 2, 2, 2, 2], false, 5], [[2, 2, 2, 2, 2], true, 5]]) {
    for (const matchSec of [false, true]) {
      const config = { sizes, sameClub: false, levels, matchSec, terrains: 1 };
      assert.ok(longestWait(propose(config), 1) <= most, `${label(config)} : ${longestWait(propose(config), 1)}`);
    }
  }
});

test("un ordre qui laisse une équipe six rotations avant son premier match ne passe pas devant une attente de trois entre les matchs", () => {
  const teams = squad([2, 2, 2]);
  const fixtures = sortByRank(propose({ sizes: [2, 2, 2], sameClub: false, matchSec: true, terrains: 1 }), teams);
  const judge = createJudge(fixtures, 1);
  const lateStart = (
    "c0t1-c1t1 c0t1-c2t1 c0t1-c2t2 c1t1-c2t1 c0t1-c1t2 c1t1-c2t2 c0t2-c2t1 c1t2-c2t2 c0t2-c1t1 c1t2-c2t1 c0t2-c2t2 c0t2-c1t2"
  ).split(" ").map((id) => fixtures.findIndex((fixture) => fixture.id === id));
  // Entre deux matchs, cet ordre n'attend que deux rotations ; mais une équipe en attend six au début ou à la fin.
  const inside = teams.map(({ id }) => {
    const played = lateStart.flatMap((index, rotation) => (fixtures[index].id.includes(id) ? [rotation] : []));
    return Math.max(...played.slice(1).map((rotation, i) => rotation - played[i] - 1));
  });
  assert.equal(Math.max(...inside), 2);
  const [late, proposed] = [judge(lateStart), judge(decodeOrder(ORDERS[boardKey(fixtures, 1)]))];
  assert.ok(late.wait >= 6);
  assert.equal(proposed.wait, 3);
  assert.ok(compareRatings(proposed, late) < 0);
});

// Paires de matchs joués dans un ordre en première série et dans l'autre en seconde.
function countFlips(fixtures, terrains) {
  const [first, second] = seriesOf(fixtures, terrains).map(({ rotations }) => new Map(rotations.flatMap((ids, index) => ids.map((id) => [id, index]))));
  if (!second) return 0;
  const both = [...first.keys()].filter((id) => second.has(id));
  return both.flatMap((p, i) => both.slice(i + 1).filter((q) => Math.sign(first.get(p) - first.get(q)) * Math.sign(second.get(p) - second.get(q)) === -1)).length;
}

test("le juge de la recherche mesure chaque série à part, comme restBalance, et compte les inversions", () => {
  const draw = createDraw(11);
  let split = 0;
  for (let round = 0; round < 400; round += 1) {
    const config = CONFIGS[draw(CONFIGS.length)];
    const modes = ["full", "half1", "half2"];
    const fixtures = PROPOSED.get(config).map((fixture) => (config.matchSec || draw(4) > 0 ? fixture : { ...fixture, mode: modes[draw(3)] }));
    const order = fixtures.map((_, index) => index).sort(() => draw(3) - 1);
    const { wait, run, waitGap, waitSquares, early, flips } = createJudge(fixtures, config.terrains)(order);
    const played = order.map((index) => fixtures[index]);
    assert.equal(wait, longestWait(played, config.terrains), label(config));
    assert.deepEqual({ wait, run, waitGap, waitSquares }, wholeBalance(played, config.terrains), label(config));
    assert.equal(early, halvesAdvance(played, config.terrains), label(config));
    assert.equal(flips, countFlips(played, config.terrains), label(config));
    split += flips > 0;
  }
  assert.ok(split > 20);
});

// Rotations jouées après les demies de leur série, additionnées.
function halvesAdvance(fixtures, terrains) {
  if (!fixtures.some(({ mode }) => mode === "full")) return 0;
  return seriesOf(fixtures, terrains).reduce((sum, { matches, rotations }) => {
    const halves = matches.filter(({ mode }) => mode.startsWith("half"));
    return sum + halves.reduce((total, { id }) => total + rotations.length - 1 - rotations.findIndex((rotation) => rotation.includes(id)), 0);
  }, 0);
}

// Critères de l'organisateur, du plus au moins important (voir ordering.js).
function rate(fixtures, terrains) {
  const { wait, run, waitGap, waitSquares } = wholeBalance(fixtures, terrains);
  const rotations = seriesOf(fixtures, terrains).reduce((sum, serie) => sum + serie.rotations.length, 0);
  return [rotations, countFlips(fixtures, terrains), wait, run, waitGap, waitSquares, halvesAdvance(fixtures, terrains)];
}
const isBetter = (p, q) => {
  const index = p.findIndex((value, i) => value !== q[i]);
  return index !== -1 && p[index] < q[index];
};

test("petits plateaux : aucun ordre n'est plus équitable, tous essayés", () => {
  let count = 0;
  for (const config of CONFIGS.filter(isSorted)) {
    const fixtures = PROPOSED.get(config);
    if (fixtures.length > 6) continue;
    count += 1;
    const proposed = rate(fixtures, config.terrains);
    for (const order of permutations([...fixtures])) {
      assert.ok(!isBetter(rate(order, config.terrains), proposed), `${label(config)} : ${proposed}`);
    }
  }
  assert.equal(count, 126);
});

// --- Table des plateaux par défaut (js/orders.js) ---

test("table : un ordre complet pour chaque plateau par défaut, jamais moins bon que la recherche faite dans l'appli", () => {
  const boards = defaultBoards();
  assert.deepEqual(Object.keys(ORDERS).sort(), boards.map(({ key }) => key).sort(), "sinon, lancer « npm run orders »");
  for (const { key, label: name, fixtures, terrains } of boards) {
    const order = decodeOrder(ORDERS[key]);
    assert.deepEqual([...order].sort((p, q) => p - q), fixtures.map((_, index) => index), name);
    assert.ok(compareRatings(createJudge(fixtures, terrains)(order), searchOrder(fixtures, terrains).rating) <= 0, name);
  }
});

test("table : jamais moins bonne qu'un ordre connu de tools/seed-orders.mjs", () => {
  const boards = new Map(defaultBoards().map((board) => [board.label, board]));
  for (const [name, seed] of Object.entries(SEEDS)) {
    assert.ok(boards.has(name), `plateau inconnu : ${name}`);
    const { key, fixtures, terrains } = boards.get(name);
    const judge = createJudge(fixtures, terrains);
    assert.deepEqual([...decodeOrder(seed)].sort((p, q) => p - q), fixtures.map((_, index) => index), name);
    assert.ok(compareRatings(judge(decodeOrder(ORDERS[key])), judge(decodeOrder(seed))) <= 0, name);
  }
});

test("table : tous les plateaux de la mise en place y sont, quel que soit l'ordre de saisie des clubs", () => {
  const known = new Set(Object.values(ORDERS));
  const orderOf = (fixtures, teams) => {
    const start = sortByRank(fixtures, teams).map(({ id }) => id);
    return encodeOrder(fixtures.map(({ id }) => start.indexOf(id)));
  };
  for (const config of CONFIGS) assert.ok(known.has(orderOf(PROPOSED.get(config), squad(config.sizes))), label(config));
});

// Attente et matchs d'affilée des plateaux courants : ces ordres existent, ne pas proposer moins bien.
test("table : attente et enchaînement au moins aussi bons que ceux déjà trouvés", () => {
  for (const [sizes, options, wanted] of [
    [[2, 2, 1], { terrains: 1 }, [2, 1]],
    [[2, 2, 1], { terrains: 2 }, [1, 3]],
    [[2, 2, 2], { terrains: 1 }, [3, 1]],
    [[2, 2, 2], { terrains: 2 }, [1, 2]],
    [[2, 2, 2, 1], { terrains: 1 }, [4, 1]],
    [[2, 2, 2, 1], { terrains: 2 }, [2, 2]],
    [[2, 2, 2, 2], { terrains: 1 }, [4, 1]],
    [[2, 2, 2, 2], { terrains: 2 }, [2, 2]],
    [[2, 2, 2, 2, 1], { terrains: 1, matchSec: true }, [4, 2]],
    [[2, 2, 2, 2, 1], { terrains: 1, matchSec: true, sameClub: true }, [4, 2]],
    [[2, 2, 2, 2, 1], { terrains: 2, matchSec: true }, [2, 1]],
    [[2, 2, 2, 2, 2], { terrains: 1 }, [5, 1]],
    [[2, 2, 2, 2, 2], { terrains: 2 }, [2, 1]],
    [[2, 2, 2, 2, 2], { terrains: 3 }, [2, 2]],
    [[2, 2, 2, 2, 2], { terrains: 2, levels: true }, [2, 1]],
  ]) {
    const config = { sizes, sameClub: false, matchSec: false, ...options };
    const { wait, run } = wholeBalance(propose(config), config.terrains);
    assert.ok(wait < wanted[0] || (wait === wanted[0] && run <= wanted[1]), `${label(config)} : ${wait}, ${run}`);
  }
});

test("restBounds : aucun plateau proposé ne fait mieux que la borne ; l'attente l'atteint presque partout", () => {
  let reached = 0;
  for (const config of CONFIGS) {
    const fixtures = PROPOSED.get(config);
    const bounds = seriesOf(fixtures, config.terrains).map(({ matches, rotations }) => restBounds(matches, rotations.length, config.terrains));
    const { wait, run } = wholeBalance(fixtures, config.terrains);
    const [least, shortest] = ["wait", "run"].map((name) => Math.max(...bounds.map((bound) => bound[name])));
    assert.ok(wait >= least && run >= shortest, label(config));
    reached += wait === least;
  }
  assert.ok(reached / CONFIGS.length > 0.75, String(reached / CONFIGS.length));
});

test("les deux séries suivent le même ordre, sur tous les plateaux proposés", () => {
  for (const config of CONFIGS) assert.equal(countFlips(PROPOSED.get(config), config.terrains), 0, label(config));
});

test("à cinq équipes sur 2 terrains, chacune se repose une fois, à tour de rôle", () => {
  const fixtures = propose({ sizes: [1, 1, 1, 1, 1], sameClub: false, matchSec: true, terrains: 2 });
  const [{ rotations }] = seriesOf(fixtures, 2);
  const resting = rotations.map((rotation) => [0, 1, 2, 3, 4].filter((club) => !rotation.join().includes(`c${club}t1`)));
  assert.deepEqual(resting.flat().sort(), [0, 1, 2, 3, 4]);
});

// --- Résultat stable ---

test("même ordre quels que soient l'ordre d'entrée et le rang de saisie des clubs", () => {
  const teams = squad([2, 2, 1, 1]);
  const fixtures = propose({ sizes: [2, 2, 1, 1], sameClub: true, matchSec: false, terrains: 2 });
  assert.deepEqual(orderFixtures([...fixtures].reverse(), teams, 2), fixtures);
  const other = propose({ sizes: [2, 1, 2, 1], sameClub: true, matchSec: false, terrains: 2 });
  const renamed = { c0: "c0", c1: "c2", c2: "c1", c3: "c3" }; // les mêmes clubs, saisis dans un autre ordre
  assert.deepEqual(other.map(({ id }) => id.replace(/c\d/g, (club) => renamed[club])), fixtures.map(({ id }) => id));
});

test("rencontres supprimées à la fin de la liste ; tout supprimé ou aucune rencontre ne casse rien", () => {
  const teams = squad([2, 2]);
  const fixtures = propose({ sizes: [2, 2], sameClub: false, matchSec: false, terrains: 2 });
  const off = (fixture) => ({ ...fixture, mode: "off" });
  const [first, ...others] = fixtures;
  assert.equal(orderFixtures([off(first), ...others], teams, 2).at(-1).id, first.id);
  assert.equal(orderFixtures(fixtures.map(off), teams, 2).length, 4);
  assert.deepEqual(orderFixtures([], teams, 2), []);
});
