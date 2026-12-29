import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, validateConfig } from "../scripts/config.mjs";

const tempDirs = [];
const makeTemp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const legacyBase = {
  upstream: "owner/repo",
  tagFormat: "v{version}",
  versionFields: [{ path: "package.json", field: "version" }],
  lockfile: "package-lock.json",
  install: "npm ci",
  test: "npm test",
  build: "npm run build",
  pack: "",
  assets: ["main.js"],
  nodeVersion: "22",
};

const newBase = {
  tagFormat: "v{version}",
  version: {
    fields: [{ path: "package.json", field: "version" }],
    lockfile: "package-lock.json",
  },
  build: {
    install: "npm ci",
    test: "npm test",
    build: "npm run build",
    artifactPaths: ["dist/**"],
  },
  release: {
    assets: ["main.js"],
  },
};

function writeConfig(root, name, value) {
  mkdirSync(join(root, ".github"), { recursive: true });
  writeFileSync(join(root, ".github", name), JSON.stringify(value));
}

test("maps a legacy fork config to the shared config shape", () => {
  const config = validateConfig(
    {
      ...legacyBase,
      kind: undefined,
      upstream: "owner/repo",
      upstreamBranch: "main",
      assets: ["main.js", "manifest.json"],
    },
    { legacy: true },
  );
  assert.deepEqual(config.version.fields, [
    { path: "package.json", field: "version", format: "json" },
  ]);
  assert.equal(config.version.kind, "fork");
  assert.deepEqual(config.release.assets, ["main.js", "manifest.json"]);
  assert.equal(config.release.enabled, true);
  assert.equal(config.build.install, "npm ci");
  assert.equal(config.build.test, "npm test");
  assert.equal(config.build.build, "npm run build");
  assert.equal(config.build.nodeVersion, "22");
  assert.equal(config.upstream, "owner/repo");
  assert.equal(config.upstreamBranch, "main");
});

test("maps a new config and applies defaults", () => {
  const config = validateConfig(newBase);
  assert.equal(config.version.kind, "semver");
  assert.equal(config.version.prereleaseLabel, "rc");
  assert.equal(config.version.lockfile, "package-lock.json");
  assert.deepEqual(config.version.fields, [
    { path: "package.json", field: "version", format: "json" },
  ]);
  assert.equal(config.build.nodeVersion, "22");
  assert.equal(config.build.install, "npm ci");
  assert.equal(config.build.test, "npm test");
  assert.equal(config.build.build, "npm run build");
  assert.equal(config.build.pack, "");
  assert.deepEqual(config.build.artifactPaths, ["dist/**"]);
  assert.equal(config.release.enabled, true);
  assert.deepEqual(config.release.assets, ["main.js"]);
  assert.equal(config.release.packageWorkflow, "");
  assert.equal(config.upstream, "");
  assert.equal(config.upstreamBranch, "");
});

test("keeps release.enabled false when set, even for fork kind", () => {
  const config = validateConfig(
    { ...legacyBase, release: { enabled: false } },
    { legacy: true },
  );
  assert.equal(config.version.kind, "fork");
  assert.equal(config.release.enabled, false);

  const newConfig = validateConfig({
    ...newBase,
    version: { ...newBase.version, kind: "fork" },
    release: { ...newBase.release, enabled: false },
  });
  assert.equal(newConfig.version.kind, "fork");
  assert.equal(newConfig.release.enabled, false);
});

test("accepts a pkgbuild field with pkgver", () => {
  const config = validateConfig({
    ...newBase,
    version: {
      ...newBase.version,
      fields: [{ path: "packaging/PKGBUILD", format: "pkgbuild", field: "pkgver" }],
    },
  });
  assert.deepEqual(config.version.fields, [
    { path: "packaging/PKGBUILD", field: "pkgver", format: "pkgbuild" },
  ]);
});

test("infers toml format from a pyproject path", () => {
  const config = validateConfig({
    ...newBase,
    version: {
      ...newBase.version,
      lockfile: "none",
      fields: [{ path: "pyproject.toml", field: "project.version" }],
    },
  });
  assert.deepEqual(config.version.fields, [
    { path: "pyproject.toml", field: "project.version", format: "toml" },
  ]);
});

test("rejects addEntry for a toml entry", () => {
  assert.throws(
    () =>
      validateConfig({
        ...newBase,
        version: {
          ...newBase.version,
          fields: [{ path: "pyproject.toml", format: "toml", addEntry: true }],
        },
      }),
    /toml|field|addEntry/,
  );
});

test("maps yaml format and resolves minAppVersionFrom", () => {
  const config = validateConfig({
    ...newBase,
    version: {
      ...newBase.version,
      fields: [
        { path: "manifest.json", field: "version" },
        { path: "versions.json", addEntry: true },
        { path: "app.yaml", field: "version" },
        { path: "other/entry.json", addEntry: true, minAppVersionFrom: "public/manifest.json" },
      ],
    },
  });
  assert.equal(config.version.fields[1].format, "json");
  assert.equal(config.version.fields[1].minAppVersionFrom, "manifest.json");
  assert.equal(config.version.fields[2].format, "yaml");
  assert.equal(config.version.fields[3].minAppVersionFrom, "public/manifest.json");
});

test("resolves minAppVersionFrom to manifest.json when no manifest field exists", () => {
  const config = validateConfig({
    ...newBase,
    version: {
      ...newBase.version,
      fields: [{ path: "versions.json", addEntry: true }],
    },
  });
  assert.equal(config.version.fields[0].minAppVersionFrom, "manifest.json");
});

