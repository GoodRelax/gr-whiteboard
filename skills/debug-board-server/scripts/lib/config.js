"use strict";

// Summary: Config (Adapter) reads the Server settings from command-line flags (5.1 of the spec).
// Spec: FR-237, FR-254, FR-423, FR-580

const path = require("path");
const { LINE_HEIGHT_MAX, LINE_HEIGHT_MIN } = require("./request-rules");

const INTEGER_SETTINGS = Object.freeze([
  { name: "port", flag: "--port", defaultValue: 47830, min: 1024, max: 65535 },
  { name: "controlPort", flag: "--control-port", defaultValue: 47831, min: 1024, max: 65535 },
  // Why: LAN mode only; plain http with only GET /ca.crt, for an iPad to install the CA (0.7.1, FR-166).
  { name: "caPort", flag: "--ca-port", defaultValue: 47832, min: 1024, max: 65535 },
  // Spec: FR-046, R-315
  // Why: LAN mode only; https on all addresses beside the local port, opened when LAN mode starts (ADR-57).
  { name: "lanPort", flag: "--lan-port", defaultValue: 47833, min: 1024, max: 65535 },
  { name: "tickMs", flag: "--tick-ms", defaultValue: 250, min: 50, max: 10000 },
  { name: "settleMs", flag: "--settle-ms", defaultValue: 1500, min: 0, max: 60000 },
  { name: "saveMs", flag: "--save-ms", defaultValue: 3000, min: 100, max: 600000 },
  { name: "jobTimeoutMs", flag: "--job-timeout-ms", defaultValue: 15000, min: 1000, max: 120000 },
  { name: "maxTextChars", flag: "--max-text-chars", defaultValue: 2000, min: 1, max: 20000 },
  // Spec: FR-254
  { name: "answerGapPx", flag: "--answer-gap-px", defaultValue: 8, min: 0, max: 1000 },
  { name: "answerOutdentPx", flag: "--answer-outdent-px", defaultValue: 170, min: 0, max: 2000 },
  { name: "undoDepth", flag: "--undo-depth", defaultValue: 20, min: 1, max: 100 },
  // Spec: FR-159
  { name: "idleUnloadMs", flag: "--idle-unload-ms", defaultValue: 3600000, min: 1000, max: 86400000 },
  // Spec: FR-237, FR-752
  { name: "emptyStopMs", flag: "--empty-stop-ms", defaultValue: 60000, min: 1000, max: 600000 },
]);

// Spec: FR-423, FR-918
const NUMBER_SETTINGS = Object.freeze([
  { name: "lineHeight", flag: "--line-height", defaultValue: 1.6, min: LINE_HEIGHT_MIN, max: LINE_HEIGHT_MAX },
]);

// Spec: FR-009, ADR-57, R-315
// Why: The Board Server has no mode: LAN mode starts on request (FR-1222). `--mode` of 0.8.0 before R-315 and `--lan` of 0.7.x are refused,
// because a start that silently drops them would not do what the caller asked for.
const RETIRED_FLAGS = Object.freeze(["--mode", "--lan"]);
// Spec: FR-159
const IDLE_UNLOAD_CHOICES = Object.freeze(["on", "off"]);
// Spec: IMPS-14
// Why: The default ports, for the programs that find a Board Server without a flag (mcp.js, client.js, board.js, setup.js).
const PORT_NAMES = Object.freeze(["port", "controlPort", "caPort", "lanPort"]);
const DEFAULT_PORTS = Object.freeze(Object.fromEntries(PORT_NAMES.map((name) => [name, settingOf(name).defaultValue])));

// Why: Flags that take no value, so a switch never eats the next flag (`--skips-board` FR-767, `--shows-link` FR-267,
// `--prepares-lan-mode` FR-047, `--checks-lan-mode` FR-064). `--lan` stays, so that server.js refuses the flag of 0.7.x.
const SWITCHES = new Set(["--lan", "--prepares-lan-mode", "--checks-lan-mode", "--skips-board", "--shows-link"]);

