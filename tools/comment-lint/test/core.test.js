"use strict";

// Summary: Tests the parser-free core with hand-made comment records, as a port to another parser would feed it.

const test = require("node:test");
const assert = require("node:assert/strict");
const { BUILT_IN_KINDS, groupRuns, splitUnits } = require("../lib/units");
const { judgeFile } = require("../lib/judge");
const { countSentences } = require("../lib/rules/summary");
const { extractSpecIds } = require("../lib/rules/spec");
const { globToRegExp, matchesAny } = require("../lib/glob");
const { ConfigError, normalizeConfig } = require("../lib/config");
const { baselineDocument, compareToBaseline, violationsOver } = require("../lib/baseline");
const { readOpenItemList, readSpecSource, readUseCaseMarks } = require("../lib/spec-source");
const { readHtmlComments } = require("../lib/markdown-adapter");

const ID_PATTERN = /\bFR-\d{3}\b/;

function lineComment(line, text, extra = {}) {
  return { line, column: 1, endLine: line, style: "line", text: ` ${text}`, isTrailing: false, ...extra };
}

function judgeOptions(extra = {}) {
  return {
    kinds: BUILT_IN_KINDS,
    allowShebang: true,
    licenseHeaderPattern: null,
    specSource: { ids: new Set(["FR-001"]), openItems: new Map(), openItemMentions: new Set() },
    specIdPattern: ID_PATTERN,
    isPurityExemptFile: false,
    exemptSingleExpressionLambdas: true,
    ...extra,
  };
}

// Spec: CL-1, CL-12 (tools/comment-lint/README.md)
test("given own-line comments, a gap and a trailing comment, when the comments are grouped, then adjacent own-line comments form one run and the others start new runs", () => {
  const runs = groupRuns([
    lineComment(1, "Why: a"),
    lineComment(2, "b"),
    lineComment(4, "Why: c"),
    lineComment(5, "Why: d", { isTrailing: true, column: 10 }),
  ]);
  assert.deepEqual(runs.map((commentRun) => commentRun.comments.map((comment) => comment.line)), [[1, 2], [4], [5]]);
});

// Spec: CL-1 (tools/comment-lint/README.md)
test("a line without a kind continues the unit before it, except after @purity", () => {
  const [commentRun] = groupRuns([lineComment(1, "Why: a"), lineComment(2, "b"), lineComment(3, "@purity pure"), lineComment(4, "c")]);
  const { units, strays } = splitUnits(commentRun, BUILT_IN_KINDS);
  assert.deepEqual(units.map((unit) => [unit.kind, unit.text]), [["Why", "Why: a b"], ["@purity", "@purity pure"]]);
  assert.deepEqual(strays.map((stray) => stray.line), [4]);
});

// Spec: CL-1 (tools/comment-lint/README.md)
test("given a JSDoc comment, when it is judged, then the tag lines pass and the description without a kind is a kind violation", () => {
  const comment = { line: 1, column: 1, endLine: 4, style: "jsdoc", text: "*\n * Reads.\n * @param x the input\n ", isTrailing: false };
  const violations = judgeFile({ comments: [comment], functions: [] }, judgeOptions());
  assert.deepEqual(violations.map((violation) => [violation.line, violation.column, violation.item]), [[2, 4, "kind"]]);
});

// Spec: CL-6 (tools/comment-lint/README.md)
test("sentences are counted without dots in code, quotes, numbers and abbreviations", () => {
  assert.equal(countSentences("Summary: One."), 1);
  assert.equal(countSentences("Summary: No final dot"), 1);
  assert.equal(countSentences("Summary: Read config.json, e.g. `a.b`, and 1.5 \"x. y\" values. Then stop!"), 2);
  assert.equal(countSentences("Summary: One. Two? Three! Four."), 4);
});

// Spec: CL-3 (tools/comment-lint/README.md)
test("spec IDs are found with the configured pattern", () => {
  assert.deepEqual([...extractSpecIds("FR-001, FR-002 and XFR-003", ID_PATTERN)], ["FR-001", "FR-002"]);
});

