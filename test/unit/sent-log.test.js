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
  return { formatVersion: 2, event: "MessagesSent", messages: [{ id: `m${index}`, text: `t${index}` }], boardChanges: [], atMs: 1000 + index };
}

// Summary: logWithSends shall make a Sent Log in a new Board Folder, append the given number of Sends, and return the log and its paths.
// @purity non-pure
function logWithSends(count) {
  const paths = boardFolderPaths(makeFolder());
  const log = createSentLog(() => paths, () => 1);
  for (let index = 1; index <= count; index += 1) log.append(sentEvent(index));
  return { log, paths };
}

// Spec: IMPS-336, IMPS-337
test("given an empty log, when 25 Sends are appended, then the log counts all 25 by seq and keeps only the last 20", () => {
  assert.equal(KEPT_SENDS, 20);
  const paths = boardFolderPaths(makeFolder());
  const log = createSentLog(() => paths, () => 1);
  assert.equal(log.sendLogSummary().sendCount, 0);
  assert.deepEqual(log.readSince(0), { sends: [], expiredSendCount: 0 });
  for (let index = 1; index <= 25; index += 1) assert.equal(log.append(sentEvent(index)).seq, index);
  assert.equal(log.sendLogSummary().sendCount, 25);
  assert.deepEqual(log.readSince(0).sends.map((send) => send.seq), Array.from({ length: 20 }, (_, index) => index + 6));
});

// Spec: IMPS-337
test("given a log of 25 Sends with the last 20 kept, when readSince reads from a count, then it gives the Sends after the count and the number of lost ones", () => {
  const { log } = logWithSends(25);
  assert.equal(log.readSince(0).expiredSendCount, 5);
  assert.equal(log.readSince(3).expiredSendCount, 2);
  assert.equal(log.readSince(5).expiredSendCount, 0);
  assert.equal(log.readSince(10).sends.length, 15);
  assert.deepEqual(log.readSince(25), { sends: [], expiredSendCount: 0 });
  assert.deepEqual(log.readSince(40), { sends: [], expiredSendCount: 0 });
});

// Spec: IMPS-336
test("given a log of 25 Sends, when sends.json is read, then it holds version 1, the count, and 20 records of seq, atMs, isShown, and the sent content without its own version and time", () => {
  const { paths } = logWithSends(25);
  const file = JSON.parse(fs.readFileSync(paths.sends, "utf8"));
  assert.equal(file.formatVersion, 1);
  assert.equal(file.sendCount, 25);
  assert.equal(file.sends.length, 20);
  assert.deepEqual(Object.keys(file.sends[0]).sort(), ["atMs", "isShown", "sentContent", "seq"]);
  assert.equal("formatVersion" in file.sends[0].sentContent, false);
  assert.equal("atMs" in file.sends[0].sentContent, false);
  assert.equal(file.sends[0].sentContent.event, "MessagesSent");
});

// Spec: IMPS-337
test("given a log of 25 Sends, when readSince replies, then each Send holds seq, atMs, and the sent content, and not isShown", () => {
  const { log } = logWithSends(25);
  assert.deepEqual(Object.keys(log.readSince(0).sends[0]).sort(), ["atMs", "sentContent", "seq"], "a reply does not tell isShown");
});

// Spec: IMPS-338
test("given two kept Sends, when readAt looks for an atMs, then it finds the Send of that atMs, or gives null", () => {
  const paths = boardFolderPaths(makeFolder());
  const log = createSentLog(() => paths);
  log.append(sentEvent(1));
  log.append(sentEvent(2));
  assert.equal(log.readAt(1002).seq, 2);
  assert.equal(log.readAt(1002).sentContent.messages[0].text, "t2");
  assert.equal(log.readAt(999), null);
});

// Spec: IMPS-336, IMPS-340
test("given a sends.json of 22 Sends, when a new log reads it after a restart, then the count goes on", () => {
  const paths = boardFolderPaths(makeFolder());
  const first = createSentLog(() => paths);
  for (let index = 1; index <= 22; index += 1) first.append(sentEvent(index));
  const second = createSentLog(() => paths);
  assert.equal(second.sendLogSummary().sendCount, 22);
  assert.equal(second.append(sentEvent(23)).seq, 23);
  assert.equal(second.readSince(0).expiredSendCount, 3);
});

