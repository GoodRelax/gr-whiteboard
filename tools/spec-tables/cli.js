#!/usr/bin/env node
"use strict";

// Summary: The command line of spec-tables: checks a glossary or ID registry JSON and writes the Markdown table generated from the JSON.
// Exit codes: 0 table written, 1 the JSON breaks a rule of ANMS (the table is still written), 2 a tool error.
// Temporary: The summary has two sentences. Until: The design of spec-tables is in a specification.

const fs = require("node:fs");
const path = require("node:path");
const { checkGlossary, checkRegistry, glossaryTable, registryTable } = require("./lib/tables");

const KINDS = Object.freeze({
  glossary: Object.freeze({ list: "terms", check: checkGlossary, table: glossaryTable }),
  registry: Object.freeze({ list: "prefixes", check: checkRegistry, table: registryTable }),
});
const USAGE = `usage: node cli.js glossary|registry <json file> [--out <table file>]
  glossary   the glossary JSON (terms[]) to the table of 1.11
  registry   the ID registry JSON (prefixes[]) to the table of Appendix A.4
  --out      write the table to the file (default: standard output)
`;

class UsageError extends Error {}

// @purity pure
function parseArgs(argv) {
  const options = { kind: null, input: null, out: null };
  const rest = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--out") {
      if (index + 1 >= argv.length) throw new UsageError("--out needs a file");
      index += 1;
      options.out = argv[index];
    } else if (argv[index].startsWith("--")) throw new UsageError(`unknown option ${argv[index]}`);
    else rest.push(argv[index]);
  }
  if (rest.length !== 2 || KINDS[rest[0]] === undefined) throw new UsageError("name the kind (glossary or registry) and one JSON file");
  [options.kind, options.input] = rest;
  return options;
}

// Section: file system and process

// @purity non-pure
function main(argv, cwd, stdout, stderr) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    stderr.write(`spec-tables: ${error.message}\n${USAGE}`);
    return 2;
  }
  let json;
  try {
    json = JSON.parse(fs.readFileSync(path.resolve(cwd, options.input), "utf8"));
  } catch (error) {
    stderr.write(`spec-tables: cannot read the JSON ${options.input}: ${error.message}\n`);
    return 2;
  }
  const { list, check, table } = KINDS[options.kind];
  if (json === null || typeof json !== "object" || !Array.isArray(json[list])) {
    stderr.write(`spec-tables: the JSON ${options.input} has no list ${list}\n`);
    return 2;
  }
  const problems = check(json);
  const text = table(json);
  if (options.out === null) stdout.write(text);
  else fs.writeFileSync(path.resolve(cwd, options.out), text);
  for (const problem of problems) stderr.write(`spec-tables: ${problem}\n`);
  return problems.length > 0 ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2), process.cwd(), process.stdout, process.stderr);

module.exports = { main, parseArgs };