// Spec: CL-12, CL-3, CL-4, CL-7 (tools/comment-lint/README.md)
test("the judge works on records with no parser involved", () => {
  const comments = [
    lineComment(1, "Spec: FR-002"),
    lineComment(3, "Temporary: no condition"),
    lineComment(5, "@purity semi-pure"),
  ];
  const functions = [
    { line: 6, column: 1, name: "f", isSingleExpression: false, commentIndexes: [2] },
    { line: 9, column: 1, name: null, isSingleExpression: false, commentIndexes: [] },
    { line: 12, column: 5, name: null, isSingleExpression: true, commentIndexes: [] },
  ];
  const found = judgeFile({ comments, functions }, judgeOptions()).map((violation) => [violation.line, violation.item]);
  assert.deepEqual(found, [
    [1, "spec-id"],
    [3, "temporary"],
    [5, "purity"],
    [9, "purity"],
  ]);
});

// Spec: CL-7 (tools/comment-lint/README.md)
test("a purity-exempt file still reports legacy values but no missing tags", () => {
  const comments = [lineComment(1, "@purity semi-pure-b")];
  const functions = [{ line: 5, column: 1, name: "g", isSingleExpression: false, commentIndexes: [] }];
  const found = judgeFile({ comments, functions }, judgeOptions({ isPurityExemptFile: true }));
  assert.deepEqual(found.map((violation) => violation.line), [1]);
});

// Spec: CL-7 (tools/comment-lint/README.md)
test("a single-expression lambda needs a tag when the exemption is off", () => {
  const functions = [{ line: 2, column: 3, name: null, isSingleExpression: true, commentIndexes: [] }];
  const found = judgeFile({ comments: [], functions }, judgeOptions({ exemptSingleExpressionLambdas: false }));
  assert.equal(found.length, 1);
});

// Spec: CL-1 (tools/comment-lint/README.md)
test("hashbang and license header comments are skipped when configured", () => {
  const comments = [
    { line: 1, column: 1, endLine: 1, style: "hashbang", text: "/usr/bin/env node", isTrailing: false },
    lineComment(2, "Copyright 2026 Someone \u00e9"),
    lineComment(3, "All rights reserved."),
  ];
  assert.deepEqual(judgeFile({ comments, functions: [] }, judgeOptions({ licenseHeaderPattern: /Copyright/ })), []);
  assert.equal(judgeFile({ comments, functions: [] }, judgeOptions({ allowShebang: false })).length, 3);
});

// Spec: CL-11 (tools/comment-lint/README.md)
test("globs match ** across folders and * within one", () => {
  assert.ok(globToRegExp("test/**").test("test/unit/a.test.js"));
  assert.ok(matchesAny("skills/x/node_modules/y.js", ["**/node_modules/**"]));
  assert.ok(matchesAny("a.test.js", ["**/*.test.js"]));
  assert.ok(!matchesAny("skills/a.js", ["*.js"]));
});

// Spec: CL-11 (tools/comment-lint/README.md)
test("given a config with a wrong type or a bad pattern, when the config is read, then normalizeConfig throws ConfigError", () => {
  assert.throws(() => normalizeConfig([], "."), ConfigError);
  assert.throws(() => normalizeConfig({ spec: {} }, "."), ConfigError);
  assert.throws(() => normalizeConfig({ spec: { idPattern: "(" } }, "."), ConfigError);
  assert.throws(() => normalizeConfig({ spec: { idPattern: "x" }, extraKinds: [{ name: "a" }] }, "."), ConfigError);
  assert.throws(() => normalizeConfig({ spec: { idPattern: "x" }, paths: "skills" }, "."), ConfigError);
  assert.throws(() => normalizeConfig({ spec: { idPattern: "x" }, promptFiles: "skills/**/*.md" }, "."), ConfigError);
  assert.throws(() => normalizeConfig({ spec: { idPattern: "x", openItemMentionFiles: [1] } }, "."), ConfigError);
});

// Spec: CL-10 (tools/comment-lint/README.md)
test("the baseline fails only counts that rose, per file and rule", () => {
  const before = [
    { file: "a.js", item: "purity" },
    { file: "a.js", item: "purity" },
    { file: "b.js", item: "kind" },
  ];
  const baseline = baselineDocument(before);
  assert.deepEqual(baseline.files, { "a.js": { "purity": 2 }, "b.js": { "kind": 1 } });
  assert.deepEqual(compareToBaseline(before, baseline), { over: [], under: [] });
  const after = [{ file: "a.js", item: "purity" }, { file: "b.js", item: "kind" }, { file: "b.js", item: "kind" }];
  const { over, under } = compareToBaseline(after, baseline);
  assert.deepEqual(over, [{ file: "b.js", item: "kind", count: 2, allowed: 1 }]);
  assert.deepEqual(under, [{ file: "a.js", item: "purity", count: 1, allowed: 2 }]);
  assert.equal(violationsOver(after, over).length, 2);
});

