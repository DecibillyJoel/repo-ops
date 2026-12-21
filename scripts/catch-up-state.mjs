import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.mjs";
import { hasRelease, hasTag } from "./github.mjs";
import { requireAgreedVersion } from "./version-files.mjs";
import { calculateCandidate, formatTag } from "./versions.mjs";

function fail(message) {
  throw new Error(message);
}

function resolveExplicitVersion(config, version) {
  return calculateCandidate({ config, known: [], bump: "explicit", version }).version;
}

export function catchUpState({ root = process.cwd(), config, version = "" } = {}) {
  const resolvedConfig = config ?? loadConfig(root);
  const agreed = requireAgreedVersion({ root, config: resolvedConfig });
  let resolvedVersion;
  if (agreed === null) {
    if (!version) {
      fail(
        "Catch-up requires an explicit version when version.fields has no scalar fields",
      );
    }
    resolvedVersion = resolveExplicitVersion(resolvedConfig, version);
  } else {
    if (version && version !== agreed) {
      fail(
        `Version ${version} does not match the agreed committed version ${agreed}`,
      );
    }
    resolvedVersion = resolveExplicitVersion(resolvedConfig, agreed);
  }

  const tag = formatTag(resolvedConfig.tagFormat, resolvedVersion);
  const tagExists = hasTag(root, tag);
  // A loaded config always carries a boolean release.enabled value.
  const releaseEnabled = resolvedConfig.release?.enabled !== false;
  const releaseExists = releaseEnabled ? hasRelease(tag, { root }) : false;

  const actions = [];
  if (!tagExists) {
    actions.push("create-tag");
  }
  if (releaseEnabled && !releaseExists) {
    actions.push("create-release");
  }

  return {
    version: resolvedVersion,
    tag,
    tagExists,
    releaseExists,
    actions,
  };
}

function parseArgs(argv) {
  const options = { version: "" };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--version") {
      const value = argv[index + 1];
      if (value === undefined) {
        fail("--version requires a value");
      }
      options.version = value;
      index += 1;
    } else if (arg.startsWith("--")) {
      fail(`Unknown argument: ${arg}`);
    } else {
      fail(`Unexpected argument: ${arg}`);
    }
  }
  return options;
}

function main(argv) {
  try {
    const options = parseArgs(argv);
    const root = process.cwd();
    const config = loadConfig(root);
    const result = catchUpState({ root, config, version: options.version });
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
