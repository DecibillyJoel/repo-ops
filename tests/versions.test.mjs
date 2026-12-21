import test from "node:test";
import assert from "node:assert/strict";
import { validateConfig } from "../scripts/config.mjs";
import {
  formatTag,
  parseConfiguredTag,
  isForkVersion,
  parseForkVersion,
  collectKnownVersions,
  calculateCandidate,
} from "../scripts/versions.mjs";

const semverConfig = validateConfig({
  tagFormat: "v{version}",
  version: { kind: "semver", fields: [], lockfile: "none" },
  release: { enabled: true },
});

const forkConfig = validateConfig({
  tagFormat: "v{version}",
  version: { kind: "fork", fields: [], lockfile: "none" },
  release: { enabled: true },
});

test("formats a tag from the configured tag format", () => {
  assert.equal(formatTag("v{version}", "1.2.3"), "v1.2.3");
  assert.equal(formatTag("{version}", "1.2.3"), "1.2.3");
});

test("parses configured tags and ignores nonmatching tags", () => {
  assert.equal(parseConfiguredTag("v{version}", "v1.2.3"), "1.2.3");
  assert.equal(parseConfiguredTag("{version}", "1.2.3"), "1.2.3");
  assert.equal(parseConfiguredTag("v{version}", "1.2.3"), null);
  assert.equal(parseConfiguredTag("v{version}", "release-1.2.3"), null);
  assert.equal(parseConfiguredTag("v{version}", "v1.2"), null);
  assert.equal(parseConfiguredTag("v{version}", "vnot-a-version"), null);
  assert.equal(parseConfiguredTag("{version}", "v1.2.3"), null);
  assert.equal(parseConfiguredTag("app-{version}", "app-2.0.0"), "2.0.0");
  assert.equal(parseConfiguredTag("v1", "v1"), null);
  assert.equal(parseConfiguredTag("v{version}{version}", "v1.0.0"), null);
  assert.equal(parseConfiguredTag("v{version}", null), null);
});

test("recognizes and parses fork versions", () => {
  assert.equal(isForkVersion("2.3.1-fork.4"), true);
  assert.equal(isForkVersion("2.3.1"), false);
  assert.equal(isForkVersion("2.3.1-rc.1"), false);
  assert.equal(isForkVersion("2.3.1-fork"), false);
  assert.deepEqual(parseForkVersion("2.3.1-fork.4"), { base: "2.3.1", counter: 4 });
  assert.equal(parseForkVersion("2.3.1"), null);
  assert.equal(parseForkVersion("2.3.1-rc.1"), null);
});

test("collects known semver versions from fields, tags, and releases", () => {
  const known = collectKnownVersions({
    config: semverConfig,
    tags: ["v0.1.0", "v0.2.0-rc.1", "v9.9.9-fork.1", "not-a-tag"],
    releases: ["v0.1.5"],
    fieldVersions: ["0.1.0", "0.2.0"],
  });
  assert.deepEqual(known, ["0.1.0", "0.1.5", "0.2.0-rc.1", "0.2.0"]);
});

test("collects release objects that have a tag_name key", () => {
  const known = collectKnownVersions({
    config: semverConfig,
    tags: [],
    releases: [{ tag_name: "v0.1.5" }, { tag_name: 7 }],
  });
  assert.deepEqual(known, ["0.1.5"]);
});

test("ignores releases when GitHub releases are disabled", () => {
  const disabled = validateConfig({
    tagFormat: "v{version}",
    version: { kind: "semver", fields: [], lockfile: "none" },
    release: { enabled: false },
  });
  const known = collectKnownVersions({
    config: disabled,
    tags: ["v1.0.0"],
    releases: ["v1.1.0"],
  });
  assert.deepEqual(known, ["1.0.0"]);
});

