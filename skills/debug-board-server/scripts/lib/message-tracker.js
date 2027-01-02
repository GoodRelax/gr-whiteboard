"use strict";

// Summary: MessageTracker (Entity) decides which Text Items are new or changed Messages (TrackedTextStateMachine, 3.4.2).

const EVENT = Object.freeze({
  MESSAGE_RECEIVED: "MessageReceived",
  MESSAGE_EDITED: "MessageEdited",
  DRAWING_ADDED: "DrawingAdded",
});

// @purity pure
function isBlank(text) {
  return typeof text !== "string" || text.trim() === "";
}

// Spec: FR-016
// @purity pure
function isDrawing(item) {
  return item.type !== "text";
}

// Summary: countDrawings shall count the Drawings that changed at or after `notBeforeMs`.
// Spec: IMPS-16
// @purity pure
function countDrawings(items, notBeforeMs) {
  return items.filter((item) => isDrawing(item) && !(item.updatedMs < notBeforeMs)).length;
}

// Summary: freezeEntry shall return one entry of the TrackerState with only the keys that hold a value.
// Spec: FR-011
// Why: `reportedText` is absent until the first report, and `pendingText` with `pendingSinceMs` is absent while nothing waits,
// so no key holds null (4.4 TrackerState, R3 Null Trap, OMPV).
// @purity pure
function freezeEntry({ reportedText, pendingText, pendingSinceMs }) {
  return Object.freeze({
    ...(reportedText === undefined ? {} : { reportedText }),
    ...(pendingText === undefined ? {} : { pendingText, pendingSinceMs }),
  });
}

// @purity pure
function isWaiting(entry) {
  return entry.pendingText !== undefined;
}

// Summary: createTrackerState shall mark every Text Item in `items` as already reported.
// Why: A Text Item that first appears later but changed last before `notBeforeMs` is old too (IMPS-16), because an
// open Page can send its Board again after the Server restarts.
// Spec: FR-004
// @purity pure
function createTrackerState(items, notBeforeMs = -Infinity) {
  const entries = new Map();
  for (const item of items) {
    if (item.type === "text") entries.set(item.id, freezeEntry({ reportedText: item.text }));
  }
  return Object.freeze({ entries, totalDrawingCount: countDrawings(items, notBeforeMs), notBeforeMs });
}

// @purity pure
function messageEvent(eventName, item) {
  return Object.freeze({
    event: eventName,
    id: item.id,
    text: item.text,
    x: Math.round(item.x),
    y: Math.round(item.y),
    isInShape: Boolean(item.containerId),
  });
}

// Summary: applyText shall move one entry through TextChanged and TextRestored; Settled comes later in trackMessages.
// Spec: FR-011, FR-012, IMPS-16
// @purity pure
function applyText(entry, item, nowMs, notBeforeMs) {
  const text = item.text;
  if (!entry) {
    return item.updatedMs < notBeforeMs ? freezeEntry({ reportedText: text }) : freezeEntry({ pendingText: text, pendingSinceMs: nowMs });
  }
  if (text === entry.reportedText) return freezeEntry({ reportedText: entry.reportedText });
  if (text !== entry.pendingText) return freezeEntry({ reportedText: entry.reportedText, pendingText: text, pendingSinceMs: nowMs });
  return entry;
}

// @purity pure
function isSettled(entry, nowMs, settleMs) {
  return isWaiting(entry) && nowMs - entry.pendingSinceMs >= settleMs;
}

// Summary: trackMessages shall return a new tracker state and the events to send, and leave the old state as it is.
// Why: `snapshot.items` holds no Answers, because the caller removes them (FR-014); `snapshot.editingIds` is the Set of the
// Text Items that someone types now (FR-013).
// Spec: FR-011, FR-012, FR-013, FR-015, FR-016, FR-912, FR-913, IMPS-528, IMPS-529, FR-314
// @purity pure
function trackMessages(state, snapshot, nowMs, settleMs) {
  const entries = new Map();
  const messageEvents = [];
  for (const item of snapshot.items) {
    if (item.type !== "text") continue;
    let entry = applyText(state.entries.get(item.id), item, nowMs, state.notBeforeMs);
    const canReport = !snapshot.editingIds.has(item.id) && !isBlank(item.text);
    if (isSettled(entry, nowMs, settleMs) && canReport) {
      const eventName = entry.reportedText === undefined ? EVENT.MESSAGE_RECEIVED : EVENT.MESSAGE_EDITED;
      messageEvents.push(messageEvent(eventName, item));
      entry = freezeEntry({ reportedText: item.text });
    }
    entries.set(item.id, entry);
  }
  const totalDrawingCount = countDrawings(snapshot.items, state.notBeforeMs);
  if (totalDrawingCount > state.totalDrawingCount) {
    messageEvents.push(Object.freeze({
      event: EVENT.DRAWING_ADDED,
      totalDrawingCount,
      addedDrawingCount: totalDrawingCount - state.totalDrawingCount,
    }));
  }
  return { trackerState: Object.freeze({ entries, totalDrawingCount, notBeforeMs: state.notBeforeMs }), messageEvents };
}

// Summary: hasPendingMessages shall be true while a text with words waits to settle.
// Spec: IMPS-17, FR-074
// Why: A tick with no change on the Board still has work only then; a plain dirty flag would lose a text that settles later.
// @purity pure
function hasPendingMessages(state) {
  for (const entry of state.entries.values()) {
    if (isWaiting(entry) && !isBlank(entry.pendingText)) return true;
  }
  return false;
}

// Summary: pendingTexts shall return a Map id -> the text that was reported last, or undefined for a text with no report yet, for
// each text that waits to settle.
// Spec: FR-011, FR-074
// @purity pure
function pendingTexts(state) {
  const out = new Map();
  for (const [id, entry] of state.entries) {
    if (isWaiting(entry) && !isBlank(entry.pendingText)) out.set(id, entry.reportedText);
  }
  return out;
}

module.exports = { EVENT, pendingTexts, createTrackerState, trackMessages, hasPendingMessages };
