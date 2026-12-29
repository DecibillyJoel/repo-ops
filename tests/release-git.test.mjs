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
import { commitAndPublish, parseArgs } from "../scripts/release-git.mjs";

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

const setup = ({ protectMain = false } = {}) => {
  const base = mkdtempSync(join(tmpdir(), "repo-ops-release-git-"));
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
  if (protectMain) {
    const hook = join(origin, "hooks", "pre-receive");
    writeFileSync(
      hook,
      `#!/bin/sh
status=0
while read old new ref; do
  if [ "$ref" = "refs/heads/main" ]; then
    printf 'GH006: Protected branch update failed for %s.\\n' "$ref" >&2
    status=1
  fi
done
exit $status
`,
    );
    chmodSync(hook, 0o755);
  }
  return { root, origin };
};

const originHead = (origin, branch) => {
  const result = git(origin, ["rev-parse", `refs/heads/${branch}`], { allowFail: true });
  return result.status === 0 ? result.stdout.trim() : "";
};

const originTag = (origin, tag) => {
  const result = git(origin, ["rev-parse", "--verify", `refs/tags/${tag}`], { allowFail: true });
  return result.status === 0 ? result.stdout.trim() : "";
};

const stubGh = (root, { existingUrl = "" } = {}) => {
  const bin = join(root, "stub-bin");
  mkdirSync(bin, { recursive: true });
  const gh = join(bin, "gh");
  writeFileSync(
    gh,
    `#!/bin/sh
printf '%s\\n' "$*" >> "$PWD/gh-calls.log"
if [ "$1" = "pr" ] && [ "$2" = "list" ]; then
  printf '%s\\n' "${existingUrl}"
  exit 0
fi
if [ "$1" = "pr" ] && [ "$2" = "create" ]; then
  printf 'https://github.com/acme/repo/pull/7\\n'
  exit 0
fi
exit 1
`,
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

const ghLog = (root) => {
  const path = join(root, "gh-calls.log");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};

test("pushes to an unprotected branch and creates the tag", () => {
  const { root, origin } = setup();
  writeFileSync(join(root, "file.txt"), "two\n");
  const result = commitAndPublish({ root, tag: "v1.0.0", version: "1.0.0" });
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  assert.deepEqual(result, {
    committed: true,
    pullRequest: false,
    branch: "",
    url: "",
    tag: "v1.0.0",
  });
  assert.equal(originHead(origin, "main"), head);
  assert.equal(originTag(origin, "v1.0.0"), head);
});

test("falls back to a release pull request when main is protected", () => {
  const { root, origin } = setup({ protectMain: true });
  const mainBefore = originHead(origin, "main");
  writeFileSync(join(root, "file.txt"), "two\n");
  const bin = stubGh(root);
  const result = withPath(bin, () =>
    commitAndPublish({
      root,
      tag: "v1.0.0",
      version: "1.0.0",
      repo: "acme/repo",
      base: "main",
      release: true,
    }),
  );
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  assert.deepEqual(result, {
    committed: true,
    pullRequest: true,
    branch: "repo-ops-release/v1.0.0",
    url: "https://github.com/acme/repo/pull/7",
    tag: "v1.0.0",
  });
  assert.equal(originHead(origin, "main"), mainBefore);
  assert.equal(originHead(origin, "repo-ops-release/v1.0.0"), head);
  assert.equal(originTag(origin, "v1.0.0"), "");
  assert.notEqual(git(root, ["tag", "-l", "v1.0.0"]).stdout.trim(), "v1.0.0");
  const calls = ghLog(root);
  assert.match(calls, /pr create --repo acme\/repo --base main --head repo-ops-release\/v1\.0\.0/);
  assert.match(calls, /--title Release 1\.0\.0/);
  assert.match(calls, /repo-ops-release: release=true/);
});

test("uses an existing open pull request for the release branch", () => {
  const { root } = setup({ protectMain: true });
  writeFileSync(join(root, "file.txt"), "two\n");
  const bin = stubGh(root, { existingUrl: "https://github.com/acme/repo/pull/3" });
  const result = withPath(bin, () =>
    commitAndPublish({
      root,
      tag: "v1.0.0",
      version: "1.0.0",
      repo: "acme/repo",
      base: "main",
    }),
  );
  assert.equal(result.url, "https://github.com/acme/repo/pull/3");
  assert.doesNotMatch(ghLog(root), /pr create/);
});

test("release false writes a release=false marker into the PR body", () => {
  const { root } = setup({ protectMain: true });
  writeFileSync(join(root, "file.txt"), "two\n");
  const bin = stubGh(root);
  withPath(bin, () =>
    commitAndPublish({
      root,
      tag: "v1.0.0",
      version: "1.0.0",
      repo: "acme/repo",
      base: "main",
      release: false,
    }),
  );
  assert.match(ghLog(root), /repo-ops-release: release=false/);
});

test("workflow option puts the release branch under a workflow-specific prefix", () => {
  const { root, origin } = setup({ protectMain: true });
  writeFileSync(join(root, "file.txt"), "two\n");
  const bin = stubGh(root);
  const result = withPath(bin, () =>
    commitAndPublish({
      root,
      tag: "v1.0.0",
      version: "1.0.0",
      repo: "acme/repo",
      base: "main",
      workflow: "manual-release",
    }),
  );
  assert.equal(result.branch, "repo-ops-release/manual-release/v1.0.0");
  assert.equal(
    originHead(origin, "repo-ops-release/manual-release/v1.0.0"),
    git(root, ["rev-parse", "HEAD"]).stdout.trim(),
  );
});

test("bypass mode fails with a clear hint when main is protected", () => {
  const { root, origin } = setup({ protectMain: true });
  const mainBefore = originHead(origin, "main");
  writeFileSync(join(root, "file.txt"), "blocked\n");
  assert.throws(
    () =>
      commitAndPublish({
        root,
        tag: "v1.0.0",
        version: "1.0.0",
        protectedBranchAction: "bypass",
      }),
    /branch is protected.*protectedBranchAction/i,
  );
  assert.equal(originHead(origin, "main"), mainBefore);
  assert.equal(originTag(origin, "v1.0.0"), "");
});

test("no version changes creates and pushes the tag directly", () => {
  const { root, origin } = setup({ protectMain: true });
  const bin = stubGh(root);
  const result = withPath(bin, () =>
    commitAndPublish({
      root,
      tag: "v1.0.0",
      version: "1.0.0",
      repo: "acme/repo",
      base: "main",
    }),
  );
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  assert.deepEqual(result, {
    committed: false,
    pullRequest: false,
    branch: "",
    url: "",
    tag: "v1.0.0",
  });
  assert.equal(originTag(origin, "v1.0.0"), head);
  assert.deepEqual(ghLog(root), "");
});

test("an existing tag fails before any branch push", () => {
  const { root, origin } = setup();
  const mainBefore = originHead(origin, "main");
  git(root, ["tag", "v2.0.0"]);
  writeFileSync(join(root, "file.txt"), "three\n");
  assert.throws(
    () => commitAndPublish({ root, tag: "v2.0.0", version: "2.0.0" }),
    /already exists/i,
  );
  assert.equal(originHead(origin, "main"), mainBefore);
  assert.equal(originHead(origin, "repo-ops-release/v2.0.0"), "");
});

test("a remote-only tag fails before any branch push", () => {
  const { root, origin } = setup();
  git(root, ["tag", "v2.1.0"]);
  git(root, ["push", "-q", "origin", "refs/tags/v2.1.0"]);
  git(root, ["tag", "-d", "v2.1.0"]);
  writeFileSync(join(root, "file.txt"), "four\n");
  assert.throws(
    () => commitAndPublish({ root, tag: "v2.1.0", version: "2.1.0" }),
    /origin/i,
  );
  assert.equal(originHead(origin, "repo-ops-release/v2.1.0"), "");
});

test("parseArgs reads all release options", () => {
  assert.deepEqual(
    parseArgs([
      "v1.0.0",
      "--version",
      "1.0.0",
      "--repo",
      "acme/repo",
      "--base",
      "main",
      "--branch",
      "release-branch",
      "--workflow",
      "version",
      "--protected-branch-action",
      "bypass",
      "--release",
      "--title",
      "Release title",
      "--message",
      "Release",
    ]),
    {
      tag: "v1.0.0",
      version: "1.0.0",
      repo: "acme/repo",
      base: "main",
      branch: "release-branch",
      workflow: "version",
      protectedBranchAction: "bypass",
      release: true,
      title: "Release title",
      message: "Release",
    },
  );
  assert.equal(parseArgs(["v1.0.0"]).protectedBranchAction, "pr");
  assert.throws(() => parseArgs(["v1.0.0", "--unknown"]), /Unknown argument/);
  assert.throws(() => parseArgs(["v1.0.0", "--repo"]), /requires a value/);
});

test("invalid protectedBranchAction is rejected", () => {
  const { root } = setup();
  assert.throws(
    () =>
      commitAndPublish({
        root,
        tag: "v1.0.0",
        protectedBranchAction: "skip",
      }),
    /pr or bypass/i,
  );
});

test("the CLI commits, opens a pull request, and prints JSON", () => {
  const { root } = setup({ protectMain: true });
  writeFileSync(join(root, "file.txt"), "cli\n");
  const bin = stubGh(root);
  const script = join(import.meta.dirname, "..", "scripts", "release-git.mjs");
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const result = spawnSync(
    process.execPath,
    [
      script,
      "v3.0.0",
      "--version",
      "3.0.0",
      "--repo",
      "acme/repo",
      "--base",
      "main",
      "--protected-branch-action",
      "pr",
    ],
    { cwd: root, encoding: "utf8", env },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    committed: true,
    pullRequest: true,
    branch: "repo-ops-release/v3.0.0",
    url: "https://github.com/acme/repo/pull/7",
    tag: "v3.0.0",
  });
});
