// Classements d'un plateau (fonctions pures).

// Mi-temps à valider selon le mode de la rencontre (« off » : aucune entrée).
export const REQUIRED_HALVES = { full: ["h1", "h2"], half1: ["h1"], half2: ["h2"] };
const POINTS = { won: 3, drawn: 1, lost: 0 };

// Vrai pour un plateau au format « match sec » : il a des rencontres à jouer, toutes d'une seule période. Le format
// n'est enregistré nulle part, il se lit dans les rencontres. Tout supprimé : aller-retour, le format par défaut.
export function isMatchSec(fixtures) {
  const played = fixtures.filter(({ mode }) => mode !== "off");
  return played.length > 0 && played.every(({ mode }) => mode !== "full");
}

// Score d'une rencontre, ou null tant qu'une mi-temps requise n'est pas validée.
export function matchResult(fixture, scores) {
  const required = REQUIRED_HALVES[fixture.mode];
  if (!required) return null; // « off »
  const halves = required.map((key) => scores?.[fixture.id]?.[key]);
  if (!halves.every((half) => half?.done)) return null;
  return halves.reduce((total, half) => ({ a: total.a + half.a, b: total.b + half.b }), { a: 0, b: 0 });
}

// Une seule mi-temps vaut un demi-match, sauf en match sec où elle est tout le match.
const weightOf = ({ mode }, matchSec) => (mode === "full" || matchSec ? 1 : 0.5);

function addMatch(row, scored, conceded, weight) {
  const outcome = scored > conceded ? "won" : scored < conceded ? "lost" : "drawn";
  row.played += weight;
  row[outcome] += weight;
  row.pts += weight * POINTS[outcome];
  row.tf += scored;
  row.ta += conceded;
  row.diff = row.tf - row.ta;
  row.avg = row.pts / row.played;
}

// played et pts sont des multiples de 0,5, exacts en virgule flottante ; la division arrondit deux fractions
// égales au même nombre (4,5 / 1,5 et 3 / 1). Les égalités se comparent donc sans tolérance.
const perMatch = (row, key) => row[key] / row.played;

// Critères de classement : négatif si p passe avant q, 0 si rien ne les départage.
export const COMPARE = {
  firsts: (p, q) => q.pts - p.pts || q.diff - p.diff || q.tf - p.tf || p.ta - q.ta,
  seconds: (p, q) => COMPARE.firsts(p, q),
  total: (p, q) => COMPARE.firsts(p, q),
  all: (p, q) =>
    q.avg - p.avg ||
    perMatch(q, "diff") - perMatch(p, "diff") ||
    perMatch(q, "tf") - perMatch(p, "tf") ||
    perMatch(p, "ta") - perMatch(q, "ta"),
};

// Les équipes de chaque classement.
const IN_SCOPE = { firsts: (team) => team.isFirst, seconds: (team) => !team.isFirst, total: () => true, all: () => true };
const COUNTS_HALVES = ["total", "all"]; // une seule mi-temps y compte, pour un demi-match

// Vrai si la rencontre compte au classement « scope ». Pour « firsts » et « seconds » : une rencontre complète, ou
// toute rencontre jouée en match sec (matchSec : voir isMatchSec), entre deux équipes de ce classement.
export function countsFor(scope, { a, b, mode }, teams, matchSec = false) {
  const isLongEnough = mode === "full" || (mode !== "off" && (matchSec || COUNTS_HALVES.includes(scope)));
  return isLongEnough && [a, b].every((id) => teams.some((team) => team.id === id && IN_SCOPE[scope](team)));
}

// scope « firsts » : équipes 1 et rencontres entre elles (voir countsFor) ;
// scope « seconds » : de même pour les équipes 2 ;
// scope « total » : toutes les équipes, classées au total des points ;
// scope « all » : toutes les équipes, classées à la moyenne par match.
// fixtures : toutes les rencontres du plateau, car le poids de chacune dépend du format.
export function computeStandings(teams, fixtures, scores, scope) {
  const matchSec = isMatchSec(fixtures);
  const rows = new Map(
    teams
      .filter((team) => IN_SCOPE[scope](team))
      .map((team) => [
        team.id,
        { team, played: 0, won: 0, drawn: 0, lost: 0, pts: 0, tf: 0, ta: 0, diff: 0, avg: 0 },
      ]),
  );

  for (const fixture of fixtures) {
    const result = matchResult(fixture, scores);
    if (!result || !countsFor(scope, fixture, teams, matchSec)) continue;
    const a = rows.get(fixture.a);
    const b = rows.get(fixture.b);
    const weight = weightOf(fixture, matchSec);
    addMatch(a, result.a, result.b, weight);
    addMatch(b, result.b, result.a, weight);
  }

  // Les équipes sans match passent après les autres, dans l'ordre de « teams ».
  const all = [...rows.values()];
  const ranked = all.filter((row) => row.played > 0).sort(COMPARE[scope]);
  return [...ranked, ...all.filter((row) => row.played === 0)];
}
