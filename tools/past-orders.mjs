// Retient les ordres que des versions précédentes de l'appli proposaient, pour qu'un plateau qu'elles ont enregistré ne
// passe pas pour réordonné à la main (voir isPastOrder, js/fixtures.js). À lancer avec le commit de la version en ligne
// avant de publier un nouveau js/orders.js. Usage : npm run past-orders -- <commit> [<commit>…], dans le dépôt git.
// Les empreintes déjà retenues restent.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { orderFingerprint } from "../js/fixtures.js";
import { PAST_ORDERS } from "../js/past-orders.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 });

// Tout ce que la version « commit » propose par défaut : [{ sizes, options, fixtures }].
export async function proposalsOf(commit) {
  const folder = mkdtempSync(path.join(tmpdir(), "version-"));
  try {
    writeFileSync(path.join(folder, "package.json"), `{"type":"module"}`);
    mkdirSync(path.join(folder, "js"));
    const files = git("ls-tree", "--name-only", commit, "js/").trim().split("\n").filter((file) => file.endsWith(".js"));
    for (const file of files) writeFileSync(path.join(folder, file), git("show", `${commit}:${file}`));
    const load = (file) => import(pathToFileURL(path.join(folder, "js", file)));
    const [{ buildTeams, generateFixtures, isByLevel }, { MIN_CLUBS, MAX_CLUBS, TERRAINS = [1, 2] }] = [await load("fixtures.js"), await load("state.js")];
    const proposals = [];
    for (let count = MIN_CLUBS; count <= MAX_CLUBS; count += 1) {
      for (let bits = 0; bits < 2 ** count; bits += 1) {
        const sizes = Array.from({ length: count }, (_, club) => 2 - ((bits >> club) & 1));
        const teams = buildTeams(sizes.map((size, club) => ({ name: `Club ${club + 1}`, teams: size, color: "#000000" })));
        for (const pairing of [{ sameClub: false }, { sameClub: true }, ...(isByLevel ? [{ sameClub: false, levels: true }] : [])]) {
          for (const matchSec of [false, true]) {
            for (const terrains of TERRAINS) {
              const options = { ...pairing, matchSec, terrains };
              proposals.push({ sizes, options, teams, fixtures: generateFixtures(teams, options) });
            }
          }
        }
      }
    }
    return proposals;
  } finally {
    rmSync(folder, { recursive: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const known = new Set(PAST_ORDERS);
  for (const commit of process.argv.slice(2)) {
    const before = known.size;
    for (const { fixtures, teams } of await proposalsOf(commit)) known.add(orderFingerprint(fixtures, teams));
    console.log(`${commit} : ${known.size - before} ordres de plus`);
  }
  const lines = [...known].sort().join(" ").match(/.{1,110}(?: |$)/g).map((line) => `  "${line}"`);
  const text = `// Généré par tools/past-orders.mjs : ne pas modifier à la main. Empreintes (orderFingerprint, fixtures.js) des ordres que
// les versions précédentes proposaient.
export const PAST_ORDERS = new Set((
${lines.join(" +\n")}
).split(" "));
`;
  writeFileSync(new URL("../js/past-orders.js", import.meta.url), text);
  console.log(`js/past-orders.js : ${known.size} ordres, ${(text.length / 1024).toFixed(1)} Ko`);
}
