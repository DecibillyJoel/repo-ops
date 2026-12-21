import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catchUpState } from "../scripts/catch-up-state.mjs";
import { validateConfig } from "../scripts/config.mjs";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const git = (root, args) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};

const repo = (files = {}) => {
  const root = mkdtempSync(join(tmpdir(), "repo-ops-catch-up-state-"));
  tempDirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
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

const stubGh = (root, releases = [], { log = "" } = {}) => {
  const bin = join(root, "stub-bin");
  mkdirSync(bin, { recursive: true });
  const gh = join(bin, "gh");
  const checks = releases
    .map((tag) => `  if [ "$3" = "${tag}" ]; then exit 0; fi`)
    .join("\n");
  const marker = log === "" ? "" : `touch "${log}"\n`;
  writeFileSync(
    gh,
    `#!/bin/sh\n${marker}if [ "$1" = "release" ] && [ "$2" = "view" ]; then\n${checks}\nfi\nexit 1\n`,
  );
  chmodSync(gh, 0o755);
  return bin;
};

const withPath = (bin, fn) => {
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  try {
    return fn();
  } finally {
    process.env.PATH = previous;
  }
};

const configWith = ({ fields = [], kind = "semver", release = true } = {}) => ({
  tagFormat: "v{version}",
  version: {
    kind,
    fields: fields.map((path) => ({ path, field: "version", format: "json" })),
    lockfile: "none",
    prereleaseLabel: "rc",
  },
  release: { enabled: release, assets: [], packageWorkflow: "" },
});

test("release enabled and both exist returns no actions", () => {
  const root = initRepo({ "package.json": JSON.stringify({ version: "1.2.3" }) });
  git(root, ["tag", "v1.2.3"]);
  const bin = stubGh(root, ["v1.2.3"]);
  const config = configWith({ fields: ["package.json"] });
  withPath(bin, () => {
    assert.deepEqual(catchUpState({ root, config }), {
      version: "1.2.3",
      tag: "v1.2.3",
      tagExists: true,
      releaseExists: true,
      actions: [],
    });
  });
});

test("release enabled, tag exists and release missing lists create-release", () => {
  const root = initRepo({ "package.json": JSON.stringify({ version: "1.2.3" }) });
  git(root, ["tag", "v1.2.3"]);
  const bin = stubGh(root, []);
  const config = configWith({ fields: ["package.json"] });
  withPath(bin, () => {
    assert.deepEqual(catchUpState({ root, config }), {
      version: "1.2.3",
      tag: "v1.2.3",
      tagExists: true,
      releaseExists: false,
      actions: ["create-release"],
    });
  });
});

test("release enabled, tag missing and release exists lists create-tag", () => {
  const root = initRepo({ "package.json": JSON.stringify({ version: "1.2.3" }) });
  const bin = stubGh(root, ["v1.2.3"]);
  const config = configWith({ fields: ["package.json"] });
  withPath(bin, () => {
    assert.deepEqual(catchUpState({ root, config }), {
      version: "1.2.3",
      tag: "v1.2.3",
      tagExists: false,
      releaseExists: true,
      actions: ["create-tag"],
    });
  });
});

test("release enabled and both missing lists create-tag then create-release", () => {
  const root = initRepo({ "package.json": JSON.stringify({ version: "1.2.3" }) });
  const bin = stubGh(root, []);
  const config = configWith({ fields: ["package.json"] });
  withPath(bin, () => {
    assert.deepEqual(catchUpState({ root, config }), {
      version: "1.2.3",
      tag: "v1.2.3",
      tagExists: false,
      releaseExists: false,
      actions: ["create-tag", "create-release"],
    });
  });
});

test("release disabled lists only create-tag and does not call gh", () => {
  const root = initRepo({ "package.json": JSON.stringify({ version: "1.2.3" }) });
  const marker = join(root, "gh-called");
  const bin = stubGh(root, [], { log: marker });
  const config = configWith({ fields: ["package.json"], release: false });
  withPath(bin, () => {
    assert.deepEqual(catchUpState({ root, config }), {
      version: "1.2.3",
      tag: "v1.2.3",
      tagExists: false,
      releaseExists: false,
      actions: ["create-tag"],
    });
    git(root, ["tag", "v1.2.3"]);
    assert.deepEqual(catchUpState({ root, config }), {
      version: "1.2.3",
      tag: "v1.2.3",
      tagExists: true,
      releaseExists: false,
      actions: [],
    });
  });
  assert.equal(existsSync(marker), false);
});

test("a config without a release section matches the config default", () => {
  const root = initRepo();
  const marker = join(root, "gh-called");
  const bin = stubGh(root, [], { log: marker });
  const config = validateConfig({
    tagFormat: "v{version}",
    version: { fields: [], lockfile: "none" },
  });
  assert.equal(config.release.enabled, false);
  withPath(bin, () => {
    assert.deepEqual(catchUpState({ root, config, version: "1.2.3" }), {
      version: "1.2.3",
      tag: "v1.2.3",
      tagExists: false,
      releaseExists: false,
      actions: ["create-tag"],
    });
  });
  assert.equal(existsSync(marker), false);
});

test("disagreeing version fields throw with each path and value", () => {
  const root = initRepo({
    "package.json": JSON.stringify({ version: "1.0.0" }),
    "manifest.json": JSON.stringify({ version: "1.1.0" }),
  });
  const config = configWith({ fields: ["package.json", "manifest.json"] });
  assert.throws(
    () => catchUpState({ root, config }),
    (error) => {
      assert.match(error.message, /package\.json=1\.0\.0/);
      assert.match(error.message, /manifest\.json=1\.1\.0/);
      return true;
    },
  );
});

test("empty fields require an explicit version of the right kind", () => {
  const root = initRepo();
  const bin = stubGh(root, []);
  const config = configWith({ fields: [] });
  withPath(bin, () => {
    assert.throws(() => catchUpState({ root, config }), /explicit version/i);
    assert.deepEqual(catchUpState({ root, config, version: "1.2.3" }), {
      version: "1.2.3",
      tag: "v1.2.3",
      tagExists: false,
      releaseExists: false,
      actions: ["create-tag", "create-release"],
    });
    assert.throws(
      () => catchUpState({ root, config, version: "1.2.3-fork.1" }),
      /fork/i,
    );
    const forkConfig = configWith({ fields: [], kind: "fork" });
    assert.throws(
      () => catchUpState({ root, config: forkConfig, version: "1.2.3" }),
      /fork/i,
    );
  });
});

test("a committed version of the wrong kind throws", () => {
  const root = initRepo({ "package.json": JSON.stringify({ version: "1.2.3" }) });
  const bin = stubGh(root, []);
  const config = configWith({ fields: ["package.json"], kind: "fork" });
  withPath(bin, () => {
    assert.throws(() => catchUpState({ root, config }), /fork/i);
  });
});

test("a version that differs from the agreed committed version throws", () => {
  const root = initRepo({ "package.json": JSON.stringify({ version: "1.2.3" }) });
  const config = configWith({ fields: ["package.json"] });
  assert.throws(
    () => catchUpState({ root, config, version: "1.2.4" }),
    (error) => {
      assert.match(error.message, /1\.2\.4/);
      assert.match(error.message, /1\.2\.3/);
      return true;
    },
  );
});

test("catch-up-state CLI prints JSON and accepts --version", () => {
  const root = initRepo({
    ".github/repo-release.json": JSON.stringify({
      tagFormat: "v{version}",
      version: { fields: [], lockfile: "none" },
      build: {},
      release: { enabled: false },
    }),
  });
  const script = join(import.meta.dirname, "..", "scripts", "catch-up-state.mjs");
  const result = spawnSync(process.execPath, [script, "--version", "2.0.0"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    version: "2.0.0",
    tag: "v2.0.0",
    tagExists: false,
    releaseExists: false,
    actions: ["create-tag"],
  });

  const missing = spawnSync(process.execPath, [script], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /explicit version/i);
});
