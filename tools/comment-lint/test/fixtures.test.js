"use strict";

// Summary: Runs every fixture file through its adapter and the judge and compares with fixtures/expected.json.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { normalizeConfig } = require("../lib/config");
const { ParseError, parseSource } = require("../lib/acorn-adapter");
const { readHtmlComments } = require("../lib/markdown-adapter");
const { judgeFile } = require("../lib/judge");
const { readSpecSource } = require("../lib/spec-source");
const { matchesAny } = require("../lib/glob");
const { STANDARD, ITEM_KEYS } = require("../lib/standard");

const FIXTURES = path.join(__dirname, "..", "fixtures");
const expected = JSON.parse(fs.readFileSync(path.join(FIXTURES, "expected.json"), "utf8"));
const config = normalizeConfig(JSON.parse(fs.readFileSync(path.join(FIXTURES, expected.config), "utf8")), FIXTURES);
const readFixture = (file) => fs.readFileSync(path.join(FIXTURES, file), "utf8");
const specSource = readSpecSource(config.specFiles.map(readFixture), config.openItemMentionFiles.map(readFixture), config.specIdPattern);

function lintFixture(relative) {
  const text = readFixture(relative);
  const input = path.extname(relative) === ".md" ? readHtmlComments(text) : parseSource(text, path.extname(relative));
  return judgeFile(input, {
    kinds: config.kinds,
    allowShebang: config.allowShebang,
    licenseHeaderPattern: config.licenseHeaderPattern,
    specSource,
    specIdPattern: config.specIdPattern,
    isPurityExemptFile: matchesAny(relative, config.purityExclude),
    exemptSingleExpressionLambdas: config.exemptSingleExpressionLambdas,
  }).map((violation) => ({ line: violation.line, column: violation.column, item: violation.item }));
}

// Spec: CL-13 (tools/comment-lint/README.md)
test("expected.json names the standard this lint follows", () => {
  assert.deepEqual(expected.standard, { ...STANDARD });
});

// Spec: CL-13 (tools/comment-lint/README.md)
test("expected.json lists every fixture file", () => {
  const onDisk = fs.readdirSync(FIXTURES, { recursive: true })
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => /\.[cm]?js$/.test(file) || matchesAny(file, config.promptFiles))
    .sort();
  assert.deepEqual(onDisk, [...Object.keys(expected.files), ...expected.errors].sort());
});

// Spec: CL-1, CL-2, CL-3, CL-4, CL-5, CL-6, CL-7, CL-8 (tools/comment-lint/README.md)
for (const [relative, violations] of Object.entries(expected.files)) {
  test(`given the fixture ${relative}, when it is judged, then the violations are those of expected.json`, () => {
    assert.deepEqual(lintFixture(relative), violations);
  });
}

// Spec: CL-9 (tools/comment-lint/README.md)
for (const relative of expected.errors) {
  test(`given the fixture ${relative}, when it is parsed, then the parse fails with ParseError`, () => {
    assert.throws(() => lintFixture(relative), ParseError);
  });
}

// Spec: CL-13 (tools/comment-lint/README.md)
test("should hold a failing fixture for each item", () => {
  for (const item of ITEM_KEYS) {
    const failing = Object.entries(expected.files).filter(([, list]) => list.some((entry) => entry.item === item));
    assert.ok(failing.length > 0, `no failing fixture for ${item}`);
  }
});

// Spec: CL-13 (tools/comment-lint/README.md)
test("should hold a passing and a failing fixture in each folder", () => {
  for (const folder of ["r3-kind", "r3-english", "r3-spec", "r3-summary", "r3-temporary", "r3-open-item", "r7-purity", "prompt"]) {
    const names = Object.keys(expected.files).filter((file) => file.startsWith(`${folder}/`));
    assert.ok(names.some((file) => /\/pass-/.test(file) && expected.files[file].length === 0), `no passing fixture in ${folder}`);
    assert.ok(names.some((file) => /\/fail-/.test(file) && expected.files[file].length > 0), `no failing fixture in ${folder}`);
  }
});
