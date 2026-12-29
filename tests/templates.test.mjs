import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const templatesDir = join(import.meta.dirname, "..", "templates");
const readTemplate = (name) => readFileSync(join(templatesDir, name), "utf8");

const assertTargetRepoCheckout = (text) => {
  const start = text.indexOf("Check out repository");
  const end = text.indexOf("Check out repo-ops");
  assert.notEqual(start, -1, "missing target repository checkout");
  assert.notEqual(end, -1, "missing repo-ops checkout");
  const block = text.slice(start, end);
  assert.match(block, /path:\s*repo\b/);
};

const assertRepoOpsCheckout = (text) => {
  assert.match(text, /repository:\s*DecibillyJoel\/repo-ops/);
  assert.match(text, /ref:\s*v4\b/);
  assert.match(text, /path:\s*\.repo-ops\b/);
};

const assertRepoOpsInstall = (text) => {
  assert.match(text, /working-directory:\s*\.repo-ops/);
  assert.match(text, /run:\s*npm ci\b/);
};

const assertCorepack = (text) => {
  assert.match(text, /- name:\s*Enable Corepack\s*\n\s*run:\s*corepack enable\b/);
  const node = text.indexOf("Set up Node");
  const corepack = text.indexOf("Enable Corepack");
  assert.notEqual(node, -1, "missing Node setup");
  assert.notEqual(corepack, -1, "missing Corepack setup");
  assert.ok(corepack > node, "Corepack must follow Node setup");
};

const assertScripts = (text, scripts) => {
  for (const script of scripts) {
    assert.ok(
      text.includes(`../.repo-ops/scripts/${script}`),
      `template must call ../.repo-ops/scripts/${script}`,
    );
  }
};

const assertInputNames = (text, names) => {
  for (const name of names) {
    assert.match(text, new RegExp(`^\\s{6}${name}:`, "m"), `missing input ${name}`);
  }
};

const manualScripts = [
  "version-plan.mjs",
  "write-version.mjs",
  "verify-version.mjs",
  "release-git.mjs",
  "build.mjs",
  "create-release.mjs",
];

test("manual-release.yml checks out target repo and repo-ops as siblings", () => {
  const text = readTemplate("manual-release.yml");
  assertTargetRepoCheckout(text);
  assertRepoOpsCheckout(text);
  assertRepoOpsInstall(text);
});

test("manual-release.yml declares the required inputs", () => {
  const text = readTemplate("manual-release.yml");
  assertInputNames(text, [
    "mode",
    "bump",
    "prerelease",
    "prereleaseLabel",
    "protectedBranchAction",
    "version",
  ]);
  assert.match(text, /      protectedBranchAction:[\s\S]{0,250}options:\n          - pr\n          - bypass/);
  assert.match(text, /protectedBranchAction:[\s\S]{0,400}default: pr/);
});

test("manual-release.yml calls each shared release script", () => {
  const text = readTemplate("manual-release.yml");
  assertScripts(text, manualScripts);
});

test("manual-release.yml catch-up uses state check and tag repair", () => {
  const text = readTemplate("manual-release.yml");
  assert.match(text, /catch-up-state\.mjs/);
  assert.match(text, /create-tag\.mjs\s+"\$TAG"\s+--repair/);
});

test("manual-release.yml sets write permissions, concurrency, and GITHUB_TOKEN", () => {
  const text = readTemplate("manual-release.yml");
  assert.match(text, /^permissions: \{\}$/m);
  assert.match(
    text,
    /  release:\n    if:[^\n]*\n    permissions:\n      contents: write\n      pull-requests: write/,
  );
  assert.match(text, /  publish:\n    if:[\s\S]*?    permissions:\n      contents: write\n/);
  assert.match(text, /group:\s*repo-ops-release/);
  assert.match(text, /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/);
});

test("manual-release.yml opens a pull request on a protected branch and publishes after merge", () => {
  const text = readTemplate("manual-release.yml");
  assert.match(text, /^  pull_request:\n    types: \[closed\]/m);
  assert.doesNotMatch(text, /branch-protection\.mjs/);
  assert.doesNotMatch(text, /release-pr\.mjs/);
  assert.match(text, /release-git\.mjs/);
  assert.match(text, /--protected-branch-action "\$PROTECTED_BRANCH_ACTION"/);
  assert.match(text, /--repo "\$REPO" --base "\$BASE" --workflow manual-release --release/);
  assert.match(text, /github\.event\.pull_request\.merged == true/);
  assert.match(text, /head\.repo\.full_name == github\.repository/);
  assert.match(text, /github\.event\.pull_request\.base\.ref == github\.event\.repository\.default_branch/);
  assert.match(text, /startsWith\(github\.event\.pull_request\.head\.ref, 'repo-ops-release\/manual-release\/'\)/);
  assert.match(text, /create-tag\.mjs "\$TAG"/);
  const publishStart = text.indexOf("  publish:");
  assert.match(text.slice(publishStart), /create-tag\.mjs "\$TAG"\n/);
  assert.doesNotMatch(text.slice(publishStart), /--repair/);
});