// Spec: IMPS-542, IMPS-345
test("given a sends.json with no formatVersion, when the log loads it, then it reads as version 1", () => {
  const paths = boardFolderPaths(makeFolder());
  fs.writeFileSync(paths.sends, JSON.stringify({ sendCount: 3, sends: [{ seq: 3, atMs: 5, sentContent: { event: "MessagesSent" } }] }));
  const log = createSentLog(() => paths);
  assert.equal(log.sendLogSummary().sendCount, 3);
  assert.equal(log.readSince(0).expiredSendCount, 2);
});

// Why: Ruling R-277 of the owner: a newer data file stops the load and stays as it is.
// Spec: IMPS-345, IMPS-346
test("given a sends.json of a newer version, when the log loads it, then the load stops with UnsupportedDataVersion and the file stays as it is", () => {
  const paths = boardFolderPaths(makeFolder());
  const newer = JSON.stringify({ formatVersion: 2, sendCount: 9, sends: [] });
  fs.writeFileSync(paths.sends, newer);
  assert.throws(() => createSentLog(() => paths), { code: "UnsupportedDataVersion" });
  assert.equal(fs.readFileSync(paths.sends, "utf8"), newer);
});

// Spec: IMPS-345
test("given a broken sends.json, when the log loads it, then the file is kept aside with a warning and the log starts empty", () => {
  const paths = boardFolderPaths(makeFolder());
  fs.writeFileSync(paths.sends, "{");
  const log = createSentLog(() => paths, () => 77);
  assert.equal(log.sendLogSummary().sendCount, 0);
  assert.ok(fs.existsSync(`${paths.sends}.broken-77`));
  assert.equal(log.takeWarnings().length, 1);
});

// Summary: logWithFailedWrite shall make a log whose Board Folder is missing, append one Send that fails to write, and return the log and the real folder.
// @purity non-pure
function logWithFailedWrite() {
  const folder = makeFolder();
  const current = { paths: boardFolderPaths(path.join(folder, "missing")) };
  const log = createSentLog(() => current.paths);
  assert.throws(() => log.append(sentEvent(1)));
  return { log, folder, current };
}

// Spec: IMPS-336, ADR-013
test("given a Board Folder that is missing, when a Send is appended, then the write throws and the Send still counts", () => {
  const { log } = logWithFailedWrite();
  assert.equal(log.sendLogSummary().sendCount, 1, "the Send still counts, so unreadSendCount=N stays right");
});

// Spec: IMPS-336, ADR-013
test("given a Send whose write failed, when the Board Folder is back and flush runs, then the Send is written into the current Board Folder", () => {
  const { log, folder, current } = logWithFailedWrite();
  current.paths = boardFolderPaths(folder);
  log.flush();
  assert.equal(JSON.parse(fs.readFileSync(current.paths.sends, "utf8")).sendCount, 1);
  log.append(sentEvent(2));
  assert.equal(JSON.parse(fs.readFileSync(current.paths.sends, "utf8")).sends.length, 2);
});

// Spec: IMPS-337
test("given a since below 0 or NaN, when sendsSince reads the records, then it treats the since as 0", () => {
  const records = [{ seq: 4, atMs: 1, sentContent: {} }, { seq: 5, atMs: 2, sentContent: {} }];
  assert.deepEqual(sendsSince(records, 5, -1), { sends: records, expiredSendCount: 3 });
  assert.deepEqual(sendsSince(records, 5, Number.NaN), { sends: records, expiredSendCount: 3 });
  assert.deepEqual(sendsSince([], 4, 1), { sends: [], expiredSendCount: 3 });
});

// Summary: logWithTwoSendsShown shall make a log of 4 Sends in which a read showed the Sends 1 and 3, and return the paths.
// @purity non-pure
function logWithTwoSendsShown() {
  const paths = boardFolderPaths(makeFolder());
  const log = createSentLog(() => paths);
  for (let index = 1; index <= 4; index += 1) log.append(sentEvent(index));
  log.markShown({ seqs: [1] });
  log.markShown({ seqs: [3] });
  return paths;
}

