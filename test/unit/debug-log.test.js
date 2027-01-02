"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DEBUG_LOG_MAX_BYTES, createDebugLog, debugLevelOf, debugRecord } = require("../../skills/debug-board-server/scripts/lib/debug-log");
const { faultCodeOf } = require("../../skills/debug-board-server/scripts/lib/app-error");
const { EVENT_LEVELS, createEventSink, eventLevelOf, redact } = require("../../skills/debug-board-server/scripts/lib/event-sink");

// @purity non-pure
function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wbs-debug-"));
}

// @purity semi-pure-mutable
function readLines(filePath) {
  return fs.readFileSync(filePath, "utf8").split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line));
}

// Spec: IMPS-546, FR-869
test("given an event with texts, secrets, and fields outside the fixed list, when the debug line is made, then it holds only the fields of the fixed list", () => {
  const record = debugRecord({
    component: "page", event: "scroll", board: "plan", tool: "draw_table", kind: "edit", errorCode: "ItemBusy",
    durationMs: 12, count: 3, toolItemCount: 6, isScrollDeferred: true, isScrolled: false, where: "paste", errorName: "TypeError",
    text: "board text", token: "secret-token", path: "a/b.svg", message: "an error message", formatVersion: 7, atMs: 1,
  }, 500);
  assert.deepEqual(record, {
    formatVersion: 1, atMs: 500, component: "page", event: "scroll", board: "plan", tool: "draw_table", kind: "edit", errorCode: "ItemBusy",
    where: "paste", errorName: "TypeError", durationMs: 12, count: 3, toolItemCount: 6, isScrollDeferred: true, isScrolled: false, level: "warn",
  });
});

// Spec: IMPS-546, FR-869
test("given fields whose values are no code, no name, or of the wrong type, or no event at all, when the debug line is made, then those fields stay out", () => {
  assert.deepEqual(debugRecord({ errorCode: "has a space", tool: "x".repeat(65), count: "3", isScrollDeferred: "yes", errorName: "Type Error" }, 1), { formatVersion: 1, atMs: 1, level: "info" });
  assert.deepEqual(debugRecord(null, 2), { formatVersion: 1, atMs: 2, level: "info" });
});

// Spec: IMPS-350, IMPS-546
test("given a count in isScrolled or isScrollDeferred, when the line is made, then the field stays out", () => {
  assert.deepEqual(debugRecord({ event: "scroll", isScrolled: 40, isScrollDeferred: 1 }, 3), { formatVersion: 1, atMs: 3, event: "scroll", level: "info" });
});

// Spec: IMPS-713
test("given a fault of the Board Server, when the level of the debug line is chosen, then the level is error", () => {
  assert.equal(debugLevelOf({ component: "BoardApi", event: "ErrorCaught", errorCode: "TypeError" }), "error");
  assert.equal(debugLevelOf({ component: "RunLoadedBoard", event: "TimerExpired", errorCode: "UnexpectedInStopped" }), "error");
});

// Spec: IMPS-713
test("given a failed request of a tool or a Page, when the level of the debug line is chosen, then the level is warn", () => {
  assert.equal(debugLevelOf({ component: "mcp", tool: "read_board", errorCode: "UnknownBoard" }), "warn");
  assert.equal(debugLevelOf({ component: "page", event: "job", errorCode: "JobFailed" }), "warn");
});

// Spec: IMPS-713
test("given a line with the code ok or with no error code, when the level of the debug line is chosen, then the level is info", () => {
  assert.equal(debugLevelOf({ component: "mcp", tool: "read_board", errorCode: "ok" }), "info");
  assert.equal(debugLevelOf({ component: "page", event: "scroll", isScrolled: true }), "info");
});

// Spec: IMPS-713, IMPS-714
test("given a pageError of a Page with no error code, when the debug line is made, then its level is warn", () => {
  assert.equal(debugLevelOf({ component: "page", event: "pageError", where: "paste", errorName: "TypeError" }), "warn");
});

