import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.mjs";
import { refreshLockfile } from "./lockfile.mjs";
import { writeVersionFiles } from "./version-files.mjs";

const USAGE = "Usage: write-version.mjs <version>";

export function writeVersion({ root = process.cwd(), config, version } = {}) {
  const changed = writeVersionFiles({ root, config, version });
  const fields = Array.isArray(config?.version?.fields) ? config.version.fields : [];
  if (fields.length > 0) {
    refreshLockfile({ root, config });
  }
  return changed;
}

function main(argv) {
  const [version] = argv;
  if (version === undefined) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }
  try {
    const root = process.cwd();
    const config = loadConfig(root);
    const changed = writeVersion({ root, config, version });
    for (const path of changed) {
      console.log(`wrote ${version} to ${path}`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