// @purity pure
function readFlags(argv) {
  const flags = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq > 0) flags.set(arg.slice(0, eq), arg.slice(eq + 1));
    else if (SWITCHES.has(arg)) flags.set(arg, "true");
    else {
      flags.set(arg, argv[i + 1]);
      i += 1;
    }
  }
  return flags;
}

// @purity pure
function settingOf(name) {
  return INTEGER_SETTINGS.find((setting) => setting.name === name);
}

// Summary: parsedInteger shall return { isValid: true, value } for a raw value within the range of `setting` (the default when raw is
// undefined), otherwise { isValid: false, message }.
// Spec: IMPS-14
// @purity pure
function parsedInteger(raw, setting) {
  if (raw === undefined) return { isValid: true, value: setting.defaultValue };
  const value = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
  if (!Number.isInteger(value) || value < setting.min || value > setting.max) {
    return { isValid: false, message: `${setting.flag} must be an integer from ${setting.min} to ${setting.max}` };
  }
  return { isValid: true, value };
}

// Summary: parsedSetting shall check one raw value of the integer setting `name` (for example a port from an environment variable).
// Spec: IMPS-14
// @purity pure
function parsedSetting(name, raw) {
  return parsedInteger(raw, settingOf(name));
}

// Spec: IMPS-14
// @purity pure
function parsedNumber(raw, setting) {
  if (raw === undefined) return { isValid: true, value: setting.defaultValue };
  const value = Number(raw);
  if (typeof raw !== "string" || raw.trim() === "" || !Number.isFinite(value) || value < setting.min || value > setting.max) {
    return { isValid: false, message: `${setting.flag} must be a number from ${setting.min} to ${setting.max}` };
  }
  return { isValid: true, value };
}

// Summary: parseConfig shall return { isValid: true, config } or { isValid: false, reason, message, logPath }.
// Spec: IMPS-14, FR-580
// Why: `tempDir` and `skillDir` are passed in so this function stays pure; `logPath` is in a failure too, for the log.
// Why: It knows the new flags only; each program turns the former ones into them first (former-names.js).
// @purity pure
function parseConfig(argv, tempDir, skillDir) {
  const flags = readFlags(argv);
  const dataRoot = path.resolve(flags.get("--data-root") || path.join(skillDir, ".data"));
  const logPath = path.join(dataRoot, "server.log");
  const retired = RETIRED_FLAGS.find((flag) => flags.has(flag));
  if (retired) return { isValid: false, reason: "InvalidConfig", message: `${retired} is no flag of the Board Server; LAN mode starts with board.js start-lan-mode`, logPath };
  const idleUnload = flags.has("--idle-unload") ? flags.get("--idle-unload") : "on";
  if (!IDLE_UNLOAD_CHOICES.includes(idleUnload)) {
    return { isValid: false, reason: "InvalidConfig", message: `--idle-unload must be ${IDLE_UNLOAD_CHOICES.join(" or ")}`, logPath };
  }
  const config = { dataRoot, logPath, isIdleUnloadOn: idleUnload === "on" };
  for (const setting of INTEGER_SETTINGS) {
    const result = parsedInteger(flags.get(setting.flag), setting);
    if (!result.isValid) return { isValid: false, reason: "InvalidConfig", message: result.message, logPath };
    config[setting.name] = result.value;
  }
  for (const setting of NUMBER_SETTINGS) {
    const result = parsedNumber(flags.get(setting.flag), setting);
    if (!result.isValid) return { isValid: false, reason: "InvalidConfig", message: result.message, logPath };
    config[setting.name] = result.value;
  }
  if (new Set(PORT_NAMES.map((name) => config[name])).size < PORT_NAMES.length) {
    return { isValid: false, reason: "InvalidConfig", message: "--port, --control-port, --ca-port, and --lan-port must differ", logPath };
  }
  config.screenshotDir = path.resolve(flags.get("--screenshot-dir") || path.join(tempDir, "gr-whiteboard"));
  return { isValid: true, config: Object.freeze(config) };
}

module.exports = { DEFAULT_PORTS, parseConfig, parsedSetting, readFlags };
