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
const NAME_FIELDS = Object.freeze(["source", "event", "board", "tool", "kind", "code"]);
const NUMBER_FIELDS = Object.freeze(["durationMs", "count"]);
const FLAG_FIELDS = Object.freeze(["held", "moved"]);

// Summary: debugRecord shall return the fields of FR-289 that pass their form, with `v` and `atMs` first.
// Spec: IMPS-546, FR-869
// Why: `held` and `moved` take a boolean or a count.
// @purity pure
function debugRecord(fields, atMs) {
  const record = { v: DEBUG_LOG_VERSION, atMs };
  const input = fields && typeof fields === "object" ? fields : {};
  for (const name of NAME_FIELDS) {
    if (typeof input[name] === "string" && NAME_PATTERN.test(input[name])) record[name] = input[name];
  }
  for (const name of NUMBER_FIELDS) {
    if (typeof input[name] === "number" && Number.isFinite(input[name])) record[name] = input[name];
  }
  for (const name of FLAG_FIELDS) {
    const value = input[name];
    if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) record[name] = value;
  }
  return record;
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
// Spec: FR-287, FR-288, FR-292
// Why: `clock` is a function that returns epoch ms; `options.fileOps` replaces the file calls in tests.
// @purity non-pure
function createDebugLog(dataRoot, clock, options = {}) {
  const layout = dataLayout(dataRoot);
  const fileOps = { appendFileSync: fs.appendFileSync, renameSync: fs.renameSync, ...options.fileOps };
  const maxBytes = options.maxBytes || DEBUG_LOG_MAX_BYTES;
  let size = readFileSize(layout.debugLog);
  let failures = 0;

  return Object.freeze({
    // Summary: write shall append one line, after it renames `debug.log` to `debug.1.log` when the line would take it over the limit.
    // Spec: FR-288, FR-292
    // @purity non-pure
    write(fields) {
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

module.exports = { DEBUG_LOG_MAX_BYTES, createDebugLog, debugRecord };