test("fork known versions ignore plain tags and releases", () => {
  const known = collectKnownVersions({
    config: forkConfig,
    tags: ["v2.3.1-fork.4", "v2.1.2"],
    releases: ["v2.1.2"],
    fieldVersions: ["2.1.2", "2.3.1-fork.4"],
  });
  assert.deepEqual(known, ["2.3.1-fork.4"]);

  const unversioned = validateConfig({
    tagFormat: "{version}",
    version: { kind: "fork", fields: [], lockfile: "none" },
    release: { enabled: true },
  });
  const knownUnversioned = collectKnownVersions({
    config: unversioned,
    tags: ["2.1.2", "v2.1.2", "2.3.1-fork.4"],
  });
  assert.deepEqual(knownUnversioned, ["2.3.1-fork.4"]);
});

test("semver bumps with prerelease from known stable and prerelease versions", () => {
  const known = ["0.1.0", "0.2.0-rc.1"];
  assert.deepEqual(
    calculateCandidate({ config: semverConfig, known, bump: "minor", prerelease: true }),
    { version: "0.2.0-rc.2", tag: "v0.2.0-rc.2" },
  );
  assert.deepEqual(calculateCandidate({ config: semverConfig, known, bump: "minor" }), {
    version: "0.2.0",
    tag: "v0.2.0",
  });
  assert.deepEqual(calculateCandidate({ config: semverConfig, known, bump: "major" }), {
    version: "1.0.0",
    tag: "v1.0.0",
  });
  assert.deepEqual(
    calculateCandidate({ config: semverConfig, known, bump: "major", prerelease: true }),
    { version: "1.0.0-rc.1", tag: "v1.0.0-rc.1" },
  );
  assert.throws(() => calculateCandidate({ config: semverConfig, known, bump: "patch" }));
  assert.throws(() =>
    calculateCandidate({ config: semverConfig, known, bump: "patch", prerelease: true }),
  );
});

test("fork bumps from the highest known fork version", () => {
  const known = ["2.3.1-fork.4"];
  assert.deepEqual(calculateCandidate({ config: forkConfig, known, bump: "fork" }), {
    version: "2.3.1-fork.5",
    tag: "v2.3.1-fork.5",
  });
  assert.deepEqual(calculateCandidate({ config: forkConfig, known, bump: "patch" }), {
    version: "2.3.2-fork.1",
    tag: "v2.3.2-fork.1",
  });
  assert.deepEqual(calculateCandidate({ config: forkConfig, known, bump: "minor" }), {
    version: "2.4.0-fork.1",
    tag: "v2.4.0-fork.1",
  });
  assert.deepEqual(calculateCandidate({ config: forkConfig, known, bump: "major" }), {
    version: "3.0.0-fork.1",
    tag: "v3.0.0-fork.1",
  });
});

test("rejects a prerelease label with bad characters", () => {
  assert.throws(
    () =>
      calculateCandidate({
        config: semverConfig,
        known: ["1.0.0"],
        bump: "minor",
        prerelease: true,
        prereleaseLabel: "bad label",
      }),
    /label/i,
  );
  assert.throws(
    () =>
      calculateCandidate({
        config: semverConfig,
        known: ["1.0.0"],
        bump: "minor",
        prerelease: true,
        prereleaseLabel: "rc_1",
      }),
    /label/i,
  );
  assert.deepEqual(
    calculateCandidate({
      config: semverConfig,
      known: ["1.0.0"],
      bump: "minor",
      prerelease: true,
      prereleaseLabel: "beta.preview",
    }),
    { version: "1.1.0-beta.preview.1", tag: "v1.1.0-beta.preview.1" },
  );
});

test("a missing prerelease label uses the default", () => {
  const noLabel = validateConfig({
    tagFormat: "v{version}",
    version: { kind: "semver", fields: [], lockfile: "none", prereleaseLabel: "" },
    release: { enabled: true },
  });
  assert.deepEqual(
    calculateCandidate({ config: noLabel, known: ["1.0.0"], bump: "minor", prerelease: true }),
    { version: "1.1.0-rc.1", tag: "v1.1.0-rc.1" },
  );
});

