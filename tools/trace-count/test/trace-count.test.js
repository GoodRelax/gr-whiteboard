"use strict";

// Summary: Tests trace-count: the readers of the places for parent IDs, the four gap counts on the fixture repository, and the command line.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { idPatternOf, findIds } = require("../lib/ids");
const { readSpecFile } = require("../lib/spec-reader");
const { readCodeSpecs, readPromptSpecs } = require("../lib/code-reader");
const { normalizeConfig, ConfigError } = require("../lib/config");
const fs = require("node:fs");
const os = require("node:os");
const { main } = require("../cli");

const FIXTURE = path.join(__dirname, "..", "fixtures", "repo");
const FIXTURE_CONFIG = path.join(FIXTURE, "trace-count.config.json");
const expected = require("../fixtures/repo/expected.json");
const PATTERN = idPatternOf(["PUR", "ISS", "CH", "GL", "G", "UCF", "UC", "FR", "NFR", "IMPS", "SCN", "SC", "UAT"]);
const READ_OPTIONS = { idPattern: PATTERN, limitationsHeading: /^1\.10\b/ };

function runCli(args) {
  let stdout = "";
  let stderr = "";
  const code = main(args, FIXTURE, { write: (text) => { stdout += text; } }, { write: (text) => { stderr += text; } });
  return { code, stdout, stderr };
}

function parentsOf(text) {
  const { items } = readSpecFile(text, "spec.md", READ_OPTIONS);
  return items.map((item) => [item.id === null ? item.name : item.id, item.parents]);
}

// Spec: TC-1 (tools/trace-count/README.md)
test("a whole ID matches: FR-1 matches neither NFR-1 nor FR-12, and a mark keeps its use case", () => {
  assert.deepEqual(findIds("FR-1, NFR-1, FR-12, XFR-3, FR-009a", PATTERN), ["FR-1", "NFR-1", "FR-12", "FR-009a"]);
  assert.deepEqual(findIds("traces: UC-3.OK, UC-3.RJ2, UC-4. GL-2", PATTERN), ["UC-3.OK", "UC-3.RJ2", "UC-4", "GL-2"]);
  assert.deepEqual(findIds("FR-1 to FR-3", PATTERN), ["FR-1", "FR-3"]);
});

// Spec: TC-2 (tools/trace-count/README.md)
test("the Parent ID column and the traces column hold the parents of an ID row", () => {
  const text = "| ID | Parent ID | Sentence |\n| -- | -- | -- |\n| CH-1 | ISS-1, ISS-2 | Do. |\n\n| ID | Requirement sentence | traces | Basis |\n| -- | -- | -- | -- |\n| FR-1 | The system shall do. | UC-1.OK, GL-2 | R-001 |\n";
  assert.deepEqual(parentsOf(text), [["CH-1", ["ISS-1", "ISS-2"]], ["FR-1", ["UC-1.OK", "GL-2"]]]);
});

// Spec: TC-2 (tools/trace-count/README.md)
test("traces: in the intent field and under a heading belong to the heading", () => {
  const text = "#### UC-1 Do (Do)\n\n| Field | Content |\n| -- | -- |\n| intent | The user does. traces: GL-1 |\n\n#### UCF-1 Flow\n\ntraces: GL-2\n\n#### Sequence of a save\n\ntraces: FR-3\n";
  assert.deepEqual(parentsOf(text), [["UC-1", ["GL-1"]], ["UCF-1", ["GL-2"]], ["Sequence of a save", ["FR-3"]]]);
});

// Spec: TC-2 (tools/trace-count/README.md)
test("scenario tags, feature tags and (traces: ...) are the parents of a scenario, and other fences are skipped", () => {
  const text = "```gherkin\n@UC-1.OK\nFeature: F\n  @FR-2 @manual\n  Scenario: SCN-1 A\n  Scenario: SC-002 B (traces: FR-3)\n```\n\n```mermaid\nA[FR-9] --> B\n```\n";
  assert.deepEqual(parentsOf(text), [["SCN-1", ["UC-1.OK", "FR-2"]], ["SC-002", ["UC-1.OK", "FR-3"]]]);
});

