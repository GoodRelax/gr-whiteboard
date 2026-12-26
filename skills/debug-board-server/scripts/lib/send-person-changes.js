"use strict";

// Summary: SendPersonChanges (Use Case) carries the changes of the Persons on one Loaded Board to the Agent as Sends.
// Spec: IMPS-65, IMPS-68, IMPS-69, FR-011, FR-076
// Why: It owns the Baseline (what the Agent knows), the TrackerState of the automatic sending, and the pastes since the Baseline.

const { AppError } = require("./app-error");
const { summarize, summarizeBoard, diffBoards, countOf, toSentEvent, foldMoves, foldPastes } = require("./board-diff");
const { isByClaude, toItems } = require("./board-store");
const { parseMention } = require("./mention");
const { createTrackerState, hasPendingMessages, pendingTexts, trackMessages } = require("./message-tracker");

// Spec: IMPS-16
const OLD_TEXT_MARGIN_MS = 30000;

// Summary: movedSummary shall return the Baseline summary `base` moved as the Server moved the Item from `before` to `after`.
// Spec: FR-312, FR-616
// Why: Only the difference goes into the Baseline, so an unsent change of a Person to the same Item still shows in the next Send.
// @purity pure
function movedSummary(base, before, after) {
  const moved = { ...base };
  for (const field of ["x", "y", "width", "height"]) moved[field] = base[field] + after[field] - before[field];
  if (base.points === before.points) moved.points = after.points;
  return Object.freeze(moved);
}

// Summary: operationSummary shall return the Baseline summary `base` with only the fields that an Operation changed from `before` to `after`.
// Spec: FR-076, FR-092
// Why: The work of Claude is no news, but a change of a Person that was not sent yet must stay in the next Send.
// Why: A field that the Person changed too keeps its old value in the Baseline, so it still shows.
// @purity pure
function operationSummary(base, before, after) {
  const next = { ...after, style: { ...base.style } };
  for (const field of ["x", "y", "width", "height"]) next[field] = base[field] + after[field] - before[field];
  for (const field of Object.keys(after)) {
    if (["x", "y", "width", "height", "style"].includes(field)) continue;
    if (after[field] === before[field] || (base[field] !== undefined && base[field] !== before[field])) next[field] = base[field];
  }
  for (const field of new Set([...Object.keys(before.style), ...Object.keys(after.style)])) {
    if (after.style[field] !== before.style[field] && base.style[field] === before.style[field]) next.style[field] = after.style[field];
  }
  return Object.freeze(next);
}

// Summary: baselineOf shall return the Baseline for what `loadBaseline` read.
// Spec: IMPS-72, FR-076, IMPS-591
// Why: Without a file, the Board counts as sent (a Board of an old version). With a broken file, only the work of Claude does:
// the Person may see an old text once more in a Send, but no text is lost.
// @purity pure
function baselineOf(read, elements) {
  if (read.items) return new Map(read.items.map((item) => [item.id, item]));
  const all = [...elements.values()];
  return summarizeBoard(read.broken ? all.filter(isByClaude) : all);
}

// Summary: unsentDiffOf shall return the changes since the Baseline, as the next Send will list them.
// Spec: IMPS-65, FR-075, FR-428, IMPS-76, IMPS-235, FR-1122
// Why: This is the one function behind the number on the Send button and the content of a Send, so both count lines (R-293).
// @purity pure
function unsentDiffOf({ baseline, current, firstSeenMs, editingIds, pastes = [] }) {
  const diff = diffBoards(baseline, current, firstSeenMs, editingIds);
  return foldPastes({ messages: diff.messages, changes: foldMoves(diff.changes, baseline, current) }, pastes, current);
}

// Summary: sentReplyOf shall answer a `sends` query from a Send log.
// Spec: IMPS-337, IMPS-338
// @purity semi-pure-mutable
function sentReplyOf(sentLog, query = {}) {
  if (query.sentAtMs === undefined) return sentLog.readSince(query.since);
  const record = sentLog.readAt(query.sentAtMs);
  if (!record) throw new AppError("UnknownSend", 404, "no Send with this sentAtMs is kept");
  return record;
}

