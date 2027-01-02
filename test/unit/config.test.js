"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { DEFAULT_PORTS, parseConfig, parsedSetting, readFlags } = require("../../skills/debug-board-server/scripts/lib/config");

const SKILL = path.resolve("skill");
const TEMP = path.resolve("temp");

// Spec: FR-237, FR-254, FR-423, FR-060
test("given no flags, when the settings are parsed, then each setting takes its default: Data Root <skill>/.data, empty stop 60 s, line height 1.6, answer gap 8 px", () => {
  const { isValid, config } = parseConfig([], TEMP, SKILL);
  assert.equal(isValid, true);
  assert.equal(config.dataRoot, path.join(SKILL, ".data"));

  assert.equal(config.logPath, path.join(SKILL, ".data", "server.log"));
  assert.equal(config.emptyStopMs, 60000);
  assert.equal(config.lineHeight, 1.6);
  assert.equal(config.answerGapPx, 8);
});

// Spec: FR-060
test("given --data-root, when the settings are parsed, then the Data Root and the place of server.log are in that folder", () => {
  const root = path.resolve("elsewhere");
  const { config } = parseConfig(["--data-root", root], TEMP, SKILL);
  assert.equal(config.dataRoot, root);
  assert.equal(config.logPath, path.join(root, "server.log"));
});

// Spec: FR-237
test("given --empty-stop-ms at 1000 or at 600000, when the settings are parsed, then the value is taken", () => {
  assert.equal(parseConfig(["--empty-stop-ms", "1000"], TEMP, SKILL).config.emptyStopMs, 1000);
  assert.equal(parseConfig(["--empty-stop-ms=600000"], TEMP, SKILL).config.emptyStopMs, 600000);
});

// Spec: FR-009, IMPS-14
test("given --empty-stop-ms outside 1000 to 600000 or no integer, when the settings are parsed, then InvalidConfig names the range", () => {
  for (const bad of ["999", "600001", "1.5", "x"]) {
    const result = parseConfig(["--empty-stop-ms", bad], TEMP, SKILL);
    assert.equal(result.reason, "InvalidConfig", bad);
    assert.match(result.message, /--empty-stop-ms must be an integer from 1000 to 600000/);
  }
});

// Spec: FR-423
test("given --line-height from 1.0 to 3.0, when the settings are parsed, then the number is taken", () => {
  assert.equal(parseConfig(["--line-height", "1.0"], TEMP, SKILL).config.lineHeight, 1);
  assert.equal(parseConfig(["--line-height=3"], TEMP, SKILL).config.lineHeight, 3);
  assert.equal(parseConfig(["--line-height", "2.25"], TEMP, SKILL).config.lineHeight, 2.25);
});

// Spec: FR-918, IMPS-14
test("given --line-height outside 1.0 to 3.0 or no number, when the settings are parsed, then the reason is InvalidConfig", () => {
  for (const bad of ["0.99", "3.01", "x", ""]) {
    assert.equal(parseConfig([`--line-height=${bad}`], TEMP, SKILL).reason, "InvalidConfig", bad);
  }
});

// Spec: FR-767, FR-267
test("given the switches --skips-board and --shows-link between other flags, when the flags are read, then neither switch takes the next flag as its value", () => {
  const flags = readFlags(["--skips-board", "--port", "5000", "--shows-link", "--board", "plan"]);
  assert.equal(flags.get("--skips-board"), "true");
  assert.equal(flags.get("--shows-link"), "true");
  assert.equal(flags.get("--port"), "5000");
  assert.equal(flags.get("--board"), "plan");
  assert.equal(parseConfig(["--skips-board", "--port", "5000"], TEMP, SKILL).config.port, 5000);
});

// Spec: FR-159
test("given no idle flags, when the settings are parsed, then idle unload is on with 3600000 ms", () => {
  const { config } = parseConfig([], TEMP, SKILL);
  assert.deepEqual([config.isIdleUnloadOn, config.idleUnloadMs], [true, 3600000]);
});

// Spec: FR-159
test("given --idle-unload off, when the settings are parsed, then idle unload is off", () => {
  assert.equal(parseConfig(["--idle-unload", "off"], TEMP, SKILL).config.isIdleUnloadOn, false);
});

// Spec: FR-159, FR-009
test("given --idle-unload other than on or off, or --idle-unload-ms below 1000, when the settings are parsed, then the reason is InvalidConfig", () => {
  for (const bad of [["--idle-unload", "0"], ["--idle-unload-ms", "0"], ["--idle-unload-ms", "999"]]) assert.equal(parseConfig(bad, TEMP, SKILL).reason, "InvalidConfig", bad.join(" "));
});

// Spec: IMPS-14
test("given one value of a port, when parsedSetting checks it by the rule of --control-port, then only an integer from 1024 to 65535 is valid", () => {
  assert.deepEqual(parsedSetting("controlPort", "40001"), { isValid: true, value: 40001 });
  for (const bad of ["", "abc", "0", "70000", "1023", "4.5"]) assert.equal(parsedSetting("controlPort", bad).isValid, false, bad);
});

// Spec: IMPS-14
test("given no value, when parsedSetting reads a port, then it gives the default that DEFAULT_PORTS holds", () => {
  assert.equal(parsedSetting("controlPort", undefined).value, 47831);
  assert.deepEqual(DEFAULT_PORTS, { port: 47830, controlPort: 47831, caPort: 47832, lanPort: 47833 });
});