const SPEC_WITH_LIMITATIONS = "### 1.10 Limitations\n\nLM-1 defers FR-5.\n\n#### 1.10.1 More\n\nFR-6 too.\n\n### 1.11 Glossary\n\nFR-7 is not deferred.\n\n#### UC-2 Do (Do)\n\n- RJ1 (step 1) If not, the system refuses.\n\n| Requirement ID | Verification method | Verifier |\n| -- | -- | -- |\n| FR-8 | Inspection | Reviewer |\n";

// Spec: TC-2 (tools/trace-count/README.md)
test("given a verification method table, when the spec is read, then its requirement IDs count as verified", () => {
  assert.deepEqual(readSpecFile(SPEC_WITH_LIMITATIONS, "spec.md", READ_OPTIONS).verified, ["FR-8"]);
});

// Spec: TC-2 (tools/trace-count/README.md)
test("given a Limitations section with a subsection, when the spec is read, then the requirements named in the section count as deferred", () => {
  assert.deepEqual(readSpecFile(SPEC_WITH_LIMITATIONS, "spec.md", READ_OPTIONS).deferred, ["FR-5", "FR-6"]);
});

// Spec: TC-1, TC-2 (tools/trace-count/README.md)
test("given a use case heading with a rejection line, when the spec is read, then the marks UC-n.OK and UC-n.RJk exist", () => {
  assert.deepEqual(readSpecFile(SPEC_WITH_LIMITATIONS, "spec.md", READ_OPTIONS).marks, ["UC-2.OK", "UC-2.RJ1"]);
});

// Spec: TC-4 (tools/trace-count/README.md)
test("given a code Spec unit over comment lines without a kind, when the code is read, then the unit holds the IDs of all its lines", () => {
  const code = "// Spec: FR-1,\n// FR-2\n// Why: FR-3 is no parent here\n/**\n * Spec: UC-1.OK\n * @param x\n */\n";
  assert.deepEqual(readCodeSpecs(code, PATTERN).map((spec) => [spec.line, spec.ids]), [[1, ["FR-1", "FR-2"]], [5, ["UC-1.OK"]]]);
});

// Spec: TC-4 (tools/trace-count/README.md)
test("given a prompt file with an HTML Spec comment, when the file is read, then the comment names its IDs", () => {
  assert.deepEqual(readPromptSpecs("# Skill\n\n<!-- Spec: FR-4, UC-2.RJ1 -->\n", PATTERN), [{ line: 3, ids: ["FR-4", "UC-2.RJ1"] }]);
});

// Spec: TC-3 (tools/trace-count/README.md)
test("the fixture repository has the planned gaps", () => {
  const { code, stdout } = runCli(["--json", "--config", FIXTURE_CONFIG]);
  assert.equal(code, 0);
  const report = JSON.parse(stdout);
  assert.deepEqual(report.noParent.map((entry) => entry.id), expected.noParent);
  assert.deepEqual(report.noChild.map((entry) => entry.id), expected.noChild);
  assert.deepEqual(report.leafGaps.map(({ id, hasImplementation, hasCheck }) => ({ id, hasImplementation, hasCheck })), expected.leafGaps);
  assert.deepEqual(report.otherParentGaps.map(({ id, hasImplementation, hasTest }) => ({ id, hasImplementation, hasTest })), expected.otherParentGaps);
  assert.deepEqual(report.unknownParents, expected.unknownParents);
  assert.equal(report.totalGaps, expected.totalGaps);
});

// Spec: TC-8 (tools/trace-count/README.md)
test("the text report prints one count line per gap, the IDs with --list, and only ASCII", () => {
  const { code, stdout } = runCli(["--list", "--config", FIXTURE_CONFIG]);
  assert.equal(code, 0);
  assert.match(stdout, /^trace-count 1\.0\.0 standard GoodRelax\/gr-sw-maker@v0\.36/);
  assert.match(stdout, /\ngap 1 chain items with no parent: 4\n {2}ISS-2 \(docs\/spec\.md:16\)\n/);
  assert.match(stdout, /\ngap 3 [^\n]*: 3 \(no implementation 1, no test or verification row 3\)\n/);
  assert.match(stdout, /\n {2}FR-7 \(docs\/spec\.md:\d+\) no implementation, no test or verification row\n/);
  assert.match(stdout, /\ntotal gaps 11\n$/);
  assert.ok(/^[\x20-\x7e\n]*$/.test(stdout), "the output is ASCII");
});

