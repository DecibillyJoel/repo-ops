import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.mjs";

const STEPS = ["install", "test", "build", "pack"];
const USAGE = "Usage: build.mjs";

function fail(message) {
  throw new Error(message);
}

function runCommand(root, step, command) {
  const result = spawnSync("bash", ["-euo", "pipefail", "-c", command], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.error) {
    fail(`Cannot run bash: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = result.status === null ? `signal ${result.signal}` : `exit code ${result.status}`;
    fail(`Build step "${step}" failed with ${detail}`);
  }
}

export function runBuild({ root = process.cwd(), config } = {}) {
  const resolvedConfig = config ?? loadConfig(root);
  for (const step of STEPS) {
    const command = resolvedConfig.build?.[step] ?? "";
    if (command === "") {
      continue;
    }
    runCommand(root, step, command);
  }
}

function main(argv) {
  try {
    if (argv.length > 0) {
      fail(USAGE);
    }
    runBuild({ root: process.cwd() });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
