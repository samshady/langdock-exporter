#!/usr/bin/env node
// Builds readable, unminified MV3 bundles for both Chrome/Edge and Firefox.
// Unminified output makes security review (enterprise IT, CWS, Edge Add-ons, Firefox AMO) transparent.

import { build } from "vite";
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const stageDir = resolve(root, "dist/.stage");
const targets = [
  { name: "chrome-edge", manifest: "manifests/chrome-edge.manifest.json" },
  { name: "firefox", manifest: "manifests/firefox.manifest.json" },
];

rmSync(resolve(root, "dist"), { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

const entries = [
  { name: "background", entry: resolve(root, "src/background/index.ts"), format: "es" },
  { name: "content", entry: resolve(root, "src/content/index.ts"), format: "iife" },
  { name: "sidepanel", entry: resolve(root, "src/sidepanel/main.ts"), format: "es" },
  { name: "options", entry: resolve(root, "src/options/main.ts"), format: "es" },
];

for (const item of entries) {
  await build({
    configFile: false,
    root,
    logLevel: "warn",
    build: {
      outDir: stageDir,
      emptyOutDir: false,
      minify: false,
      sourcemap: false,
      lib: {
        entry: item.entry,
        name: `LangdockExporter_${item.name}`,
        formats: [item.format],
        fileName: () => `${item.name}.js`,
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
  });
}

// Copy static Side Panel, Options page, and extension icons into staging.
cpSync(resolve(root, "src/sidepanel/index.html"), resolve(stageDir, "sidepanel.html"));
cpSync(resolve(root, "src/sidepanel/sidepanel.css"), resolve(stageDir, "sidepanel.css"));
cpSync(resolve(root, "src/options/index.html"), resolve(stageDir, "options.html"));
cpSync(resolve(root, "src/options/options.css"), resolve(stageDir, "options.css"));
cpSync(resolve(root, "manifests/icons"), resolve(stageDir, "icons"), { recursive: true });

for (const target of targets) {
  const outDir = resolve(root, "dist", target.name);
  mkdirSync(outDir, { recursive: true });
  cpSync(stageDir, outDir, { recursive: true });
  const manifestRaw = readFileSync(resolve(root, target.manifest), "utf8");
  writeFileSync(resolve(outDir, "manifest.json"), manifestRaw, "utf8");
  console.log(`Built dist/${target.name}`);
}

rmSync(stageDir, { recursive: true, force: true });
