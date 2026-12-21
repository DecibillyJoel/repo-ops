import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTag } from "../scripts/create-tag.mjs";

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

const setup = () => {
  const base = mkdtempSync(join(tmpdir(), "repo-ops-create-tag-"));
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
  return { root, origin };
};

const originTag = (origin, tag) =>
  git(origin, ["rev-parse", `refs/tags/${tag}`]).stdout.trim();

const stubGh = (root, { release = "", target = "" } = {}) => {
  const bin = join(root, "stub-bin");
  mkdirSync(bin, { recursive: true });
  const gh = join(bin, "gh");
  const guard =
    release === ""
      ? ""
      : `  if [ "$3" = "${release}" ]; then
    if [ "$4" = "--json" ]; then
      printf '{"targetCommitish":"${target}"}\\n'
      exit 0
    fi
    exit 0
  fi`;
  writeFileSync(
    gh,
    `#!/bin/sh\nif [ "$1" = "release" ] && [ "$2" = "view" ]; then\n${guard}\nfi\nexit 1\n`,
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

test("creates a tag at HEAD and pushes it to the bare origin", () => {
  const { root, origin } = setup();
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  const result = createTag({ root, tag: "v1.0.0" });
  assert.deepEqual(result, { commit: head });
  assert.equal(git(root, ["rev-parse", "refs/tags/v1.0.0"]).stdout.trim(), head);
  assert.equal(originTag(origin, "v1.0.0"), head);
});

test("fails when the tag already exists locally", () => {
  const { root } = setup();
  git(root, ["tag", "v1.0.0"]);
  assert.throws(() => createTag({ root, tag: "v1.0.0" }), /already exists/i);
});

test("fails when the tag already exists on the remote only", () => {
  const { root } = setup();
  git(root, ["tag", "v1.0.0"]);
  git(root, ["push", "-q", "origin", "refs/tags/v1.0.0"]);
  git(root, ["tag", "-d", "v1.0.0"]);
  assert.throws(() => createTag({ root, tag: "v1.0.0" }), /already exists/i);
});

test("repair tags the commit that targetCommitish resolves to", () => {
  const { root, origin } = setup();
  const first = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  writeFileSync(join(root, "file.txt"), "two\n");
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "-m", "second"]);
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  assert.notEqual(head, first);
  const bin = stubGh(root, { release: "v1.0.0", target: first });
  const result = withPath(bin, () =>
    createTag({ root, tag: "v1.0.0", repair: true }),
  );
  assert.deepEqual(result, { commit: first });
  assert.equal(git(root, ["rev-parse", "refs/tags/v1.0.0"]).stdout.trim(), first);
  assert.equal(originTag(origin, "v1.0.0"), first);
});

test("repair falls back to HEAD when the release target does not resolve", () => {
  const { root, origin } = setup();
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  const bin = stubGh(root, { release: "v1.0.0", target: "missing-ref" });
  const result = withPath(bin, () =>
    createTag({ root, tag: "v1.0.0", repair: true }),
  );
  assert.deepEqual(result, { commit: head });
  assert.equal(originTag(origin, "v1.0.0"), head);
});

test("repair without an existing release tags HEAD", () => {
  const { root, origin } = setup();
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  const bin = stubGh(root);
  const result = withPath(bin, () =>
    createTag({ root, tag: "v1.0.0", repair: true }),
  );
  assert.deepEqual(result, { commit: head });
  assert.equal(originTag(origin, "v1.0.0"), head);
});

test("create-tag CLI prints JSON for a new tag", () => {
  const { root, origin } = setup();
  const head = git(root, ["rev-parse", "HEAD"]).stdout.trim();
  const script = join(import.meta.dirname, "..", "scripts", "create-tag.mjs");
  const result = spawnSync(process.execPath, [script, "v1.0.0"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { commit: head });
  assert.equal(originTag(origin, "v1.0.0"), head);
});
