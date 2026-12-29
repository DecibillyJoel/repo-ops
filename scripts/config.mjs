import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

export const CONFIG_PATHS = [".github/repo-release.json", ".github/fork-release.json"];

const KINDS = ["semver", "fork"];
const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "none"];
const FORMATS = ["json", "yaml", "pkgbuild", "toml"];
export const DEFAULT_PRERELEASE_LABEL = "rc";

function fail(message) {
  throw new Error(message);
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkTagFormat(tagFormat) {
  if (typeof tagFormat !== "string") {
    fail(`tagFormat must be a string, got ${JSON.stringify(tagFormat)}`);
  }
  const placeholders = tagFormat.split("{version}").length - 1;
  const braces = (tagFormat.match(/[{}]/g) ?? []).length;
  if (placeholders !== 1 || braces !== 2) {
    fail(
      `tagFormat must contain exactly one {version} and no other braces, got ${JSON.stringify(tagFormat)}`,
    );
  }
}

function inferFormat(path, name) {
  if (path.endsWith(".json")) {
    return "json";
  }
  if (path.endsWith(".yml") || path.endsWith(".yaml")) {
    return "yaml";
  }
  if (path.endsWith(".toml")) {
    return "toml";
  }
  if (basename(path) === "PKGBUILD") {
    fail(`${name} has a PKGBUILD path, so it requires format "pkgbuild"`);
  }
  fail(`${name} has no known extension, so it requires an explicit format`);
}

function checkSection(value, name) {
  if (value === undefined) {
    return {};
  }
  if (!isObject(value)) {
    fail(`${name} must be an object, got ${JSON.stringify(value)}`);
  }
  return value;
}

function checkString(value, name) {
  if (typeof value !== "string") {
    fail(`${name} must be a string, got ${JSON.stringify(value)}`);
  }
  return value;
}

function checkStringArray(value, name) {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    fail(`${name} must be an array of strings`);
  }
  return value;
}

function resolveMinAppVersion(entry, fields) {
  const manifest = fields.find(
    (field) => field.field !== undefined && basename(field.path) === "manifest.json",
  );
  const value = entry.minAppVersionFrom;
  if (value !== undefined) {
    checkString(value, "minAppVersionFrom");
    if (value === "") {
      fail("minAppVersionFrom must be a non-empty string");
    }
    const match = fields.find((field) => field.path === value);
    if (match) {
      return match.path;
    }
    return value;
  }
  return manifest ? manifest.path : "manifest.json";
}

function checkVersionFields(versionFields) {
  if (!Array.isArray(versionFields)) {
    fail("version.fields must be an array");
  }
  const entries = versionFields.map((entry, index) => {
    const name = `version.fields[${index}]`;
    if (!isObject(entry)) {
      fail(`${name} must be an object`);
    }
    if (typeof entry.path !== "string" || entry.path === "") {
      fail(`${name}.path must be a non-empty string`);
    }
    const hasField = entry.field !== undefined;
    const hasAddEntry = entry.addEntry !== undefined;
    if (hasField === hasAddEntry) {
      fail(`${name} must have exactly one of field and addEntry`);
    }
    let format;
    if (entry.format !== undefined) {
      checkString(entry.format, `${name}.format`);
      if (!FORMATS.includes(entry.format)) {
        fail(`${name}.format must be one of ${FORMATS.join(", ")}, got ${JSON.stringify(entry.format)}`);
      }
      format = entry.format;
    } else {
      format = inferFormat(entry.path, name);
    }
    if ((format === "pkgbuild" || format === "toml") && (hasAddEntry || !hasField)) {
      fail(`${name} with format "${format}" requires field and does not accept addEntry`);
    }
    if (hasField) {
      checkString(entry.field, `${name}.field`);
      if (entry.field === "") {
        fail(`${name}.field must be a non-empty string`);
      }
      return { path: entry.path, field: entry.field, format };
    }
    if (entry.addEntry !== true) {
      fail(`${name}.addEntry must be true when it is present`);
    }
    if (entry.minAppVersionFrom !== undefined) {
      checkString(entry.minAppVersionFrom, `${name}.minAppVersionFrom`);
    }
    return { path: entry.path, addEntry: true, format, source: entry };
  });
  return entries.map((field) => {
    if (!field.addEntry) {
      return field;
    }
    const { source, ...rest } = field;
    return { ...rest, minAppVersionFrom: resolveMinAppVersion(source, entries) };
  });
}

