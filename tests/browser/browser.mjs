// Navigateur et petit serveur pour les tests d'écran. Playwright vient du projet
// (npm install --no-save playwright) ou de l'installation globale.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
  ".woff2": "font/woff2", ".webmanifest": "application/manifest+json",
};

function loadPlaywright() {
  try {
    return createRequire(import.meta.url)("playwright");
  } catch {
    return createRequire(`${execSync("npm root -g").toString().trim()}/`)("playwright");
  }
}

export const launchBrowser = () => loadPlaywright().chromium.launch();

// Sert l'appli sous /plateaux/, comme GitHub Pages. overrides : { chemin: texte à la place du fichier }.
// Sans Firebase par défaut, quel que soit le contenu de js/firebase-config.js.
export async function serveApp(overrides = {}) {
  overrides["js/firebase-config.js"] ??= "export default null;";
  const server = http.createServer(async (request, response) => {
    const file = new URL(request.url, "http://local").pathname.replace("/plateaux/", "") || "index.html";
    response.setHeader("access-control-allow-origin", "*"); // comme gstatic.com, qui sert le SDK Firebase
    try {
      const body = overrides[file] ?? (await readFile(path.join(root, file)));
      response.setHeader("content-type", TYPES[path.extname(file)] ?? "text/plain");
      response.end(body);
    } catch {
      response.statusCode = 404;
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, resolve));
  return {
    files: overrides,
    url: `http://localhost:${server.address().port}/plateaux/`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

// Attend que read() renvoie la valeur voulue.
export async function until(read, wanted, label = "") {
  let value;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    value = await read();
    if (value === wanted) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`${label} : attendu ${wanted}, obtenu ${value}`);
}

// --- Écrans ---

const TAP_GUARD = 700; // l'appli ignore les touches doublées juste après un changement d'écran
export const SIZES = [{ width: 390, height: 844 }, { width: 360, height: 600 }];

// SHOTS=dossier/prefixe- enregistre des captures d'écran au passage.
export async function shot(page, name, fullPage = false) {
  if (!process.env.SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${process.env.SHOTS}${name}.png`, fullPage });
}

export async function assertFits(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "défilement horizontal");
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, a, summary, label.check, input[type=text], input[type=password], select")]
      .filter((control) => control.offsetParent)
      .filter((control) => Math.min(control.getBoundingClientRect().height, control.getBoundingClientRect().width) < 55.9)
      .map((control) => control.id || control.className),
  );
  assert.deepEqual(small, [], "cibles trop petites");
}

export const pause = (page) => page.waitForTimeout(TAP_GUARD);
// Répond à une confirmation, une fois passé le délai pendant lequel elle ignore les touches.
export async function answer(page, value) {
  await pause(page);
  await page.click(`#dialog [value=${value}]`);
}
