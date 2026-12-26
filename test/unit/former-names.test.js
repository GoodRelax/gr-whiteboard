"use strict";

// Summary: Tests of the names of 0.7.x that still work in 0.8.x: the tables against 5.13 of the spec, and the rules for a call with both names.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const {
  FORMER_COMMAND_SWITCHES, FORMER_FLAGS, FORMER_INPUTS, FORMER_INPUT_VALUES, FORMER_MINUTE_FLAGS, FORMER_MINUTE_VARIABLES, FORMER_VARIABLES, renameFormerCommand, renameFormerFlags, renameFormerInputs, renameFormerVariables,
} = require(path.join(ROOT, "skills", "debug-board-server", "scripts", "lib", "former-names"));
const { TOOLS, settings } = require(path.join(ROOT, "skills", "talk-on-board", "scripts", "mcp"));

// Summary: specRows shall return the rows of the first table of 5.13, each as [kind, where, former name, new name] with no backticks.
// @purity semi-pure-mutable
function specRows() {
  const text = fs.readFileSync(path.join(ROOT, "docs", "spec-ch4-5.md"), "utf8").split("### 5.13 Former Names")[1];
  return text.split(/\r?\n/).filter((line) => /^\| (tool input|flag|environment variable) /.test(line))
    .map((line) => line.split("|").slice(1, 5).map((cell) => cell.trim().replaceAll("`", "")));
}

// Why: "dx, dy" stands for two rows; "textMax N, from 1 to 500" renames the name; "textMax 0" and "bg value none" are rows of FORMER_INPUT_VALUES.
// @purity semi-pure-mutable
function specInputRows() {
  return specRows().filter(([kind, , former]) => kind === "tool input" && !former.includes(" in fields"));
}

// @purity pure
function isValueRow([, , former, next]) {
  return / (0|value \S+)$/.test(former) || / (true|value \S+)$/.test(next) || / true$/.test(next.replace(":", ""));
}

// Why: A row whose former name holds a value ("N, N above 0", "0") turns minutes into the new names; FORMER_MINUTE_* hold those.
// @purity pure
function isMinuteRow([kind, , former]) {
  return kind !== "tool input" && former.includes(" ");
}

// Spec: FR-1016
test("given the table Former Names of the spec, when its tool inputs are compared with FORMER_INPUTS and FORMER_INPUT_VALUES, then both hold the same inputs and no other", () => {
  const inputRows = specInputRows();
  const inputs = inputRows.filter((row) => !isValueRow(row)).flatMap(([, tool, former, next]) => {
    // @purity pure
    if (/^\w+, \w+$/.test(former)) return former.split(", ").map((name, index) => `${tool} ${name} ${next.split(", ")[index]}`);
    return [`${tool} ${former.split(" ")[0]} ${next.split(" ")[0]}`];
  });
  const values = inputRows.filter(isValueRow).map(([, tool, former, next]) => `${tool} ${former.split(" ")[0]} ${next.split(" ")[0].replace(":", "")}`);
  assert.deepEqual(FORMER_INPUT_VALUES.map(([tool, former, , next]) => `${tool} ${former} ${next}`).sort(), values.sort());
  const own = Object.entries(FORMER_INPUTS).flatMap(([tool, names]) => Object.entries(names).map(([former, next]) => `${tool} ${former} ${next}`));
  assert.deepEqual(own.sort(), inputs.sort());
});

// Spec: FR-1016
test("given the table Former Names of the spec, when its flags are compared with FORMER_FLAGS, then both hold the same flags and no other", () => {
  const flags = new Set(specRows().filter((row) => row[0] === "flag" && !isMinuteRow(row) && !isCommandRow(row)).map(([, , former, next]) => `${former} ${next}`));
  assert.deepEqual([...new Set(Object.values(FORMER_FLAGS).flat().map((row) => row.join(" ")))].sort(), [...flags].sort());
});

// Why: A row whose new name is a command of a program ("board.js start-lan-mode, run after the start") turns a switch into a command.
// @purity pure
function isCommandRow([kind, , , next]) {
  return kind === "flag" && /^\S+\.js \S+/.test(next);
}

// Spec: FR-1016, 5.13
test("given the table Former Names of the spec, when its switches that became commands are compared with FORMER_COMMAND_SWITCHES, then both hold the same rows", () => {
  const rows = specRows().filter(isCommandRow).map(([, where, former, next]) => `${where} ${former} ${next.split(",")[0]}`);
  assert.deepEqual(FORMER_COMMAND_SWITCHES.map(([program, command, former, next]) => `${program} ${command} ${former} ${program} ${next}`), rows);
});

