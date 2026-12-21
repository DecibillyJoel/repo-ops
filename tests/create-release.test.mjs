import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../scripts/config.mjs";
import { createRelease } from "../scripts/create-release.mjs";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const repo = (files = {}) => {
  const root = mkdtempSync(join(tmpdir(), "repo-ops-create-release-"));
  tempDirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

const stubGh = (root, { exists = false } = {}) => {
  const bin = join(root, "stub-bin");
  mkdirSync(bin, { recursive: true });
  const gh = join(bin, "gh");
  writeFileSync(
    gh,
    `#!/bin/sh
printf '%s\\n' "$*" >> "$PWD/gh-calls.log"
if [ "$1" = "release" ] && [ "$2" = "view" ]; then
  exit ${exists ? 0 : 1}
fi
exit 0
`,
  );
  chmodSync(gh, 0o755);
  return bin;
};

const ghCalls = (root) => {
  const path = join(root, "gh-calls.log");
  if (!existsSync(path)) {
    return [];
  }
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean);
};

const createArgs = (root) => {
  const call = ghCalls(root).find((line) => line.startsWith("release create "));
  assert.ok(call, "expected a release create call");
  return call.split(" ");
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

const semverConfig = ({ assets = [], pack = "", enabled = true } = {}) => ({
  tagFormat: "v{version}",
  version: { kind: "semver", fields: [], lockfile: "none", prereleaseLabel: "rc" },
  build: { nodeVersion: "22", install: "", test: "", build: "", pack, artifactPaths: [] },
  release: { enabled, assets, packageWorkflow: "" },
});

const forkConfig = () => ({
  tagFormat: "v{version}",
  version: { kind: "fork", fields: [], lockfile: "none", prereleaseLabel: "rc" },
  build: { nodeVersion: "22", install: "", test: "", build: "", pack: "", artifactPaths: [] },
  release: { enabled: true, assets: [], packageWorkflow: "" },
});

test("manual release uses generated notes, tag title, and tag verification", () => {
  const root = repo({ "main.js": "code\n" });
  const bin = stubGh(root);
  const config = semverConfig({ assets: ["main.js"] });
  withPath(bin, () => createRelease({ root, config, tag: "v1.0.0" }));
  const calls = ghCalls(root);
  assert.equal(calls[0], "release view v1.0.0");
  const args = createArgs(root);
  assert.deepEqual(args.slice(0, 3), ["release", "create", "v1.0.0"]);
  assert.ok(args.includes("--generate-notes"));
  assert.ok(args.includes("--verify-tag"));
  assert.ok(!args.includes("--notes-file"));
  assert.ok(!args.includes("--prerelease"));
  assert.equal(args[args.indexOf("--title") + 1], "v1.0.0");
  assert.ok(args.includes("main.js"));
});

test("notes file replaces generated notes", () => {
  const root = repo({ "notes.md": "Release notes\n" });
  const bin = stubGh(root);
  withPath(bin, () =>
    createRelease({ root, config: semverConfig(), tag: "v1.0.0", notesFile: "notes.md" }),
  );
  const args = createArgs(root);
  assert.equal(args[args.indexOf("--notes-file") + 1], "notes.md");
  assert.ok(!args.includes("--generate-notes"));
});

test("title option overrides the tag title", () => {
  const root = repo();
  const bin = stubGh(root);
  withPath(bin, () =>
    createRelease({ root, config: semverConfig(), tag: "v1.0.0", title: "Custom title" }),
  );
  const call = ghCalls(root).find((line) => line.startsWith("release create "));
  assert.match(call, /--title Custom title /);
});

test("semver prerelease adds --prerelease", () => {
  const root = repo();
  const bin = stubGh(root);
  withPath(bin, () =>
    createRelease({ root, config: semverConfig(), tag: "v1.2.0-rc.1" }),
  );
  assert.ok(createArgs(root).includes("--prerelease"));
});

test("fork version does not add --prerelease", () => {
  const root = repo();
  const bin = stubGh(root);
  withPath(bin, () =>
    createRelease({ root, config: forkConfig(), tag: "v2.3.1-fork.4" }),
  );
  assert.ok(!createArgs(root).includes("--prerelease"));
});

test("stable version does not add --prerelease", () => {
  const root = repo();
  const bin = stubGh(root);
  withPath(bin, () =>
    createRelease({ root, config: semverConfig(), tag: "v1.0.0" }),
  );
  assert.ok(!createArgs(root).includes("--prerelease"));
});

test("legacy pack config attaches *.tgz files after glob expansion", () => {
  const root = repo({
    ".github/fork-release.json": JSON.stringify({
      upstream: "owner/upstream",
      tagFormat: "v{version}",
      versionFields: [{ path: "package.json", field: "version" }],
      lockfile: "none",
      install: "",
      test: "",
      build: "",
      pack: "npm pack",
      assets: ["main.js"],
      nodeVersion: "22",
    }),
    "main.js": "code\n",
    "demo-2.0.0-fork.1.tgz": "archive\n",
  });
  const bin = stubGh(root);
  const config = loadConfig(root);
  withPath(bin, () =>
    createRelease({ root, config, tag: "v2.0.0-fork.1" }),
  );
  const args = createArgs(root);
  assert.ok(args.includes("main.js"));
  assert.ok(args.includes("demo-2.0.0-fork.1.tgz"));
  assert.ok(!args.includes("*.tgz"));
});

test("fails when an asset pattern matches no file", () => {
  const root = repo();
  const bin = stubGh(root);
  const config = semverConfig({ assets: ["missing.js"] });
  withPath(bin, () => {
    assert.throws(
      () => createRelease({ root, config, tag: "v1.0.0" }),
      /matched no files/i,
    );
  });
  assert.equal(ghCalls(root).some((line) => line.startsWith("release create ")), false);
});

test("fails before create when the release already exists", () => {
  const root = repo();
  const bin = stubGh(root, { exists: true });
  withPath(bin, () => {
    assert.throws(
      () => createRelease({ root, config: semverConfig(), tag: "v1.0.0" }),
      /already exists/i,
    );
  });
  assert.deepEqual(ghCalls(root), ["release view v1.0.0"]);
});

test("fails clearly when releases are disabled", () => {
  const root = repo();
  const bin = stubGh(root);
  const config = semverConfig({ enabled: false });
  withPath(bin, () => {
    assert.throws(
      () => createRelease({ root, config, tag: "v1.0.0" }),
      /disabled/i,
    );
  });
  assert.deepEqual(ghCalls(root), []);
});

test("env option selects the gh command for view and create", () => {
  const root = repo();
  const bin = stubGh(root);
  const env = { ...process.env, PATH: bin };
  createRelease({ root, config: semverConfig(), tag: "v1.0.0", env });
  const calls = ghCalls(root);
  assert.equal(calls[0], "release view v1.0.0");
  assert.ok(calls[1].startsWith("release create v1.0.0 "));
});

test("env option merges with the process environment", () => {
  const root = repo();
  const bin = stubGh(root);
  withPath(bin, () => {
    createRelease({ root, config: semverConfig(), tag: "v1.0.0", env: { CUSTOM_FLAG: "1" } });
  });
  const calls = ghCalls(root);
  assert.equal(calls[0], "release view v1.0.0");
  assert.ok(calls[1].startsWith("release create v1.0.0 "));
});

test("an unparseable tag fails when version is omitted", () => {
  const root = repo();
  const bin = stubGh(root);
  withPath(bin, () => {
    assert.throws(
      () => createRelease({ root, config: semverConfig(), tag: "release-1.0.0" }),
      /Cannot recover the version/,
    );
  });
  assert.equal(ghCalls(root).some((line) => line.startsWith("release create ")), false);
});

test("create-release CLI rejects an explicit empty title", () => {
  const root = repo();
  const script = join(import.meta.dirname, "..", "scripts", "create-release.mjs");
  const result = spawnSync(
    process.execPath,
    [script, "v1.0.0", "--title", ""],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--title must not be empty/);
});

test("create-release CLI accepts tag, version, notes file, and title", () => {
  const root = repo({
    ".github/repo-release.json": JSON.stringify({
      tagFormat: "v{version}",
      version: { fields: [], lockfile: "none" },
      build: {},
      release: { enabled: true, assets: ["main.js"] },
    }),
    "main.js": "code\n",
    "notes.md": "Notes\n",
  });
  const bin = stubGh(root);
  const script = join(import.meta.dirname, "..", "scripts", "create-release.mjs");
  const result = spawnSync(
    process.execPath,
    [script, "v1.0.0", "--version", "1.0.0", "--notes-file", "notes.md", "--title", "Custom"],
    { cwd: root, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } },
  );
  assert.equal(result.status, 0, result.stderr);
  const args = createArgs(root);
  assert.equal(args[args.indexOf("--title") + 1], "Custom");
  assert.equal(args[args.indexOf("--notes-file") + 1], "notes.md");
  assert.ok(!args.includes("--generate-notes"));
  assert.ok(args.includes("main.js"));
});

test("create-release CLI fails when the tag is missing", () => {
  const script = join(import.meta.dirname, "..", "scripts", "create-release.mjs");
  const result = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage/);
});
