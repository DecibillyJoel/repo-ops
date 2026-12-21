import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { detectIndent } from "./version-files.mjs";

function run(command, args, root) {
  try {
    execFileSync(command, args, { cwd: root, stdio: "pipe" });
  } catch (error) {
    const detail = error.stderr ? error.stderr.toString().trim() : error.message;
    throw new Error(`${command} ${args.join(" ")} failed: ${detail}`);
  }
}

function refreshPackageLock(root, lockfile) {
  const path = join(root, lockfile);
  const original = readFileSync(path, "utf8");
  const indent = detectIndent(original);
  run("npm", ["install", "--package-lock-only", "--ignore-scripts"], root);
  const updated = readFileSync(path, "utf8");
  writeFileSync(path, `${JSON.stringify(JSON.parse(updated), null, indent)}\n`);
}

export function refreshLockfile({ root = process.cwd(), config } = {}) {
  const lockfile = config?.version?.lockfile ?? "none";
  if (lockfile === "none" || lockfile === "") {
    return;
  }
  if (lockfile === "package-lock.json") {
    refreshPackageLock(root, lockfile);
    return;
  }
  if (lockfile === "pnpm-lock.yaml") {
    run("corepack", ["enable"], root);
    run("pnpm", ["install", "--lockfile-only"], root);
    return;
  }
  throw new Error(`Unsupported lockfile ${JSON.stringify(lockfile)}`);
}
