import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitAndTag, parseArgs } from "../scripts/version-git.mjs";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const git = (root, args, { allowFail = false } = {}) => {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (!allowFail) {
    assert.equal(result.status, 0, result.stderr);
  }
  return result;
};

const setup = ({ rejectPush = false } = {}) => {
  const base = mkdtempSync(join(tmpdir(), "repo-ops-version-git-"));
  tempDirs.push(base);
  const origin = join(base, "origin.git");
  const root = join(base, "work");
  mkdirSync(origin);
  mkdirSync(root);
  git(origin, ["init", "-q", "--bare", "-b", "main"]);
  git(root, ["init", "-q", "-b", "main"]);
  git(root, ["config", "user.name", "Test"]);
  git(root, ["config", "user.email", "test@example.com"]);
  writeFileSync(join(root, "file.txt"), "one\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "init"]);
  git(root, ["remote", "add", "origin", origin]);
  git(root, ["push", "-q", "origin", "main"]);
  if (rejectPush) {
    const hook = join(origin, "hooks", "pre-receive");
    writeFileSync(
      hook,
      "#!/bin/sh\nprintf 'GH006: Protected branch update failed for refs/heads/main.\\n' >&2\nexit 1\n",
    );
    chmodSync(hook, 0o755);
  }
  return { root, origin };
};

const originHead = (origin, branch) =>
  git(origin, ["rev-parse", `refs/heads/${branch}`]).stdout.trim();

const originTag = (origin, tag) =>
  git(origin, ["rev-parse", `refs/tags/${tag}`]).stdout.trim();

test("with changes, commitAndTag commits and pushes the branch and tag", () => {
  const { root, origin } = setup();
  const before = originHead(origin, "main");
  writeFileSync(join(root, "file.txt"), "two\n");
  const result = commitAndTag({
    root,
    tag: "v1.0.0",
    version: "1.0.0",
    message: "Release 1.0.0",
  });
  assert.deepEqual(result, { committed: true, tag: "v1.0.0" });
  const localHead = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  assert.notEqual(localHead, before);
  assert.equal(originHead(origin, "main"), localHead);
  assert.equal(originTag(origin, "v1.0.0"), localHead);
  assert.equal(
    git(origin, ["show", "main:file.txt"]).stdout,
    "two\n",
  );
});

test("with no changes, commitAndTag skips the commit and branch push but pushes the tag", () => {
  const { root, origin } = setup();
  const before = originHead(origin, "main");
  const result = commitAndTag({ root, tag: "v1.0.1", version: "1.0.1" });
  assert.deepEqual(result, { committed: false, tag: "v1.0.1" });
  assert.equal(originHead(origin, "main"), before);
  assert.equal(originTag(origin, "v1.0.1"), before);
  assert.equal(git(root, ["rev-parse", "HEAD"]).stdout.trim(), before);
});

test("an existing tag fails before any push", () => {
  const { root, origin } = setup();
  const before = originHead(origin, "main");
  git(root, ["tag", "v2.0.0"]);
  writeFileSync(join(root, "file.txt"), "three\n");
  assert.throws(() => commitAndTag({ root, tag: "v2.0.0", version: "2.0.0" }), /already exists/i);
  assert.equal(originHead(origin, "main"), before);
  assert.equal(git(root, ["rev-parse", "HEAD"]).stdout.trim(), before);
  const remoteTag = git(origin, ["rev-parse", "--verify", "refs/tags/v2.0.0"], {
    allowFail: true,
  });
  assert.notEqual(remoteTag.status, 0);
});

test("a remote-only tag fails before the branch push", () => {
  const { root, origin } = setup();
  const before = originHead(origin, "main");
  git(root, ["tag", "v2.1.0"]);
  git(root, ["push", "-q", "origin", "refs/tags/v2.1.0"]);
  git(root, ["tag", "-d", "v2.1.0"]);
  writeFileSync(join(root, "file.txt"), "four\n");
  assert.throws(() => commitAndTag({ root, tag: "v2.1.0", version: "2.1.0" }), /origin/i);
  assert.equal(originHead(origin, "main"), before);
  assert.equal(git(root, ["rev-parse", "HEAD"]).stdout.trim(), before);
});

test("a protected branch push fails with the protectedBranchAction hint", () => {
  const { root, origin } = setup({ rejectPush: true });
  const before = originHead(origin, "main");
  writeFileSync(join(root, "file.txt"), "blocked\n");
  assert.throws(
    () => commitAndTag({ root, tag: "v1.0.0", version: "1.0.0" }),
    /branch is protected.*protectedBranchAction/i,
  );
  assert.equal(originHead(origin, "main"), before);
  const remoteTag = git(origin, ["rev-parse", "--verify", "refs/tags/v1.0.0"], {
    allowFail: true,
  });
  assert.notEqual(remoteTag.status, 0);
});

test("parseArgs reads the tag, version, and message options", () => {
  assert.deepEqual(parseArgs(["v1.0.0", "--version", "1.0.0", "--message", "Release"]), {
    tag: "v1.0.0",
    version: "1.0.0",
    message: "Release",
  });
  assert.throws(() => parseArgs(["v1.0.0", "--unknown"]), /Unknown argument/);
  assert.throws(() => parseArgs(["v1.0.0", "--version"]), /requires a value/);
  assert.throws(() => parseArgs(["v1.0.0", "v2.0.0"]), /Unexpected argument/);
});

test("version-git CLI commits, tags, and prints JSON", () => {
  const { root, origin } = setup();
  writeFileSync(join(root, "file.txt"), "cli\n");
  const script = join(import.meta.dirname, "..", "scripts", "version-git.mjs");
  const result = spawnSync(
    process.execPath,
    [script, "v3.0.0", "--version", "3.0.0", "--message", "Release 3.0.0"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { committed: true, tag: "v3.0.0" });
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  assert.equal(originHead(origin, "main"), head);
  assert.equal(originTag(origin, "v3.0.0"), head);
});
