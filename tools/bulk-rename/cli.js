#!/usr/bin/env node
"use strict";

// Summary: The command line of bulk-rename: lists every place of a set of renames in the tracked files, and changes the places with --write.
// Why: Exit 0 means listed or written, exit 1 means refused, and exit 2 means a tool error.

const fs = require("node:fs");
const path = require("node:path");
const { formatJson, formatText } = require("./lib/format");
const { applyChanges, countRemaining, makePlan } = require("./lib/plan");
const { InputError, readGlossaryRenames, readRenameList } = require("./lib/renames");
const repoOnDisk = require("./lib/repo");

const USAGE = `usage: node cli.js [--renames <file>] [--glossary <file> --scope <glob> ...] [options]
  --renames <file>   a JSON list of { from, to, scope: { files, exclude, form }, isWord }
  --glossary <file>  a glossary JSON; each renames[].from goes to the key of its row
  --scope <glob>     files for the glossary renames (repeat for more globs)
  --exclude <glob>   files left out of --scope (repeat for more globs)
  --form <form>      identifier (default), id or jsonKey for the glossary renames
  --renamed-in <v>    only the glossary renames whose version is v
  --root <folder>    the top folder of the git repository (default: the current folder)
  --write            change the files (default: a dry run)
  --allow-dirty      change files with uncommitted changes too
  --brief            print counts without the places
  --json             print the report as JSON
`;
const VALUE_OPTIONS = Object.freeze({ "--renames": "renames", "--glossary": "glossary", "--form": "form", "--renamed-in": "version", "--root": "root" });
const LIST_OPTIONS = Object.freeze({ "--scope": "files", "--exclude": "exclude" });
const SWITCHES = Object.freeze({ "--write": "isWrite", "--allow-dirty": "isDirtyAllowed", "--brief": "isBrief", "--json": "isJson", "--help": "isHelp" });

class UsageError extends Error {}

// @purity pure
function parseArgs(argv) {
  const options = { renames: null, glossary: null, form: "identifier", version: null, root: ".", files: [], exclude: [], isWrite: false, isDirtyAllowed: false, isBrief: false, isJson: false, isHelp: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (Object.hasOwn(SWITCHES, arg)) {
      options[SWITCHES[arg]] = true;
      continue;
    }
    if (!Object.hasOwn(VALUE_OPTIONS, arg) && !Object.hasOwn(LIST_OPTIONS, arg)) throw new UsageError(`unknown argument ${arg}`);
    index += 1;
    if (index >= argv.length) throw new UsageError(`${arg} needs a value`);
    if (Object.hasOwn(LIST_OPTIONS, arg)) options[LIST_OPTIONS[arg]].push(argv[index]);
    else options[VALUE_OPTIONS[arg]] = argv[index];
  }
  if (options.isHelp) return options;
  if (options.renames === null && options.glossary === null) throw new UsageError("name --renames or --glossary");
  if (options.glossary !== null && options.files.length === 0) throw new UsageError("--glossary needs --scope");
  if (options.glossary === null && (options.files.length > 0 || options.exclude.length > 0)) throw new UsageError("--scope and --exclude go with --glossary; a rename list holds its own scope");
  return options;
}

// Section: file system and process

// @purity semi-pure-mutable
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\ufeff/, ""));
  } catch (error) {
    throw new InputError(`cannot read the JSON ${file}: ${error.message}`);
  }
}

// @purity semi-pure-mutable
function loadRenames(options, cwd) {
  const list = options.renames === null ? [] : readRenameList(readJson(path.resolve(cwd, options.renames)));
  const glossary = options.glossary === null ? [] : readGlossaryRenames(readJson(path.resolve(cwd, options.glossary)), options);
  return [...list, ...glossary];
}

// @purity semi-pure-mutable
function listOwnInputs(options, cwd, root) {
  // Why: The inputs hold the old names on purpose, as the history of the renames.
  return [options.renames, options.glossary].filter((file) => file !== null)
    .map((file) => path.relative(fs.realpathSync(root), fs.realpathSync(path.resolve(cwd, file))).split(path.sep).join("/"));
}

// @purity semi-pure-mutable
function findDirty(plan, repo, root) {
  const dirty = new Set(repo.listDirty(root));
  return [...new Set(plan.changes.map((change) => change.file))].filter((file) => dirty.has(file));
}

// @purity non-pure
function writeChanges(plan, files, repo, root) {
  const writes = [];
  for (const file of files) {
    const changes = plan.changes.filter((change) => change.file === file.path);
    if (changes.length > 0) writes.push({ file, ...applyChanges(file.text, changes) });
  }
  for (const { file } of writes) {
    const now = repo.readFile(root, file.path);
    if (now === null || now.text !== file.text) throw new InputError(`${file.path} changed during the run; nothing is written`);
  }
  for (const { file, text } of writes) repo.writeFile(root, file, text);
  return new Map(writes.map(({ file, written }) => [file.path, written]));
}

// @purity non-pure
function runRenames(options, cwd, repo) {
  const root = path.resolve(cwd, options.root);
  repo.checkTopFolder(root);
  const renames = loadRenames(options, cwd);
  const ownInputs = listOwnInputs(options, cwd, root);
  const tracked = repo.listTracked(root).filter((file) => !ownInputs.includes(file));
  const read = tracked.map((file) => repo.readFile(root, file));
  const files = read.filter((file) => file !== null);
  const plan = makePlan(files, renames);
  if (plan.unmatched.length > 0) throw new InputError(`the scope of ${plan.unmatched[0].from} matches no tracked text file: ${plan.unmatched[0].files.join(", ")}`);
  const unread = tracked.filter((file, index) => read[index] === null && plan.isCovered(file));
  const dirty = options.isDirtyAllowed ? [] : findDirty(plan, repo, root);
  const refusals = dirty.length > 0 ? [...plan.refusals, { kind: "dirty", files: dirty }] : plan.refusals;
  const isWritten = options.isWrite && refusals.length === 0;
  let remaining = null;
  if (isWritten) {
    const writtenIn = writeChanges(plan, files, repo, root);
    remaining = countRemaining(files.map((file) => repo.readFile(root, file.path)).filter((file) => file !== null), renames, writtenIn);
  }
  return { plan, refusals, remaining, unread, isWritten, renameCount: renames.length };
}

// @purity non-pure
function main(argv, cwd, stdout, stderr, repo = repoOnDisk) {
  try {
    const options = parseArgs(argv);
    if (options.isHelp) {
      stdout.write(USAGE);
      return 0;
    }
    const result = runRenames(options, cwd, repo);
    stdout.write(options.isJson ? formatJson(result) : formatText(result, options.isBrief));
    return result.refusals.length > 0 ? 1 : 0;
  } catch (error) {
    const isExpected = error instanceof UsageError || error instanceof InputError || error instanceof repoOnDisk.RepoError;
    stderr.write(`bulk-rename: ${isExpected ? error.message : `internal error: ${error.stack}`}\n`);
    if (error instanceof UsageError) stderr.write(USAGE);
    return 2;
  }
}

if (require.main === module) process.exitCode = main(process.argv.slice(2), process.cwd(), process.stdout, process.stderr);

module.exports = { main, parseArgs };
