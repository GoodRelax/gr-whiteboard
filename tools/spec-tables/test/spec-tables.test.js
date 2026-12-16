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

function run(args) {
  let stdout = "";
  let stderr = "";
  const code = main(args, FIXTURES, { write: (text) => { stdout += text; } }, { write: (text) => { stderr += text; } });
  return { code, stdout, stderr };
}

test("the registry table has the four columns of ANMS in the order of the JSON", () => {
  assert.deepEqual(checkRegistry(registry), []);
  assert.equal(registryTable(registry), [
    "| prefix | standsFor | meaning | section |",
    "| ------ | --------- | ------- | ------- |",
    "| FR | Functional Requirement | A functional requirement | 3.1 |",
    "| OPI | Open Item | An undecided point | A.3 |",
    "",
  ].join("\n"));
});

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

test("the glossary table shows the optional columns only when a row holds a value, and escapes the pipe", () => {
  assert.deepEqual(checkGlossary(glossary), []);
  const lines = glossaryTable(glossary).trimEnd().split("\n");
  assert.equal(lines[0], "| Wording ID | Key | Term | Definition | Rephrasings to Avoid | Rename History | Ruling Record | Provisional Mark |");
  assert.equal(lines[2], `| W-1 | board | Board | One named set of Elements \\| with a Token. | canvas, sheet | room (20261213T231500Z) | R-275 | ${EMPTY_CELL} |`);
  assert.equal(lines[3], `| ${EMPTY_CELL} | boardId | \`boardId\`, \`board_id\` | The name of a Board in a URL. | ${EMPTY_CELL} | ${EMPTY_CELL} | ${EMPTY_CELL} | OPI-2 |`);
  const plain = glossaryTable({ terms: [{ key: "page", label: { en: "Page" }, definition: { en: "A browser tab." }, checkedBasis: "R-1" }] });
  assert.match(plain, /^\| Key \| Term \| Definition \| Rephrasings to Avoid \| Rename History \| Ruling Record \|\n/);
});

test("the glossary check follows the keys of ANMS", () => {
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

test("the command line writes the table, reports problems with exit 1, and exits 2 on a bad call", () => {
  const written = run(["registry", "id-registry.json"]);
  assert.equal(written.code, 0);
  assert.equal(written.stdout, registryTable(registry));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spec-tables-"));
  try {
    const bad = path.join(dir, "bad.json");
    fs.writeFileSync(bad, JSON.stringify({ prefixes: [{ prefix: "FR" }] }));
    const out = path.join(dir, "table.md");
    const failed = run(["registry", bad, "--out", out]);
    assert.equal(failed.code, 1);
    assert.match(failed.stderr, /prefixes\[0\] \(FR\) has no standsFor/);
    assert.match(fs.readFileSync(out, "utf8"), /^\| prefix \|/);
    assert.equal(run(["glossary", bad]).code, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal(run(["glossary"]).code, 2);
  assert.equal(run(["tables", "glossary.json"]).code, 2);
  assert.equal(run(["glossary", "glossary.json", "--nope"]).code, 2);
});
