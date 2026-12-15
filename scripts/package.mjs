import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const pkgOutDir = path.join(distDir, "packages");

const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const version = pkg.version;

// 1. Always run a clean build first.
execFileSync(process.execPath, [path.join(rootDir, "scripts/build.mjs")], {
  cwd: rootDir,
  stdio: "inherit",
});

function collectFiles(baseDir, relPrefix = "", filterFn = () => true) {
  const entries = {};
  function walk(dir) {
    for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, dirent.name);
      const rel = path.relative(baseDir, full).replace(/\\/g, "/");
      if (!filterFn(rel, dirent.isDirectory())) continue;
      if (dirent.isDirectory()) {
        walk(full);
      } else {
        const key = relPrefix ? `${relPrefix}/${rel}` : rel;
        entries[key] = new Uint8Array(fs.readFileSync(full));
      }
    }
  }
  walk(baseDir);
  return entries;
}

function validateManifest(manifestPath, target) {
  const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (m.version !== version) {
    throw new Error(`${target} manifest version (${m.version}) !== package.json (${version})`);
  }
  if (!m.description || m.description.length > 132) {
    throw new Error(
      `${target} manifest description exceeds 132-char store limit (${m.description?.length ?? 0} chars)`,
    );
  }
  if (
    !Array.isArray(m.host_permissions) ||
    m.host_permissions.length !== 1 ||
    m.host_permissions[0] !== "https://app.langdock.com/*"
  ) {
    throw new Error(`${target} host_permissions must remain strictly ["https://app.langdock.com/*"]`);
  }
  if (target === "firefox") {
    const dc = m.browser_specific_settings?.gecko?.data_collection_permissions?.required;
    if (!Array.isArray(dc) || !dc.includes("none")) {
      throw new Error('Firefox manifest must declare data_collection_permissions.required: ["none"]');
    }
    if (!m.sidebar_action?.default_panel) {
      throw new Error("Firefox manifest must declare sidebar_action.default_panel");
    }
  }
}

fs.mkdirSync(pkgOutDir, { recursive: true });

const packagedFiles = [];

// 2. Validate & zip Chrome/Edge and Firefox builds.
for (const target of ["chrome-edge", "firefox"]) {
  const targetDir = path.join(distDir, target);
  validateManifest(path.join(targetDir, "manifest.json"), target);
  const files = collectFiles(targetDir);
  const zipped = zipSync(files, { level: 9 });
  const filename = `langdock-exporter-v${version}-${target}.zip`;
  const outPath = path.join(pkgOutDir, filename);
  fs.writeFileSync(outPath, zipped);
  packagedFiles.push({ filename, bytes: zipped });
  console.log(`Packaged ${path.relative(rootDir, outPath)} (${Object.keys(files).length} files, ${(zipped.byteLength / 1024).toFixed(1)} KB)`);
}

// 3. Package reproducible source archive for Firefox AMO review.
const sourceRoots = [
  "src",
  "manifests",
  "scripts",
  "tests",
  "fixtures/sanitized",
];
const sourceFiles = [
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "README.md",
  "PRIVACY.md",
  "CHANGELOG.md",
  "SOURCE-BUILD.md",
  "DESIGN.md",
];

const sourceEntries = {};
for (const relFile of sourceFiles) {
  const full = path.join(rootDir, relFile);
  if (fs.existsSync(full)) {
    sourceEntries[relFile] = new Uint8Array(fs.readFileSync(full));
  }
}
for (const relDir of sourceRoots) {
  const full = path.join(rootDir, relDir);
  if (fs.existsSync(full)) {
    Object.assign(sourceEntries, collectFiles(full, relDir));
  }
}
const sourceZipped = zipSync(sourceEntries, { level: 9 });
const sourceFilename = `langdock-exporter-v${version}-source.zip`;
const sourceOutPath = path.join(pkgOutDir, sourceFilename);
fs.writeFileSync(sourceOutPath, sourceZipped);
packagedFiles.push({ filename: sourceFilename, bytes: sourceZipped });
console.log(
  `Packaged ${path.relative(rootDir, sourceOutPath)} (${Object.keys(sourceEntries).length} files, ${(sourceZipped.byteLength / 1024).toFixed(1)} KB)`,
);

// 4. Write SHA256SUMS.txt for release integrity verification.
const checksumLines = packagedFiles.map(({ filename, bytes }) => {
  const hash = crypto.createHash("sha256").update(bytes).digest("hex");
  return `${hash}  ${filename}`;
});
const sumsPath = path.join(pkgOutDir, "SHA256SUMS.txt");
fs.writeFileSync(sumsPath, checksumLines.join("\n") + "\n", "utf8");
console.log(`Wrote ${path.relative(rootDir, sumsPath)}`);
