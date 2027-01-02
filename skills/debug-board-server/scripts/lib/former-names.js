"use strict";

// Summary: FormerNames (Entity) holds the former names that still work (the names of 0.7.x, and the five switches of 0.8.0
// until 0.9.0), and turns each one into its new name.
// Spec: FR-1016, FR-1017, FR-1018, IMPS-563, IMPS-564, IMPS-565, R-327
// Why: The tables are the tables of 5.13 of the spec. A name that no release had stands in none of them, so it is refused.

// Why: A row is [former flag, new flag], and a third value stands for a former switch that is now a flag with a value.
const DATA_FLAG = Object.freeze(["--data", "--data-root"]);
const SERVER_FLAGS = Object.freeze([
  DATA_FLAG,
  Object.freeze(["--answer-indent-px", "--answer-outdent-px"]),
  Object.freeze(["--idle-stop-ms", "--idle-unload-ms"]),
  Object.freeze(["--shot-dir", "--screenshot-dir"]),
]);
const CONTROL_PORT_FLAG = Object.freeze(["--port", "--control-port"]);
// Spec: R-327, 5.13
// Why: The switches of 0.8.0 had no Boolean form (NDD R2 Naming); the former switch works the same until 0.9.0.
const BOARD_SWITCH_FLAGS = Object.freeze([
  Object.freeze(["--no-board", "--skips-board"]),
  Object.freeze(["--show-link", "--shows-link"]),
]);

// Spec: FR-1016
// Why: `board.js start` passes its flags on to server.js, so both take the rows of the Server. `--lan` of setup.js is the former
// name of `--prepares-lan-mode` (R-327); `server.js` refuses `--lan` of 0.7.x (config.js), because LAN mode starts only by a request (ADR-57).
const FORMER_FLAGS = Object.freeze({
  "server.js": SERVER_FLAGS,
  "board.js": Object.freeze([...SERVER_FLAGS, ...BOARD_SWITCH_FLAGS]),
  "setup.js": Object.freeze([DATA_FLAG, Object.freeze(["--lan", "--prepares-lan-mode"]), Object.freeze(["--check", "--checks-lan-mode"])]),
  "mcp.js": Object.freeze([CONTROL_PORT_FLAG]),
  "client.js": Object.freeze([
    CONTROL_PORT_FLAG,
    Object.freeze(["--at-ms", "--sent-at-ms"]),
    Object.freeze(["--all", "--deletes-all-items"]),
    Object.freeze(["--confirm", "--deletion-permitted"]),
    Object.freeze(["--force", "--overrides-conflict"]),
    Object.freeze(["--brief", "--prints-brief-fields"]),
  ]),
});
// Spec: FR-1016
// Why: A former flag in minutes becomes the new flag in milliseconds, and its 0 ("never") becomes `--idle-unload off`.
const FORMER_MINUTE_FLAGS = Object.freeze({
  "server.js": Object.freeze(["--idle-stop-min"]),
  "board.js": Object.freeze(["--idle-stop-min"]),
});
const FORMER_MINUTE_VARIABLES = Object.freeze(["GRWB_IDLE_STOP_MIN"]);
// Why: These former flags take no value, so nothing after them belongs to them.
const FORMER_SWITCHES = Object.freeze(["--all", "--confirm", "--force", "--no-board", "--show-link", "--lan", "--check", "--brief"]);
// Spec: FR-1016, 5.13, R-315
// Why: A row is [program, command, former switch, new command]: `board.js start --lan` of 0.7.x runs as `board.js start-lan-mode`, which
// starts the Board Server first when none runs (FR-1235).
const FORMER_COMMAND_SWITCHES = Object.freeze([Object.freeze(["board.js", "start", "--lan", "start-lan-mode"])]);

// Spec: FR-1016
const FORMER_VARIABLES = Object.freeze([
  Object.freeze(["GRWB_DATA_DIR", "GRWB_DATA_ROOT"]),
  Object.freeze(["GRWB_IDLE_STOP_MS", "GRWB_IDLE_UNLOAD_MS"]),
]);

