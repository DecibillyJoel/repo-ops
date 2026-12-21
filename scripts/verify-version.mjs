import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.mjs";
import { verifyVersionMatches } from "./version-files.mjs";

const USAGE = "Usage: verify-version.mjs <version>";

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
    verifyVersionMatches({ root, config, version });
    console.log("ok");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