test("an unknown version kind fails with a clear error", () => {
  const badConfig = {
    tagFormat: "v{version}",
    version: { kind: "calendar", fields: [], lockfile: "none", prereleaseLabel: "rc" },
    release: { enabled: true },
  };
  assert.throws(
    () => collectKnownVersions({ config: badConfig }),
    /version\.kind must be one of/,
  );
  assert.throws(
    () => calculateCandidate({ config: badConfig, known: [], bump: "patch" }),
    /version\.kind must be one of/,
  );
});

test("fork bumps use the highest fork base when several bases are known", () => {
  const known = ["2.3.1-fork.4", "2.4.0-fork.1"];
  assert.deepEqual(calculateCandidate({ config: forkConfig, known, bump: "fork" }), {
    version: "2.4.0-fork.2",
    tag: "v2.4.0-fork.2",
  });
  assert.deepEqual(calculateCandidate({ config: forkConfig, known, bump: "patch" }), {
    version: "2.4.1-fork.1",
    tag: "v2.4.1-fork.1",
  });
});

test("rejects invalid bump combinations", () => {
  assert.throws(
    () =>
      calculateCandidate({
        config: forkConfig,
        known: ["2.3.1-fork.4"],
        bump: "fork",
        prerelease: true,
      }),
    /prerelease/,
  );
  assert.throws(
    () => calculateCandidate({ config: semverConfig, known: ["1.0.0"], bump: "fork" }),
    /fork/,
  );
  assert.throws(
    () => calculateCandidate({ config: semverConfig, known: ["1.0.0"], bump: "explicit" }),
    /version/,
  );
  assert.throws(
    () =>
      calculateCandidate({
        config: semverConfig,
        known: ["1.0.0"],
        bump: "minor",
        version: "2.0.0",
      }),
    /version/,
  );
  assert.throws(
    () =>
      calculateCandidate({
        config: semverConfig,
        known: ["1.0.0"],
        bump: "explicit",
        version: "1.0.0",
      }),
    /greater/,
  );
  assert.throws(
    () =>
      calculateCandidate({
        config: semverConfig,
        known: ["1.0.0"],
        bump: "explicit",
        version: "0.9.0",
      }),
    /greater/,
  );
  assert.throws(
    () =>
      calculateCandidate({
        config: semverConfig,
        known: ["1.0.0"],
        bump: "explicit",
        version: "2.0.0-fork.1",
      }),
    /fork/,
  );
  assert.throws(
    () =>
      calculateCandidate({
        config: forkConfig,
        known: ["2.3.1-fork.4"],
        bump: "explicit",
        version: "2.3.1",
      }),
    /fork/,
  );
  assert.throws(
    () =>
      calculateCandidate({
        config: forkConfig,
        known: ["2.3.1-fork.4"],
        bump: "explicit",
        version: "2.3.1-fork.4",
      }),
    /greater/,
  );
});

test("fork bump with no known fork version throws a clear error", () => {
  assert.throws(
    () => calculateCandidate({ config: forkConfig, known: [], bump: "fork" }),
    /known fork version/i,
  );
  assert.throws(
    () => calculateCandidate({ config: forkConfig, known: ["2.1.2", "v2.1.2"], bump: "fork" }),
    /known fork version/i,
  );
});

test("default bump depends on the version kind", () => {
  assert.deepEqual(
    calculateCandidate({ config: forkConfig, known: ["2.3.1-fork.4"] }),
    { version: "2.3.1-fork.5", tag: "v2.3.1-fork.5" },
  );
  assert.deepEqual(calculateCandidate({ config: semverConfig, known: ["1.2.3"] }), {
    version: "1.2.4",
    tag: "v1.2.4",
  });
});

test("explicit versions produce a tag when they outrank every known version", () => {
  assert.deepEqual(
    calculateCandidate({
      config: semverConfig,
      known: ["1.0.0"],
      bump: "explicit",
      version: "2.0.0",
    }),
    { version: "2.0.0", tag: "v2.0.0" },
  );
  assert.deepEqual(
    calculateCandidate({
      config: forkConfig,
      known: ["2.3.1-fork.4"],
      bump: "explicit",
      version: "2.3.1-fork.5",
    }),
    { version: "2.3.1-fork.5", tag: "v2.3.1-fork.5" },
  );
});
