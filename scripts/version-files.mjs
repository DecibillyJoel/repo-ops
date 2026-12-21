import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";


function fail(message) {
  throw new Error(message);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readText(root, path) {
  try {
    return readFileSync(join(root, path), "utf8");
  } catch (error) {
    fail(`Cannot read ${path}: ${error.message}`);
  }
}

function readJsonWithText(root, path) {
  const text = readText(root, path);
  try {
    return { object: JSON.parse(text), text };
  } catch (error) {
    fail(`Cannot parse ${path} as JSON: ${error.message}`);
  }
}

export function detectIndent(text) {
  const line = /^([ \t]+)\S/m.exec(text);
  if (line === null) {
    return "  ";
  }
  return line[1].startsWith("\t") ? "\t" : " ".repeat(line[1].length);
}

function writeJson(root, path, value, originalText) {
  const indent = detectIndent(originalText);
  writeFileSync(join(root, path), `${JSON.stringify(value, null, indent)}\n`);
}

function getJsonField(object, field, path) {
  let target = object;
  for (const key of field.split(".")) {
    if (target === null || typeof target !== "object" || !Object.hasOwn(target, key)) {
      fail(`Missing field ${field} in ${path}`);
    }
    target = target[key];
  }
  return target;
}

function setJsonField(object, field, value, path) {
  const keys = field.split(".");
  let target = object;
  for (const key of keys.slice(0, -1)) {
    if (target === null || typeof target !== "object" || !Object.hasOwn(target, key)) {
      fail(`Missing field ${field} in ${path}`);
    }
    target = target[key];
  }
  const last = keys[keys.length - 1];
  if (target === null || typeof target !== "object" || !Object.hasOwn(target, last)) {
    fail(`Missing field ${field} in ${path}`);
  }
  target[last] = value;
}

function formatOf(entry) {
  if (entry.format !== undefined) {
    return entry.format;
  }
  if (entry.path.endsWith(".json")) {
    return "json";
  }
  if (/\.ya?ml$/i.test(entry.path)) {
    return "yaml";
  }
  if (basename(entry.path) === "PKGBUILD") {
    return "pkgbuild";
  }
  fail(`No format for ${entry.path}`);
}

function yamlField(entry) {
  return entry.field ?? "version";
}

function yamlLinePattern(field) {
  return new RegExp(`^([ \\t]*)${escapeRegExp(field)}:([ \\t]*)(.*?)[ \\t]*$`, "m");
}

function stripQuotes(value) {
  if (value.length >= 2) {
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value[value.length - 1] === quote) {
      return value.slice(1, -1);
    }
  }
  return value;
}

function readYamlVersion(root, entry) {
  const field = yamlField(entry);
  const text = readText(root, entry.path);
  const match = yamlLinePattern(field).exec(text);
  if (match === null || match[3] === "") {
    fail(`No ${field} line in ${entry.path}`);
  }
  return stripQuotes(match[3]);
}

function setYamlVersion(root, entry, version) {
  const field = yamlField(entry);
  const text = readText(root, entry.path);
  const pattern = yamlLinePattern(field);
  const match = pattern.exec(text);
  if (match === null) {
    fail(`No ${field} line in ${entry.path}`);
  }
  const original = match[3];
  const quote =
    original.length >= 2 &&
    (original[0] === '"' || original[0] === "'") &&
    original[original.length - 1] === original[0]
      ? original[0]
      : "";
  writeFileSync(
    join(root, entry.path),
    text.replace(pattern, (_, indent, gap) => `${indent}${field}:${gap}${quote}${version}${quote}`),
  );
}

function pkgbuildField(entry) {
  return entry.field ?? "pkgver";
}

function resolvedField(entry) {
  if (entry.field !== undefined) {
    return entry.field;
  }
  const format = formatOf(entry);
  if (format === "pkgbuild") {
    return "pkgver";
  }
  if (format === "yaml") {
    return "version";
  }
  return undefined;
}

function readPkgbuildVersion(root, entry) {
  const field = pkgbuildField(entry);
  const text = readText(root, entry.path);
  const pattern = new RegExp(`^${escapeRegExp(field)}=(\\S+)\\s*$`, "m");
  const match = pattern.exec(text);
  if (match === null) {
    fail(`No ${field}= line in ${entry.path}`);
  }
  return match[1];
}

