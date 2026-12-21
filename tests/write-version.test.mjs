import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeVersion } from "../scripts/write-version.mjs";

const repo = (files) => {
  const root = mkdtempSync(join(tmpdir(), "repo-ops-write-version-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

test("writeVersion writes fields and refreshes the lockfile", () => {
  const root = repo({
    "package.json": '{\n  "name": "demo",\n  "version": "0.1.2"\n}\n',
    "package-lock.json": '{\n  "name": "demo",\n  "version": "0.1.2",\n  "lockfileVersion": 3\n}\n',
  });
  const bin = join(root, "stub-bin");
  mkdirSync(bin, { recursive: true });
  const npm = join(bin, "npm");
  writeFileSync(
    npm,
    [
      "#!/bin/sh",
      'printf "%s\\n" "$*" >> "$PWD/npm-calls.log"',
      'cat > "$PWD/package-lock.json" <<\'EOF\'',
      '{"name":"demo","version":"0.1.3","lockfileVersion":3}',
      "EOF",
    ].join("\n") + "\n",
  );
  chmodSync(npm, 0o755);
  const config = {
    version: {
      fields: [{ path: "package.json", field: "version", format: "json" }],
      lockfile: "package-lock.json",
    },
  };
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  try {
    const changed = writeVersion({ root, config, version: "0.1.3" });
    assert.deepEqual(changed, ["package.json"]);
  } finally {
    process.env.PATH = previous;
  }
  assert.equal(
    readFileSync(join(root, "npm-calls.log"), "utf8"),
    "install --package-lock-only --ignore-scripts\n",
  );
  assert.equal(
    readFileSync(join(root, "package.json"), "utf8"),
    '{\n  "name": "demo",\n  "version": "0.1.3"\n}\n',
  );
  assert.equal(
    readFileSync(join(root, "package-lock.json"), "utf8"),
    '{\n  "name": "demo",\n  "version": "0.1.3",\n  "lockfileVersion": 3\n}\n',
  );
});

test("write-version CLI writes the version and prints each path", () => {
  const root = repo({
    ".github/repo-release.json": JSON.stringify({
      tagFormat: "v{version}",
      version: {
        fields: [{ path: "package.json", field: "version" }],
        lockfile: "none",
      },
      build: {},
      release: {},
    }),
    "package.json": '{\n  "version": "0.1.2"\n}\n',
  });
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "..", "scripts", "write-version.mjs"), "0.1.3"],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(result.status, 0);
  assert.match(result.stdout, /wrote 0\.1\.3 to package\.json/);
  assert.equal(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version, "0.1.3");
});

test("write-version CLI fails when the version is missing", () => {
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "..", "scripts", "write-version.mjs")],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage/);
});