// Spec: CL-5 (tools/comment-lint/README.md)
test("the open item list reads the rows of the table under the A.3 header, and a dash in the sixth column marks a stopped item", () => {
  const text = [
    "| ID | Undecided point | Places searched | Decider | Provisional handling (first candidate and reasons) | Tests to fix on reversal |",
    "| -- | -- | -- | -- | -- | -- |",
    "| OPI-1 | a | b | Owner | c | The tests of a. |",
    "| OPI-3 | a | b | Owner | c | \u2014 |",
    "",
    "| ID | Fact |",
    "| OPI-9 | not a list row |",
    "```",
    "| ID | Undecided point |",
    "| OPI-8 | in a code block |",
    "```",
  ].join("\n");
  const items = readOpenItemList(text);
  assert.deepEqual([...items.values()].map((item) => [item.id, item.isStopped]), [["OPI-1", false], ["OPI-3", true]]);
});

// Spec: CL-3 (tools/comment-lint/README.md)
test("a use case heading gives the OK mark and each rejection line under the heading an RJ mark", () => {
  const text = "#### UC-2 Do (Do)\n\n**rejection**\n\n- RJ1 (step 1) If not, stop.\n- RJ2 (step 2) If late, stop.\n\n#### UCF-1 Flow\n\n- RJ3 not a mark\n";
  assert.deepEqual([...readUseCaseMarks(text)], ["UC-2.OK", "UC-2.RJ1", "UC-2.RJ2"]);
  const source = readSpecSource([text], ["OPI-4 was closed"], /(?<![\w-])UC-\d+(?![\w.-])/);
  assert.ok(source.ids.has("UC-2.RJ2"));
  assert.ok(source.openItemMentions.has("OPI-4"));
});

// Spec: CL-5 (tools/comment-lint/README.md)
test("an open-item mark holds one listed ID, of the kind that matches the item", () => {
  const specSource = {
    ids: new Set(),
    openItems: new Map([["OPI-1", { id: "OPI-1", isStopped: false }], ["OPI-2", { id: "OPI-2", isStopped: true }]]),
    openItemMentions: new Set(["OPI-1", "OPI-2", "OPI-3"]),
  };
  const judge = (text) => judgeFile({ comments: [lineComment(1, text)], functions: [] }, judgeOptions({ specSource })).map((violation) => violation.item);
  assert.deepEqual(judge("Provisional: OPI-1"), []);
  assert.deepEqual(judge("Unimplemented: OPI-2."), []);
  assert.deepEqual(judge("Provisional: OPI-2"), ["open-item"]);
  assert.deepEqual(judge("Unimplemented: OPI-1"), ["open-item"]);
  assert.deepEqual(judge("Provisional: OPI-1 by name"), ["open-item"]);
  assert.deepEqual(judge("Provisional: OPI-1, OPI-2"), ["open-item"]);
  assert.deepEqual(judge("Provisional: OPI-7"), ["open-item"]);
  assert.deepEqual(judge("Provisional: OPI-3"), ["closed-open-item"]);
});

// Spec: CL-8 (tools/comment-lint/README.md)
test("the Markdown adapter reads HTML comments outside code, with the columns of the text after <!--", () => {
  const text = "# T\n\n<!-- Spec: FR-001 --> text <!-- Why: two -->\nUse `<!-- x -->` here.\n```\n<!-- y -->\n```\n<!--\n Provisional: OPI-1\n-->\n";
  const { comments, functions } = readHtmlComments(text);
  assert.deepEqual(functions, []);
  assert.deepEqual(comments.map((comment) => [comment.line, comment.column, comment.endLine, comment.text]), [
    [3, 1, 3, " Spec: FR-001 "],
    [3, 28, 3, " Why: two "],
    [8, 1, 10, "\n Provisional: OPI-1\n"],
  ]);
  const [commentRun] = groupRuns([comments[0]]);
  const { units } = splitUnits(commentRun, BUILT_IN_KINDS);
  assert.deepEqual(units.map((unit) => [unit.kind, unit.line, unit.column]), [["Spec", 3, 6]]);
});
