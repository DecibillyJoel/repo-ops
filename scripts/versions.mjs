import semver from "semver";
import { DEFAULT_PRERELEASE_LABEL } from "./config.mjs";

const SEMVER_PATTERN =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const FORK_PATTERN = /^(\d+\.\d+\.\d+)-fork\.(\d+)$/;

const BUMPS = {
  semver: ["patch", "minor", "major", "explicit"],
  fork: ["fork", "patch", "minor", "major", "explicit"],
};
const PRERELEASE_LABEL_PATTERN = /^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/;

function checkKind(kind) {
  if (!Object.hasOwn(BUMPS, kind)) {
    fail(`version.kind must be one of ${Object.keys(BUMPS).join(", ")}, got ${JSON.stringify(kind)}`);
  }
}

function fail(message) {
  throw new Error(message);
}

function isValidVersion(version) {
  return (
    typeof version === "string" &&
    SEMVER_PATTERN.test(version) &&
    semver.valid(version) !== null
  );
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highestVersion(versions) {
  return versions.reduce((highest, version) =>
    semver.gt(version, highest) ? version : highest,
  );
}

function checkOutranksKnown(candidate, known) {
  for (const version of known) {
    if (!semver.gt(candidate, version)) {
      fail(
        `Candidate version ${candidate} must be greater than every known version, but ${version} is known`,
      );
    }
  }
}

export function formatTag(tagFormat, version) {
  return tagFormat.replace("{version}", version);
}

export function parseConfiguredTag(tagFormat, tag) {
  if (typeof tagFormat !== "string" || typeof tag !== "string") {
    return null;
  }
  const parts = tagFormat.split("{version}");
  if (parts.length !== 2) {
    return null;
  }
  const [prefix, suffix] = parts;
  if (!tag.startsWith(prefix) || !tag.endsWith(suffix)) {
    return null;
  }
  if (tag.length <= prefix.length + suffix.length) {
    return null;
  }
  const version = tag.slice(prefix.length, tag.length - suffix.length);
  return isValidVersion(version) ? version : null;
}

export function parseForkVersion(version) {
  if (!isValidVersion(version)) {
    return null;
  }
  const match = FORK_PATTERN.exec(version);
  if (!match) {
    return null;
  }
  return { base: match[1], counter: Number(match[2]) };
}

export function isForkVersion(version) {
  return parseForkVersion(version) !== null;
}

export function collectKnownVersions({
  config,
  tags = [],
  releases = [],
  fieldVersions = [],
}) {
  const kind = config.version.kind;
  checkKind(kind);
  const releaseEnabled = config.release?.enabled !== false;
  const candidates = [...fieldVersions];

  for (const tag of tags) {
    const version = parseConfiguredTag(config.tagFormat, tag);
    if (version !== null) {
      candidates.push(version);
    }
  }

  if (releaseEnabled) {
    // A repository with release.enabled false has no GitHub releases to count.
    for (const release of releases) {
      const name = typeof release === "string" ? release : release?.tag_name;
      if (typeof name !== "string") {
        continue;
      }
      const version = parseConfiguredTag(config.tagFormat, name);
      if (version !== null) {
        candidates.push(version);
      }
    }
  }

  const kept = candidates.filter((version) => {
    if (!isValidVersion(version)) {
      return false;
    }
    return kind === "fork" ? isForkVersion(version) : !isForkVersion(version);
  });

  const unique = [...new Set(kept)];
  unique.sort((left, right) => semver.compare(left, right));
  return unique;
}

export function calculateCandidate({
  config,
  known = [],
  bump = "default",
  prerelease = false,
  prereleaseLabel = "",
  version = "",
}) {
  const kind = config.version.kind;
  checkKind(kind);
  const requestedBump = bump === undefined || bump === null || bump === "" ? "default" : bump;
  const resolvedBump =
    requestedBump === "default" ? (kind === "fork" ? "fork" : "patch") : requestedBump;
  const label =
    prereleaseLabel || config.version.prereleaseLabel || DEFAULT_PRERELEASE_LABEL;

  if (resolvedBump === "explicit") {
    if (!version) {
      fail('bump "explicit" requires a version');
    }
  } else if (version) {
    fail(`bump "${resolvedBump}" does not accept a version`);
  }

  if (kind === "fork" && prerelease) {
    fail('prerelease is not supported for version.kind "fork"');
  }

  const allowed = BUMPS[kind];
  if (!allowed.includes(resolvedBump)) {
    fail(`bump "${resolvedBump}" is not supported for version.kind "${kind}"`);
  }

  const knownVersions = (Array.isArray(known) ? known : []).filter((item) => {
    if (!isValidVersion(item)) {
      return false;
    }
    return kind === "fork" ? isForkVersion(item) : !isForkVersion(item);
  });

  let candidate;

  if (kind === "semver") {
    if (resolvedBump === "explicit") {
      if (isForkVersion(version)) {
        fail("Explicit semver version must not contain -fork.N");
      }
      if (!isValidVersion(version)) {
        fail(`Explicit semver version ${version} is not a valid semver version`);
      }
      candidate = version;
    } else {
      const stable = knownVersions.filter((item) => semver.prerelease(item) === null);
      const base = stable.length > 0 ? highestVersion(stable) : "0.0.0";
      const next = semver.inc(base, resolvedBump);
      if (prerelease) {
        if (!PRERELEASE_LABEL_PATTERN.test(label)) {
          fail(`Prerelease label ${JSON.stringify(label)} is not valid`);
        }
        const pattern = new RegExp(
          `^${escapeRegExp(next)}-${escapeRegExp(label)}\\.(\\d+)$`,
        );
        let highestCounter = 0;
        for (const item of knownVersions) {
          const match = pattern.exec(item);
          if (match) {
            highestCounter = Math.max(highestCounter, Number(match[1]));
          }
        }
        candidate = `${next}-${label}.${highestCounter + 1}`;
      } else {
        candidate = next;
      }
    }
  } else {
    if (resolvedBump === "explicit") {
      if (!isForkVersion(version)) {
        fail("Explicit fork version must contain -fork.N");
      }
      candidate = version;
    } else {
      if (knownVersions.length === 0) {
        fail("Cannot calculate fork bump: no known fork version exists");
      }
      const highest = highestVersion(knownVersions);
      const parsed = parseForkVersion(highest);
      if (resolvedBump === "fork") {
        candidate = `${parsed.base}-fork.${parsed.counter + 1}`;
      } else {
        const nextBase = semver.inc(parsed.base, resolvedBump);
        candidate = `${nextBase}-fork.1`;
      }
    }
  }

  if (!isValidVersion(candidate)) {
    fail(`Candidate version ${JSON.stringify(candidate)} is not valid`);
  }
  checkOutranksKnown(candidate, knownVersions);

  return {
    version: candidate,
    tag: formatTag(config.tagFormat, candidate),
  };
}
