"use strict";

// Summary: Tests spec-tables: the checks of the glossary and the ID registry against ANMS v0.36, the generated tables and the command line.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EMPTY_CELL, checkGlossary, checkRegistry, glossaryTable, registryTable } = require("../lib/tables");
const { main } = require("../cli");

const FIXTURES = path.join(__dirname, "..", "fixtures");
const glossary = require("../fixtures/glossary.json");
const registry = require("../fixtures/id-registry.json");

function runCli(args) {
  let stdout = "";
  let stderr = "";
  const code = main(args, FIXTURES, { write: (text) => { stdout += text; } }, { write: (text) => { stderr += text; } });
  return { code, stdout, stderr };
}

// Spec: ST-1 (tools/spec-tables/README.md)
test("given the fixture ID registry, when it is checked, then no problem is found", () => {
  assert.deepEqual(checkRegistry(registry), []);
});

// Spec: ST-3 (tools/spec-tables/README.md)
test("the registry table has the four columns of ANMS in the order of the JSON", () => {
  assert.equal(registryTable(registry), [
    "| prefix | standsFor | meaning | section |",
    "| ------ | --------- | ------- | ------- |",
    "| FR | Functional Requirement | A functional requirement | 3.1 |",
    "| OPI | Open Item | An undecided point | A.3 |",
    "",
  ].join("\n"));
});

// Spec: ST-1 (tools/spec-tables/README.md)
test("the registry check finds a missing key, an extra key, a repeated prefix and a lower-case prefix", () => {
  const bad = { prefixes: [
    { prefix: "FR", standsFor: "x", meaning: "y", section: "3.1", xOwner: "a" },
    { prefix: "FR", standsFor: "x", meaning: "y" },
    { prefix: "op", standsFor: "x", meaning: "y", section: "A.3" },
  ] };
  assert.deepEqual(checkRegistry(bad), [
    "prefixes[0] (FR) has the key xOwner, which ANMS does not define",
    "prefixes[1] (FR) has no section",
    "prefixes[1] (FR) repeats the prefix",
    "prefixes[2] (op) prefix is not capital letters",
  ]);
});

// Spec: ST-2 (tools/spec-tables/README.md)
test("given the fixture glossary, when it is checked, then no problem is found", () => {
  assert.deepEqual(checkGlossary(glossary), []);
});

// Spec: ST-4 (tools/spec-tables/README.md)
test("the glossary table shows the optional columns only when a row holds a value, and escapes the pipe", () => {
  const lines = glossaryTable(glossary).trimEnd().split("\n");
  assert.equal(lines[0], "| Wording ID | Key | Term | Definition | Rephrasings to Avoid | Rename History | Ruling Record | Provisional Mark |");
  assert.equal(lines[2], `| W-1 | board | Board | One named set of Elements \\| with a Token. | canvas, sheet | room (20261213T231500Z) | R-275 | ${EMPTY_CELL} |`);
  assert.equal(lines[3], `| ${EMPTY_CELL} | boardId | \`boardId\`, \`board_id\` | The name of a Board in a URL. | ${EMPTY_CELL} | ${EMPTY_CELL} | ${EMPTY_CELL} | OPI-2 |`);
  const plain = glossaryTable({ terms: [{ key: "page", label: { en: "Page" }, definition: { en: "A browser tab." }, checkedBasis: "R-1" }] });
  assert.match(plain, /^\| Key \| Term \| Definition \| Rephrasings to Avoid \| Rename History \| Ruling Record \|\n/);
});

// Spec: ST-2 (tools/spec-tables/README.md)
test("given glossary terms that break the keys of ANMS, when the glossary is checked, then each problem is named with its term", () => {
  const bad = { terms: [
    { key: "Board", label: { ja: "b" }, definition: { en: "It holds this." }, checkedBasis: "R-1", provisional: "OPI-1", owner: "a" },
    { key: "Board", label: { en: "B" }, definition: { en: "A set." } },
    { key: "page", label: { en: "P" }, definition: { en: "A tab." }, provisional: "OPI-1", renames: [{ from: "tab", version: "1", reason: {}, basis: "R-2", note: "n" }] },
  ] };
  assert.deepEqual(checkGlossary(bad), [
    "terms[0] (Board) key is not camelCase",
    "terms[0] (Board) has no label.en",
    "terms[0] (Board) needs exactly one of checkedBasis and provisional",
    "terms[0] (Board) has the key owner; a project key starts with x",
    "terms[0] (Board) definition.en holds a pronoun or etc.",
    "terms[1] (Board) key is not camelCase",
    "terms[1] (Board) repeats the key",
    "terms[1] (Board) needs exactly one of checkedBasis and provisional",
    "terms[2] (page) renames[0] has no reason.en",
    "terms[2] (page) renames[0] has the key note, which ANMS does not define",
  ]);
});

// Summary: writeBadRegistry shall write an ID registry with one prefix and no other key into a temporary folder, and return its path and the path of a table file.
function writeBadRegistry(t) {
  const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "spec-tables-"));
  t.after(() => fs.rmSync(tempFolder, { recursive: true, force: true }));
  const badRegistry = path.join(tempFolder, "bad.json");
  fs.writeFileSync(badRegistry, JSON.stringify({ prefixes: [{ prefix: "FR" }] }));
  return { badRegistry, tableFile: path.join(tempFolder, "table.md") };
}

// Spec: ST-5 (tools/spec-tables/README.md)
test("given a valid ID registry, when the command line runs, then it writes the table to standard output and exits with 0", () => {
  const written = runCli(["registry", "id-registry.json"]);
  assert.equal(written.code, 0);
  assert.equal(written.stdout, registryTable(registry));
});

// Spec: ST-5 (tools/spec-tables/README.md)
test("given an ID registry that breaks a check, when the command line runs with --out, then it writes the table, names the problem on standard error and exits with 1", (t) => {
  const { badRegistry, tableFile } = writeBadRegistry(t);
  const failed = runCli(["registry", badRegistry, "--out", tableFile]);
  assert.equal(failed.code, 1);
  assert.match(failed.stderr, /prefixes\[0\] \(FR\) has no standsFor/);
  assert.match(fs.readFileSync(tableFile, "utf8"), /^\| prefix \|/);
});

// Spec: ST-5 (tools/spec-tables/README.md)
test("given a missing list, a missing file name, an unknown table or an unknown option, when the command line runs, then it exits with 2", (t) => {
  const { badRegistry } = writeBadRegistry(t);
  assert.equal(runCli(["glossary", badRegistry]).code, 2);
  assert.equal(runCli(["glossary"]).code, 2);
  assert.equal(runCli(["tables", "glossary.json"]).code, 2);
  assert.equal(runCli(["glossary", "glossary.json", "--nope"]).code, 2);
});
