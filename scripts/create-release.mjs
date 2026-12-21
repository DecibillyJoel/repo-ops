import { globSync } from "node:fs";
import { pathToFileURL } from "node:url";
import semver from "semver";
import { releaseAssetPatterns } from "./assets.mjs";
import { loadConfig } from "./config.mjs";
import { hasRelease, runGh } from "./github.mjs";
import { isForkVersion, parseConfiguredTag } from "./versions.mjs";

const USAGE =
  "Usage: create-release.mjs <tag> [--version <version>] [--notes-file <path>] [--title <title>]";

function fail(message) {
  throw new Error(message);
}

function resolveVersion(config, tag, version) {
  if (version !== "") {
    return version;
  }
  const parsed = parseConfiguredTag(config.tagFormat, tag);
  if (parsed === null) {
    fail(`Cannot recover the version from tag ${tag} with tagFormat ${config.tagFormat}. Pass --version.`);
  }
  return parsed;
}

function isPrerelease(version) {
  if (version === "" || isForkVersion(version)) {
    return false;
  }
  return semver.prerelease(version) !== null;
}

function expandAssets(root, patterns) {
  const assets = [];
  const seen = new Set();
  for (const pattern of patterns) {
    const matches = globSync(pattern, { cwd: root }).sort();
    if (matches.length === 0) {
      fail(`Asset pattern ${pattern} matched no files`);
    }
    for (const match of matches) {
      if (!seen.has(match)) {
        seen.add(match);
        assets.push(match);
      }
    }
  }
  return assets;
}

export function createRelease({
  root = process.cwd(),
  config,
  tag,
  version = "",
  notesFile = "",
  title = "",
  env = process.env,
} = {}) {
  const resolvedConfig = config ?? loadConfig(root);
  if (typeof tag !== "string" || tag === "") {
    fail("tag must be a non-empty string");
  }
  if (resolvedConfig.release?.enabled === false) {
    fail("GitHub releases are disabled. Set release.enabled to true or skip the release step.");
  }
  if (hasRelease(tag, { root, env })) {
    fail(`Release ${tag} already exists`);
  }
  const resolvedVersion = resolveVersion(resolvedConfig, tag, version);
  const assets = expandAssets(root, releaseAssetPatterns(resolvedConfig));
  const args = ["release", "create", tag, "--title", title === "" ? tag : title, "--verify-tag"];
  if (notesFile === "") {
    args.push("--generate-notes");
  } else {
    args.push("--notes-file", notesFile);
  }
  if (isPrerelease(resolvedVersion)) {
    args.push("--prerelease");
  }
  args.push(...assets);
  runGh(args, { root, env });
}

function parseArgs(argv) {
  const options = { tag: "", version: "", notesFile: "", title: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--version" || arg === "--notes-file" || arg === "--title") {
      const value = argv[index + 1];
      if (value === undefined) {
        fail(`${arg} requires a value`);
      }
      if (arg === "--title" && value === "") {
        fail("--title must not be empty");
      }
      if (arg === "--version") {
        options.version = value;
      } else if (arg === "--notes-file") {
        options.notesFile = value;
      } else {
        options.title = value;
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
    const root = process.cwd();
    createRelease({
      root,
      config: loadConfig(root),
      tag: options.tag,
      version: options.version,
      notesFile: options.notesFile,
      title: options.title,
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
