"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { parseConfig, readFlags } = require("../../skills/debug-board-server/scripts/lib/config");

const SKILL = path.resolve("skill");
const TEMP = path.resolve("temp");

// Spec: FR-131, FR-237, FR-254, FR-319
test("defaults: Data Root <skill>/.data, empty stop 60 s, line height 1.6, answer gap 8 px", () => {
  const { ok, config } = parseConfig([], TEMP, SKILL);
  assert.equal(ok, true);
  assert.equal(config.dataRoot, path.join(SKILL, ".data"));
  assert.equal(config.dataDir, config.dataRoot, "dataDir stays for the callers of 0.7.15 and the status reply");
  assert.equal(config.logPath, path.join(SKILL, ".data", "server.log"));
  assert.equal(config.emptyStopMs, 60000);
  assert.equal(config.lineHeight, 1.6);
  assert.equal(config.answerGapPx, 8);
});

// Spec: FR-131, FR-889
test("--data sets the Data Root and the place of server.log", () => {
  const root = path.resolve("elsewhere");
  const { config } = parseConfig(["--data", root], TEMP, SKILL);
  assert.equal(config.dataRoot, root);
  assert.equal(config.logPath, path.join(root, "server.log"));
});

// Spec: FR-237, FR-752
test("--empty-stop-ms takes 1000 to 600000", () => {
  assert.equal(parseConfig(["--empty-stop-ms", "1000"], TEMP, SKILL).config.emptyStopMs, 1000);
  assert.equal(parseConfig(["--empty-stop-ms=600000"], TEMP, SKILL).config.emptyStopMs, 600000);
  for (const bad of ["999", "600001", "1.5", "x"]) {
    const result = parseConfig(["--empty-stop-ms", bad], TEMP, SKILL);
    assert.equal(result.reason, "InvalidConfig", bad);
    assert.match(result.message, /--empty-stop-ms must be an integer from 1000 to 600000/);
  }
});

// Spec: FR-319
test("--line-height takes a number from 1.0 to 3.0", () => {
  assert.equal(parseConfig(["--line-height", "1.0"], TEMP, SKILL).config.lineHeight, 1);
  assert.equal(parseConfig(["--line-height=3"], TEMP, SKILL).config.lineHeight, 3);
  assert.equal(parseConfig(["--line-height", "2.25"], TEMP, SKILL).config.lineHeight, 2.25);
  for (const bad of ["0.99", "3.01", "x", ""]) {
    assert.equal(parseConfig([`--line-height=${bad}`], TEMP, SKILL).reason, "InvalidConfig", bad);
  }
});

// Spec: FR-767, FR-267
test("--no-board and --show-link are switches and do not eat the next flag", () => {
  const flags = readFlags(["--no-board", "--port", "5000", "--show-link", "--board", "plan"]);
  assert.equal(flags.get("--no-board"), "true");
  assert.equal(flags.get("--show-link"), "true");
  assert.equal(flags.get("--port"), "5000");
  assert.equal(flags.get("--board"), "plan");
  assert.equal(parseConfig(["--no-board", "--port", "5000"], TEMP, SKILL).config.port, 5000);
});
