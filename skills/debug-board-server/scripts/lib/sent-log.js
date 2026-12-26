"use strict";

// Summary: SentLog (Adapter) keeps the last 20 Sends of one Board in `<Board Folder>/sends.json`.
// Spec: IMPS-336, IMPS-337, IMPS-338, IMPS-73, IMPS-74, ADR-014
// Why: `sends.json` is a file of its own because `server.log` holds all Boards and is emptied at each start.
// Why: The store reads its path through `pathsOf()` at each write, so a renamed Board Folder is used at once (ADR-013).

const { keepBrokenFile, readVersionedJson, writeFileAtomic } = require("./board-folder-file-store");

const SENDS_FILE_VERSION = 1;
// Spec: IMPS-336
const KEPT_SENDS = 20;
const EVENT_FIELDS_LEFT_OUT = Object.freeze(["formatVersion", "atMs"]);

// Summary: sentOf shall return the content of a Send from its Event, without `formatVersion` and `atMs`.
// @purity pure
function sentOf(event) {
  const sent = { ...event };
  for (const name of EVENT_FIELDS_LEFT_OUT) delete sent[name];
  return sent;
}

// Summary: publicRecord shall return a kept Send without `isShown`, which only the Server reads.
// @purity pure
function publicRecord({ seq, atMs, sentContent }) {
  return { seq, atMs, sentContent };
}

// Summary: sendRecords shall return the good Send records of a parsed `sends.json`, oldest first.
// Spec: FR-1105
// Why: A record with no `isShown` is older than that field. It counts as shown, so an update wakes up no old Send.
// @purity pure
function sendRecords(data) {
  const list = data && Array.isArray(data.sends) ? data.sends : [];
  return list
    .filter((record) => record && Number.isInteger(record.seq) && record.seq > 0 && Number.isFinite(record.atMs)
      && record.sentContent && typeof record.sentContent === "object")
    .map((record) => ({ ...publicRecord(record), isShown: record.isShown !== false }))
    .sort((a, b) => a.seq - b.seq);
}

// Summary: storedLogOf shall return `{records, sendCount, unshownExpiredCount}` of a parsed `sends.json`, also of null.
// Spec: IMPS-336, IMPS-340, IMPS-660
// @purity pure
function storedLogOf(data) {
  const records = sendRecords(data).slice(-KEPT_SENDS);
  const numberIn = (name) => (data && Number.isInteger(data[name]) && data[name] > 0 ? data[name] : 0);
  // Why: A log with no record has no last `seq`, so only the kept count counts then (OMPV: no 0 stands for "no Send").
  const lastSeqs = records.length > 0 ? [records[records.length - 1].seq] : [];
  const sendCount = Math.max(numberIn("sendCount"), ...lastSeqs);
  return { records, sendCount, unshownExpiredCount: records.length > 0 ? Math.min(numberIn("unshownExpiredCount"), records[0].seq - 1) : 0 };
}

// Summary: unreadStartPointOf shall return `{seenCount, shownSeqs}`, from which a new session counts the Sends that nobody has read, or null.
// Spec: FR-727, IMPS-656
// Why: Every Send above `seenCount` is unread but the ones in `shownSeqs`. The Sends that went out of the log unread lie above it too.
// @purity pure
function unreadStartPointOf({ records, unshownExpiredCount }) {
  const firstUnshown = records.find((record) => !record.isShown);
  if (unshownExpiredCount === 0 && firstUnshown === undefined) return null;
  const seenCount = unshownExpiredCount > 0 ? records[0].seq - 1 - unshownExpiredCount : firstUnshown.seq - 1;
  return { seenCount, shownSeqs: records.filter((record) => record.isShown && record.seq > seenCount).map((record) => record.seq) };
}

// Summary: sendsSince shall return { sends, expiredSendCount } for the kept Sends with `seq` above `since`.
// Spec: IMPS-337
// Why: `expiredSendCount` counts the Sends above `since` that the file no longer holds, because only the last 20 stay.
// @purity pure
function sendsSince(records, sendCount, since) {
  const after = Number.isInteger(since) && since > 0 ? since : 0;
  const sends = records.filter((record) => record.seq > after);
  const firstKeptSeq = records.length > 0 ? records[0].seq : sendCount + 1;
  const expiredSendCount = Math.max(0, Math.min(firstKeptSeq - 1, sendCount) - after);
  return { sends, expiredSendCount };
}

