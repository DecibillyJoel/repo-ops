import { spawnSync } from "node:child_process";

function fail(message) {
  throw new Error(message);
}

export function runGh(args, { root = process.cwd(), allowFail = false, env = process.env } = {}) {
  const result = spawnSync("gh", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  if (result.error) {
    fail(`Cannot run gh: ${result.error.message}`);
  }
  if (!allowFail && result.status !== 0) {
    const detail = (result.stderr || "").trim();
    fail(`gh ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
  return result;
}

export function hasTag(root, tag) {
  const result = spawnSync("git", ["tag", "-l", tag], { cwd: root, encoding: "utf8" });
  if (result.error) {
    fail(`Cannot run git: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || "").trim();
    fail(`git tag -l ${tag} failed${detail ? `: ${detail}` : ""}`);
  }
  return result.stdout
    .split("\n")
    .map((line) => line.trim())
    .includes(tag);
}

export function hasRelease(tag, { root = process.cwd(), env = process.env } = {}) {
  const result = runGh(["release", "view", tag], { root, allowFail: true, env });
  return result.status === 0;
}

// The optional root supports callers that work outside the process directory.
export function releaseTarget(tag, { root = process.cwd() } = {}) {
  const result = runGh(["release", "view", tag, "--json", "targetCommitish"], { root });
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (error) {
    fail(`Cannot parse gh release view output for ${tag}: ${error.message}`);
  }
  const target = parsed?.targetCommitish;
  return typeof target === "string" ? target : "";
}