// Spec: FR-1016
test("given the table Former Names of the spec, when its environment variables are compared with FORMER_VARIABLES, then both hold the same variables in the same order", () => {
  const variables = specRows().filter((row) => row[0] === "environment variable" && !isMinuteRow(row)).map(([, , former, next]) => [former, next]);
  assert.deepEqual(FORMER_VARIABLES.map((row) => [...row]), variables);
});

// Spec: FR-1016
test("given the table Former Names of the spec, when its names in minutes are compared with FORMER_MINUTE_FLAGS and FORMER_MINUTE_VARIABLES, then both hold the same names", () => {
  const minuteNames = new Set(specRows().filter(isMinuteRow).map(([, , former]) => former.split(" ")[0]));
  assert.deepEqual([...new Set([...Object.values(FORMER_MINUTE_FLAGS).flat(), ...FORMER_MINUTE_VARIABLES])].sort(), [...minuteNames].sort());
});

// Spec: IMPS-563
test("given the table FORMER_INPUTS, when the input schema of each tool is read, then each new name is an input and no former name is", () => {
  for (const [name, names] of Object.entries(FORMER_INPUTS)) {
    const { properties } = TOOLS.find((tool) => tool.name === name).inputSchema;
    for (const [former, next] of Object.entries(names)) assert.deepEqual([former in properties, next in properties], [false, true], `${name} ${former}`);
  }
});

// Summary: renamedServerFlags shall return the flags of server.js after the rename of the former flags.
// @purity pure
function renamedServerFlags(...argv) {
  return renameFormerFlags("server.js", argv);
}

// Spec: FR-1016, FR-1017, IMPS-565
test("given former flags with values, when the flags are renamed, then each becomes the new flag with its value and a renamed line tells it", () => {
  assert.deepEqual(renamedServerFlags("--data", "D", "--port", "5"), {
    argv: ["--data-root", "D", "--port", "5"], renamedLines: ["renamed: --data is now --data-root"],
  });
  assert.deepEqual(renamedServerFlags("--shot-dir=S").argv, ["--screenshot-dir", "S"]);
  assert.deepEqual(renameFormerFlags("client.js", ["delete", "--all", "--confirm", "--port", "5"]).argv,
    ["delete", "--deletes-all-items", "--deletion-permitted", "--control-port", "5"]);
});

// Spec: FR-1018, IMPS-565
test("given a former flag and its new flag, when the flags are renamed, then the new flag wins", () => {
  assert.deepEqual(renamedServerFlags("--data", "old", "--data-root", "new"), { argv: ["--data-root", "new"], renamedLines: ["renamed: --data is now --data-root"] });
  assert.deepEqual(renamedServerFlags("--idle-stop-ms", "5", "--idle-unload-ms", "7").argv, ["--idle-unload-ms", "7"]);
});

// Spec: FR-1016, 5.13, ADR-57
test("given --lan of server.js, when the flags are renamed, then --lan stays as it is, so the check of the settings refuses it", () => {
  assert.deepEqual(renamedServerFlags("--lan", "--port", "5"), { argv: ["--lan", "--port", "5"], renamedLines: [] });
});

// Spec: FR-1016, FR-1017, 5.13, FR-1235
test("given board.js start --lan of 0.7.x, when the command is renamed, then it runs as start-lan-mode without --lan and a renamed line tells it", () => {
  assert.deepEqual(renameFormerCommand("board.js", "start", ["--lan", "--skips-board"]), {
    command: "start-lan-mode", argv: ["--skips-board"], renamedLines: ["renamed: --lan is now start-lan-mode"],
  });
  assert.deepEqual(renameFormerCommand("board.js", "start", ["--skips-board"]), { command: "start", argv: ["--skips-board"], renamedLines: [] });
  assert.deepEqual(renameFormerCommand("board.js", "status", ["--lan"]).command, "status");
});

// Spec: FR-1016
test("given --port of server.js, which is no former name there, when the flags are renamed, then it stays as it is", () => {
  assert.deepEqual(renamedServerFlags("--port", "5"), { argv: ["--port", "5"], renamedLines: [] }, "the port of the Board keeps its flag");
});