function checkBuild(rawBuild) {
  const build = checkSection(rawBuild, "build");
  const source = { ...build };
  return {
    nodeVersion: checkString(source.nodeVersion ?? "22", "build.nodeVersion"),
    install: checkString(source.install ?? "", "build.install"),
    test: checkString(source.test ?? "", "build.test"),
    build: checkString(source.build ?? "", "build.build"),
    pack: checkString(source.pack ?? "", "build.pack"),
    artifactPaths: checkStringArray(source.artifactPaths ?? [], "build.artifactPaths"),
  };
}

function checkRelease(rawRelease, enabledDefault) {
  const release = checkSection(rawRelease, "release");
  let enabled = enabledDefault;
  if (release.enabled !== undefined) {
    if (typeof release.enabled !== "boolean") {
      fail(`release.enabled must be a boolean, got ${JSON.stringify(release.enabled)}`);
    }
    enabled = release.enabled;
  }
  return {
    enabled,
    assets: checkStringArray(release.assets ?? [], "release.assets"),
    packageWorkflow: checkString(release.packageWorkflow ?? "", "release.packageWorkflow"),
  };
}

export function validateConfig(raw, { legacy = false } = {}) {
  if (!isObject(raw)) {
    fail("config must be a JSON object");
  }
  const legacyVersion = legacy ? raw : {};
  const newVersion = checkSection(raw.version, "version");
  const versionSource = legacy ? legacyVersion : newVersion;

  const kind = versionSource.kind ?? (legacy ? "fork" : "semver");
  if (!KINDS.includes(kind)) {
    fail(`version.kind must be one of ${KINDS.join(", ")}, got ${JSON.stringify(kind)}`);
  }

  const tagFormat = raw.tagFormat ?? "";
  checkTagFormat(tagFormat);

  const lockfile = versionSource.lockfile ?? "";
  if (!LOCKFILES.includes(lockfile)) {
    fail(`version.lockfile must be one of ${LOCKFILES.join(", ")}, got ${JSON.stringify(lockfile)}`);
  }

  const prereleaseLabel = checkString(
    newVersion.prereleaseLabel ?? DEFAULT_PRERELEASE_LABEL,
    "version.prereleaseLabel",
  );
  const fields = checkVersionFields(
    legacy ? (legacyVersion.versionFields ?? []) : (newVersion.fields ?? []),
  );

  const build = legacy
    ? {
        nodeVersion: checkString(raw.nodeVersion ?? "22", "build.nodeVersion"),
        install: checkString(raw.install ?? "", "build.install"),
        test: checkString(raw.test ?? "", "build.test"),
        build: checkString(raw.build ?? "", "build.build"),
        pack: checkString(raw.pack ?? "", "build.pack"),
        artifactPaths: checkStringArray(
          isObject(raw.build) ? (raw.build.artifactPaths ?? []) : [],
          "build.artifactPaths",
        ),
      }
    : checkBuild(raw.build);

  const legacyAssets = legacy ? raw.assets : undefined;
  const newRelease = checkSection(raw.release, "release");
  const rawAssetsExists = legacy
    ? legacyAssets !== undefined
    : newRelease.assets !== undefined;
  const enabledDefault = rawAssetsExists || kind === "fork";
  const release = checkRelease(
    legacy ? { ...newRelease, assets: legacyAssets ?? [] } : newRelease,
    enabledDefault,
  );

  return {
    tagFormat,
    upstream: checkString(raw.upstream ?? "", "upstream"),
    upstreamBranch: checkString(raw.upstreamBranch ?? "", "upstreamBranch"),
    version: {
      kind,
      fields,
      lockfile,
      prereleaseLabel,
    },
    build,
    release,
  };
}

export function loadConfig(root = process.cwd()) {
  for (const relative of CONFIG_PATHS) {
    const path = join(root, relative);
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") {
        continue;
      }
      throw error;
    }
    const legacy = relative === ".github/fork-release.json";
    return validateConfig(JSON.parse(text), { legacy });
  }
  fail(`Cannot find a config file in ${root}. Add one of ${CONFIG_PATHS.join(", ")}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2] ?? process.cwd();
  process.stdout.write(`${JSON.stringify(loadConfig(root), null, 2)}\n`);
}
