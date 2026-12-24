// Équipes, rencontres et séries d'un plateau (fonctions pures).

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

// Rang dans l'ordre de jeu.
function rank({ x, y, mode }) {
  if (mode !== "full") return 4;
  if (x.club === y.club) return 3;
  if (x.isFirst && y.isFirst) return 0;
  return x.isFirst || y.isFirst ? 2 : 1;
}

// Ordre proposé, le même quel que soit le rang de saisie des clubs. Les clubs à deux équipes
// passent avant les clubs à une équipe ; entre clubs de même taille, l'ordre de saisie compte.
// Les rencontres suivent alors ces rangs (voir rank) :
//   0. entre équipes 1 ;
//   1. entre équipes 2 ;
//   2. équipe 1 contre équipe 2 ;
//   3. entre équipes d'un même club, si l'exception est cochée ;
//   4. celles d'une seule mi-temps, contre les équipes 2 : chacune termine sa série.
// À 4 ou 5 clubs, aucune demie : le rang 4 reste vide, et l'ordre à rang égal évite qu'une équipe
// joue deux fois de suite (voir spreadOut).
// matchSec : les mêmes rencontres dans le même ordre, chacune d'une seule période.
export function generateFixtures(teams, { sameClub, matchSec = false }) {
  const size = (club) => teams.filter((t) => t.club === club).length;
  const clubIndexes = [...new Set(teams.map((t) => t.club))];
  const singles = clubIndexes.filter((c) => size(c) === 1);
  const doubles = clubIndexes.filter((c) => size(c) === 2);

  const clubOrder = [...doubles, ...singles];
  const place = (team) => clubOrder.indexOf(team.club);
  const ordered = [...teams].sort((p, q) => place(p) - place(q) || p.num - q.num);

  // Une équipe seule face à deux clubs à deux équipes : une mi-temps contre chaque équipe 2.
  const halfModes = new Map();
  if (singles.length === 1 && doubles.length === 2) {
    halfModes.set(`c${doubles[0]}t2`, "half1");
    halfModes.set(`c${doubles[1]}t2`, "half2");
  }

  // x, y : paire rangée dans cet ordre, puis par numéro d'équipe.
  const pairs = [];
  ordered.forEach((x, i) => {
    for (const y of ordered.slice(i + 1)) {
      if (x.club === y.club && !sameClub) continue;
      const hasSingle = size(x.club) === 1 || size(y.club) === 1;
      const mode = (hasSingle && (halfModes.get(x.id) || halfModes.get(y.id))) || "full";
      pairs.push({ x, y, mode });
    }
  });

  // À rang égal : ordre des clubs, puis numéro de l'équipe du second club.
  pairs.sort(
    (p, q) => rank(p) - rank(q) || place(p.x) - place(q.x) || place(p.y) - place(q.y) || p.y.num - q.y.num,
  );

  const played = clubIndexes.length > 3 ? spreadOut(pairs) : pairs;
  return played.map(({ x, y, mode }) => {
    // L'équipe unique d'un club est toujours « a ».
    const swap = size(y.club) === 1 && size(x.club) !== 1;
    const [a, b] = swap ? [y.id, x.id] : [x.id, y.id];
    return { id: `${a}-${b}`, a, b, mode: matchSec ? "half1" : mode };
  });
}

const haveCommonTeam = (p, q) => [p.x, p.y].some((team) => team === q.x || team === q.y);

// Réordonne les rencontres de même rang pour qu'une équipe joue le moins possible deux fois de suite.
// Parmi celles qui conviennent, la plus difficile à placer passe d'abord : celle qui a le moins de
// rencontres sans équipe commune parmi celles qui restent.
function spreadOut(pairs) {
  const pending = [...pairs];
  const ordered = [];
  while (pending.length > 0) {
    const sameRank = pending.filter((pair) => rank(pair) === rank(pending[0]));
    const previous = ordered.at(-1);
    const repeats = (pair) => (previous && haveCommonTeam(previous, pair) ? 1 : 0);
    const companions = (pair) => sameRank.filter((other) => !haveCommonTeam(pair, other)).length;
    const [next] = sameRank.sort((p, q) => repeats(p) - repeats(q) || companions(p) - companions(q));
    ordered.push(next);
    pending.splice(pending.indexOf(next), 1);
  }
  return ordered;
}

export function buildSeries(fixtures) {
  // Les deux rencontres d'une mi-temps se suivent : filtrer par mode
  // revient à remplacer la half1 par la half2 à la même place.
  const serie = (half) => fixtures.filter((f) => f.mode === "full" || f.mode === half).map((f) => f.id);
  return { serie1: serie("half1"), serie2: serie("half2") };
}

// Répartit une série en rotations, sans équipe jouant deux fois en même temps.
export function scheduleRotations(serie, fixtures, terrains) {
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const disjoint = (p, q) => ![q.a, q.b].includes(p.a) && ![q.a, q.b].includes(p.b);
  const pending = [...serie];
  const rotations = [];
  while (pending.length > 0) {
    const rotation = [pending.shift()];
    if (terrains === 2) {
      const first = byId.get(rotation[0]);
      const next = pending.findIndex((id) => disjoint(first, byId.get(id)));
      if (next !== -1) rotation.push(...pending.splice(next, 1));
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