// Spec: FR-1016, IMPS-563
const FORMER_INPUTS = Object.freeze({
  open_board: Object.freeze({ lan: "isLanMode" }),
  read_messages: Object.freeze({ atMs: "sentAtMs", page: "partNumber" }),
  read_board: Object.freeze({ byClaude: "isByClaude", answers: "includesAnswers", page: "partNumber", limit: "maxItemCount", textMax: "textMaxChars" }),
  show_activity: Object.freeze({ state: "activity" }),
  draw_mermaid: Object.freeze({ block: "blockNumber", stripStyles: "stripsStyles" }),
  draw_table: Object.freeze({ block: "blockNumber", header: "usesHeaderRow", title: "tableTitle", prefix: "idPrefix", colWidths: "columnWidthsPx" }),
  edit_items: Object.freeze({ set: "ids", dx: "deltaXPx", dy: "deltaYPx", bg: "backgroundColor" }),
  delete_items: Object.freeze({ all: "deletesAllItems", confirm: "isDeletionPermitted" }),
  undo_operation: Object.freeze({ force: "overridesConflict" }),
  take_screenshot: Object.freeze({ as: "replyForm" }),
});
// Spec: FR-1016
// Why: A former value that means something else under the new name: [tool, former name, former value, new name, new value].
// `textMax` 0 ("whole texts") becomes `includesWholeTexts: true`, and `bg` `none` becomes `backgroundColor` `transparent`.
const FORMER_INPUT_VALUES = Object.freeze([
  Object.freeze(["read_board", "textMax", 0, "includesWholeTexts", true]),
  Object.freeze(["edit_items", "bg", "none", "backgroundColor", "transparent"]),
]);
// Why: The names of the Item fields in `fields` of `read_board`.
const FORMER_FIELDS = Object.freeze({ read_board: Object.freeze({ byClaude: "isByClaude" }) });

// Summary: renamedLine shall return the line that tells the new name of a former name.
// Spec: FR-1017, IMPS-564, IMPS-565
// @purity pure
function renamedLine(formerName, newName) {
  return `renamed: ${formerName} is now ${newName}`;
}

// Summary: idleOfMinutes shall return the new [name, value] of a former idle time in minutes: N above 0 as milliseconds, 0 as off.
// Spec: FR-1016
// Why: A value that is no whole number from 0 goes on as milliseconds, so the check of the new flag refuses it with its own text.
// @purity pure
function idleOfMinutes(minutes, msName, switchName) {
  const value = Number(minutes);
  if (String(minutes).trim() !== "" && value === 0) return [switchName, "off"];
  return [msName, Number.isInteger(value) && value > 0 ? String(value * 60000) : String(minutes)];
}

// @purity pure
function hasFlag(argv, flag) {
  return argv.some((arg) => arg === flag || arg.startsWith(`${flag}=`));
}

// Summary: renameFormerFlags shall return `{argv, renamedLines}`: the arguments of `program` with the new flags only, and one line per former flag.
// Spec: FR-1016, FR-1017, FR-1018
// Why: When the call has the new flag too, the former flag goes away with its value, so the new flag wins.
// @purity pure
function renameFormerFlags(program, argv) {
  const rows = new Map(FORMER_FLAGS[program].map((row) => [row[0], row]));
  const minuteFlags = FORMER_MINUTE_FLAGS[program] || [];
  const kept = [];
  const renamedLines = new Set();
  for (let i = 0; i < argv.length; i += 1) {
    const [flag] = argv[i].split("=", 1);
    if (minuteFlags.includes(flag)) {
      const ownValue = argv[i].length > flag.length ? argv[i].slice(flag.length + 1) : argv[i + 1];
      if (argv[i].length === flag.length) i += 1;
      const [newFlag, value] = idleOfMinutes(ownValue === undefined ? "" : ownValue, "--idle-unload-ms", "--idle-unload");
      renamedLines.add(renamedLine(flag, value === "off" ? `${newFlag} off` : newFlag));
      if (!hasFlag(argv, newFlag)) kept.push(newFlag, value);
      continue;
    }
    const row = rows.get(flag);
    if (!row) {
      kept.push(argv[i]);
      continue;
    }
    const [formerFlag, newFlag, fixedValue] = row;
    const ownValue = argv[i].length > flag.length ? [argv[i].slice(flag.length + 1)] : [];
    const isSwitch = FORMER_SWITCHES.includes(formerFlag);
    const value = isSwitch || ownValue.length > 0 ? ownValue : argv.slice(i + 1, i + 2);
    if (!isSwitch && ownValue.length === 0) i += 1;
    renamedLines.add(renamedLine(formerFlag, fixedValue === undefined ? newFlag : `${newFlag} ${fixedValue}`));
    if (!hasFlag(argv, newFlag)) kept.push(newFlag, ...(fixedValue === undefined ? (isSwitch ? [] : value) : [fixedValue]));
  }
  return { argv: kept, renamedLines: [...renamedLines] };
}

