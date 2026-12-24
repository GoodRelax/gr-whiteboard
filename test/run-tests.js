#!/usr/bin/env node
"use strict";

// Summary: This script runs the tests of this repository with `node --test` and exits with its exit code.
// Why: It names each file, because `node --test` alone also takes the copies of this repository in other folders, such as work trees,
// and Node 20 takes no file pattern.
// Why: `node test/run-tests.js unit integration` runs only the folders whose path has one of these words.

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const TEST_FILE = /\.test\.js$/;

// Summary: testFolders shall return the folders with tests, as paths below the root.
// @purity semi-pure-mutable
function testFolders() {
  const toolFolders = fs.readdirSync(path.join(ROOT, "tools"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join("tools", entry.name, "test"))
    .filter((folder) => fs.existsSync(path.join(ROOT, folder)));
  return [path.join("test", "unit"), path.join("test", "integration"), ...toolFolders];
}

// Summary: testFiles shall return the test files of the folders that a word of `words` names, or of all folders without a word.
// @purity semi-pure-mutable
function testFiles(words) {
  return testFolders()
    .filter((folder) => words.length === 0 || words.some((word) => folder.split(path.sep).includes(word)))
    .flatMap((folder) => fs.readdirSync(path.join(ROOT, folder)).filter((name) => TEST_FILE.test(name)).sort().map((name) => path.join(folder, name)));
}

const files = testFiles(process.argv.slice(2));
if (files.length === 0) {
  process.stderr.write("no test file found\n");
  process.exit(1);
}
// Why: R6 Test records: the JUnit report is the test record of the run; the spec reporter shows the run as before. `.run/` stays out of git.
const RECORD_FOLDER = path.join(ROOT, ".run", "test-records");
fs.mkdirSync(RECORD_FOLDER, { recursive: true });
const reporters = [
  "--test-reporter=spec", "--test-reporter-destination=stdout",
  "--test-reporter=junit", `--test-reporter-destination=${path.join(RECORD_FOLDER, "node-test.xml")}`,
];
const { status, error } = spawnSync(process.execPath, ["--test", ...reporters, ...files], { cwd: ROOT, stdio: "inherit" });
if (error) process.stderr.write(`${error.message}\n`);
process.exit(status === null ? 1 : status);
