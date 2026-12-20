"use strict";

// Summary: Config reads the Server settings from command-line flags (5.1 of the spec).
// Spec: FR-237, FR-254, FR-423, FR-580

const path = require("path");

const INTEGER_SETTINGS = Object.freeze([
  { name: "port", flag: "--port", defaultValue: 47830, min: 1024, max: 65535 },
  { name: "controlPort", flag: "--control-port", defaultValue: 47831, min: 1024, max: 65535 },
  // Why: LAN mode only; plain http with only GET /ca.crt, for an iPad to install the CA (0.7.1, FR-166).
  { name: "caPort", flag: "--ca-port", defaultValue: 47832, min: 1024, max: 65535 },
  { name: "tickMs", flag: "--tick-ms", defaultValue: 250, min: 50, max: 10000 },
  { name: "settleMs", flag: "--settle-ms", defaultValue: 1500, min: 0, max: 60000 },
  { name: "saveMs", flag: "--save-ms", defaultValue: 3000, min: 100, max: 600000 },
  { name: "jobTimeoutMs", flag: "--job-timeout-ms", defaultValue: 15000, min: 1000, max: 120000 },
  { name: "maxTextChars", flag: "--max-text-chars", defaultValue: 2000, min: 1, max: 20000 },
  // Spec: FR-254
  { name: "answerGapPx", flag: "--answer-gap-px", defaultValue: 8, min: 0, max: 1000 },
  { name: "answerIndentPx", flag: "--answer-indent-px", defaultValue: 170, min: 0, max: 2000 },
  { name: "undoDepth", flag: "--undo-depth", defaultValue: 20, min: 1, max: 100 },
  // Why: Unload a Board after this many minutes without a touch; 0 never (R-039, FR-159).
  { name: "idleStopMin", flag: "--idle-stop-min", defaultValue: 60, min: 0, max: 1440 },
  // Why: For tests, the idle time in ms; above 0 it wins over --idle-stop-min.
  { name: "idleStopMs", flag: "--idle-stop-ms", defaultValue: 0, min: 0, max: 86400000 },
  // Spec: FR-237, FR-752
  { name: "emptyStopMs", flag: "--empty-stop-ms", defaultValue: 60000, min: 1000, max: 600000 },
]);

// Spec: FR-423, FR-918
const NUMBER_SETTINGS = Object.freeze([
  { name: "lineHeight", flag: "--line-height", defaultValue: 1.6, min: 1, max: 3 },
]);

// Why: Flags that take no value, so a switch never eats the next flag (`--no-board` FR-767, `--show-link` FR-267).
const SWITCHES = new Set(["--lan", "--check", "--no-board", "--show-link"]);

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

// Spec: IMPS-14
// @purity pure
function parseInteger(raw, setting) {
  if (raw === undefined) return { ok: true, value: setting.defaultValue };
  const value = Number(raw);
  if (!Number.isInteger(value) || value < setting.min || value > setting.max) {
    return { ok: false, message: `${setting.flag} must be an integer from ${setting.min} to ${setting.max}` };
  }
  return { ok: true, value };
}

// Spec: IMPS-14
// @purity pure
function parseNumber(raw, setting) {
  if (raw === undefined) return { ok: true, value: setting.defaultValue };
  const value = Number(raw);
  if (typeof raw !== "string" || raw.trim() === "" || !Number.isFinite(value) || value < setting.min || value > setting.max) {
    return { ok: false, message: `${setting.flag} must be a number from ${setting.min} to ${setting.max}` };
  }
  return { ok: true, value };
}

// Summary: parseConfig shall return { ok: true, config } or { ok: false, reason, message, logPath }.
// Spec: IMPS-14, FR-580
// Why: `tempDir` and `skillDir` are passed in so this function stays pure; `logPath` is in a failure too, for the log.
// Why: `dataRoot` is the Data Root of 5.4; `dataDir` keeps the same folder for the callers of 0.7.15 and the status reply.
// @purity pure
function parseConfig(argv, tempDir, skillDir) {
  const flags = readFlags(argv);
  const dataRoot = path.resolve(flags.get("--data") || path.join(skillDir, ".data"));
  const logPath = path.join(dataRoot, "server.log");
  const config = { dataRoot, dataDir: dataRoot, logPath, lan: flags.get("--lan") === "true" };
  for (const setting of INTEGER_SETTINGS) {
    const result = parseInteger(flags.get(setting.flag), setting);
    if (!result.ok) return { ok: false, reason: "InvalidConfig", message: result.message, logPath };
    config[setting.name] = result.value;
  }
  for (const setting of NUMBER_SETTINGS) {
    const result = parseNumber(flags.get(setting.flag), setting);
    if (!result.ok) return { ok: false, reason: "InvalidConfig", message: result.message, logPath };
    config[setting.name] = result.value;
  }
  if (new Set([config.port, config.controlPort, config.caPort]).size < 3) {
    return { ok: false, reason: "InvalidConfig", message: "--port, --control-port, and --ca-port must differ", logPath };
  }
  config.shotDir = path.resolve(flags.get("--shot-dir") || path.join(tempDir, "gr-whiteboard"));
  return { ok: true, config: Object.freeze(config) };
}

module.exports = { parseConfig, readFlags };