// Summary: renameFormerCommand shall return `{command, argv, renamedLines}`: the command of `program` that a former switch asks for, the
// arguments without that switch, and one line per former switch.
// Spec: FR-1016, FR-1017, 5.13
// @purity pure
function renameFormerCommand(program, command, argv) {
  const row = FORMER_COMMAND_SWITCHES.find(([each, former, flag]) => each === program && former === command && argv.includes(flag));
  if (!row) return { command, argv, renamedLines: [] };
  const [, , flag, newCommand] = row;
  return { command: newCommand, argv: argv.filter((arg) => arg !== flag), renamedLines: [renamedLine(flag, newCommand)] };
}

// Summary: renameFormerVariables shall return `{env, renamedLines}`: the environment with the new variables, and one line per former variable.
// Spec: FR-1016, FR-1017, FR-1018
// Why: An empty variable counts as not set, as everywhere else.
// @purity pure
function renameFormerVariables(env) {
  const next = { ...env };
  const renamedLines = [];
  for (const [formerName, newName] of FORMER_VARIABLES) {
    if (!env[formerName]) continue;
    if (!env[newName]) next[newName] = env[formerName];
    renamedLines.push(renamedLine(formerName, newName));
  }
  for (const formerName of FORMER_MINUTE_VARIABLES) {
    if (!env[formerName]) continue;
    const [newName, value] = idleOfMinutes(env[formerName], "GRWB_IDLE_UNLOAD_MS", "GRWB_IDLE_UNLOAD");
    if (!env[newName]) next[newName] = value;
    renamedLines.push(renamedLine(formerName, value === "off" ? `${newName}=off` : newName));
  }
  return { env: next, renamedLines };
}

// Summary: renameFormerInputs shall return `{args, renamedLines}`: the inputs of a tool call with the new names, and one line per former name.
// Spec: FR-1016, FR-1017, FR-1018, IMPS-563
// Why: It runs before the check with the schema, so `args` may be anything; what is no object goes on as it is.
// @purity pure
function renameFormerInputs(toolName, args) {
  const renames = Object.prototype.hasOwnProperty.call(FORMER_INPUTS, toolName) ? FORMER_INPUTS[toolName] : null;
  if (renames === null || args === null || typeof args !== "object" || Array.isArray(args)) return { args, renamedLines: [] };
  const next = { ...args };
  const renamedLines = [];
  for (const [tool, formerName, formerValue, newName, newValue] of FORMER_INPUT_VALUES) {
    if (tool !== toolName || next[formerName] !== formerValue) continue;
    if (next[newName] === undefined) next[newName] = newValue;
    delete next[formerName];
    renamedLines.push(renamedLine(`${formerName} ${JSON.stringify(formerValue)}`, `${newName} ${JSON.stringify(newValue)}`));
  }
  for (const [formerName, newName] of Object.entries(renames)) {
    if (next[formerName] === undefined) continue;
    if (next[newName] === undefined) next[newName] = next[formerName];
    delete next[formerName];
    renamedLines.push(renamedLine(formerName, newName));
  }
  for (const [formerName, newName] of Object.entries(FORMER_FIELDS[toolName] || {})) {
    if (!Array.isArray(next.fields) || !next.fields.includes(formerName)) continue;
    next.fields = [...new Set(next.fields.map((field) => (field === formerName ? newName : field)))];
    if (!renamedLines.includes(renamedLine(formerName, newName))) renamedLines.push(renamedLine(formerName, newName));
  }
  return { args: next, renamedLines };
}

module.exports = { FORMER_COMMAND_SWITCHES, FORMER_FLAGS, FORMER_INPUTS, FORMER_INPUT_VALUES, FORMER_MINUTE_FLAGS, FORMER_MINUTE_VARIABLES, FORMER_VARIABLES, renameFormerCommand, renameFormerFlags, renameFormerInputs, renameFormerVariables, renamedLine };