// Spec: IMPS-713
test("given event.schema.json, when the table EVENT_LEVELS is read, then it holds every Event kind of the schema with a level of the schema", () => {
  const schema = require("../../docs/schema/event.schema.json");
  const kinds = schema.oneOf.map((each) => each.$ref.split("/").pop()).sort();
  assert.deepEqual(Object.keys(EVENT_LEVELS).sort(), kinds);
  for (const level of Object.values(EVENT_LEVELS)) assert.ok(schema.$defs.level.enum.includes(level), level);
});

// Spec: IMPS-713
test("given known Event kinds, when eventLevelOf reads them, then each gets the level of the Events table of the spec", () => {
  assert.deepEqual(["ServerFailed", "SaveFailed", "AnswerFailed", "WatchLost", "PageJoined"].map(eventLevelOf), ["error", "error", "warn", "warn", "info"]);
});

// Spec: IMPS-713
test("given an Event kind outside the Events table, when eventLevelOf reads it, then the level is error", () => {
  assert.equal(eventLevelOf("NotAnEvent"), "error", "a kind outside 5.6 stays visible");
});

// Spec: FR-287, FR-1111
test("given a debug log that is off, when an event is written, then nothing is written", () => {
  const root = makeRoot();
  const log = createDebugLog(root, () => 9, { isOff: true });
  assert.equal(log.write({ component: "server", event: "BoardLoaded" }), false);
  assert.deepEqual(fs.readdirSync(root), []);
});

// Summary: debugLogWithTwoLines shall make a Data Root whose debug.log holds two lines and return the root.
// @purity non-pure
function debugLogWithTwoLines() {
  const root = makeRoot();
  const log = createDebugLog(root, () => 9);
  assert.equal(log.write({ component: "server", event: "BoardLoaded", board: "a" }), true);
  assert.equal(log.write({ component: "mcp", tool: "read_board", durationMs: 4 }), true);
  return root;
}

// Spec: FR-287
test("given a debug log, when two events are written, then <Data Root>/debug.log holds one JSON line per event", () => {
  const root = debugLogWithTwoLines();
  assert.deepEqual(readLines(path.join(root, "debug.log")), [
    { formatVersion: 1, atMs: 9, component: "server", event: "BoardLoaded", board: "a", level: "info" },
    { formatVersion: 1, atMs: 9, component: "mcp", tool: "read_board", durationMs: 4, level: "info" },
  ]);
});

// Spec: FR-287
test("given a debug.log of an earlier run, when a new debug log writes an event, then the line is added after the old lines", () => {
  const root = debugLogWithTwoLines();
  createDebugLog(root, () => 10).write({ event: "again" });
  assert.equal(readLines(path.join(root, "debug.log")).length, 3, "the log goes on across restarts");
});

// Spec: FR-288
test("given a debug.log at the edge of 100 kB, when the next line would pass the edge, then debug.log becomes debug.1.log before the write", () => {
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
  assert.deepEqual(readLines(logPath), [{ formatVersion: 1, atMs: 1234567890123, event: "scroll", count: 2, level: "info" }]);
});

// Spec: FR-288
test("given a debug.log near 100 kB on the disk, when a new debug log writes, then it counts the size of the file and turns it into debug.1.log", () => {
  const root = makeRoot();
  fs.writeFileSync(path.join(root, "debug.log"), "x".repeat(DEBUG_LOG_MAX_BYTES - 5));
  createDebugLog(root, () => 1).write({ event: "e" });
  assert.equal(fs.statSync(path.join(root, "debug.1.log")).size, DEBUG_LOG_MAX_BYTES - 5);
});

// Summary: fullDiskLog shall make a debug log whose writes fail with ENOSPC until the returned setFull(false) is called.
// @purity non-pure
function fullDiskLog() {
  const root = makeRoot();
  let isFull = true;
  const appendFileSync = (...args) => {
    if (isFull) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
    fs.appendFileSync(...args);
  };
  const log = createDebugLog(root, () => 1, { fileOps: { appendFileSync } });
  return { log, setFull: (value) => { isFull = value; } };
}

// Spec: FR-292
test("given a full disk, when a line is written, then write returns false without a throw and counts the failure", () => {
  const { log } = fullDiskLog();
  assert.equal(log.write({ event: "a" }), false);
  assert.equal(log.failureCount(), 1);
});

