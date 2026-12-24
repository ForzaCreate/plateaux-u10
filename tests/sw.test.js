import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { computeVersion, currentVersion, readShell } from "../tools/version.mjs";

test("le service worker enregistre tous les fichiers de l'appli", () => {
  const list = (folder) =>
    readdirSync(new URL(`../${folder}`, import.meta.url), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.name.endsWith(".txt"))
      .map((entry) => `${entry.parentPath}/${entry.name}`.split(new RegExp(`/(?=${folder}/)`)).at(-1).replace(/\/+/g, "/"));
  const files = ["css", "js", "assets"].flatMap(list);
  const editable = ["js/firebase-config.js", "assets/logo.png"];
  const expected = ["./", "manifest.webmanifest", ...files.filter((file) => !editable.includes(file))];
  assert.deepEqual(readShell().sort(), expected.sort());
});

test("le service worker garde exactement les fichiers Firebase que charge store.js", () => {
  const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const store = source("js/store.js");
  const [, sdk] = store.match(/const SDK = "(.*?)"/);
  const loaded = [...store.matchAll(/import\(`\$\{SDK\}(.*?)`\)/g)].map(([, file]) => sdk + file);
  const [, list] = source("sw.js").match(/const SDK_FILES = \[(.*?)\];/s);
  assert.equal(loaded.length, 3);
  assert.deepEqual([...list.matchAll(/"(.*?)"/g)].map(([, url]) => url), loaded);
});

test("VERSION suit le contenu des fichiers : sinon, lancer « npm run version »", () => {
  assert.equal(currentVersion(), computeVersion());
});
