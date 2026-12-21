import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { hasRelease, hasTag, releaseTarget } from "./github.mjs";

const USAGE = "Usage: create-tag.mjs <tag> [--repair]";

function fail(message) {
  throw new Error(message);
}

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (result.error) {
    fail(`Cannot run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || "").trim();
    fail(`git ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
  return result;
}

function tagExistsRemotely(root, tag) {
  const result = git(root, ["ls-remote", "--tags", "origin", `refs/tags/${tag}`]);
  return result.stdout.trim() !== "";
}

function resolveCommit(root, target) {
  if (!target) {
    return null;
  }
  const result = spawnSync(
    "git",
    ["rev-parse", "--verify", `${target}^{commit}`],
    { cwd: root, encoding: "utf8" },
  );
  if (result.error) {
    fail(`Cannot run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    return null;
  }
  const commit = result.stdout.trim();
  return commit === "" ? null : commit;
}

export function createTag({ root = process.cwd(), tag, repair = false } = {}) {
  if (typeof tag !== "string" || tag === "") {
    fail("tag must be a non-empty string");
  }
  if (hasTag(root, tag)) {
    fail(`Tag ${tag} already exists locally`);
  }
  if (tagExistsRemotely(root, tag)) {
    fail(`Tag ${tag} already exists on origin`);
  }

  let target = "";
  if (repair && hasRelease(tag, { root })) {
    target = releaseTarget(tag, { root });
  }
  const commit = resolveCommit(root, target) ?? resolveCommit(root, "HEAD");
  if (!commit) {
    fail("Cannot resolve a commit for the tag");
  }

  git(root, ["tag", tag, commit]);
  git(root, ["push", "origin", `refs/tags/${tag}`]);
  return { commit };
}

function parseArgs(argv) {
  const options = { tag: "", repair: false };
  for (const arg of argv) {
    if (arg === "--repair") {
      options.repair = true;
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
    const result = createTag({
      root: process.cwd(),
      tag: options.tag,
      repair: options.repair,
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