// Spec: TC-8 (tools/trace-count/README.md)
test("given a gap, when the counter runs with --fail-on-gaps, then it exits with 1", () => {
  assert.equal(runCli(["--fail-on-gaps", "--config", FIXTURE_CONFIG]).code, 1);
});

// Spec: TC-8 (tools/trace-count/README.md)
test("given a bad argument or a bad config, when the counter runs, then it exits with 2", () => {
  assert.equal(runCli(["--nope"]).code, 2);
  assert.equal(runCli(["--config", path.join(FIXTURE, "docs", "spec.md")]).code, 2);
  assert.throws(() => normalizeConfig({ spec: [], levels: { top: ["pur"] } }, "."), ConfigError);
  assert.throws(() => normalizeConfig({ spec: "docs", levels: { top: ["PUR"] } }, "."), ConfigError);
});

// Spec: TC-9 (tools/trace-count/README.md)
test("the repository config counts the spec of this repository", () => {
  let stdout = "";
  const code = main([], process.cwd(), { write: (text) => { stdout += text; } }, { write: () => {} });
  assert.equal(code, 0);
  assert.match(stdout, /\ntotal gaps \d+\n$/);
});

// Summary: tempRepo shall write a small repository with one spec row FR-1 and the given files, and return its config path.
// @purity non-pure
function tempRepo(t, files, configExtra = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trace-count-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const spec = "| ID | Requirement sentence | traces | Basis |\n| -- | -- | -- | -- |\n| FR-1 | The system shall do. | GL-1 | R-001 |\n";
  const filesByName = { "spec.md": spec, ...files };
  for (const [name, text] of Object.entries(filesByName)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  const config = {
    root: ".", spec: ["spec.md"], implementation: ["src/**/*.html", "src/**/*.css"], tests: [],
    levels: { top: [], above: ["GL"], requirement: ["FR"], otherParent: [], test: [] }, ...configExtra,
  };
  fs.writeFileSync(path.join(root, "trace-count.config.json"), JSON.stringify(config));
  return root;
}

// Spec: TC-5 (tools/trace-count/README.md)
test("given an HTML file with a Spec line in its style, when the counter reads it, then the line names an implementation", () => {
  const ids = readCodeSpecs("<style>\n  /* Spec: FR-1 */\n  .a { top: 0; }\n</style>", PATTERN).flatMap((spec) => spec.ids);
  assert.deepEqual(ids, ["FR-1"]);
});

// Spec: TC-6, TC-5, TC-7 (tools/trace-count/README.md)
test("given a repository whose only places of FR-1 are a CSS line, an HTML comment, or a data file, when the counter runs, then FR-1 has an implementation", (t) => {
  const repos = [
    tempRepo(t, { "src/a.css": "/* Spec: FR-1 */\n.a { top: 0; }\n" }),
    tempRepo(t, { "src/a.html": "<!-- Spec: FR-1 -->\n<p>a</p>\n" }),
    tempRepo(t, { "data/a.json": "{}" }, { dataFiles: [{ file: "data/a.json", ids: ["FR-1"] }] }),
    tempRepo(t, {}),
  ];
  const gap3 = repos.map((root) => {
    let stdout = "";
    const code = main(["--list", "--config", path.join(root, "trace-count.config.json")], root, { write: (text) => { stdout += text; } }, { write: () => {} });
    return [code, /^gap 3 .*\(no implementation (\d+),/m.exec(stdout)[1]];
  });
  assert.deepEqual(gap3, [[0, "0"], [0, "0"], [0, "0"], [0, "1"]]);
});

// Spec: TC-7 (tools/trace-count/README.md)
test("given dataFiles with a missing file or an ID of no level, when the counter runs, then it exits with 2", (t) => {
  for (const dataFiles of [[{ file: "data/none.json", ids: ["FR-1"] }], [{ file: "spec.md", ids: ["XY-1"] }], [{ file: "spec.md" }]]) {
    const root = tempRepo(t, {}, { dataFiles });
    let stderr = "";
    const code = main(["--config", path.join(root, "trace-count.config.json")], root, { write: () => {} }, { write: (text) => { stderr += text; } });
    assert.equal(code, 2, JSON.stringify(dataFiles));
    assert.match(stderr, /dataFiles|data file/);
  }
});
