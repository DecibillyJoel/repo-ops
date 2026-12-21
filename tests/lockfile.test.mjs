import test from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshLockfile } from "../scripts/lockfile.mjs";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const repo = (files = {}) => {
  const root = mkdtempSync(join(tmpdir(), "repo-ops-lockfile-"));
  tempDirs.push(root);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
};

function makeStubBin(root, stubs) {
  const bin = join(root, "stub-bin");
  mkdirSync(bin, { recursive: true });
  for (const [name, body] of Object.entries(stubs)) {
    const path = join(bin, name);
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
  }
  return bin;
}

function withPath(bin, fn) {
  const previous = process.env.PATH;
  process.env.PATH = `${bin}:${previous}`;
  try {
    return fn();
  } finally {
    process.env.PATH = previous;
  }
}

test("a none lockfile is a no-op", () => {
  const root = repo({ "package-lock.json": '{"name":"demo"}\n' });
  const bin = makeStubBin(root, {
    npm: 'printf "npm\\n" >> "$PWD/calls.log"',
    corepack: 'printf "corepack\\n" >> "$PWD/calls.log"',
    pnpm: 'printf "pnpm\\n" >> "$PWD/calls.log"',
  });
  withPath(bin, () => refreshLockfile({ root, config: { version: { lockfile: "none" } } }));
  assert.equal(existsSync(join(root, "calls.log")), false);
  assert.equal(readFileSync(join(root, "package-lock.json"), "utf8"), '{"name":"demo"}\n');
});

test("a package-lock refresh runs npm and keeps the original indentation", () => {
  const original = '{\n\t"name": "demo",\n\t"version": "0.1.0",\n\t"lockfileVersion": 3\n}\n';
  const root = repo({ "package-lock.json": original });
  const bin = makeStubBin(root, {
    npm: [
      'printf "%s\\n" "$*" >> "$PWD/calls.log"',
      'cat > "$PWD/package-lock.json" <<\'EOF\'',
      '{"name":"demo","version":"0.2.0","lockfileVersion":3}',
      "EOF",
    ].join("\n"),
  });
  withPath(bin, () =>
    refreshLockfile({ root, config: { version: { lockfile: "package-lock.json" } } }),
  );
  assert.equal(
    readFileSync(join(root, "calls.log"), "utf8"),
    "install --package-lock-only --ignore-scripts\n",
  );
  assert.equal(
    readFileSync(join(root, "package-lock.json"), "utf8"),
    '{\n\t"name": "demo",\n\t"version": "0.2.0",\n\t"lockfileVersion": 3\n}\n',
  );
});

test("a pnpm-lock refresh runs corepack enable then pnpm install", () => {
  const root = repo({ "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" });
  const bin = makeStubBin(root, {
    corepack: 'printf "corepack %s\\n" "$*" >> "$PWD/calls.log"',
    pnpm: 'printf "pnpm %s\\n" "$*" >> "$PWD/calls.log"',
  });
  withPath(bin, () =>
    refreshLockfile({ root, config: { version: { lockfile: "pnpm-lock.yaml" } } }),
  );
  assert.equal(
    readFileSync(join(root, "calls.log"), "utf8"),
    "corepack enable\npnpm install --lockfile-only\n",
  );
});

test("an unknown lockfile throws", () => {
  const root = repo();
  assert.throws(
    () => refreshLockfile({ root, config: { version: { lockfile: "yarn.lock" } } }),
    /yarn\.lock/,
  );
});
