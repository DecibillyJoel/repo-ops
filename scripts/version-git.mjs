import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const USAGE = "Usage: version-git.mjs <tag> [--version <version>] [--message <message>]";
const BOT_NAME = "github-actions[bot]";
const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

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

export function commitAndTag({
  root = process.cwd(),
  tag,
  version = "",
  message = "",
} = {}) {
  if (typeof tag !== "string" || tag === "") {
    fail("tag must be a non-empty string");
  }
  if (tagExists(root, tag)) {
    fail(`Tag ${tag} already exists`);
  }
  if (tagExistsRemotely(root, tag)) {
    fail(`Tag ${tag} already exists on origin`);
  }

  git(root, ["add", "-u"]);
  const diff = git(root, ["diff", "--cached", "--quiet"], { allowedStatuses: [0, 1] });
  const hasChanges = diff.status === 1;

  let committed = false;
  if (hasChanges) {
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
    const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
    try {
      git(root, ["push", "origin", branch]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      if (/GH006|protected branch/i.test(detail)) {
        fail(
          `Cannot push ${branch} because the branch is protected. Set protectedBranchAction to pr or configure a bypass actor or token. ${detail}`,
        );
      }
      throw error;
    }
    committed = true;
  }

  git(root, ["tag", tag]);
  git(root, ["push", "origin", `refs/tags/${tag}`]);

  return { committed, tag };
}

export function parseArgs(argv) {
  const options = { tag: "", version: "", message: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--version") {
      const value = argv[index + 1];
      if (value === undefined) {
        fail("--version requires a value");
      }
      options.version = value;
      index += 1;
    } else if (arg === "--message") {
      const value = argv[index + 1];
      if (value === undefined) {
        fail("--message requires a value");
      }
      options.message = value;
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
    const result = commitAndTag({
      root: process.cwd(),
      tag: options.tag,
      version: options.version,
      message: options.message,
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
