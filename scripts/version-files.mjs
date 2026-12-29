import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";


const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function fail(message) {
  throw new Error(message);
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
  const keys = field.split(".");
  if (keys.some((key) => UNSAFE_KEYS.has(key))) {
    fail(`Unsafe field ${field} in ${path}`);
  }
  return getJsonFieldAt(object, keys, 0, field, path);
}

function getJsonFieldAt(target, keys, index, field, path) {
  const key = keys[index];
  if (target === null || typeof target !== "object" || !Object.hasOwn(target, key)) {
    fail(`Missing field ${field} in ${path}`);
  }
  const value = target[key];
  return index === keys.length - 1 ? value : getJsonFieldAt(value, keys, index + 1, field, path);
}

function setJsonField(object, field, value, path) {
  const keys = field.split(".");
  if (keys.some((key) => UNSAFE_KEYS.has(key))) {
    fail(`Unsafe field ${field} in ${path}`);
  }
  setJsonFieldAt(object, keys, 0, value, field, path);
}

function setJsonFieldAt(target, keys, index, value, field, path) {
  const key = keys[index];
  if (target === null || typeof target !== "object" || !Object.hasOwn(target, key)) {
    fail(`Missing field ${field} in ${path}`);
  }
  if (index === keys.length - 1) {
    target[key] = value;
    return;
  }
  setJsonFieldAt(target[key], keys, index + 1, value, field, path);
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
  if (entry.path.endsWith(".toml")) {
    return "toml";
  }
  fail(`No format for ${entry.path}`);
}

function yamlField(entry) {
  return entry.field ?? "version";
}

function findYamlLine(lines, field) {
  const prefix = `${field}:`;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const indent = /^[ \t]*/.exec(line)[0];
    const rest = line.slice(indent.length);
    if (!rest.startsWith(prefix)) {
      continue;
    }
    const after = rest.slice(prefix.length);
    const gap = /^[ \t]*/.exec(after)[0];
    const value = after.slice(gap.length).replace(/[ \t]+$/, "");
    return { index, indent, gap, value };
  }
  return null;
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
  const match = findYamlLine(text.split("\n"), field);
  if (match === null || match.value === "") {
    fail(`No ${field} line in ${entry.path}`);
  }
  return stripQuotes(match.value);
}

function setYamlVersion(root, entry, version) {
  const field = yamlField(entry);
  const text = readText(root, entry.path);
  const lines = text.split("\n");
  const match = findYamlLine(lines, field);
  if (match === null) {
    fail(`No ${field} line in ${entry.path}`);
  }
  const original = match.value;
  const quote =
    original.length >= 2 &&
    (original[0] === '"' || original[0] === "'") &&
    original[original.length - 1] === original[0]
      ? original[0]
      : "";
  lines[match.index] = `${match.indent}${field}:${match.gap}${quote}${version}${quote}`;
  writeFileSync(join(root, entry.path), lines.join("\n"));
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

function tomlTarget(field, path) {
  const keys = field.split(".").map((key) => key.trim());
  if (keys.length === 0 || keys.some((key) => key === "" || UNSAFE_KEYS.has(key))) {
    fail(`Unsafe or empty field ${field} in ${path}`);
  }
  return { section: keys.slice(0, -1).join("."), key: keys[keys.length - 1] };
}

function tomlSectionName(header) {
  return header
    .split(".")
    .map((part) => part.trim())
    .join(".");
}

function findTomlAssignment(lines, target, path, field) {
  let current = "";
  const keyPattern = /^([ \t]*)((?:"[^"]*"|'[^']*'|[A-Za-z0-9_-]+))([ \t]*=[ \t]*)(.*)$/;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      continue;
    }
    const header = /^\[\[?([^\[\]]+)\]\]?[ \t]*(?:#.*)?$/.exec(trimmed);
    if (header !== null) {
      current = tomlSectionName(header[1]);
      continue;
    }
    const match = keyPattern.exec(line);
    if (match === null) {
      continue;
    }
    if (current === target.section && stripQuotes(match[2]) === target.key) {
      return { index, indent: match[1], rawKey: match[2], sep: match[3], rawValue: match[4] };
    }
  }
  fail(`No ${field} field in ${path}`);
}

function parseTomlString(rawValue, field, path) {
  if (rawValue.startsWith('"')) {
    let index = 1;
    while (index < rawValue.length) {
      if (rawValue[index] === "\\") {
        index += 2;
        continue;
      }
      if (rawValue[index] === '"') {
        break;
      }
      index += 1;
    }
    if (index >= rawValue.length) {
      fail(`Invalid TOML string for ${field} in ${path}`);
    }
    return {
      quote: '"',
      value: rawValue.slice(1, index),
      rest: rawValue.slice(index + 1),
    };
  }
  if (rawValue.startsWith("'")) {
    const end = rawValue.indexOf("'", 1);
    if (end === -1) {
      fail(`Invalid TOML string for ${field} in ${path}`);
    }
    return { quote: "'", value: rawValue.slice(1, end), rest: rawValue.slice(end + 1) };
  }
  fail(`Field ${field} in ${path} must be a quoted TOML string`);
}

function readTomlVersion(root, entry) {
  const text = readText(root, entry.path);
  const target = tomlTarget(entry.field, entry.path);
  const match = findTomlAssignment(text.split("\n"), target, entry.path, entry.field);
  return parseTomlString(match.rawValue, entry.field, entry.path).value;
}

function setTomlVersion(root, entry, version) {
  const text = readText(root, entry.path);
  const lines = text.split("\n");
  const target = tomlTarget(entry.field, entry.path);
  const match = findTomlAssignment(lines, target, entry.path, entry.field);
  const parsed = parseTomlString(match.rawValue, entry.field, entry.path);
  lines[match.index] = `${match.indent}${match.rawKey}${match.sep}${parsed.quote}${version}${parsed.quote}${parsed.rest}`;
  writeFileSync(join(root, entry.path), lines.join("\n"));
}

function readPkgbuildVersion(root, entry) {
  const field = pkgbuildField(entry);
  const text = readText(root, entry.path);
  const prefix = `${field}=`;
  for (const line of text.split("\n")) {
    if (!line.startsWith(prefix)) {
      continue;
    }
    const value = line.slice(prefix.length).trim();
    if (value === "" || /\s/.test(value)) {
      continue;
    }
    return value;
  }
  fail(`No ${field}= line in ${entry.path}`);
}

function setPkgbuildVersion(root, entry, version) {
  const field = pkgbuildField(entry);
  const text = readText(root, entry.path);
  const lines = text.split("\n");
  const prefix = `${field}=`;
  let found = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line.startsWith(prefix)) {
      continue;
    }
    const rest = line.slice(prefix.length);
    if (rest === "" || /\s/.test(rest[0])) {
      continue;
    }
    lines[index] = `${prefix}${version}`;
    found = true;
    break;
  }
  if (!found) {
    fail(`No ${field}= line in ${entry.path}`);
  }
  writeFileSync(join(root, entry.path), lines.join("\n"));
}

function readEntryVersion(root, entry) {
  const format = formatOf(entry);
  if (format === "yaml") {
    return readYamlVersion(root, entry);
  }
  if (format === "pkgbuild") {
    return readPkgbuildVersion(root, entry);
  }
  if (format === "toml") {
    return readTomlVersion(root, entry);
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
  if (format === "toml") {
    setTomlVersion(root, entry, version);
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
