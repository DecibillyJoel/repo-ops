import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildArtifactPatterns,
  releaseAssetPatterns,
} from "../scripts/assets.mjs";

const configWith = ({ assets = [], pack = "", artifactPaths = [] } = {}) => ({
  release: { enabled: true, assets, packageWorkflow: "" },
  build: { nodeVersion: "22", install: "", test: "", build: "", pack, artifactPaths },
});

test("releaseAssetPatterns adds *.tgz when pack is non-empty", () => {
  const config = configWith({ assets: ["main.js", "manifest.json"], pack: "npm pack" });
  assert.deepEqual(releaseAssetPatterns(config), ["main.js", "manifest.json", "*.tgz"]);
});

test("releaseAssetPatterns does not duplicate *.tgz", () => {
  const config = configWith({ assets: ["main.js", "*.tgz"], pack: "npm pack" });
  assert.deepEqual(releaseAssetPatterns(config), ["main.js", "*.tgz"]);
});

test("releaseAssetPatterns leaves assets unchanged when pack is empty", () => {
  const config = configWith({ assets: ["main.js"], pack: "" });
  assert.deepEqual(releaseAssetPatterns(config), ["main.js"]);
});

test("buildArtifactPatterns returns build.artifactPaths", () => {
  const config = configWith({ artifactPaths: ["dist/**", "README.md"] });
  assert.deepEqual(buildArtifactPatterns(config), ["dist/**", "README.md"]);
});

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const repo = (config) => {
  const root = mkdtempSync(join(tmpdir(), "repo-ops-assets-"));
  tempDirs.push(root);
  mkdirSync(join(root, ".github"), { recursive: true });
  writeFileSync(join(root, ".github", "repo-release.json"), JSON.stringify(config));
  return root;
};

test("assets CLI prints release patterns and artifact patterns", () => {
  const root = repo({
    tagFormat: "v{version}",
    version: { fields: [], lockfile: "none" },
    build: { pack: "npm pack", artifactPaths: ["dist/**"] },
    release: { enabled: true, assets: ["main.js"] },
  });
  const script = join(import.meta.dirname, "..", "scripts", "assets.mjs");
  const release = spawnSync(process.execPath, [script, "--release"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(release.status, 0, release.stderr);
  assert.equal(release.stdout, "main.js\n*.tgz\n");
  const artifacts = spawnSync(process.execPath, [script, "--artifacts"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(artifacts.status, 0, artifacts.stderr);
  assert.equal(artifacts.stdout, "dist/**\n");
});

test("assets CLI fails when no mode is given", () => {
  const script = join(import.meta.dirname, "..", "scripts", "assets.mjs");
  const result = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage/);
});
