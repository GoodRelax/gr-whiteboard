"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { KEPT_SENDS, createSentLog, sendsSince } = require("../../skills/debug-board-server/scripts/lib/sent-log");
const { boardFolderPaths } = require("../../skills/debug-board-server/scripts/lib/board-folder");

// @purity non-pure
function makeFolder() {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wbs-sends-")), "board");
  fs.mkdirSync(folder);
  return folder;
}

// @purity non-pure
function sentEvent(index) {
  return { v: 1, event: "MessagesSent", messages: [{ id: `m${index}`, text: `t${index}` }], changes: [], atMs: 1000 + index };
}

// Spec: IMPS-336, IMPS-337
test("the log keeps the last 20 Sends, and readSince counts the lost ones", () => {
  assert.equal(KEPT_SENDS, 20);
  const paths = boardFolderPaths(makeFolder());
  const log = createSentLog(() => paths, () => 1);
  assert.equal(log.sendCount(), 0);
  assert.deepEqual(log.readSince(0), { sends: [], lost: 0 });
  for (let index = 1; index <= 25; index += 1) assert.equal(log.append(sentEvent(index)).seq, index);
  assert.equal(log.sendCount(), 25);
  const all = log.readSince(0);
  assert.deepEqual(all.sends.map((send) => send.seq), Array.from({ length: 20 }, (_, i) => i + 6));
  assert.equal(all.lost, 5);
  assert.equal(log.readSince(3).lost, 2);
  assert.equal(log.readSince(5).lost, 0);
  assert.equal(log.readSince(10).sends.length, 15);
  assert.deepEqual(log.readSince(25), { sends: [], lost: 0 });
  assert.deepEqual(log.readSince(40), { sends: [], lost: 0 });
  const file = JSON.parse(fs.readFileSync(paths.sends, "utf8"));
  assert.equal(file.v, 1);
  assert.equal(file.sendCount, 25);
  assert.equal(file.sends.length, 20);
  assert.deepEqual(Object.keys(file.sends[0]).sort(), ["atMs", "sent", "seq"]);
  assert.equal("v" in file.sends[0].sent, false);
  assert.equal("atMs" in file.sends[0].sent, false);
  assert.equal(file.sends[0].sent.event, "MessagesSent");
});

// Spec: IMPS-338
test("readAt finds a kept Send by its atMs, or gives null", () => {
  const paths = boardFolderPaths(makeFolder());
  const log = createSentLog(() => paths);
  log.append(sentEvent(1));
  log.append(sentEvent(2));
  assert.equal(log.readAt(1002).seq, 2);
  assert.equal(log.readAt(1002).sent.messages[0].text, "t2");
  assert.equal(log.readAt(999), null);
});

// Spec: IMPS-336, IMPS-340
test("a new log reads sends.json, so the count goes on after a restart", () => {
  const paths = boardFolderPaths(makeFolder());
  const first = createSentLog(() => paths);
  for (let index = 1; index <= 22; index += 1) first.append(sentEvent(index));
  const second = createSentLog(() => paths);
  assert.equal(second.sendCount(), 22);
  assert.equal(second.append(sentEvent(23)).seq, 23);
  assert.equal(second.readSince(0).lost, 3);
});

// Spec: IMPS-542, IMPS-345, IMPS-346
test("sends.json with no v reads as v 1; a newer v stops the load and stays as it is (R-277)", () => {
  const paths = boardFolderPaths(makeFolder());
  fs.writeFileSync(paths.sends, JSON.stringify({ sendCount: 3, sends: [{ seq: 3, atMs: 5, sent: { event: "MessagesSent" } }] }));
  const log = createSentLog(() => paths);
  assert.equal(log.sendCount(), 3);
  assert.equal(log.readSince(0).lost, 2);
  const newer = JSON.stringify({ v: 2, sendCount: 9, sends: [] });
  fs.writeFileSync(paths.sends, newer);
  assert.throws(() => createSentLog(() => paths), { code: "UnsupportedDataVersion" });
  assert.equal(fs.readFileSync(paths.sends, "utf8"), newer);
});

test("a broken sends.json is kept aside with a warning, and the log starts empty", () => {
  const paths = boardFolderPaths(makeFolder());
  fs.writeFileSync(paths.sends, "{");
  const log = createSentLog(() => paths, () => 77);
  assert.equal(log.sendCount(), 0);
  assert.ok(fs.existsSync(`${paths.sends}.broken-77`));
  assert.equal(log.takeWarnings().length, 1);
});

// Spec: IMPS-336, ADR-013
test("a failed write still counts the Send; flush writes it later, into the current Board Folder", () => {
  const folder = makeFolder();
  let paths = boardFolderPaths(path.join(folder, "missing"));
  const log = createSentLog(() => paths);
  assert.throws(() => log.append(sentEvent(1)));
  assert.equal(log.sendCount(), 1, "the Send still counts, so unread=N stays right");
  paths = boardFolderPaths(folder);
  log.flush();
  assert.equal(JSON.parse(fs.readFileSync(paths.sends, "utf8")).sendCount, 1);
  log.append(sentEvent(2));
  assert.equal(JSON.parse(fs.readFileSync(paths.sends, "utf8")).sends.length, 2);
});

// Spec: IMPS-337
test("sendsSince treats a bad since as 0", () => {
  const records = [{ seq: 4, atMs: 1, sent: {} }, { seq: 5, atMs: 2, sent: {} }];
  assert.deepEqual(sendsSince(records, 5, -1), { sends: records, lost: 3 });
  assert.deepEqual(sendsSince(records, 5, Number.NaN), { sends: records, lost: 3 });
  assert.deepEqual(sendsSince([], 4, 1), { sends: [], lost: 3 });
});
