import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { runGh } from "./github.mjs";

const USAGE =
  "Usage: release-git.mjs <tag> [--version <version>] [--repo <owner/repo>] [--base <branch>] [--branch <name>] [--workflow <name>] [--protected-branch-action <pr|bypass>] [--release] [--title <title>] [--message <message>]";
const BOT_NAME = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";
const BRANCH_PREFIX = "repo-ops-release/";
const PROTECTED_ACTIONS = ["pr", "bypass"];

function fail(message) {
  throw new Error(message);
}

function git(root, args, { allowedStatuses = [0] } = {}) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.error) {
    fail(`Cannot run git: ${result.error.message}`);
  }
  if (!allowedStatuses.includes(result.status)) {
    const detail = (result.stderr || "").trim();
    fail(`git ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
  return result;
}

function tagExists(root, tag) {
  const output = git(root, ["tag", "-l"]).stdout;
  return output
    .split("\n")
    .map((line) => line.trim())
    .includes(tag);
}

function tagExistsRemotely(root, tag) {
  const result = git(root, ["ls-remote", "--tags", "origin", `refs/tags/${tag}`]);
  return result.stdout.trim() !== "";
}

function safeRefPart(value) {
  return value.replace(/[^A-Za-z0-9._-]+/g, "-");
}

function defaultHeadBranch(tag, workflow) {
  const tagPart = safeRefPart(tag);
  if (workflow !== "") {
    return `${BRANCH_PREFIX}${safeRefPart(workflow)}/${tagPart}`;
  }
  return `${BRANCH_PREFIX}${tagPart}`;
}

function resolveDefaultBranch(root, repo, env) {
  const result = runGh(
    ["repo", "view", repo, "--json", "defaultBranchRef", "--jq", ".defaultBranchRef.name"],
    { root, env },
  );
  const branch = result.stdout.trim();
  if (branch === "") {
    fail(`Cannot resolve the default branch for ${repo}`);
  }
  return branch;
}

function releaseBody(tag, version, release) {
  return [
    `Release ${version || tag}.`,
    "",
    `This pull request updates the version files. Merge it to create tag ${tag} and publish the release.`,
    "",
    `repo-ops-release: release=${release ? "true" : "false"}`,
    "",
  ].join("\n");
}

function isProtectedPushError(detail) {
  return /GH006|protected branch/i.test(detail);
}

function createAndPushTag(root, tag) {
  git(root, ["tag", tag]);
  git(root, ["push", "origin", `refs/tags/${tag}`]);
}

function openReleasePullRequest({ root, tag, version, repo, base, branch, workflow, release, title, env }) {
  const branchName = branch || defaultHeadBranch(tag, workflow);
  git(root, ["push", "--force", "origin", `HEAD:refs/heads/${branchName}`]);

  const resolvedRepo = repo || env.GITHUB_REPOSITORY || "";
  if (resolvedRepo === "") {
    fail("repo is required");
  }
  const resolvedBase = base || resolveDefaultBranch(root, resolvedRepo, env);
  const prTitle = title || `Release ${version || tag}`;
  const prBody = releaseBody(tag, version, release);

  const existing = runGh(
    [
      "pr",
      "list",
      "--repo",
      resolvedRepo,
      "--head",
      branchName,
      "--base",
      resolvedBase,
      "--state",
      "open",
      "--json",
      "url",
      "--jq",
      '.[0].url // ""',
    ],
    { root, env },
  );
  let url = existing.stdout.trim();
  if (url === "") {
    const created = runGh(
      [
        "pr",
        "create",
        "--repo",
        resolvedRepo,
        "--base",
        resolvedBase,
        "--head",
        branchName,
        "--title",
        prTitle,
        "--body",
        prBody,
      ],
      { root, env },
    );
    url = created.stdout.trim();
  }

  return { branch: branchName, url };
}

export function commitAndPublish({
  root = process.cwd(),
  tag,
  version = "",
  repo = "",
  base = "",
  branch = "",
  workflow = "",
  protectedBranchAction = "pr",
  release = false,
  title = "",
  message = "",
  env = process.env,
} = {}) {
  if (typeof tag !== "string" || tag === "") {
    fail("tag must be a non-empty string");
  }
  if (!PROTECTED_ACTIONS.includes(protectedBranchAction)) {
    fail("protectedBranchAction must be pr or bypass");
  }
  if (tagExists(root, tag)) {
    fail(`Tag ${tag} already exists`);
  }
  if (tagExistsRemotely(root, tag)) {
    fail(`Tag ${tag} already exists on origin`);
  }

  git(root, ["add", "-u"]);
  const diff = git(root, ["diff", "--cached", "--quiet"], { allowedStatuses: [0, 1] });
  if (diff.status === 0) {
    createAndPushTag(root, tag);
    return { committed: false, pullRequest: false, branch: "", url: "", tag };
  }

  const commitMessage = message || `Release ${version || tag}`;
  git(root, [
    "-c",
    `user.name=${BOT_NAME}`,
    "-c",
    `user.email=${BOT_EMAIL}`,
    "commit",
    "-m",
    commitMessage,
  ]);

  const currentBranch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
  try {
    git(root, ["push", "origin", currentBranch]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (!isProtectedPushError(detail)) {
      throw error;
    }
    if (protectedBranchAction !== "pr") {
      fail(
        `Cannot push ${currentBranch} because the branch is protected. Set protectedBranchAction to pr or configure a bypass actor or token. ${detail}`,
      );
    }
    const pullRequest = openReleasePullRequest({
      root,
      tag,
      version,
      repo,
      base,
      branch,
      workflow,
      release,
      title,
      env,
    });
    return {
      committed: true,
      pullRequest: true,
      branch: pullRequest.branch,
      url: pullRequest.url,
      tag,
    };
  }

  createAndPushTag(root, tag);
  return { committed: true, pullRequest: false, branch: "", url: "", tag };
}

export function parseArgs(argv) {
  const options = {
    tag: "",
    version: "",
    repo: "",
    base: "",
    branch: "",
    workflow: "",
    protectedBranchAction: "pr",
    release: false,
    title: "",
    message: "",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--release") {
      options.release = true;
    } else if (
      arg === "--version" ||
      arg === "--repo" ||
      arg === "--base" ||
      arg === "--branch" ||
      arg === "--workflow" ||
      arg === "--protected-branch-action" ||
      arg === "--title" ||
      arg === "--message"
    ) {
      const value = argv[index + 1];
      if (value === undefined) {
        fail(`${arg} requires a value`);
      }
      if (arg === "--protected-branch-action") {
        options.protectedBranchAction = value;
      } else {
        options[arg.slice(2)] = value;
      }
      index += 1;
    } else if (arg.startsWith("--")) {
      fail(`Unknown argument: ${arg}`);
    } else if (options.tag === "") {
      options.tag = arg;
    } else {
      fail(`Unexpected argument: ${arg}`);
    }
  }
  return options;
}

function main(argv) {
  try {
    const options = parseArgs(argv);
    if (options.tag === "") {
      fail(USAGE);
    }
    const result = commitAndPublish({
      root: process.cwd(),
      ...options,
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
