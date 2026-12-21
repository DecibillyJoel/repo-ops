import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planVersion } from "../scripts/version-plan.mjs";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const repo = (files = {}) => {
  const root = mkdtempSync(join(tmpdir(), "repo-ops-version-plan-"));
  tempDirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

const git = (root, args) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

const initRepo = (files = {}) => {
  const root = repo(files);
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.name", "Test"]);
  git(root, ["config", "user.email", "test@example.com"]);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "--allow-empty", "-m", "init"]);
  return root;
};

const addTag = (root, tag) => {
  git(root, ["tag", tag]);
};

const stubGh = (root, releases) => {
  const bin = join(root, "stub-bin");
  mkdirSync(bin, { recursive: true });
  const gh = join(bin, "gh");
  const body = JSON.stringify(releases);
  writeFileSync(
    gh,
    `#!/bin/sh\ncat <<'EOF'\n${body}\nEOF\n`,
  );
  chmodSync(gh, 0o755);
  return bin;
};

const withPath = async (bin, fn) => {
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  try {
    return await fn();
  } finally {
    process.env.PATH = previous;
  }
};

const semverConfig = (fields = []) => ({
  tagFormat: "v{version}",
  version: { kind: "semver", fields, lockfile: "none", prereleaseLabel: "rc" },
  release: { enabled: true },
});

const forkConfig = (fields = []) => ({
  tagFormat: "v{version}",
  version: { kind: "fork", fields, lockfile: "none", prereleaseLabel: "rc" },
  release: { enabled: true },
});

test("planVersion reads field versions, tags, and releases", async () => {
  const root = initRepo({
    "package.json": JSON.stringify({ version: "1.0.0" }),
  });
  addTag(root, "v1.1.0");
  const bin = stubGh(root, [{ tagName: "v1.2.0" }]);
  const config = semverConfig([
    { path: "package.json", field: "version", format: "json" },
  ]);
  await withPath(bin, () => {
    const plan = planVersion({ root, config, bump: "patch" });
    assert.deepEqual(plan, { version: "1.2.1", tag: "v1.2.1" });
  });
});

test("plain upstream tags and releases do not block fork bumps", async () => {
  const root = initRepo({
    "package.json": JSON.stringify({ version: "2.0.0-fork.1" }),
  });
  addTag(root, "v2.0.0");
  addTag(root, "v2.0.0-fork.2");
  const bin = stubGh(root, [{ tagName: "v3.0.0" }]);
  const config = forkConfig([
    { path: "package.json", field: "version", format: "json" },
  ]);
  await withPath(bin, () => {
    const plan = planVersion({ root, config, bump: "fork" });
    assert.deepEqual(plan, { version: "2.0.0-fork.3", tag: "v2.0.0-fork.3" });
  });
});

test("a bump with empty fields computes from tags only", async () => {
  const root = initRepo();
  addTag(root, "v0.2.0");
  const bin = stubGh(root, []);
  const config = semverConfig([]);
  await withPath(bin, () => {
    const plan = planVersion({ root, config, bump: "minor" });
    assert.deepEqual(plan, { version: "0.3.0", tag: "v0.3.0" });
  });
});

test("version-plan CLI prints JSON with version and tag keys", async () => {
  const root = initRepo({
    ".github/repo-release.json": JSON.stringify({
      tagFormat: "v{version}",
      version: {
        fields: [{ path: "package.json", field: "version" }],
        lockfile: "none",
        prereleaseLabel: "beta",
      },
      build: {},
      release: { enabled: true },
    }),
    "package.json": JSON.stringify({ version: "1.0.0" }),
  });
  addTag(root, "v1.0.0");
  const bin = stubGh(root, [{ tagName: "v1.1.0" }]);
  const result = await withPath(bin, () =>
    spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "..", "scripts", "version-plan.mjs"),
        "--bump",
        "minor",
        "--prerelease",
      ],
      { cwd: root, encoding: "utf8", env: process.env },
    ),
  );
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(plan).sort(), ["tag", "version"]);
  assert.equal(plan.version, "1.2.0-beta.1");
  assert.equal(plan.tag, "v1.2.0-beta.1");
});

test("version-plan CLI validates explicit and version rules", async () => {
  const root = initRepo({
    ".github/repo-release.json": JSON.stringify({
      tagFormat: "v{version}",
      version: { fields: [], lockfile: "none" },
      build: {},
      release: { enabled: false },
    }),
  });
  const script = join(import.meta.dirname, "..", "scripts", "version-plan.mjs");
  const explicitMissing = spawnSync(
    process.execPath,
    [script, "--bump", "explicit"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(explicitMissing.status, 1);
  assert.match(explicitMissing.stderr, /explicit.*version/i);

  const versionRejected = spawnSync(
    process.execPath,
    [script, "--bump", "patch", "--version", "1.0.0"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(versionRejected.status, 1);
  assert.match(versionRejected.stderr, /does not accept --version/i);

  const explicit = spawnSync(
    process.execPath,
    [script, "--bump", "explicit", "--version", "1.2.3"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.deepEqual(JSON.parse(explicit.stdout), { version: "1.2.3", tag: "v1.2.3" });
});