// Spec: FR-727, FR-1102, FR-1103, IMPS-656, IMPS-660
test("given Sends that a read showed, when a new session reads the log after a restart, then it gets the start from which nobody has read", () => {
  const paths = boardFolderPaths(makeFolder());
  const log = createSentLog(() => paths);
  assert.deepEqual(log.sendLogSummary(), { sendCount: 0 });
  for (let index = 1; index <= 4; index += 1) log.append(sentEvent(index));
  assert.deepEqual(log.sendLogSummary(), { sendCount: 4, unreadStartPoint: { seenCount: 0, shownSeqs: [] } });
  log.markShown({ seqs: [1] });
  log.markShown({ seqs: [3] });
  assert.deepEqual(createSentLog(() => paths).sendLogSummary(), { sendCount: 4, unreadStartPoint: { seenCount: 1, shownSeqs: [3] } });
});

// Spec: FR-727, FR-1102, IMPS-660
test("given a log in which a read showed some Sends, when a read shows the rest, then the log has no unread start, also after a restart", () => {
  const paths = logWithTwoSendsShown();
  const again = createSentLog(() => paths);
  assert.deepEqual(again.sendLogSummary(), { sendCount: 4, unreadStartPoint: { seenCount: 1, shownSeqs: [3] } });
  again.markShown({ seqs: [2, 4] });
  assert.deepEqual([again.sendLogSummary(), createSentLog(() => paths).sendLogSummary()], [{ sendCount: 4 }, { sendCount: 4 }]);
});

// Spec: FR-1102, IMPS-660
test("given a log in which every Send was shown, when a read shows a Send again, then the log writes nothing", () => {
  const paths = logWithTwoSendsShown();
  const again = createSentLog(() => paths);
  again.markShown({ seqs: [2, 4] });
  const writes = fs.statSync(paths.sends).mtimeMs;
  again.markShown({ seqs: [2], expiredSendCount: 0 });
  assert.equal(fs.statSync(paths.sends).mtimeMs, writes, "a read again writes nothing");
});

// Spec: FR-759, FR-727, FR-1102, IMPS-660
test("given Sends that went out of the log unread, when a new session reads the log, then they count as unread until a read told of the loss", () => {
  const paths = boardFolderPaths(makeFolder());
  const log = createSentLog(() => paths);
  for (let index = 1; index <= 2; index += 1) log.append(sentEvent(index));
  log.markShown({ seqs: [1, 2] });
  for (let index = 3; index <= 25; index += 1) log.append(sentEvent(index));
  const { unreadStartPoint } = createSentLog(() => paths).sendLogSummary();
  assert.deepEqual(unreadStartPoint, { seenCount: 2, shownSeqs: [] });
  assert.equal(log.readSince(unreadStartPoint.seenCount).expiredSendCount, 3);
  log.markShown({ seqs: [25] });
  assert.deepEqual(log.sendLogSummary().unreadStartPoint, { seenCount: 2, shownSeqs: [25] });
  log.append(sentEvent(26));
  log.markShown({ seqs: [], expiredSendCount: 3 });
  assert.deepEqual(log.sendLogSummary().unreadStartPoint, { seenCount: 5, shownSeqs: [25] }, "a Send that was lost after the read is still to tell");
  log.markShown({ seqs: Array.from({ length: 20 }, (_, index) => index + 7), expiredSendCount: 1 });
  assert.deepEqual(createSentLog(() => paths).sendLogSummary(), { sendCount: 26 });
});

// Spec: FR-1105
test("given a sends.json from before isShown, when the log loads it, then its Sends count as read", () => {
  const paths = boardFolderPaths(makeFolder());
  fs.writeFileSync(paths.sends, JSON.stringify({ formatVersion: 1, sendCount: 2, sends: [1, 2].map((seq) => ({ seq, atMs: seq, sentContent: { messages: [] } })) }));
  const log = createSentLog(() => paths);
  assert.deepEqual(log.sendLogSummary(), { sendCount: 2 });
  log.append(sentEvent(3));
  assert.deepEqual(log.sendLogSummary().unreadStartPoint, { seenCount: 2, shownSeqs: [] });
});