// Spec: FR-1016, FR-1017, R-327
test("given the five switches of 0.8.0, when the flags are renamed, then each one runs as its new switch, takes no value, and a renamed line tells it", () => {
  assert.deepEqual(renameFormerFlags("setup.js", ["--lan", "--data", "D"]), {
    argv: ["--prepares-lan-mode", "--data-root", "D"], renamedLines: ["renamed: --lan is now --prepares-lan-mode", "renamed: --data is now --data-root"],
  });
  assert.deepEqual(renameFormerFlags("setup.js", ["--check", "--data-root", "D"]).argv, ["--checks-lan-mode", "--data-root", "D"]);
  assert.deepEqual(renameFormerFlags("board.js", ["--no-board", "--port", "5", "--show-link"]), {
    argv: ["--skips-board", "--port", "5", "--shows-link"], renamedLines: ["renamed: --no-board is now --skips-board", "renamed: --show-link is now --shows-link"],
  });
  assert.deepEqual(renameFormerFlags("client.js", ["sent", "--brief", "--sent-at-ms", "7"]).argv, ["sent", "--prints-brief-fields", "--sent-at-ms", "7"]);
  assert.deepEqual(renameFormerFlags("board.js", ["--skips-board", "--no-board"]).argv, ["--skips-board"], "the new switch wins");
});

// Spec: FR-1016, FR-1017, IMPS-564
test("given former variables, an empty variable, and the former --port, when the MCP Server reads its settings, then each former value counts under its new name with a renamed line", () => {
  const read = settings(["--port", "40001"], { GRWB_DATA_DIR: "old", GRWB_IDLE_STOP_MIN: "5", GRWB_IDLE_STOP_MS: "" });
  assert.deepEqual([read.controlPort, read.dataRoot, read.idleUnload, read.idleUnloadMs], [40001, path.resolve("old"), "", "300000"]);
  assert.deepEqual(read.renamedLines, [
    "renamed: --port is now --control-port", "renamed: GRWB_DATA_DIR is now GRWB_DATA_ROOT", "renamed: GRWB_IDLE_STOP_MIN is now GRWB_IDLE_UNLOAD_MS",
  ]);
});

// Spec: FR-1016
test("given GRWB_IDLE_STOP_MIN 0 of 0.7.x, when the MCP Server reads its settings, then idle unload is off", () => {
  assert.equal(settings([], { GRWB_IDLE_STOP_MIN: "0" }).idleUnload, "off", "0 minutes of 0.7.x is off");
});

// Spec: FR-1018
test("given a former and a new variable, when the MCP Server reads its settings, then the new variable wins", () => {
  assert.equal(settings([], { GRWB_DATA_DIR: "old", GRWB_DATA_ROOT: "new" }).dataRoot, path.resolve("new"));
});

// Spec: FR-1016, FR-1017
test("given only new variables, when renameFormerVariables runs, then nothing is renamed", () => {
  assert.deepEqual(renameFormerVariables({ GRWB_DATA_ROOT: "new" }), { env: { GRWB_DATA_ROOT: "new" }, renamedLines: [] });
});

// Spec: FR-1018, IMPS-563
test("given a former input and its new input set to false, when the input is renamed, then the new input wins and the call itself does not change", () => {
  const args = Object.freeze({ deletesAllItems: true, confirm: true, isDeletionPermitted: false });
  assert.deepEqual(renameFormerInputs("delete_items", args), {
    args: { deletesAllItems: true, isDeletionPermitted: false }, renamedLines: ["renamed: confirm is now isDeletionPermitted"],
  });
});

// Spec: FR-1016, IMPS-563
test("given a former input and a former name in fields, when the input is renamed, then both become the new name", () => {
  assert.deepEqual(renameFormerInputs("read_board", { fields: ["id", "byClaude", "isByClaude"], byClaude: true }), {
    args: { fields: ["id", "isByClaude"], isByClaude: true }, renamedLines: ["renamed: byClaude is now isByClaude"],
  });
});

// Spec: IMPS-563
test("given arguments that are no object, when the input is renamed, then they stay as they are", () => {
  for (const odd of [null, "text", 5, ["lan"], undefined]) assert.deepEqual(renameFormerInputs("open_board", odd), { args: odd, renamedLines: [] });
});

// Spec: IMPS-563
test("given a tool with no former inputs or no tool of that name, when the input is renamed, then the arguments stay as they are", () => {
  for (const name of ["create_board", "nope", "constructor"]) assert.deepEqual(renameFormerInputs(name, { lan: true }).args, { lan: true }, name);
});
