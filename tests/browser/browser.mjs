// Navigateur et petit serveur pour les tests d'écran. Playwright vient du projet
// (npm install --no-save playwright) ou de l'installation globale.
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
