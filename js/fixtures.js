// Équipes, rencontres et séries d'un plateau (fonctions pures).

import { arrange, shortHash } from "./ordering.js";
import { PAST_ORDERS } from "./past-orders.js";
import { isMatchSec } from "./standings.js";

export const NOISY_COLORS = { t1: "#0072cf", t2: "#15803d" };

// Couleurs proposées aux autres clubs.
// Les plus éloignées possible à l'œil les unes des autres, de leur teinte d'équipe 2 (lighten), du bleu et du
// vert de Noisy : tests/fixtures.test.js mesure la distance minimale. À vérifier là avant d'en changer une.
export const PALETTE = [
  "#c01122", // rouge
  "#f26a1b", // orange
  "#f2c200", // jaune
  "#a000d7", // violet
  "#fb2596", // rose
  "#0fa3b1", // turquoise
  "#56a80f", // vert pomme
  "#560522", // bordeaux
  "#633803", // marron
  "#000000", // noir
];

// Rouge, vert et bleu d'une couleur #rgb ou #rrggbb, de 0 à 255.
function channels(hex) {
  let digits = hex.slice(1);
  if (digits.length === 3) digits = [...digits].map((d) => d + d).join("");
  return digits.match(/../g).map((pair) => parseInt(pair, 16));
}