// Summary: createSendPersonChanges shall return the Sends of one Loaded Board, starting from the Baseline that `storedBaseline` holds.
// Why: `editingIds()`, `setSendStatus()`, and `tellUnmatched()` reach the Pages and the Watchers; `keepSend()`, `saveChanges()`, and
// `isSendSaved()` reach the files. `onBaselineChanged()` tells the session that the Baseline needs a save.
// @purity non-pure
function createSendPersonChanges({
  elements, storedBaseline, loadedAtMs, clock, config, editingIds, setSendStatus, tellUnmatched, keepSend, saveChanges, isSendSaved, emit,
  onBaselineChanged,
}) {
  let baseline = baselineOf(storedBaseline, elements);
  // Why: id -> the Baseline summary that an Item had when Claude deleted it, or null for an Item that was never sent.
  const deletedBases = new Map();
  // Why: When the Server first got each Element, so added texts can be listed in the order they were written.
  const firstSeenMs = new Map();
  // Spec: FR-070, FR-924
  let isAutoSendOn = false;
  // Why: A tick with no change since the last one does no work, so eight idle Boards cost little.
  let isTickNeeded = true;
  let lastEditingKey = "";
  let trackerState = createTrackerState(messageItems(), loadedAtMs - OLD_TEXT_MARGIN_MS);
  // Spec: IMPS-688
  // Why: One Set of IDs for each paste of a Person since the Baseline; a text that a Person edits leaves its paste.
  const pastes = [];

  // Spec: FR-014, FR-467, FR-468
  // @purity semi-pure-mutable
  function messageItems() {
    return toItems(elements).filter((item) => !item.isByClaude);
  }

  // @purity non-pure
  function noteBaselineChange() {
    onBaselineChanged();
    isTickNeeded = true;
  }

  // @purity non-pure
  function takeOneIntoBaseline(element, before) {
    const { id: elementId } = element;
    const base = baseline.get(elementId) || null;
    const isNew = !before || before.isDeleted === true;
    if (element.isDeleted) {
      if (!isNew) deletedBases.set(elementId, base);
      baseline.delete(elementId);
    } else if (isNew && deletedBases.has(elementId)) {
      const kept = deletedBases.get(elementId);
      if (kept) baseline.set(elementId, kept);
      deletedBases.delete(elementId);
    } else if (isNew) {
      if (isByClaude(element)) baseline.set(elementId, summarize(element));
    } else if (base) {
      baseline.set(elementId, operationSummary(base, summarize(before), summarize(element)));
    }
  }

  // Summary: takeIntoBaseline shall put Claude's own work into the Baseline at once, so Send does not list it.
  // Spec: FR-076, FR-092, FR-440
  // Why: `before` is the Map id -> Element before the work. A change of a Person that was not sent yet stays out of the Baseline.
  // Why: The caller saves once the Board and the files hold the work too (saveChanges), never here: a Job result reaches the Board
  // and its files only after this call, and `baseline.json` must not be ahead of `board.json`.
  // @purity non-pure
  function takeIntoBaseline(list, before = new Map()) {
    for (const element of list) takeOneIntoBaseline(element, before.get(element.id));
    noteBaselineChange();
  }

  // Summary: takeAnswersIntoBaseline shall put Claude's new Answers into the Baseline, and save the Board and the Baseline at once.
  // Spec: FR-076, FR-440, FR-040, IMPS-663
  // Why: After a hard end, an open Page gives the Items back. An Answer that only the Board on the disk lacks would then go out
  // with the next Send as a message of the Person. HandOutJobs put the Answers on the Board before this call.
  // @purity non-pure
  function takeAnswersIntoBaseline(list) {
    takeIntoBaseline(list);
    saveChanges();
  }

  // Summary: takeMovesIntoBaseline shall put each move that no Person made into the Baseline; the file follows with the next save.
  // Spec: FR-312, FR-616
  // Why: `moves` is a list of `{before, after}` Elements.
  // @purity non-pure
  function takeMovesIntoBaseline(moves) {
    for (const { before, after } of moves) {
      const base = baseline.get(after.id);
      if (!base) continue;
      baseline.set(after.id, movedSummary(base, summarize(before), summarize(after)));
      noteBaselineChange();
    }
  }

  // Summary: noteBoardChanged shall note when the Server first got each changed Element, and wake the next tick.
  // @purity non-pure
  function noteBoardChanged(changed) {
    isTickNeeded = true;
    const nowMs = clock.now();
    for (const element of changed) if (!firstSeenMs.has(element.id)) firstSeenMs.set(element.id, nowMs);
  }

  // @purity semi-pure-mutable
  function unsentDiff() {
    return unsentDiffOf({ baseline, current: summarizeBoard(elements.values()), firstSeenMs, editingIds: editingIds(), pastes });
  }

  // @purity semi-pure-mutable
  function unsentCount() {
    return isAutoSendOn ? 0 : countOf(unsentDiff());
  }

  // Summary: moveBaseline shall make the Board the new Baseline, except the texts that someone is still typing.
  // Spec: IMPS-69, FR-925, FR-011, FR-040, IMPS-662
  // Why: `waiting` is a Map id -> the text that was sent last, or undefined, for the texts that auto sending did not send yet.
  // Why: It saves at once. After a hard end just behind a Send, the Board then holds every Item that was sent.
  // @purity non-pure
  function moveBaseline(waiting = new Map()) {
    const next = summarizeBoard(elements.values());
    for (const editingId of editingIds()) {
      if (baseline.has(editingId)) next.set(editingId, baseline.get(editingId));
      else next.delete(editingId);
    }
    for (const [textId, reportedText] of waiting) {
      if (reportedText === undefined) next.delete(textId);
      else if (next.has(textId)) next.set(textId, Object.freeze({ ...next.get(textId), text: reportedText }));
    }
    baseline = next;
    pastes.length = 0;
    noteBaselineChange();
    saveChanges();
  }

  // Summary: sendChanges shall send every change since the last Send as one MessagesSent.
  // Spec: IMPS-68, IMPS-69, IMPS-70, IMPS-318, FR-1109, IMPS-669, FR-962
  // Why: The Event and the kept Send get one `atMs`, so `read_messages sentAtMs=N` finds what the watch line tells.
  // Why: `isSaved` is false when `sends.json` or `board.json` could not be written, so the Page can tell the Person (FR-040).
  // @purity non-pure
  function sendChanges() {
    const diff = unsentDiff();
    const sentCount = countOf(diff);
    if (sentCount > 0) {
      const event = { ...toSentEvent(diff), atMs: clock.now() };
      keepSend(event);
      emit(event);
      tellUnmatched(event.messages);
    }
    moveBaseline();
    setSendStatus(0, isAutoSendOn);
    return { sentCount, isSaved: isSendSaved() };
  }

  // Summary: sendSettled shall send each Message that is Settled, and keep the Messages of one tick as one Send.
  // Spec: FR-011, FR-012, FR-016, FR-074, IMPS-73, IMPS-74, IMPS-75, FR-737, FR-960
  // @purity non-pure
  function sendSettled() {
    const atMs = clock.now();
    // Why: The settle time is a duration, so the tracker reads the monotonic clock (R3 time).
    const result = trackMessages(trackerState, { items: messageItems(), editingIds: editingIds() }, clock.monoNowMs(), config.settleMs);
    trackerState = result.trackerState;
    const messages = [];
    const messageEvents = result.messageEvents.map(({ event, ...fields }) => {
      // @purity non-pure
      if (typeof fields.text !== "string") return { event, ...fields, atMs };
      const { to } = parseMention(fields.text);
      const message = to.length > 0 ? { ...fields, to: [...to] } : fields;
      messages.push(message);
      return { event, ...message, atMs };
    });
    if (messages.length > 0) keepSend({ event: "MessagesSent", messages, boardChanges: [], atMs });
    for (const event of messageEvents) emit(event);
    tellUnmatched(messages);
  }

  // Summary: sentItems shall return the Items as the Agent knows them when auto sending starts.
  // Spec: FR-011, FR-013
  // Why: The Send just before left out each text that somebody types in, so such a text counts with its old words, or not at all.
  // Why: The Server has every Item already, so the clock of a Page plays no part here.
  // @purity semi-pure-mutable
  function sentItems() {
    const typing = editingIds();
    return messageItems().flatMap((item) => {
      // @purity semi-pure-mutable
      if (!typing.has(item.id)) return [item];
      const base = baseline.get(item.id);
      return base ? [{ ...item, text: base.text }] : [];
    });
  }

  // Summary: setAutoSend shall turn the automatic sending on or off for every Page of the Board.
  // Spec: FR-011, FR-074, FR-437, FR-438, FR-925
  // Why: A text that is not settled when auto goes off stays unsent, so the Send button shows it.
  // @purity non-pure
  function setAutoSend(isOn) {
    if (isOn === isAutoSendOn) return;
    if (isOn) {
      sendChanges();
      trackerState = createTrackerState(sentItems());
    } else {
      sendSettled();
      moveBaseline(pendingTexts(trackerState));
    }
    isAutoSendOn = isOn;
    setSendStatus(unsentCount(), isAutoSendOn);
  }

  // Summary: notePaste shall keep the IDs of one paste and track its texts as reported, or take an edited text out of its paste.
  // Spec: FR-1122, FR-1123, IMPS-688
  // @purity non-pure
  function notePaste(list, known, isPasted) {
    if (isPasted) {
      const ids = list.map((element) => element.id).filter((elementId) => elements.has(elementId) && !elements.get(elementId).isDeleted);
      if (ids.length === 0) return;
      pastes.push(new Set(ids));
      const texts = toItems(elements).filter((item) => ids.includes(item.id) && item.type === "text");
      trackerState = Object.freeze({ ...trackerState, entries: new Map([...trackerState.entries, ...createTrackerState(texts).entries]) });
      return;
    }
    for (const [elementId, before] of known) {
      const after = elements.get(elementId);
      if (after && after.text !== before.text) for (const paste of pastes) paste.delete(elementId);
    }
  }

  // Summary: tick shall update the Send button, or send the Settled Messages while auto sending is on.
  // Spec: IMPS-17, IMPS-65
  // @purity non-pure
  function tick() {
    const editingKey = [...editingIds()].sort().join("\n");
    const isChanged = isTickNeeded || editingKey !== lastEditingKey;
    if (!isChanged && !(isAutoSendOn && hasPendingMessages(trackerState))) return;
    isTickNeeded = false;
    lastEditingKey = editingKey;
    if (isAutoSendOn) sendSettled();
    else setSendStatus(unsentCount(), isAutoSendOn);
  }

  return Object.freeze({
    takeIntoBaseline,
    takeAnswersIntoBaseline,
    takeMovesIntoBaseline,
    noteBoardChanged,
    notePaste,
    unsentCount,
    sendChanges,
    setAutoSend,
    tick,
    isAutoSendOn: () => isAutoSendOn,
    baselineItems: () => [...baseline.values()],
  });
}

module.exports = { baselineOf, createSendPersonChanges, sentReplyOf, unsentDiffOf };