// Summary: createSentLog shall read `sends.json` once and return { append, markShown, isSaved, readAt, readSince, state, flush, takeWarnings }.
// Spec: IMPS-336, IMPS-346
// Why: A file of a newer version throws UnsupportedDataVersion, so the Board does not load (FR-772).
// Why: `nowMs` names a broken file that is kept aside.
// @purity non-pure
function createSentLog(pathsOf, nowMs = Date.now) {
  const warnings = [];
  const initial = readVersionedJson(pathsOf().sends, SENDS_FILE_VERSION);
  if (initial.broken) {
    const keptAs = keepBrokenFile(pathsOf().sends, nowMs());
    warnings.push(`sends.json could not be read (${initial.broken}); kept as ${keptAs}`);
  }
  let { records, sendCount: count, unshownExpiredCount } = storedLogOf(initial.data);
  let isDirty = false;

  // @purity non-pure
  function writeAll() {
    writeFileAtomic(pathsOf().sends, JSON.stringify({
      formatVersion: SENDS_FILE_VERSION, sendCount: count, ...(unshownExpiredCount > 0 ? { unshownExpiredCount } : {}), sends: records,
    }));
    isDirty = false;
  }

  return Object.freeze({
    // Summary: append shall add one Send with the next `seq` and write the whole file.
    // Spec: IMPS-336, IMPS-73, IMPS-74, FR-965
    // Why: The count moves in memory first, so a failed write (disk full) still counts the Send; the caller sends SaveFailed.
    // @purity non-pure
    append(event) {
      count += 1;
      const atMs = Number.isFinite(event && event.atMs) ? event.atMs : nowMs();
      const record = { seq: count, atMs, sentContent: sentOf(event), isShown: false };
      const all = [...records, record];
      records = all.slice(-KEPT_SENDS);
      unshownExpiredCount += all.slice(0, -KEPT_SENDS).filter((each) => !each.isShown).length;
      isDirty = true;
      writeAll();
      return { seq: record.seq, atMs };
    },
    // Summary: markShown shall note that a `read_messages` showed the whole of each Send in `seqs`, and write the file.
    // Spec: FR-1102, FR-1103, IMPS-660
    // Why: `expiredSendCount` is the number of lost Sends which that read told, so nobody has to hear of these again.
    // @purity non-pure
    markShown({ seqs = [], expiredSendCount = 0 }) {
      const isShownNow = (record) => seqs.includes(record.seq);
      const isLossTold = expiredSendCount > 0 && unshownExpiredCount > 0;
      if (!isLossTold && !records.some((record) => !record.isShown && isShownNow(record))) return;
      records = records.map((record) => (isShownNow(record) ? { ...record, isShown: true } : record));
      unshownExpiredCount = Math.max(0, unshownExpiredCount - expiredSendCount);
      isDirty = true;
      writeAll();
    },
    // Summary: isSaved shall be true when `sends.json` on the disk holds every kept Send.
    // Spec: IMPS-669
    // @purity semi-pure-mutable
    isSaved() {
      return !isDirty;
    },
    // Summary: readAt shall return the kept Send whose `atMs` is `atMs`, or null (the caller replies UnknownSend).
    // Spec: IMPS-338
    // @purity semi-pure-mutable
    readAt(atMs) {
      for (let index = records.length - 1; index >= 0; index -= 1) {
        if (records[index].atMs === atMs) return publicRecord(records[index]);
      }
      return null;
    },
    // Spec: IMPS-337
    // @purity semi-pure-mutable
    readSince(seq) {
      return sendsSince(records.map(publicRecord), count, seq);
    },
    // Summary: sendLogSummary shall return `{sendCount, unreadStartPoint}`: the running count of Sends, and the start of a new session while a Send is unread.
    // Spec: IMPS-340, FR-727, IMPS-656
    // @purity semi-pure-mutable
    sendLogSummary() {
      const unreadStartPoint = unreadStartPointOf({ records, unshownExpiredCount });
      return { sendCount: count, ...(unreadStartPoint === null ? {} : { unreadStartPoint }) };
    },
    // Summary: flush shall write the file again after a failed write, and do nothing otherwise.
    // Why: The unload step saves `sends.json` with the other files (4.5 of the spec).
    // @purity non-pure
    flush() {
      if (isDirty) writeAll();
    },
    // @purity non-pure
    takeWarnings() {
      return warnings.splice(0, warnings.length);
    },
  });
}

module.exports = { KEPT_SENDS, createSentLog, publicRecord, sendsSince, storedLogOf, unreadStartPointOf };
