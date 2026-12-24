// Écran : liste des matchs.

import { buildTeams } from "../fixtures.js";
import { buildProgram, currentRotation, escapeHtml as esc, plateauName } from "../ui-helpers.js";
import { halfNote, leftoverNotice, matchesUrl, pitchLine, renderProgram, stateTag, teamBar, teamsOf } from "./common.js";

export function renderMatches(plateau) {
  const { config, scores } = plateau;
  const plan = { ...config, teams: buildTeams(config.clubs) };
  const program = buildProgram(config);
  const halves = program.flatMap(({ half, rotations }) => rotations.flat().map((id) => scores[id]?.[half]));
  const done = halves.filter((half) => half?.done).length;
  const progress =
    done === halves.length
      ? "Toutes les mi-temps sont validées."
      : `${done} mi-temps ${done > 1 ? "validées" : "validée"} sur ${halves.length}`;
  return `
    <section class="page matches">
      <div class="page-head">
        <h1 class="plateau-title">${esc(plateauName(plateau))}</h1>
        <p class="hint">${progress}</p>
        ${pitchLine(done, halves.length)}
      </div>
      ${leftoverNotice(plateau)}
      ${renderProgram(
        program,
        plan,
        (fixture, pitch, half) => renderMatchLink(fixture, pitch, half, plan, scores),
        currentRotation(program, scores),
      )}
    </section>`;
}

function renderMatchLink(fixture, pitch, halfKey, { terrains, teams }, scores) {
  const half = scores[fixture.id]?.[halfKey];
  const [a, b] = teamsOf(fixture, teams);
  const score = (side) => `<span class="team-score">${half ? esc(half[side]) : "–"}</span>`;
  return `
    <a class="match match-link" id="match-${esc(fixture.id)}-${halfKey}" href="${matchesUrl()}/${esc(fixture.id)}/${halfKey}">
      <span class="match-head">
        ${terrains === 2 ? `<span>Terrain ${pitch + 1}</span>` : ""}
        ${stateTag(half)}
      </span>
      <span class="match-teams">${teamBar(a, score("a"))}${teamBar(b, score("b"))}</span>
      ${halfNote(fixture)}
    </a>`;
}
