import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.mjs";
import { readFieldVersions } from "./version-files.mjs";
import { calculateCandidate, collectKnownVersions } from "./versions.mjs";

const USAGE =
  "Usage: version-plan.mjs --bump <kind> [--prerelease] [--prerelease-label <label>] [--version <version>]";

function fail(message) {
  throw new Error(message);
}

function run(command, args, root) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8" });
  if (result.error) {
    fail(`Cannot run ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || "").trim();
    fail(`${command} ${args.join(" ")} failed${detail ? `: ${detail}` : ""}`);
  }
  return result.stdout;
}

function collectTags(root) {
  const output = run("git", ["tag", "-l"], root);
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function collectReleases(root) {
  const output = run(
    "gh",
    ["release", "list", "--limit", "200", "--json", "tagName"],
    root,
  );
  if (output.trim() === "") {
    return [];
  }
  const parsed = JSON.parse(output);
  if (!Array.isArray(parsed)) {
    fail("gh release list did not return a JSON array");
  }
  return parsed
    .map((release) => release?.tagName)
    .filter((name) => typeof name === "string");
}

export function planVersion({
  root = process.cwd(),
  config,
  bump = "default",
  prerelease = false,
  prereleaseLabel = "",
  version = "",
} = {}) {
  const resolvedConfig = config ?? loadConfig(root);
  const fieldVersions = readFieldVersions({ root, config: resolvedConfig }).map(
    (entry) => entry.version,
  );
  const tags = collectTags(root);
  const releases = resolvedConfig.release?.enabled === false ? [] : collectReleases(root);
  const known = collectKnownVersions({
    config: resolvedConfig,
    tags,
    releases,
    fieldVersions,
  });
  return calculateCandidate({
    config: resolvedConfig,
    known,
    bump,
    prerelease,
    prereleaseLabel,
    version,
  });
}

function parseArgs(argv) {
  const options = {
    bump: "default",
    prerelease: false,
    prereleaseLabel: "",
    version: "",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--bump") {
      const value = argv[index + 1];
      if (value === undefined) {
        fail("--bump requires a value");
      }
      options.bump = value;
      index += 1;
    } else if (arg === "--prerelease") {
      options.prerelease = true;
    } else if (arg === "--prerelease-label") {
      const value = argv[index + 1];
      if (value === undefined) {
        fail("--prerelease-label requires a value");
      }
      options.prereleaseLabel = value;
      index += 1;
    } else if (arg === "--version") {
      const value = argv[index + 1];
      if (value === undefined) {
        fail("--version requires a value");
      }
      options.version = value;
      index += 1;
    } else {
      fail(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

function main(argv) {
  try {
    const options = parseArgs(argv);
    if (options.bump === "explicit" && options.version === "") {
      fail('--bump "explicit" requires --version');
    }
    if (options.bump !== "explicit" && options.version !== "") {
      fail(`--bump "${options.bump}" does not accept --version`);
    }
    const root = process.cwd();
    const config = loadConfig(root);
    const result = planVersion({
      root,
      config,
      bump: options.bump,
      prerelease: options.prerelease,
      prereleaseLabel: options.prereleaseLabel,
      version: options.version,
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(USAGE);
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
