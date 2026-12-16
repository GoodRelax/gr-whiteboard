"use strict";

// Summary: EventSink (Adapter) writes one Event per line, with secrets removed first.
// Spec: NFR-005, FR-060
// Why: The Server holds one Token per Board, so the set of secrets grows while the Server runs.

const SCHEMA_VERSION = 1;
const REDACTED = "[redacted]";

// Summary: redact shall replace every secret in `text`, the longest first, so no part of a long secret stays.
// @purity pure
function redact(text, secrets) {
  const list = [...secrets].filter((secret) => typeof secret === "string" && secret.length > 0);
  list.sort((a, b) => b.length - a.length);
  let out = text;
  for (const secret of list) out = out.split(secret).join(REDACTED);
  return out;
}

// Summary: eventLine shall return the JSON line of an Event, with `board` when the Event belongs to one Board.
// Spec: FR-060
// @purity pure
function eventLine(event, board, atMs) {
  const record = { v: SCHEMA_VERSION, ...event };
  if (typeof board === "string" && board.length > 0) record.board = board;
  record.atMs = atMs;
  return JSON.stringify(record);
}

// Summary: createEventSink shall return { emit, forBoard, addSecret }.
// Why: `write` and `nowMs` are injected so tests can capture output and fix the clock.
// Why: `secrets` is read at each emit, so a caller may also push to its own array (0.7.15 server.js does).
// @purity non-pure
function createEventSink({ write, nowMs, secrets = [] }) {
  const list = Array.isArray(secrets) ? secrets : [...secrets];

  // @purity non-pure
  function emit(event, board) {
    write(redact(eventLine(event, board, nowMs()), list) + "\n");
  }

  return Object.freeze({
    emit,
    // Summary: forBoard shall return a sink whose Events carry `board`; `boardIdOf` gives the current ID after a rename.
    // Spec: FR-060, FR-162
    // @purity non-pure
    forBoard(boardIdOf) {
      const idOf = typeof boardIdOf === "function" ? boardIdOf : () => boardIdOf;
      return Object.freeze({
        // @purity non-pure
        emit(event) {
          emit(event, idOf());
        },
      });
    },
    // Spec: NFR-005
    // @purity non-pure
    addSecret(secret) {
      if (typeof secret === "string" && secret.length > 0 && !list.includes(secret)) list.push(secret);
    },
  });
}

module.exports = { SCHEMA_VERSION, createEventSink, eventLine, redact };