test("version.yml checks out target repo and repo-ops as siblings", () => {
  const text = readTemplate("version.yml");
  assertTargetRepoCheckout(text);
  assertRepoOpsCheckout(text);
  assertRepoOpsInstall(text);
});

test("version.yml declares the version inputs and release input", () => {
  const text = readTemplate("version.yml");
  assertInputNames(text, [
    "mode",
    "bump",
    "prerelease",
    "prereleaseLabel",
    "protectedBranchAction",
    "version",
    "release",
  ]);
});

test("version.yml sets job write permissions", () => {
  const text = readTemplate("version.yml");
  assert.match(text, /^permissions: \{\}$/m);
  assert.match(
    text,
    /  release:\n    if:[^\n]*\n    permissions:\n      contents: write\n      pull-requests: write\n      actions: write/,
  );
  assert.match(
    text,
    /  publish:\n    if:[\s\S]*?    permissions:\n      contents: write\n      actions: write\n/,
  );
});

test("version.yml opens a pull request on a protected branch and publishes after merge", () => {
  const text = readTemplate("version.yml");
  assert.match(text, /^  pull_request:\n    types: \[closed\]/m);
  assert.doesNotMatch(text, /branch-protection\.mjs/);
  assert.doesNotMatch(text, /release-pr\.mjs/);
  assert.match(text, /release-git\.mjs/);
  assert.match(text, /--protected-branch-action "\$PROTECTED_BRANCH_ACTION"/);
  assert.match(text, /--workflow version/);
  assert.match(text, /args\+=\(--release\)/);
  assert.match(text, /repo-ops-release: release=true/);
  assert.match(text, /github\.event\.pull_request\.merged == true/);
  assert.match(text, /github\.event\.pull_request\.base\.ref == github\.event\.repository\.default_branch/);
  assert.match(text, /startsWith\(github\.event\.pull_request\.head\.ref, 'repo-ops-release\/version\/'\)/);
});

test("version.yml calls the shared scripts and dispatches the package workflow", () => {
  const text = readTemplate("version.yml");
  assertScripts(text, manualScripts);
  assert.match(text, /catch-up-state\.mjs/);
  assert.match(text, /create-tag\.mjs\s+"\$TAG"\s+--repair/);
  const dispatch = text.indexOf("gh workflow run");
  assert.notEqual(dispatch, -1, "version.yml must run gh workflow run");
  assert.match(text, /release\.packageWorkflow/);
  assert.match(text, /-f\s+"?ref=/);
  const stepStart = text.lastIndexOf("- name: Start package workflow", dispatch);
  assert.notEqual(stepStart, -1, "missing Start package workflow step");
  const step = text.slice(stepStart, dispatch);
  assert.match(step, /working-directory:\s*repo\b/);
  assert.match(step, /steps\.pr\.outputs\.pull_request != 'true'/);
  assert.ok(stepStart > text.indexOf("release-git.mjs"));
  assert.ok(stepStart > text.indexOf("create-tag.mjs"));
});

test("build.yml checks out target repo and repo-ops as siblings", () => {
  const text = readTemplate("build.yml");
  assertTargetRepoCheckout(text);
  assertRepoOpsCheckout(text);
  assertRepoOpsInstall(text);
});

test("build.yml declares the ref input and read-only permissions", () => {
  const text = readTemplate("build.yml");
  assertInputNames(text, ["ref"]);
  assert.match(text, /permissions:\s*\n\s*contents:\s*read/);
  assert.match(text, /ref:\s*\$\{\{\s*inputs\.ref\s*\}\}/);
});

test("build.yml builds and uploads artifacts when patterns exist", () => {
  const text = readTemplate("build.yml");
  assertScripts(text, ["build.mjs", "assets.mjs"]);
  assert.match(text, /assets\.mjs\s+--artifacts/);
  assert.match(text, /working-directory:\s*repo/);
  assert.match(text, /sed '\/\^\$\/d; s\|\^\|repo\/\|'/);
  assert.match(
    text,
    /actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2/,
  );
  assert.match(text, /if:\s*steps\.[a-zA-Z0-9_-]+\.outputs\.[a-zA-Z0-9_-]+\s*==\s*'true'/);
});

test("all templates pin action references to commit SHAs", () => {
  for (const name of ["manual-release.yml", "version.yml", "build.yml"]) {
    const text = readTemplate(name);
    assert.match(
      text,
      /actions\/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1/,
    );
    assert.match(
      text,
      /actions\/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0/,
    );
    assert.doesNotMatch(
      text,
      /uses:\s*actions\/[a-zA-Z0-9_-]+@v\d+/,
      `${name} must not use unpinned action tags`,
    );
    for (const match of text.matchAll(/uses:\s*(actions\/[^\s#]+)(\s*#\s*v\d+)?/g)) {
      assert.match(
        match[1],
        /^actions\/[a-zA-Z0-9_-]+@[0-9a-f]{40}$/,
        `${name} must pin ${match[1]} to a 40-hex commit SHA`,
      );
    }
  }
});

test("all templates enable Corepack after Node setup", () => {
  for (const name of ["manual-release.yml", "version.yml", "build.yml"]) {
    assertCorepack(readTemplate(name));
  }
});
