"use strict";

// Summary: Test of the plugin files with the claude command as a child process (moved from test/unit/mcp-libs.test.js, T-30).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");

// Spec: SC-126, UC-11.OK
test("SC-126: The plugin files - claude plugin validate passes for the plugin and the marketplace", (t) => {
  const probe = spawnSync("claude", ["--version"], { encoding: "utf8", shell: process.platform === "win32" });
  if (probe.status !== 0) {
    t.skip("the claude command is not installed");
    return;
  }
  for (const target of [".", path.join(".claude-plugin", "plugin.json")]) {
    const validation = spawnSync("claude", ["plugin", "validate", target], { cwd: ROOT, encoding: "utf8", shell: process.platform === "win32", timeout: 60000 });
    assert.equal(validation.status, 0, `${target}: ${validation.stdout}${validation.stderr}`);
    assert.match(validation.stdout, /Validation passed/);
  }
});