test("legacy release.enabled ignores release.assets when assets is absent", () => {
  const config = validateConfig(
    {
      ...legacyBase,
      kind: "semver",
      assets: undefined,
      release: { assets: ["main.js"] },
    },
    { legacy: true },
  );
  assert.equal(config.release.enabled, false);
  assert.deepEqual(config.release.assets, []);
});

test("defaults release.enabled from assets or fork kind", () => {
  const minimal = validateConfig({
    tagFormat: "v{version}",
    version: { fields: [], lockfile: "none" },
  });
  assert.equal(minimal.release.enabled, false);
  const withAssets = validateConfig({
    tagFormat: "v{version}",
    version: { fields: [], lockfile: "none" },
    release: { assets: ["main.js"] },
  });
  assert.equal(withAssets.release.enabled, true);
  const fork = validateConfig(
    { ...legacyBase, assets: undefined },
    { legacy: true },
  );
  assert.equal(fork.release.enabled, true);
});

test("the schema allows absent build, release, and version fields", () => {
  const schema = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "schema", "repo-release.schema.json"), "utf8"),
  );
  assert.deepEqual(schema.required, ["tagFormat", "version"]);
  assert.deepEqual(schema.properties.version.required, ["lockfile"]);
});

test("names tagFormat in the error for a bad tagFormat", () => {
  assert.throws(() => validateConfig({ ...newBase, tagFormat: "v{version}-{version}" }), /tagFormat/);
  assert.throws(() => validateConfig({ ...newBase, tagFormat: "v1" }), /tagFormat/);
  assert.throws(() => validateConfig({ ...newBase, tagFormat: "v{version}-{x}" }), /tagFormat/);
});

test("names kind in the error for a bad kind", () => {
  assert.throws(
    () => validateConfig({ ...newBase, version: { ...newBase.version, kind: "calendar" } }),
    /kind/,
  );
});

test("names lockfile in the error for a bad lockfile", () => {
  assert.throws(
    () => validateConfig({ ...newBase, version: { ...newBase.version, lockfile: "yarn.lock" } }),
    /lockfile/,
  );
  assert.throws(
    () => validateConfig({ ...legacyBase, lockfile: "yarn.lock" }, { legacy: true }),
    /lockfile/,
  );
});

test("names field and addEntry in the error for both present", () => {
  assert.throws(
    () =>
      validateConfig({
        ...newBase,
        version: {
          ...newBase.version,
          fields: [{ path: "a.json", field: "version", addEntry: true }],
        },
      }),
    /field.*addEntry|addEntry.*field/,
  );
});

test("names field and addEntry in the error for a missing field", () => {
  assert.throws(
    () =>
      validateConfig({
        ...newBase,
        version: {
          ...newBase.version,
          fields: [{ path: "package.json" }],
        },
      }),
    /field.*addEntry|addEntry.*field/,
  );
});

test("requires format pkgbuild for a PKGBUILD entry", () => {
  assert.throws(
    () =>
      validateConfig({
        ...newBase,
        version: {
          ...newBase.version,
          fields: [{ path: "packaging/PKGBUILD", field: "pkgver" }],
        },
      }),
    /format/,
  );
  assert.throws(
    () =>
      validateConfig({
        ...newBase,
        version: {
          ...newBase.version,
          fields: [{ path: "packaging/PKGBUILD", format: "pkgbuild", addEntry: true }],
        },
      }),
    /pkgbuild|field|addEntry/,
  );
});

test("names format in the error for an unknown path extension", () => {
  assert.throws(
    () =>
      validateConfig({
        ...newBase,
        version: {
          ...newBase.version,
          fields: [{ path: "version.txt", field: "version" }],
        },
      }),
    /format/,
  );
});

test("accepts upstream and upstreamBranch without errors", () => {
  const config = validateConfig({
    ...newBase,
    upstream: "owner/repo",
    upstreamBranch: "develop",
  });
  assert.equal(config.upstream, "owner/repo");
  assert.equal(config.upstreamBranch, "develop");
});

test("names version in the error for a non-object version", () => {
  assert.throws(() => validateConfig({ ...newBase, version: "semver" }), /version/);
  assert.throws(() => validateConfig({ ...newBase, version: [] }), /version/);
});

test("names build in the error for a non-object build", () => {
  assert.throws(() => validateConfig({ ...newBase, build: "npm test" }), /build/);
  assert.throws(() => validateConfig({ ...newBase, build: [] }), /build/);
});

test("names release in the error for a non-object release", () => {
  assert.throws(() => validateConfig({ ...newBase, release: "main.js" }), /release/);
  assert.throws(() => validateConfig({ ...newBase, release: [] }), /release/);
  assert.throws(
    () => validateConfig({ ...legacyBase, release: "main.js" }, { legacy: true }),
    /release/,
  );
});

test("loadConfig prefers repo-release.json over fork-release.json", () => {
  const root = makeTemp("repo-ops-config-");
  writeConfig(root, "fork-release.json", legacyBase);
  writeConfig(root, "repo-release.json", newBase);
  const config = loadConfig(root);
  assert.equal(config.version.kind, "semver");
  assert.equal(config.version.prereleaseLabel, "rc");
});

test("loadConfig reads fork-release.json as a legacy config", () => {
  const root = makeTemp("repo-ops-config-");
  writeConfig(root, "fork-release.json", legacyBase);
  const config = loadConfig(root);
  assert.equal(config.version.kind, "fork");
  assert.equal(config.release.enabled, true);
});

test("loadConfig fails when no config file exists", () => {
  const root = makeTemp("repo-ops-config-");
  assert.throws(() => loadConfig(root), /Cannot find a config file/);
});