function setPkgbuildVersion(root, entry, version) {
  const field = pkgbuildField(entry);
  const text = readText(root, entry.path);
  const pattern = new RegExp(`^(${escapeRegExp(field)}=)\\S.*$`, "m");
  if (!pattern.test(text)) {
    fail(`No ${field}= line in ${entry.path}`);
  }
  writeFileSync(
    join(root, entry.path),
    text.replace(pattern, (_, prefix) => `${prefix}${version}`),
  );
}

function readEntryVersion(root, entry) {
  const format = formatOf(entry);
  if (format === "yaml") {
    return readYamlVersion(root, entry);
  }
  if (format === "pkgbuild") {
    return readPkgbuildVersion(root, entry);
  }
  const { object } = readJsonWithText(root, entry.path);
  const value = getJsonField(object, entry.field, entry.path);
  if (typeof value !== "string") {
    fail(`Field ${entry.field} in ${entry.path} must be a string, got ${JSON.stringify(value)}`);
  }
  return value;
}

function readMinAppVersion(root, entry) {
  const source = entry.minAppVersionFrom ?? "manifest.json";
  const { object } = readJsonWithText(root, source);
  const value = object?.minAppVersion;
  if (typeof value !== "string" || value === "") {
    fail(`minAppVersion is required to add an entry to ${entry.path}`);
  }
  return value;
}

function applyEntry(root, entry, version) {
  if (entry.addEntry === true) {
    const minAppVersion = readMinAppVersion(root, entry);
    const { object, text } = readJsonWithText(root, entry.path);
    object[version] = minAppVersion;
    writeJson(root, entry.path, object, text);
    return;
  }
  const format = formatOf(entry);
  if (format === "yaml") {
    setYamlVersion(root, entry, version);
    return;
  }
  if (format === "pkgbuild") {
    setPkgbuildVersion(root, entry, version);
    return;
  }
  const { object, text } = readJsonWithText(root, entry.path);
  setJsonField(object, entry.field, version, entry.path);
  writeJson(root, entry.path, object, text);
}

function fieldsOf(config) {
  const fields = config?.version?.fields;
  return Array.isArray(fields) ? fields : [];
}

function checkVersion(version) {
  if (typeof version !== "string" || version === "") {
    fail(`version must be a non-empty string, got ${JSON.stringify(version)}`);
  }
}

export function readFieldVersions({ root = process.cwd(), config } = {}) {
  const entries = [];
  for (const entry of fieldsOf(config)) {
    if (entry.addEntry === true) {
      continue;
    }
    entries.push({
      path: entry.path,
      field: resolvedField(entry),
      version: readEntryVersion(root, entry),
    });
  }
  return entries;
}

export function requireAgreedVersion({ root = process.cwd(), config } = {}) {
  const entries = readFieldVersions({ root, config });
  if (entries.length === 0) {
    return null;
  }
  const listed = entries.map((entry) => `${entry.path}=${entry.version}`).join(", ");
  const first = entries[0].version;
  if (entries.some((entry) => entry.version !== first)) {
    fail(`Version fields disagree: ${listed}`);
  }
  return first;
}

export function verifyVersionMatches({ root = process.cwd(), config, version } = {}) {
  checkVersion(version);
  const mismatches = readFieldVersions({ root, config }).filter(
    (entry) => entry.version !== version,
  );
  if (mismatches.length > 0) {
    const listed = mismatches.map((entry) => `${entry.path}=${entry.version}`).join(", ");
    fail(`Version mismatch: ${listed} does not match ${version}`);
  }
}

function readIfExists(path) {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

export function writeVersionFiles({ root = process.cwd(), config, version } = {}) {
  checkVersion(version);
  const changed = new Set();
  for (const entry of fieldsOf(config)) {
    const path = join(root, entry.path);
    const before = readIfExists(path);
    applyEntry(root, entry, version);
    if (before !== readIfExists(path)) {
      changed.add(entry.path);
    }
  }
  return [...changed];
}
