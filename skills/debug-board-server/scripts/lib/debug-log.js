"use strict";

// Summary: DebugLog (Adapter) appends one JSON line per debug event to `<Data Root>/debug.log`, always on, across restarts.
// Spec: FR-287, FR-868, FR-288, IMPS-546, FR-869, FR-291, FR-292
// Why: The log is apart from the Events (no token use, SoC); nothing of it goes to `server.log` or standard output.

const fs = require("fs");
const { dataLayout } = require("./board-folder");

const DEBUG_LOG_VERSION = 1;
// Spec: FR-288
const DEBUG_LOG_MAX_BYTES = 100 * 1024;
// Why: Only codes and names pass, never board text, a Token, a link, a path, or an error message (FR-869).
const NAME_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/;
const NAME_FIELDS = Object.freeze(["component", "event", "board", "tool", "kind", "errorCode", "where"]);
const NUMBER_FIELDS = Object.freeze(["durationMs", "count", "toolItemCount"]);
// Spec: IMPS-350, IMPS-546
// Why: These fields hold only true or false (OKPN); a count goes into `count`.
const FLAG_FIELDS = Object.freeze(["isScrollDeferred", "isScrolled"]);
// Spec: IMPS-546
const ERROR_NAME_PATTERN = /^[A-Za-z]{1,40}$/;
// Why: The event of a caught fault of the Board Server, and the prefix of the code of an event that a state machine
// of the Board Server cannot take in its state.
const FAULT_EVENT = "ErrorCaught";
const UNEXPECTED_EVENT_PREFIX = "UnexpectedIn";
// Why: The result code of a tool call that worked (IMPS-355).
const SUCCESS_CODE = "ok";
// Spec: IMPS-713, IMPS-714
// Why: An error that a Page caught is a failure that the Board Server lived through, so its line has the level of a failed request.
const PAGE_ERROR_EVENT = "pageError";

// Summary: debugLevelOf shall return the level of a debug line: `error` for a fault of the Board Server, `warn` for a
// failed request (a line with an error code other than `ok`) and for a `pageError` of a Page, and `info` for every other line.
// Spec: IMPS-713
// @purity pure
function debugLevelOf(record) {
  const code = record.errorCode;
  if (record.event === FAULT_EVENT || (typeof code === "string" && code.startsWith(UNEXPECTED_EVENT_PREFIX))) return "error";
  if ((typeof code === "string" && code !== SUCCESS_CODE) || record.event === PAGE_ERROR_EVENT) return "warn";
  return "info";
}

// Summary: debugRecord shall return the fields of the fixed list that pass their form, with `formatVersion` and `atMs`
// first and the `level` last; a field without a good value stays out.
// Spec: IMPS-546, IMPS-713, FR-869
// @purity pure
function debugRecord(fields, atMs) {
  const record = { formatVersion: DEBUG_LOG_VERSION, atMs };
  const input = fields && typeof fields === "object" ? fields : {};
  for (const name of NAME_FIELDS) {
    if (typeof input[name] === "string" && NAME_PATTERN.test(input[name])) record[name] = input[name];
  }
  if (typeof input.errorName === "string" && ERROR_NAME_PATTERN.test(input.errorName)) record.errorName = input.errorName;
  for (const name of NUMBER_FIELDS) {
    if (typeof input[name] === "number" && Number.isFinite(input[name])) record[name] = input[name];
  }
  for (const name of FLAG_FIELDS) {
    if (typeof input[name] === "boolean") record[name] = input[name];
  }
  record.level = debugLevelOf(record);
  return record;
}

// Summary: faultCodeOf shall return the code of a caught error, or its class name, as a word that the log takes.
// Spec: FR-869
// Why: An error message can hold Board text or a path, so it never goes into the log.
// @purity pure
function faultCodeOf(error) {
  const words = [error && error.code, error && error.name];
  return words.find((word) => typeof word === "string" && NAME_PATTERN.test(word)) || "Error";
}

// @purity semi-pure-mutable
function readFileSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch (error) {
    return 0;
  }
}

// Summary: createDebugLog shall return { write, failureCount }; `write` never throws.
// Spec: FR-287, FR-288, FR-292, FR-1111, FR-1172
// Why: `clock` is a function that returns epoch ms; `options.fileOps` replaces the file calls in tests.
// Why: With `options.isOff` nothing is written, because a file of the user keeps the name of the log.
// @purity non-pure
function createDebugLog(dataRoot, clock, options = {}) {
  const layout = dataLayout(dataRoot);
  const fileOps = { appendFileSync: fs.appendFileSync, renameSync: fs.renameSync, ...options.fileOps };
  const maxBytes = options.maxBytes || DEBUG_LOG_MAX_BYTES;
  let size = readFileSize(layout.debugLog);
  let failures = 0;

  return Object.freeze({
    // Summary: write shall append one line, after it renames `debug.log` to `debug.1.log` when the line would take it over the limit.
    // Spec: FR-288, FR-292, FR-1172
    // @purity non-pure
    write(fields) {
      if (options.isOff) return false;
      try {
        const line = JSON.stringify(debugRecord(fields, clock())) + "\n";
        const bytes = Buffer.byteLength(line, "utf8");
        if (size > 0 && size + bytes > maxBytes) {
          fileOps.renameSync(layout.debugLog, layout.debugLogOld);
          size = 0;
        }
        fileOps.appendFileSync(layout.debugLog, line, "utf8");
        size += bytes;
        return true;
      } catch (error) {
        failures += 1;
        size = readFileSize(layout.debugLog);
        return false;
      }
    },
    // @purity semi-pure-mutable
    failureCount() {
      return failures;
    },
  });
}

module.exports = { DEBUG_LOG_MAX_BYTES, createDebugLog, debugLevelOf, debugRecord, faultCodeOf };
