"use strict";

// Summary: EventSink (Adapter) writes one Event per line, with secrets removed first.
// Spec: NFR-005, FR-060
// Why: The Server holds one Token per Board, so the set of secrets grows while the Server runs.

const { OUTPUT_FORMAT_VERSION } = require("./output-format-version");
const REDACTED = "[redacted]";
// Spec: 5.6 (column Level), IMPS-713, NFR-006
const EVENT_LEVELS = Object.freeze({
  ServerStarted: "info",
  LanModeStarted: "info",
  LanModeFailed: "warn",
  ServerCertEnded: "warn",
  ServerStopped: "info",
  BoardUnloadScheduled: "info",
  ServerFailed: "error",
  MessagesSent: "info",
  MessageReceived: "info",
  MessageEdited: "info",
  DrawingAdded: "info",
  PageJoined: "info",
  PageLeft: "info",
  AnswerQueued: "info",
  AnswerPosted: "info",
  AnswerFailed: "warn",
  SaveFailed: "error",
  FileRefused: "warn",
  JobRetried: "warn",
  OperationApplied: "info",
  OperationFailed: "warn",
  OperationUndone: "info",
  BoardFileSetAside: "warn",
  CaPortFailed: "warn",
  WatchStarted: "info",
  BoardLoaded: "info",
  BoardIdChanged: "info",
  BoardArchived: "info",
  BoardDeleted: "info",
  BoardUnloaded: "info",
  WatchLost: "warn",
  WatchReplaced: "info",
  AliveCheckRequested: "info",
});

// Spec: IMPS-713
// @purity pure
function eventLevelOf(eventName) {
  return Object.hasOwn(EVENT_LEVELS, eventName) ? EVENT_LEVELS[eventName] : "error";
}

// Spec: NFR-005
// Why: A shorter secret may be part of a longer one.
// @purity pure
function redact(text, secrets) {
  const secretTexts = [...secrets].filter((secret) => typeof secret === "string" && secret.length > 0);
  secretTexts.sort((a, b) => b.length - a.length);
  let redactedText = text;
  for (const secret of secretTexts) redactedText = redactedText.split(secret).join(REDACTED);
  return redactedText;
}

// Summary: eventLine shall return the JSON line of an Event, with `board` when the Event belongs to one Board, and the
// `level` of its kind.
// Spec: FR-060, IMPS-568, IMPS-713
// @purity pure
function eventLine(event, board, atMs) {
  const record = { formatVersion: OUTPUT_FORMAT_VERSION, ...event };
  if (typeof board === "string" && board.length > 0) record.board = board;
  record.atMs = atMs;
  record.level = eventLevelOf(event.event);
  return JSON.stringify(record);
}

// Spec: FR-060, NFR-005
// Why: A Send already has a timestamp in the log, and the watch stream needs the same redacted line.
// @purity non-pure
function createEventSink({ write, nowMs, secrets = [] }) {
  const secretTexts = Array.isArray(secrets) ? secrets : [...secrets];

  // @purity non-pure
  function emit(event, board, onWriteError) {
    const atMs = Number.isFinite(event.atMs) ? event.atMs : nowMs();
    const line = redact(eventLine(event, board, atMs), secretTexts);
    try {
      write(line + "\n");
    } catch (error) {
      if (onWriteError === undefined) throw error;
      onWriteError(error);
    }
    return line;
  }

  return Object.freeze({
    emit,
    // Spec: FR-060, FR-162
    // @purity semi-pure-immutable
    forBoard(boardIdOf) {
      const currentBoardId = typeof boardIdOf === "function" ? boardIdOf : () => boardIdOf;
      return Object.freeze({
        // @purity non-pure
        emit(event, onWriteError) {
          return emit(event, currentBoardId(), onWriteError);
        },
      });
    },
    // Spec: NFR-005
    // @purity non-pure
    addSecret(secret) {
      if (typeof secret === "string" && secret.length > 0 && !secretTexts.includes(secret)) secretTexts.push(secret);
    },
  });
}

module.exports = { EVENT_LEVELS, createEventSink, eventLevelOf, eventLine, redact };