// Luminance relative, de 0 (noir) à 1 (blanc).
export function luminance(hex) {
  const [r, g, b] = channels(hex)
    .map((value) => value / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Teinte de l'équipe 2 : la couleur du club mélangée à du blanc ; renvoie #rrggbb. Plus la couleur est
// claire, plus il faut de blanc pour que la différence se voie.
export function lighten(hex) {
  const ratio = 0.35 + 0.35 * Math.sqrt(luminance(hex));
  const mixed = channels(hex).map((value) => Math.round(value + (255 - value) * ratio));
  return `#${mixed.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

export function buildTeams(clubs) {
  return clubs.flatMap((club, index) => {
    const nums = club.teams === 2 ? [1, 2] : [1];
    return nums.map((num) => {
      let color;
      if (index === 0) color = NOISY_COLORS[`t${num}`];
      else color = num === 1 ? club.color : lighten(club.color);
      return {
        id: `c${index}t${num}`,
        club: index,
        num,
        name: club.teams === 2 ? `${club.name} ${num}` : club.name,
        color,
        isFirst: num === 1,
      };
    });
  });
}

// Les équipes rangées sans tenir compte du rang de saisie des clubs : les clubs à deux équipes passent avant les
// clubs à une équipe ; entre clubs de même taille, l'ordre de saisie compte.
function sortTeams(teams) {
  const clubs = [...new Set(teams.map((team) => team.club))];
  const size = (club) => teams.filter((team) => team.club === club).length;
  const place = (club) => clubs.indexOf(club) + (size(club) === 1 ? clubs.length : 0);
  return [...teams].sort((p, q) => place(p.club) - place(q.club) || p.num - q.num);
}

// Rang d'une rencontre dans l'ordre de départ :
//   0. entre équipes 1 ;
//   1. entre équipes 2 ;
//   2. équipe 1 contre équipe 2 ;
//   3. entre équipes d'un même club ;
//   4. celles d'une seule mi-temps.
function rank({ x, y, isHalf }) {
  if (isHalf) return 4;
  if (x.club === y.club) return 3;
  if (x.isFirst && y.isFirst) return 0;
  return x.isFirst || y.isFirst ? 2 : 1;
}

// Les rencontres rangées par rang : l'ordre d'où part la recherche. Pour 2 + 2 + 1, c'est celui donné par
// l'organisateur.
export function sortByRank(fixtures, teams) {
  const matchSec = isMatchSec(fixtures);
  const sorted = sortTeams(teams);
  const clubs = [...new Set(sorted.map((team) => team.club))];
  const place = ({ club }) => clubs.indexOf(club);
  const pairs = fixtures.map((fixture) => {
    const [x, y] = sorted.filter(({ id }) => id === fixture.a || id === fixture.b);
    const pair = { x, y, isHalf: fixture.mode.startsWith("half") && !matchSec };
    return { fixture, criteria: [rank(pair), place(x), place(y), y.num, x.num] };
  });
  pairs.sort((p, q) => {
    const index = p.criteria.findIndex((value, i) => value !== q.criteria[i]);
    return index === -1 ? 0 : p.criteria[index] - q.criteria[index];
  });
  return pairs.map(({ fixture }) => fixture);
}

// Ordre proposé pour ces rencontres, telles qu'elles sont (durée, supprimées ou non) : voir ordering.js. Il ne dépend
// ni de leur ordre actuel, ni du rang de saisie des clubs.
export const orderFixtures = (fixtures, teams, terrains) => arrange(sortByRank(fixtures, teams), terrains);

// Empreinte de l'ordre des rencontres : qui rencontre qui, l'un après l'autre, sans tenir compte des durées, des
// suppressions, ni du rang de saisie des clubs.
export function orderFingerprint(fixtures, teams) {
  const sorted = sortTeams(teams).map(({ id }) => id);
  return shortHash(fixtures.map(({ a, b }) => [sorted.indexOf(a), sorted.indexOf(b)].sort().join("")).join(" "));
}

// Vrai si une version précédente de l'appli proposait cet ordre : il n'a pas été choisi à la main.
export const isPastOrder = (fixtures, teams) => PAST_ORDERS.has(orderFingerprint(fixtures, teams));

// Les rencontres proposées, dans l'ordre proposé (voir orderFixtures).
export const generateFixtures = (teams, { terrains = 2, ...pairing }) => orderFixtures(pairFixtures(teams, pairing), teams, terrains);

// Vrai pour un plateau « par niveau » : les équipes 1 se rencontrent entre elles, les équipes 2 entre elles. Seul
// endroit qui en décide ; config : la mise en place, ou son brouillon. Champ absent : « Toutes les équipes ».
export const isByLevel = ({ levels }) => levels === true;

// Vrai si la rencontre oppose une équipe 1 à une équipe 2 (même club compris).
export const isAcrossLevels = ({ a, b }) => a.slice(-2) !== b.slice(-2);

// Jusqu'à ce nombre d'équipes, tout le monde se rencontre, même deux équipes d'un même club.
const ALL_MEET = 4;

export const everyoneMeets = (teams) => teams.length <= ALL_MEET;

// Vrai pour deux équipes d'un même club.
export const isOwnClub = ({ a, b }) => a.slice(0, 2) === b.slice(0, 2);

// Qui rencontre qui, et pendant combien de temps, sans ordre particulier. Une nouvelle façon d'apparier les équipes
// s'ajoute ici et dans DIMENSIONS (tools/orders.mjs).
// matchSec : les mêmes rencontres, chacune d'une seule période. levels : par niveau (voir isByLevel) ; sameClub ne
// compte alors pas, et aucune rencontre n'est réduite à une mi-temps.
export function pairFixtures(teams, { sameClub, matchSec = false, levels }) {
  const sorted = sortTeams(teams);
  const size = (club) => teams.filter((team) => team.club === club).length;
  const sizes = [...new Set(sorted.map((team) => team.club))].map(size);
  const ownClubMeets = sameClub || everyoneMeets(teams);
  const canMeet = isByLevel({ levels }) ? (x, y) => x.num === y.num : (x, y) => ownClubMeets || x.club !== y.club;

  // Seul 2 + 2 + 1 a des rencontres d'une seule mi-temps : l'équipe seule y joue une rencontre de plus que les autres, et
  // n'affronte chaque équipe 2 que dans une série. Si tout le monde se rencontre, chacun joue déjà autant.
  const hasHalves = !ownClubMeets && sizes.join() === "2,2,1";
  const isShort = (x, y) => hasHalves && x.num === 2 && size(y.club) === 1;
  const halfMode = (second) => (second.club === sorted[0].club ? "half1" : "half2");

  return sorted.flatMap((x, index) =>
    sorted
      .slice(index + 1)
      .filter((y) => canMeet(x, y))
      .map((y) => {
        // L'équipe unique d'un club est toujours « a ».
        const isSingle = size(y.club) === 1;
        const [a, b] = isSingle && size(x.club) !== 1 ? [y.id, x.id] : [x.id, y.id];
        const mode = matchSec ? "half1" : isShort(x, y) ? halfMode(x) : "full";
        return { id: `${a}-${b}`, a, b, mode };
      }),
  );
}

export function buildSeries(fixtures) {
  // Les deux rencontres d'une mi-temps se suivent : filtrer par mode
  // revient à remplacer la half1 par la half2 à la même place.
  const serie = (half) => fixtures.filter((f) => f.mode === "full" || f.mode === half).map((f) => f.id);
  return { serie1: serie("half1"), serie2: serie("half2") };
}

// Répartit une série en rotations d'une rencontre par terrain au plus, sans équipe jouant deux fois en même temps.
export function scheduleRotations(serie, fixtures, terrains) {
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const disjoint = (p, q) => ![q.a, q.b].includes(p.a) && ![q.a, q.b].includes(p.b);
  const pending = [...serie];
  const rotations = [];
  while (pending.length > 0) {
    const rotation = [pending.shift()];
    while (rotation.length < terrains) {
      const next = pending.findIndex((id) => rotation.every((other) => disjoint(byId.get(other), byId.get(id))));
      if (next === -1) break;
      rotation.push(...pending.splice(next, 1));
    }
    rotations.push(rotation);
  }
  return rotations;
}

// Équipes qui ne jouent pas pendant la rotation.
export function restingTeams(rotation, fixtures, teams) {
  const playing = new Set(
    fixtures.filter((f) => rotation.includes(f.id)).flatMap((f) => [f.a, f.b]),
  );
  return teams.filter((t) => !playing.has(t.id));
}
