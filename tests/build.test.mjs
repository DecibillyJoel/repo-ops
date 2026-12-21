import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBuild } from "../scripts/build.mjs";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const repo = () => {
  const root = mkdtempSync(join(tmpdir(), "repo-ops-build-"));
  tempDirs.push(root);
  return root;
};

const configWith = ({ install = "", test: testCommand = "", build = "", pack = "" }) => ({
  build: {
    nodeVersion: "22",
    install,
    test: testCommand,
    build,
    pack,
    artifactPaths: [],
  },
});

const order = (root) => readFileSync(join(root, "order.log"), "utf8");

test("runBuild runs install, test, build, and pack in order", () => {
  const root = repo();
  const config = configWith({
    install: "echo install >> order.log",
    test: "echo test >> order.log",
    build: "echo build >> order.log",
    pack: "echo pack >> order.log",
  });
  runBuild({ root, config });
  assert.equal(order(root), "install\ntest\nbuild\npack\n");
});

test("runBuild skips empty commands", () => {
  const root = repo();
  const config = configWith({
    install: "echo install >> order.log",
    build: "echo build >> order.log",
  });
  runBuild({ root, config });
  assert.equal(order(root), "install\nbuild\n");
});

test("runBuild stops when a command fails", () => {
  const root = repo();
  const config = configWith({
    install: "echo install >> order.log",
    test: "exit 3",
    build: "echo build >> order.log",
    pack: "echo pack >> order.log",
  });
  assert.throws(() => runBuild({ root, config }), /failed/i);
  assert.equal(order(root), "install\n");
});

const repoWithConfig = (build) => {
  const root = repo();
  mkdirSync(join(root, ".github"), { recursive: true });
  writeFileSync(
    join(root, ".github", "repo-release.json"),
    JSON.stringify({
      tagFormat: "v{version}",
      version: { fields: [], lockfile: "none" },
      build,
      release: { enabled: true, assets: [] },
    }),
  );
  return root;
};

test("build CLI runs the configured commands", () => {
  const root = repoWithConfig({
    install: "echo install >> order.log",
    test: "echo test >> order.log",
  });
  const script = join(import.meta.dirname, "..", "scripts", "build.mjs");
  const result = spawnSync(process.execPath, [script], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(order(root), "install\ntest\n");
});

test("build CLI rejects unexpected positional arguments", () => {
  const root = repoWithConfig({ test: "echo test >> order.log" });
  const script = join(import.meta.dirname, "..", "scripts", "build.mjs");
  const result = spawnSync(process.execPath, [script, "extra"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage: build\.mjs/);
});

test("build CLI exits 1 when a command fails", () => {
  const root = repoWithConfig({
    test: "exit 2",
  });
  const script = join(import.meta.dirname, "..", "scripts", "build.mjs");
  const result = spawnSync(process.execPath, [script], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /failed/i);
});
