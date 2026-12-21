import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.mjs";

const USAGE = "Usage: assets.mjs --release | --artifacts";

function fail(message) {
  throw new Error(message);
}

export function releaseAssetPatterns(config) {
  const assets = [...(config?.release?.assets ?? [])];
  const pack = config?.build?.pack ?? "";
  if (pack !== "" && !assets.includes("*.tgz")) {
    assets.push("*.tgz");
  }
  return assets;
}

export function buildArtifactPatterns(config) {
  return [...(config?.build?.artifactPaths ?? [])];
}

function parseMode(argv) {
  let mode = "";
  for (const arg of argv) {
    if (arg === "--release" || arg === "--artifacts") {
      if (mode !== "") {
        fail(`Choose one of --release and --artifacts. ${USAGE}`);
      }
      mode = arg;
    } else {
      fail(`Unknown argument: ${arg}. ${USAGE}`);
    }
  }
  if (mode === "") {
    fail(USAGE);
  }
  return mode;
}

function main(argv) {
  try {
    const mode = parseMode(argv);
    const config = loadConfig(process.cwd());
    const patterns =
      mode === "--release"
        ? releaseAssetPatterns(config)
        : buildArtifactPatterns(config);
    if (patterns.length > 0) {
      process.stdout.write(`${patterns.join("\n")}\n`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
