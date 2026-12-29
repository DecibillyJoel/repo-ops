import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readFieldVersions,
  requireAgreedVersion,
  verifyVersionMatches,
  writeVersionFiles,
} from "../scripts/version-files.mjs";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const repo = (files) => {
  const root = mkdtempSync(join(tmpdir(), "repo-ops-version-files-"));
  tempDirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

const configOf = (fields, lockfile = "none") => ({ version: { fields, lockfile } });

test("writes JSON fields, a YAML field, and a versions entry", () => {
  const root = repo({
    "manifest.json": JSON.stringify({ version: "0.1.2", minAppVersion: "1.7.2" }),
    "package.json": JSON.stringify({ version: "0.1.2" }),
    "versions.json": JSON.stringify({ "0.1.1": "1.5.0", "0.1.2": "1.7.2" }),
    ".hermes-plugin/plugin.yaml": "name: x\nversion: 0.1.2\ndescription: y\n",
    ".claude-plugin/marketplace.json": JSON.stringify({ plugins: [{ version: "0.1.2" }] }),
  });
  const config = configOf([
    { path: "manifest.json", field: "version", format: "json" },
    { path: "package.json", field: "version", format: "json" },
    { path: "versions.json", addEntry: true, format: "json", minAppVersionFrom: "manifest.json" },
    { path: ".hermes-plugin/plugin.yaml", field: "version", format: "yaml" },
    { path: ".claude-plugin/marketplace.json", field: "plugins.0.version", format: "json" },
  ]);
  const changed = writeVersionFiles({ root, config, version: "0.1.3-fork.1" });

  assert.deepEqual(changed, config.version.fields.map((field) => field.path));
  assert.equal(
    JSON.parse(readFileSync(join(root, "manifest.json"), "utf8")).version,
    "0.1.3-fork.1",
  );
  assert.equal(
    JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
    "0.1.3-fork.1",
  );
  const versions = JSON.parse(readFileSync(join(root, "versions.json"), "utf8"));
  assert.deepEqual(versions, { "0.1.1": "1.5.0", "0.1.2": "1.7.2", "0.1.3-fork.1": "1.7.2" });
  const yaml = readFileSync(join(root, ".hermes-plugin/plugin.yaml"), "utf8");
  assert.match(yaml, /^version: 0\.1\.3-fork\.1$/m);
  assert.match(yaml, /^description: y$/m);
  assert.equal(
    JSON.parse(readFileSync(join(root, ".claude-plugin/marketplace.json"), "utf8")).plugins[0]
      .version,
    "0.1.3-fork.1",
  );
});

test("an addEntry field reads minAppVersion from minAppVersionFrom", () => {
  const root = repo({
    "public/manifest.json": JSON.stringify({ version: "1.0.0", minAppVersion: "2.3.4" }),
    "versions.json": JSON.stringify({}),
  });
  const config = configOf([
    {
      path: "versions.json",
      addEntry: true,
      format: "json",
      minAppVersionFrom: "public/manifest.json",
    },
  ]);
  writeVersionFiles({ root, config, version: "1.1.0" });
  assert.deepEqual(JSON.parse(readFileSync(join(root, "versions.json"), "utf8")), {
    "1.1.0": "2.3.4",
  });
});

test("an addEntry field defaults minAppVersionFrom to manifest.json", () => {
  const root = repo({
    "manifest.json": JSON.stringify({ version: "1.0.0", minAppVersion: "1.9.0" }),
    "versions.json": JSON.stringify({}),
  });
  const config = configOf([{ path: "versions.json", addEntry: true, format: "json" }]);
  writeVersionFiles({ root, config, version: "1.0.1" });
  assert.deepEqual(JSON.parse(readFileSync(join(root, "versions.json"), "utf8")), {
    "1.0.1": "1.9.0",
  });
});

test("an empty version fields list writes nothing", () => {
  const root = repo({ "README.md": "x\n" });
  assert.deepEqual(
    writeVersionFiles({ root, config: configOf([]), version: "0.6.1-fork.1" }),
    [],
  );
});

test("a missing declared field throws and names the path", () => {
  const root = repo({ "package.json": JSON.stringify({ name: "x" }) });
  assert.throws(
    () =>
      writeVersionFiles({
        root,
        config: configOf([{ path: "package.json", field: "version", format: "json" }]),
        version: "1.0.1-fork.1",
      }),
    /package\.json/,
  );
});

test("an addEntry field without a minAppVersion throws", () => {
  const root = repo({
    "versions.json": JSON.stringify({}),
    "manifest.json": JSON.stringify({ version: "1.0.0" }),
  });
  assert.throws(
    () =>
      writeVersionFiles({
        root,
        config: configOf([
          {
            path: "versions.json",
            addEntry: true,
            format: "json",
            minAppVersionFrom: "manifest.json",
          },
        ]),
        version: "1.0.1-fork.1",
      }),
    /minAppVersion/,
  );
});

test("a YAML file with no version line throws", () => {
  const root = repo({ "plugin.yaml": "name: x\n" });
  assert.throws(
    () =>
      writeVersionFiles({
        root,
        config: configOf([{ path: "plugin.yaml", field: "version", format: "yaml" }]),
        version: "1.0.1-fork.1",
      }),
    /plugin\.yaml/,
  );
});

test("a pkgbuild field changes pkgver and keeps the rest of the PKGBUILD", () => {
  const root = repo({
    "packaging/PKGBUILD": "pkgname=demo\npkgver=0.1.4\npkgrel=1\narch=('any')\n",
  });
  const config = configOf([{ path: "packaging/PKGBUILD", format: "pkgbuild", field: "pkgver" }]);
  const changed = writeVersionFiles({ root, config, version: "0.2.0" });
  assert.deepEqual(changed, ["packaging/PKGBUILD"]);
  assert.equal(
    readFileSync(join(root, "packaging/PKGBUILD"), "utf8"),
    "pkgname=demo\npkgver=0.2.0\npkgrel=1\narch=('any')\n",
  );
});

test("a PKGBUILD with no pkgver line throws", () => {
  const root = repo({ "packaging/PKGBUILD": "pkgname=demo\npkgrel=1\n" });
  assert.throws(
    () =>
      writeVersionFiles({
        root,
        config: configOf([{ path: "packaging/PKGBUILD", format: "pkgbuild", field: "pkgver" }]),
        version: "0.2.0",
      }),
    /PKGBUILD/,
  );
});

test("keeps the tab indentation of the existing JSON files", () => {
  const manifest = '{\n\t"version": "0.1.2",\n\t"minAppVersion": "1.7.2"\n}\n';
  const versions = '{\n\t"0.1.2": "1.7.2"\n}\n';
  const root = repo({ "manifest.json": manifest, "versions.json": versions });
  writeVersionFiles({
    root,
    config: configOf([
      { path: "manifest.json", field: "version", format: "json" },
      {
        path: "versions.json",
        addEntry: true,
        format: "json",
        minAppVersionFrom: "manifest.json",
      },
    ]),
    version: "0.1.3-fork.1",
  });
  assert.equal(
    readFileSync(join(root, "manifest.json"), "utf8"),
    '{\n\t"version": "0.1.3-fork.1",\n\t"minAppVersion": "1.7.2"\n}\n',
  );
  assert.equal(
    readFileSync(join(root, "versions.json"), "utf8"),
    '{\n\t"0.1.2": "1.7.2",\n\t"0.1.3-fork.1": "1.7.2"\n}\n',
  );
});

test("keeps the two-space indentation of the existing JSON files", () => {
  const root = repo({ "package.json": '{\n  "version": "0.1.2"\n}\n' });
  writeVersionFiles({
    root,
    config: configOf([{ path: "package.json", field: "version", format: "json" }]),
    version: "0.1.3-fork.1",
  });
  assert.equal(
    readFileSync(join(root, "package.json"), "utf8"),
    '{\n  "version": "0.1.3-fork.1"\n}\n',
  );
});

test("a YAML field uses entry.field and keeps quotes", () => {
  const root = repo({ "plugin.yaml": 'name: x\nrelease_version: "1.2.3"\n' });
  const config = configOf([
    { path: "plugin.yaml", field: "release_version", format: "yaml" },
  ]);
  assert.deepEqual(readFieldVersions({ root, config }), [
    { path: "plugin.yaml", field: "release_version", version: "1.2.3" },
  ]);
  writeVersionFiles({ root, config, version: "1.2.4" });
  assert.equal(readFileSync(join(root, "plugin.yaml"), "utf8"), 'name: x\nrelease_version: "1.2.4"\n');
});

test("a single-quoted YAML version is read without quotes", () => {
  const root = repo({ "plugin.yaml": "name: x\nversion: '1.2.3'\n" });
  const config = configOf([{ path: "plugin.yaml", field: "version", format: "yaml" }]);
  assert.equal(readFieldVersions({ root, config })[0].version, "1.2.3");
  writeVersionFiles({ root, config, version: "1.2.4" });
  assert.equal(readFileSync(join(root, "plugin.yaml"), "utf8"), "name: x\nversion: '1.2.4'\n");
});

test("writeVersionFiles reports only changed paths and removes duplicates", () => {
  const root = repo({ "package.json": JSON.stringify({ version: "1.0.0" }) });
  const config = configOf([
    { path: "package.json", field: "version", format: "json" },
    { path: "package.json", field: "version", format: "json" },
  ]);
  assert.deepEqual(writeVersionFiles({ root, config, version: "1.0.1" }), ["package.json"]);
  assert.deepEqual(writeVersionFiles({ root, config, version: "1.0.1" }), []);
});

test("a TOML field changes the version in its table and keeps the rest", () => {
  const pyproject = [
    "[build-system]",
    'requires = ["setuptools>=61"]',
    "",
    "[project]",
    'name = "location-moving"',
    'version = "0.1.0" # release',
    'description = "x"',
    "",
    "[tool.other]",
    'version = "9.9.9"',
    "",
  ].join("\n");
  const root = repo({ "pyproject.toml": pyproject });
  const config = configOf([
    { path: "pyproject.toml", format: "toml", field: "project.version" },
  ]);
  assert.deepEqual(readFieldVersions({ root, config }), [
    { path: "pyproject.toml", field: "project.version", version: "0.1.0" },
  ]);
  assert.deepEqual(writeVersionFiles({ root, config, version: "0.2.0" }), ["pyproject.toml"]);
  const text = readFileSync(join(root, "pyproject.toml"), "utf8");
  assert.match(text, /^version = "0\.2\.0" # release$/m);
  assert.match(text, /^\[tool\.other\]\nversion = "9\.9\.9"$/m);
  assert.equal(readFieldVersions({ root, config })[0].version, "0.2.0");
});

test("a TOML single-quoted version keeps its quote", () => {
  const root = repo({ "pyproject.toml": "[project]\nversion = '1.2.3'\n" });
  const config = configOf([
    { path: "pyproject.toml", format: "toml", field: "project.version" },
  ]);
  assert.equal(readFieldVersions({ root, config })[0].version, "1.2.3");
  writeVersionFiles({ root, config, version: "1.2.4" });
  assert.equal(readFileSync(join(root, "pyproject.toml"), "utf8"), "[project]\nversion = '1.2.4'\n");
});

test("a TOML file with no requested version field throws", () => {
  const root = repo({ "pyproject.toml": '[project]\nname = "x"\n' });
  const config = configOf([
    { path: "pyproject.toml", format: "toml", field: "project.version" },
  ]);
  assert.throws(
    () => writeVersionFiles({ root, config, version: "0.2.0" }),
    /pyproject\.toml/,
  );
});

test("readFieldVersions reports the resolved pkgbuild field name", () => {
  const root = repo({ "packaging/PKGBUILD": "pkgname=demo\npkgver=1.2.3\n" });
  const config = configOf([{ path: "packaging/PKGBUILD", format: "pkgbuild" }]);
  assert.deepEqual(readFieldVersions({ root, config }), [
    { path: "packaging/PKGBUILD", field: "pkgver", version: "1.2.3" },
  ]);
});

test("readFieldVersions reads scalar fields and skips addEntry fields", () => {
  const root = repo({
    "manifest.json": JSON.stringify({ version: "1.2.3" }),
    ".claude-plugin/marketplace.json": JSON.stringify({ plugins: [{ version: "1.2.3" }] }),
    "plugin.yaml": "name: x\nversion: 1.2.3\n",
    "packaging/PKGBUILD": "pkgname=demo\npkgver=1.2.3\n",
    "versions.json": JSON.stringify({ "1.2.3": "1.0.0" }),
  });
  const config = configOf([
    { path: "manifest.json", field: "version", format: "json" },
    { path: ".claude-plugin/marketplace.json", field: "plugins.0.version", format: "json" },
    { path: "plugin.yaml", field: "version", format: "yaml" },
    { path: "packaging/PKGBUILD", format: "pkgbuild", field: "pkgver" },
    {
      path: "versions.json",
      addEntry: true,
      format: "json",
      minAppVersionFrom: "manifest.json",
    },
  ]);
  assert.deepEqual(readFieldVersions({ root, config }), [
    { path: "manifest.json", field: "version", version: "1.2.3" },
    {
      path: ".claude-plugin/marketplace.json",
      field: "plugins.0.version",
      version: "1.2.3",
    },
    { path: "plugin.yaml", field: "version", version: "1.2.3" },
    { path: "packaging/PKGBUILD", field: "pkgver", version: "1.2.3" },
  ]);
});

test("readFieldVersions fails and names the path for a missing field", () => {
  const root = repo({ "package.json": JSON.stringify({ name: "x" }) });
  assert.throws(
    () =>
      readFieldVersions({
        root,
        config: configOf([{ path: "package.json", field: "version", format: "json" }]),
      }),
    /package\.json/,
  );
});

test("requireAgreedVersion returns the shared value", () => {
  const root = repo({
    "package.json": JSON.stringify({ version: "0.1.2" }),
    "manifest.json": JSON.stringify({ version: "0.1.2" }),
  });
  const config = configOf([
    { path: "package.json", field: "version", format: "json" },
    { path: "manifest.json", field: "version", format: "json" },
  ]);
  assert.equal(requireAgreedVersion({ root, config }), "0.1.2");
});

test("requireAgreedVersion returns null when there are no scalar fields", () => {
  const root = repo({ "versions.json": JSON.stringify({}) });
  assert.equal(requireAgreedVersion({ root, config: configOf([]) }), null);
  const config = configOf([
    {
      path: "versions.json",
      addEntry: true,
      format: "json",
      minAppVersionFrom: "manifest.json",
    },
  ]);
  assert.equal(requireAgreedVersion({ root, config }), null);
});

test("requireAgreedVersion fails with both paths and values when fields disagree", () => {
  const root = repo({
    "package.json": JSON.stringify({ version: "0.1.2" }),
    "manifest.json": JSON.stringify({ version: "0.1.1" }),
  });
  const config = configOf([
    { path: "package.json", field: "version", format: "json" },
    { path: "manifest.json", field: "version", format: "json" },
  ]);
  assert.throws(
    () => requireAgreedVersion({ root, config }),
    (error) => {
      assert.match(error.message, /package\.json=0\.1\.2/);
      assert.match(error.message, /manifest\.json=0\.1\.1/);
      return true;
    },
  );
});

test("verifyVersionMatches accepts matching fields", () => {
  const root = repo({ "package.json": JSON.stringify({ version: "0.1.2" }) });
  const config = configOf([{ path: "package.json", field: "version", format: "json" }]);
  assert.doesNotThrow(() => verifyVersionMatches({ root, config, version: "0.1.2" }));
});

test("verifyVersionMatches fails with path=value when a field differs", () => {
  const root = repo({
    "package.json": JSON.stringify({ version: "0.1.2" }),
    "manifest.json": JSON.stringify({ version: "0.1.3" }),
  });
  const config = configOf([
    { path: "package.json", field: "version", format: "json" },
    { path: "manifest.json", field: "version", format: "json" },
  ]);
  assert.throws(
    () => verifyVersionMatches({ root, config, version: "0.1.4" }),
    (error) => {
      assert.match(error.message, /package\.json=0\.1\.2/);
      assert.match(error.message, /manifest\.json=0\.1\.3/);
      return true;
    },
  );
});

test("verify-version CLI prints ok when the fields match", () => {
  const root = repo({
    ".github/repo-release.json": JSON.stringify({
      tagFormat: "v{version}",
      version: {
        fields: [{ path: "package.json", field: "version" }],
        lockfile: "none",
      },
      build: {},
      release: {},
    }),
    "package.json": JSON.stringify({ version: "0.1.2" }),
  });
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "..", "scripts", "verify-version.mjs"), "0.1.2"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 0);
  assert.equal(result.stdout.trim(), "ok");
});

test("verify-version CLI exits 1 and names path=value when a field differs", () => {
  const root = repo({
    ".github/repo-release.json": JSON.stringify({
      tagFormat: "v{version}",
      version: {
        fields: [{ path: "package.json", field: "version" }],
        lockfile: "none",
      },
      build: {},
      release: {},
    }),
    "package.json": JSON.stringify({ version: "0.1.2" }),
  });
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "..", "scripts", "verify-version.mjs"), "0.1.3"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /package\.json=0\.1\.2/);
});
