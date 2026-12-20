"use strict";

// Summary: SentLog (Adapter) keeps the last 20 Sends of one Board in `<Board Folder>/sends.json`.
// Spec: IMPS-336, IMPS-337, IMPS-338, IMPS-73, IMPS-74, ADR-014
// Why: `sends.json` is a file of its own because `server.log` holds all Boards and is emptied at each start.
// Why: The store reads its path through `pathsOf()` at each write, so a renamed Board Folder is used at once (ADR-013).

const { keepBrokenFile, readVersionedJson, writeFileAtomic } = require("./data-files");

const SENDS_FILE_VERSION = 1;
// Spec: IMPS-336
const KEPT_SENDS = 20;
const EVENT_FIELDS_LEFT_OUT = Object.freeze(["v", "atMs"]);

// Summary: sentOf shall return the content of a Send from its Event, without `v` and `atMs`.
// @purity pure
function sentOf(event) {
  const sent = { ...event };
  for (const name of EVENT_FIELDS_LEFT_OUT) delete sent[name];
  return sent;
}

// Summary: sendRecords shall return the good Send records of a parsed `sends.json`, oldest first.
// @purity pure
function sendRecords(data) {
  const list = data && Array.isArray(data.sends) ? data.sends : [];
  return list
    .filter((record) => record && Number.isInteger(record.seq) && record.seq > 0 && Number.isFinite(record.atMs)
      && record.sent && typeof record.sent === "object")
    .sort((a, b) => a.seq - b.seq);
}

// Summary: sendsSince shall return { sends, lost } for the kept Sends with `seq` above `since`.
// Spec: IMPS-337
// Why: `lost` counts the Sends above `since` that the file no longer holds, because only the last 20 stay.
// @purity pure
function sendsSince(records, sendCount, since) {
  const after = Number.isInteger(since) && since > 0 ? since : 0;
  const sends = records.filter((record) => record.seq > after);
  const firstKeptSeq = records.length > 0 ? records[0].seq : sendCount + 1;
  const lost = Math.max(0, Math.min(firstKeptSeq - 1, sendCount) - after);
  return { sends, lost };
}

// Summary: createSentLog shall read `sends.json` once and return { append, readAt, readSince, sendCount, flush, takeWarnings }.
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
  let records = sendRecords(initial.data).slice(-KEPT_SENDS);
  const lastSeq = records.length > 0 ? records[records.length - 1].seq : 0;
  const storedCount = initial.data && Number.isInteger(initial.data.sendCount) ? initial.data.sendCount : 0;
  let count = Math.max(storedCount, lastSeq);
  let isDirty = false;

  // @purity non-pure
  function writeAll() {
    writeFileAtomic(pathsOf().sends, JSON.stringify({ v: SENDS_FILE_VERSION, sendCount: count, sends: records }));
    isDirty = false;
  }

  return Object.freeze({
    // Summary: append shall add one Send with the next `seq` and write the whole file.
    // Spec: IMPS-336, IMPS-73, IMPS-74
    // Why: The count moves in memory first, so a failed write (disk full) still counts the Send; the caller sends SaveFailed.
    // @purity non-pure
    append(event) {
      count += 1;
      const atMs = Number.isFinite(event && event.atMs) ? event.atMs : nowMs();
      const record = { seq: count, atMs, sent: sentOf(event) };
      records = [...records, record].slice(-KEPT_SENDS);
      isDirty = true;
      writeAll();
      return { seq: record.seq, atMs };
    },
    // Summary: readAt shall return the kept Send whose `atMs` is `atMs`, or null (the caller replies NoSent).
    // Spec: IMPS-338
    // @purity semi-pure-mutable
    readAt(atMs) {
      for (let index = records.length - 1; index >= 0; index -= 1) {
        if (records[index].atMs === atMs) return records[index];
      }
      return null;
    },
    // Spec: IMPS-337
    // @purity semi-pure-mutable
    readSince(seq) {
      return sendsSince(records, count, seq);
    },
    // Summary: sendCount shall return the running count of Sends of the Board.
    // Spec: IMPS-340
    // @purity semi-pure-mutable
    sendCount() {
      return count;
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

module.exports = { KEPT_SENDS, createSentLog, sendsSince };
