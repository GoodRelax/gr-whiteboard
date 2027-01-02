#!/usr/bin/env node
"use strict";

// Summary: The command line of trace-count: reads the spec, code, tests and prompt files, counts the gaps of R1 Traceability and prints them.
// Exit codes: 0 counted (with --fail-on-gaps: and no gap), 1 a gap with --fail-on-gaps, 2 a tool error.
// Temporary: The summary has two sentences. Until: The design of trace-count is in a specification.

const fs = require("node:fs");
const path = require("node:path");
const { ConfigError, normalizeConfig } = require("./lib/config");
const { readSpecFile } = require("./lib/spec-reader");
const { readCodeSpecs, readPromptSpecs } = require("./lib/code-reader");
const { countGaps } = require("./lib/count");
const { formatText, formatJson, gapTotal } = require("./lib/format");
const { globToRegExp, matchesAny } = require("../comment-lint/lib/glob");

const DEFAULT_CONFIG = path.join(__dirname, "trace-count.config.json");
const USAGE = `usage: node cli.js [--json] [--list] [--fail-on-gaps] [--config <file>]
  --json          print the counts and the gap entries as JSON
  --list          print the ID, file and line of each gap under its count
  --fail-on-gaps  exit 1 when any of the four gap counts is above 0
  --config <file> config file (default: trace-count.config.json next to cli.js)
Counts the four gaps of R1 Traceability (NDD review standard 20261213T150146Z, ANMS v0.36).
`;

class UsageError extends Error {}

// @purity pure
function parseArgs(argv) {
  const options = { json: false, list: false, failOnGaps: false, help: false, config: DEFAULT_CONFIG };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") options.json = true;
    else if (arg === "--list") options.list = true;
    else if (arg === "--fail-on-gaps") options.failOnGaps = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--config") {
      if (index + 1 >= argv.length) throw new UsageError("--config needs a file");
      index += 1;
      options.config = argv[index];
    } else throw new UsageError(`unknown argument ${arg}`);
  }
  return options;
}

// @purity pure
function slashPath(from, to) {
  return path.relative(from, to).split(path.sep).join("/");
}

// Section: file system and process

// @purity semi-pure-mutable
function walkFiles(dir, found) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, found);
    else if (entry.isFile()) found.push(full);
  }
  return found;
}

// @purity semi-pure-mutable
function expandGlobs(root, patterns, exclude, name, isRequired) {
  const files = new Set();
  for (const pattern of patterns) {
    const parts = pattern.split("/");
    const firstWildcard = parts.findIndex((part) => /[*?]/.test(part));
    if (firstWildcard < 0) {
      files.add(path.resolve(root, pattern));
      continue;
    }
    // Why: Only the folders before the first wildcard can hold a match, so the walk starts there.
    const base = path.resolve(root, ...parts.slice(0, firstWildcard));
    const matcher = globToRegExp(pattern);
    const matched = fs.existsSync(base)
      ? walkFiles(base, []).filter((file) => matcher.test(slashPath(root, file)) && !matchesAny(slashPath(root, file), exclude))
      : [];
    if (matched.length === 0 && isRequired) throw new ConfigError(`${name}: ${pattern} matches no file`);
    for (const file of matched) files.add(file);
  }
  return [...files].sort();
}

// @purity semi-pure-mutable
function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new ConfigError(`cannot read ${file}: ${error.message}`);
  }
}

// @purity semi-pure-mutable
function loadConfig(file) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    throw new ConfigError(`cannot read the config ${file}: ${error.message}`);
  }
  return normalizeConfig(raw, path.dirname(path.resolve(file)));
}

// Summary: specsOfFile shall return the Spec units of one implementation or test file by its kind of text.
// Why: A Markdown file holds `<!-- Spec: -->`; an HTML file holds that and `/* Spec: */` in its style and `// Spec:` in its script;
// every other file (code, CSS) holds comment lines (README rules TC-5, TC-6).
// @purity pure
function specsOfFile(file, text, idPattern) {
  const extension = path.extname(file);
  if (extension === ".md") return readPromptSpecs(text, idPattern);
  if (extension === ".html") return [...readPromptSpecs(text, idPattern), ...readCodeSpecs(text, idPattern)];
  return readCodeSpecs(text, idPattern);
}

// Summary: dataFileRefs shall return one implementation reference per entry of `dataFiles`, and throw ConfigError for a missing file
// or an ID that the prefixes of the levels do not form.
// @purity semi-pure-mutable
function dataFileRefs(config) {
  return config.dataFiles.map(({ file, ids }) => {
    // @purity semi-pure-mutable
    if (!fs.existsSync(path.join(config.root, file))) throw new ConfigError(`config: the data file ${file} does not exist`);
    const found = ids.filter((id) => new RegExp(`^(?:${config.idPattern.source})$`).test(id));
    if (found.length !== ids.length) throw new ConfigError(`config: the data file ${file} names an ID that no level forms`);
    return { kind: "implementation", file, line: 1, ids: [...ids] };
  });
}

// @purity semi-pure-mutable
function collectAndCount(config) {
  const options = { idPattern: config.idPattern, limitationsHeading: config.limitationsHeading };
  const specFiles = expandGlobs(config.root, config.spec, config.exclude, "spec", true);
  const specs = specFiles.map((file) => readSpecFile(readText(file), slashPath(config.root, file), options));
  const codeRefs = [];
  const groups = [["implementation", config.implementation], ["test-code", config.tests]];
  let codeFiles = 0;
  for (const [kind, patterns] of groups) {
    for (const file of expandGlobs(config.root, patterns, config.exclude, kind, false)) {
      codeFiles += 1;
      const text = readText(file);
      for (const spec of specsOfFile(file, text, config.idPattern)) codeRefs.push({ kind, file: slashPath(config.root, file), line: spec.line, ids: spec.ids });
    }
  }
  codeRefs.push(...dataFileRefs(config));
  return { ...countGaps(specs, codeRefs, config.levels), specFiles: specFiles.length, codeFiles };
}

// @purity non-pure
function main(argv, cwd, stdout, stderr) {
  try {
    const options = parseArgs(argv);
    if (options.help) {
      stdout.write(USAGE);
      return 0;
    }
    const result = collectAndCount(loadConfig(path.resolve(cwd, options.config)));
    stdout.write(options.json ? formatJson(result) : formatText(result, options.list));
    return options.failOnGaps && gapTotal(result) > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof UsageError || error instanceof ConfigError) {
      stderr.write(`trace-count: ${error.message}\n`);
      if (error instanceof UsageError) stderr.write(USAGE);
      return 2;
    }
    stderr.write(`trace-count: internal error: ${error.stack}\n`);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2), process.cwd(), process.stdout, process.stderr);

module.exports = { main, parseArgs };
