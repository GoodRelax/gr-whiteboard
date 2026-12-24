"use strict";

// Summary: Tests the command line: output lines, JSON, exit codes and the baseline ratchet.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { main } = require("../cli");
const { headerLine } = require("../lib/standard");

const FIXTURES = path.join(__dirname, "..", "fixtures");
const FIXTURE_CONFIG = path.join(FIXTURES, "comment-lint.config.json");

function runCli(args, cwd = FIXTURES) {
  let stdout = "";
  let stderr = "";
  const code = main(args, cwd, { write: (text) => { stdout += text; } }, { write: (text) => { stderr += text; } });
  return { code, stdout, stderr };
}

// Spec: CL-9 (tools/comment-lint/README.md)
test("a passing file exits 0 with the header and the total line", () => {
  const { code, stdout } = runCli(["--config", FIXTURE_CONFIG, "r3-kind/pass-kinds.js"]);
  assert.equal(code, 0);
  const lines = stdout.trim().split("\n");
  assert.equal(lines[0], headerLine());
  assert.match(lines[0], /GoodRelax\/gr-sw-maker@v0\.36 \(d4ae5fd\)/);
  assert.match(lines[0], /version 20261213T150146Z$/);
  assert.match(lines[1], /^0 violations in 0 of 1 files/);
});

// Spec: CL-9 (tools/comment-lint/README.md)
test("a failing file exits 1 with one path:line:col line per violation", () => {
  const { code, stdout } = runCli(["--config", FIXTURE_CONFIG, "r3-summary"]);
  assert.equal(code, 1);
  const lines = stdout.trim().split("\n");
  assert.deepEqual(lines.slice(1, 4).map((line) => line.split(" ").slice(0, 2).join(" ")), [
    "r3-summary/fail-summary.js:3:4: summary",
    "r3-summary/fail-summary.js:9:4: summary",
    "r3-summary/fail-summary.js:16:4: summary",
  ]);
  assert.match(lines[1], /: summary \[R3 Comments \(Summary\)\] Summary has/);
  assert.match(lines[4], /^3 violations in 1 of 2 files/);
  assert.ok(/^[\x20-\x7e\n]*$/.test(stdout), "the output is ASCII");
});

// Spec: CL-9 (tools/comment-lint/README.md)
test("--json carries the same violations", () => {
  const text = runCli(["--config", FIXTURE_CONFIG, "r3-summary"]);
  const json = runCli(["--config", FIXTURE_CONFIG, "--json", "r3-summary"]);
  assert.equal(json.code, 1);
  const report = JSON.parse(json.stdout);
  assert.equal(report.standard.commit, "d4ae5fd");
  assert.equal(report.totals.violations, 3);
  assert.equal(report.totals.byItem.summary, 3);
  assert.deepEqual(report.violations.map((violation) => `${violation.file}:${violation.line}:${violation.column}: ${violation.item} [${violation.rule}] ${violation.message}`),
    text.stdout.trim().split("\n").slice(1, -1));
  assert.equal(report.violations[0].level, "SHOULD");
});

// Spec: CL-9 (tools/comment-lint/README.md)
test("a file that does not parse exits 2", () => {
  const { code, stdout } = runCli(["--config", FIXTURE_CONFIG, "parsing"]);
  assert.equal(code, 2);
  assert.match(stdout, /parsing\/error-syntax\.js:2:7: error cannot parse/);
});

// Spec: CL-9, CL-11 (tools/comment-lint/README.md)
test("given an unknown option, a missing path or a bad config, when the lint runs, then it exits with 2", () => {
  assert.equal(runCli(["--config", FIXTURE_CONFIG, "--nope"]).code, 2);
  assert.equal(runCli(["--config", FIXTURE_CONFIG, "no-such-folder"]).code, 2);
  assert.equal(runCli(["--config", path.join(FIXTURES, "spec.md")]).code, 2);
});

// Spec: CL-10 (tools/comment-lint/README.md)
test("the baseline ratchet fails only when a count rises", () => {
  const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "comment-lint-"));
  try {
    fs.writeFileSync(path.join(tempFolder, "spec.md"), "FR-001\n");
    fs.writeFileSync(path.join(tempFolder, "config.json"), JSON.stringify({
      root: ".", paths: ["src"], spec: { files: ["spec.md"], idPattern: "\\bFR-\\d{3}\\b" }, baseline: "baseline.json",
    }));
    fs.mkdirSync(path.join(tempFolder, "src"));
    const file = path.join(tempFolder, "src", "a.js");
    fs.writeFileSync(file, "function a() {\n  return 1;\n}\n");
    const config = path.join(tempFolder, "config.json");
    assert.equal(runCli(["--config", config, "--update-baseline"], tempFolder).code, 0);
    const baseline = JSON.parse(fs.readFileSync(path.join(tempFolder, "baseline.json"), "utf8"));
    assert.deepEqual(baseline.files, { "src/a.js": { "purity": 1 } });
    assert.equal(runCli(["--config", config], tempFolder).code, 0);
    fs.writeFileSync(file, "function a() {\n  return 1;\n}\nfunction b() {\n  return 2;\n}\n");
    const rose = runCli(["--config", config], tempFolder);
    assert.equal(rose.code, 1);
    assert.match(rose.stdout, /2 violations over the baseline in 1 file\/item pairs/);
    assert.equal(runCli(["--config", config, "--no-baseline"], tempFolder).code, 1);
    fs.writeFileSync(file, "// @purity pure\nfunction a() {\n  return 1;\n}\n");
    const fell = runCli(["--config", config], tempFolder);
    assert.equal(fell.code, 0);
    assert.match(fell.stdout, /below the baseline/);
  } finally {
    fs.rmSync(tempFolder, { recursive: true, force: true });
  }
});

// Spec: CL-8 (tools/comment-lint/README.md)
test("a folder walk reads only the Markdown files that match promptFiles", () => {
  const { code, stdout } = runCli(["--config", FIXTURE_CONFIG, "--no-baseline", "."]);
  assert.equal(code, 2);
  assert.match(stdout, /^prompt\/fail-skill\.md:3:6: spec-id /m);
  assert.doesNotMatch(stdout, /^spec\.md:|^README\.md:|^changelog\.md:/m);
});

// Spec: CL-11 (tools/comment-lint/README.md)
test("a spec.files glob that matches no file exits 2", () => {
  const tempFolder = fs.mkdtempSync(path.join(os.tmpdir(), "comment-lint-"));
  try {
    fs.writeFileSync(path.join(tempFolder, "config.json"), JSON.stringify({ root: ".", paths: ["."], spec: { files: ["docs/spec-ch*.md"], idPattern: "\\bFR-\\d+\\b" } }));
    const { code, stderr } = runCli(["--config", path.join(tempFolder, "config.json")], tempFolder);
    assert.equal(code, 2);
    assert.match(stderr, /spec\.files: docs\/spec-ch\*\.md matches no file/);
  } finally {
    fs.rmSync(tempFolder, { recursive: true, force: true });
  }
});
