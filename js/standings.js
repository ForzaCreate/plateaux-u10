// Classements d'un plateau (fonctions pures).

// Mi-temps à valider selon le mode de la rencontre (« off » : aucune entrée).
export const REQUIRED_HALVES = { full: ["h1", "h2"], half1: ["h1"], half2: ["h2"] };
const POINTS = { won: 3, drawn: 1, lost: 0 };

// Score d'une rencontre, ou null tant qu'une mi-temps requise n'est pas validée.
export function matchResult(fixture, scores) {
  const required = REQUIRED_HALVES[fixture.mode];
  if (!required) return null; // « off »
  const halves = required.map((key) => scores?.[fixture.id]?.[key]);
  if (!halves.every((half) => half?.done)) return null;
  return halves.reduce((total, half) => ({ a: total.a + half.a, b: total.b + half.b }), { a: 0, b: 0 });
}

function addMatch(row, scored, conceded) {
  const outcome = scored > conceded ? "won" : scored < conceded ? "lost" : "drawn";
  row.played += 1;
  row[outcome] += 1;
  row.pts += POINTS[outcome];
  row.tf += scored;
  row.ta += conceded;
  row.diff = row.tf - row.ta;
  row.avg = row.pts / row.played;
}

const perMatch = (row, key) => row[key] / row.played;

// Critères de classement : négatif si p passe avant q, 0 si rien ne les départage.
export const COMPARE = {
  firsts: (p, q) => q.pts - p.pts || q.diff - p.diff || q.tf - p.tf || p.ta - q.ta,
  all: (p, q) =>
    q.avg - p.avg ||
    perMatch(q, "diff") - perMatch(p, "diff") ||
    perMatch(q, "tf") - perMatch(p, "tf") ||
    perMatch(p, "ta") - perMatch(q, "ta"),
};

// Vrai si la rencontre compte au classement des équipes 1.
export function countsForFirsts({ a, b, mode }, teams) {
  return mode === "full" && [a, b].every((id) => teams.find((team) => team.id === id)?.isFirst);
}

// scope « firsts » : équipes 1 et rencontres complètes entre elles ;
// scope « all » : toutes les équipes, classées à la moyenne par match.
export function computeStandings(teams, fixtures, scores, scope) {
  const firsts = scope === "firsts";
  const rows = new Map(
    teams
      .filter((team) => !firsts || team.isFirst)
      .map((team) => [
        team.id,
        { team, played: 0, won: 0, drawn: 0, lost: 0, pts: 0, tf: 0, ta: 0, diff: 0, avg: 0 },
      ]),
  );

  for (const fixture of fixtures) {
    if (firsts && !countsForFirsts(fixture, teams)) continue;
    const a = rows.get(fixture.a);
    const b = rows.get(fixture.b);
    const result = matchResult(fixture, scores);
    if (!a || !b || !result) continue;
    addMatch(a, result.a, result.b);
    addMatch(b, result.b, result.a);
  }

  // Les équipes sans match passent après les autres, dans l'ordre de « teams ».
  const all = [...rows.values()];
  const ranked = all.filter((row) => row.played > 0).sort(COMPARE[scope]);
  return [...ranked, ...all.filter((row) => row.played === 0)];
}
