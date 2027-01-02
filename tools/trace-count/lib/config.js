"use strict";

// Summary: Checks a parsed trace-count config object and turns it into the options of the counter, or throws ConfigError.

const path = require("node:path");
const { idPatternOf } = require("./ids");

class ConfigError extends Error {}

const LEVEL_KEYS = Object.freeze(["top", "above", "requirement", "otherParent", "test"]);

// @purity pure
function stringList(value, name) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new ConfigError(`config: ${name} must be a list of strings`);
  }
  return value;
}

// Summary: dataFileList shall return the checked entries of `dataFiles`: each a file and the parent IDs that the file implements.
// Why: A data file (JSON) holds no comment, so the config names its parent IDs (README rule TC-7).
// @purity pure
function dataFileList(value) {
  if (value === undefined) return [];
  const isEntry = (entry) => entry !== null && typeof entry === "object" && typeof entry.file === "string"
    && Array.isArray(entry.ids) && entry.ids.length > 0 && entry.ids.every((id) => typeof id === "string");
  if (!Array.isArray(value) || !value.every(isEntry)) throw new ConfigError("config: dataFiles must be a list of {file, ids}");
  return value.map((entry) => Object.freeze({ file: entry.file, ids: Object.freeze([...entry.ids]) }));
}

// @purity pure
function normalizeConfig(raw, configDir) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new ConfigError("config: the top level must be an object");
  if (raw.levels === null || typeof raw.levels !== "object") throw new ConfigError("config: levels must be an object");
  const levels = {};
  for (const key of LEVEL_KEYS) levels[key] = Object.freeze([...stringList(raw.levels[key] === undefined ? [] : raw.levels[key], `levels.${key}`)]);
  const prefixes = LEVEL_KEYS.flatMap((key) => levels[key]);
  if (prefixes.length === 0) throw new ConfigError("config: levels name no prefix");
  if (prefixes.some((prefix) => !/^[A-Z]+$/.test(prefix))) throw new ConfigError("config: a prefix must be capital letters");
  let limitationsHeading;
  try {
    limitationsHeading = new RegExp(typeof raw.limitationsHeading === "string" ? raw.limitationsHeading : "^1\\.10\\b");
  } catch (error) {
    throw new ConfigError(`config: limitationsHeading is not a valid regular expression: ${error.message}`);
  }
  return Object.freeze({
    root: path.resolve(configDir, typeof raw.root === "string" ? raw.root : "."),
    spec: stringList(raw.spec, "spec"),
    implementation: stringList(raw.implementation === undefined ? [] : raw.implementation, "implementation"),
    tests: stringList(raw.tests === undefined ? [] : raw.tests, "tests"),
    exclude: stringList(raw.exclude === undefined ? ["**/node_modules/**"] : raw.exclude, "exclude"),
    dataFiles: Object.freeze(dataFileList(raw.dataFiles)),
    limitationsHeading,
    levels: Object.freeze(levels),
    idPattern: idPatternOf(prefixes),
  });
}

module.exports = { ConfigError, normalizeConfig };