// Spec: FR-292
test("given a write that failed, when the disk has room again, then the next write goes on", () => {
  const { log, setFull } = fullDiskLog();
  log.write({ event: "a" });
  setFull(false);
  assert.equal(log.write({ event: "b" }), true);
});

// Spec: FR-292
test("given a Data Root that does not exist, when a line is written, then write returns false without a throw", () => {
  const missing = createDebugLog(path.join(makeRoot(), "no", "such"), () => 1);
  assert.equal(missing.write({ event: "c" }), false);
});

// Spec: FR-060
test("given an Event sink for one Board, when the Board is renamed between two Events, then each Event carries the board of its time", () => {
  const lines = [];
  const sink = createEventSink({ write: (line) => lines.push(line), nowMs: () => 7 });
  sink.emit({ event: "ServerStarted", port: 1 });
  let boardId = "a";
  const boardSink = sink.forBoard(() => boardId);
  boardSink.emit({ event: "BoardLoaded", title: "A" });
  boardId = "b";
  boardSink.emit({ event: "PageJoined", openPageCount: 1 });
  sink.forBoard("c").emit({ event: "BoardUnloaded", reason: "idle" });
  assert.deepEqual(lines.map((line) => JSON.parse(line)), [
    { formatVersion: 2, event: "ServerStarted", port: 1, atMs: 7, level: "info" },
    { formatVersion: 2, event: "BoardLoaded", title: "A", board: "a", atMs: 7, level: "info" },
    { formatVersion: 2, event: "PageJoined", openPageCount: 1, board: "b", atMs: 7, level: "info" },
    { formatVersion: 2, event: "BoardUnloaded", reason: "idle", board: "c", atMs: 7, level: "info" },
  ]);
});

// Spec: FR-966, NFR-005
test("given an Event with its own atMs and a secret, when it is emitted, then emit returns the written line with that atMs and without the secret", () => {
  const lines = [];
  const sink = createEventSink({ write: (line) => lines.push(line), nowMs: () => 7, secrets: ["TOKENONE1234567890"] });
  const own = sink.forBoard("a").emit({ event: "MessagesSent", atMs: 5, note: "TOKENONE1234567890" });
  assert.equal(`${own}\n`, lines[0]);
  assert.deepEqual(JSON.parse(own), { formatVersion: 2, event: "MessagesSent", atMs: 5, note: "[redacted]", board: "a", level: "info" });
});

// Spec: FR-966
test("given an Event whose atMs is no number, when it is emitted, then the line gets the time of the clock", () => {
  const sink = createEventSink({ write: () => {}, nowMs: () => 7 });
  assert.equal(JSON.parse(sink.emit({ event: "ServerStarted", atMs: null })).atMs, 7, "an atMs that is no number gets the clock");
});

// Spec: NFR-005
test("given Tokens of the start, one added by addSecret, and one pushed later, when an Event holds them, then every Token is removed", () => {
  const lines = [];
  const secrets = ["TOKENONE1234567890"];
  const sink = createEventSink({ write: (line) => lines.push(line), nowMs: () => 1, secrets });
  sink.addSecret("TOKENTWO1234567890");
  secrets.push("TOKENTHREE12345678");
  sink.emit({ event: "BoardFileSetAside", problemText: "TOKENONE1234567890 TOKENTWO1234567890 TOKENTHREE12345678" });
  assert.equal(JSON.parse(lines[0]).problemText, "[redacted] [redacted] [redacted]");
});

// Spec: NFR-005
test("given a secret that holds a shorter secret, when redact runs, then the longest secret is removed first", () => {
  assert.equal(redact("abcdef", ["abc", "abcdef"]), "[redacted]");
});

// Spec: NFR-005
test("given an empty secret or null, when redact runs, then the text stays as it is", () => {
  assert.equal(redact("text", ["", null]), "text");
});

// Spec: FR-869
test("given an error, when faultCodeOf reads it, then it takes the code or the class of the error and never its message", () => {
  assert.equal(faultCodeOf(Object.assign(new Error("secret text"), { code: "ENOSPC" })), "ENOSPC");
  assert.equal(faultCodeOf(new TypeError("secret text")), "TypeError");
  for (const odd of [null, undefined, "text", {}, { code: "a b", name: "c\nd" }]) assert.equal(faultCodeOf(odd), "Error");
});
