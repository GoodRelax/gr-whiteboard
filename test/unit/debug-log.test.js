"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DEBUG_LOG_MAX_BYTES, createDebugLog, debugRecord } = require("../../skills/debug-board-server/scripts/lib/debug-log");
const { createEventSink, redact } = require("../../skills/debug-board-server/scripts/lib/event-sink");

// @purity non-pure
function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wbs-debug-"));
}

// @purity semi-pure-mutable
function readLines(filePath) {
  return fs.readFileSync(filePath, "utf8").split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line));
}

// Spec: IMPS-546, FR-869
test("a debug line holds only the fields of the fixed list, and only codes and names", () => {
  const record = debugRecord({
    source: "page", event: "scroll", board: "plan", tool: "draw_table", kind: "edit", code: "ItemBusy",
    durationMs: 12, count: 3, held: true, moved: 40,
    text: "board text", token: "secret-token", path: "a/b.svg", message: "an error message", v: 7, atMs: 1,
  }, 500);
  assert.deepEqual(record, {
    v: 1, atMs: 500, source: "page", event: "scroll", board: "plan", tool: "draw_table", kind: "edit", code: "ItemBusy",
    durationMs: 12, count: 3, held: true, moved: 40,
  });
  assert.deepEqual(debugRecord({ code: "has a space", tool: "x".repeat(65), count: "3", held: "yes" }, 1), { v: 1, atMs: 1 });
  assert.deepEqual(debugRecord(null, 2), { v: 1, atMs: 2 });
});

// Spec: FR-287
test("write appends one JSON line per event to <Data Root>/debug.log", () => {
  const root = makeRoot();
  const log = createDebugLog(root, () => 9);
  assert.equal(log.write({ source: "server", event: "BoardLoaded", board: "a" }), true);
  assert.equal(log.write({ source: "mcp", tool: "read_board", durationMs: 4 }), true);
  assert.deepEqual(readLines(path.join(root, "debug.log")), [
    { v: 1, atMs: 9, source: "server", event: "BoardLoaded", board: "a" },
    { v: 1, atMs: 9, source: "mcp", tool: "read_board", durationMs: 4 },
  ]);
  createDebugLog(root, () => 10).write({ event: "again" });
  assert.equal(readLines(path.join(root, "debug.log")).length, 3, "the log goes on across restarts");
});

// Spec: FR-288
test("debug.log becomes debug.1.log before a write that takes it over 100 kB", () => {
  assert.equal(DEBUG_LOG_MAX_BYTES, 100 * 1024);
  const root = makeRoot();
  const logPath = path.join(root, "debug.log");
  const oldPath = path.join(root, "debug.1.log");
  fs.writeFileSync(oldPath, "older\n");
  const log = createDebugLog(root, () => 1234567890123);
  const lineBytes = Buffer.byteLength(JSON.stringify(debugRecord({ event: "scroll", count: 1 }, 1234567890123)) + "\n");
  const fitting = Math.floor(DEBUG_LOG_MAX_BYTES / lineBytes);
  for (let index = 0; index < fitting; index += 1) log.write({ event: "scroll", count: 1 });
  assert.equal(fs.statSync(logPath).size, fitting * lineBytes);
  assert.ok(fs.statSync(logPath).size + lineBytes > DEBUG_LOG_MAX_BYTES, "the next line would pass the edge");
  assert.equal(fs.readFileSync(oldPath, "utf8"), "older\n", "no rotation while the file stays at or under the edge");
  log.write({ event: "scroll", count: 2 });
  assert.equal(fs.statSync(oldPath).size, fitting * lineBytes, "the old debug.1.log was replaced");
  assert.deepEqual(readLines(logPath), [{ v: 1, atMs: 1234567890123, event: "scroll", count: 2 }]);
});

// Spec: FR-288
test("a new log starts from the size of the file on disk", () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, "debug.log"), "x".repeat(DEBUG_LOG_MAX_BYTES - 5));
  createDebugLog(root, () => 1).write({ event: "e" });
  assert.equal(fs.statSync(path.join(root, "debug.1.log")).size, DEBUG_LOG_MAX_BYTES - 5);
});

// Spec: FR-292
test("a failing write never throws, and the next write goes on", () => {
  const root = makeRoot();
  let isFull = true;
  const appendFileSync = (...args) => {
    if (isFull) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    fs.appendFileSync(...args);
  };
  const log = createDebugLog(root, () => 1, { fileOps: { appendFileSync } });
  assert.equal(log.write({ event: "a" }), false);
  assert.equal(log.failureCount(), 1);
  isFull = false;
  assert.equal(log.write({ event: "b" }), true);
  const missing = createDebugLog(path.join(root, "no", "such"), () => 1);
  assert.equal(missing.write({ event: "c" }), false);
});

// Spec: FR-060
test("an Event of one Board carries board, also after a rename", () => {
  const lines = [];
  const sink = createEventSink({ write: (line) => lines.push(line), nowMs: () => 7 });
  sink.emit({ event: "ServerReady", port: 1 });
  let boardId = "a";
  const boardSink = sink.forBoard(() => boardId);
  boardSink.emit({ event: "BoardLoaded", title: "A" });
  boardId = "b";
  boardSink.emit({ event: "PageJoined", pageCount: 1 });
  sink.forBoard("c").emit({ event: "BoardUnloaded", reason: "idle" });
  assert.deepEqual(lines.map((line) => JSON.parse(line)), [
    { v: 1, event: "ServerReady", port: 1, atMs: 7 },
    { v: 1, event: "BoardLoaded", title: "A", board: "a", atMs: 7 },
    { v: 1, event: "PageJoined", pageCount: 1, board: "b", atMs: 7 },
    { v: 1, event: "BoardUnloaded", reason: "idle", board: "c", atMs: 7 },
  ]);
});

// Spec: FR-966, NFR-005
test("an Event with its own atMs keeps it, and emit returns the written line without secrets", () => {
  const lines = [];
  const sink = createEventSink({ write: (line) => lines.push(line), nowMs: () => 7, secrets: ["TOKENONE1234567890"] });
  const own = sink.forBoard("a").emit({ event: "MessagesSent", atMs: 5, note: "TOKENONE1234567890" });
  assert.equal(`${own}\n`, lines[0]);
  assert.deepEqual(JSON.parse(own), { v: 1, event: "MessagesSent", atMs: 5, note: "[redacted]", board: "a" });
  assert.equal(JSON.parse(sink.emit({ event: "ServerReady", atMs: null })).atMs, 7, "an atMs that is no number gets the clock");
});

// Spec: NFR-005
test("every Token is removed, also one added after the start, the longest first", () => {
  const lines = [];
  const secrets = ["TOKENONE1234567890"];
  const sink = createEventSink({ write: (line) => lines.push(line), nowMs: () => 1, secrets });
  sink.addSecret("TOKENTWO1234567890");
  secrets.push("TOKENTHREE12345678");
  sink.emit({ event: "BoardWarning", message: "TOKENONE1234567890 TOKENTWO1234567890 TOKENTHREE12345678" });
  assert.equal(JSON.parse(lines[0]).message, "[redacted] [redacted] [redacted]");
  assert.equal(redact("abcdef", ["abc", "abcdef"]), "[redacted]");
  assert.equal(redact("text", ["", null]), "text");
});
