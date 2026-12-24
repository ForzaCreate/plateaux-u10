// Met à jour VERSION dans sw.js : l'empreinte des fichiers que le service worker enregistre.
// Usage : npm run version
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const SW = new URL("sw.js", root);
const VERSION = /const VERSION = "([^"]*)";/;

export const readShell = () =>
  [...readFileSync(SW, "utf8").match(/const SHELL = \[(.*?)\];/s)[1].matchAll(/"(.*?)"/g)].map(([, path]) => path);

export const currentVersion = () => readFileSync(SW, "utf8").match(VERSION)[1];

export function computeVersion() {
  const hash = createHash("sha256");
  for (const path of readShell()) hash.update(readFileSync(new URL(path === "./" ? "index.html" : path, root)));
  return hash.update(readFileSync(SW, "utf8").replace(VERSION, "")).digest("hex").slice(0, 12);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = computeVersion();
  writeFileSync(SW, readFileSync(SW, "utf8").replace(VERSION, `const VERSION = "${version}";`));
  console.log(`sw.js : version ${version}`);
}
