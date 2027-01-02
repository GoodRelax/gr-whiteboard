"use strict";

// Summary: Tests of the message tracker: every cell of the TrackedTextStateMachine read from state-machines.json, and the Drawings.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createTrackerState, hasPendingMessages, trackMessages } = require("../../skills/debug-board-server/scripts/lib/message-tracker");

const SPEC_MACHINE = require("../../docs/data/state-machines.json").stateMachines.find((machine) => machine.name === "TrackedTextStateMachine");

const SETTLE_MS = 1000;
// Why: The text that the tracker reported, and the time of the event of a cell test (before settleMs passes).
const REPORTED_TEXT = "hello";
const EVENT_MS = 100;

function textItem(id, value, extra = {}) {
  return { id, type: "text", x: 10.4, y: 20.6, width: 50, height: 25, text: value, containerId: null, updatedMs: 1, ...extra };
}

function trackerSnapshot(items, editingId = null) {
  return { items, editingIds: new Set(editingId ? [editingId] : []) };
}

// Why: Each step is [items, nowMs, editingId]; the result holds the last tracker state and every event of the steps.
function runTracker(trackerState, steps) {
  const events = [];
  let current = trackerState;
  for (const [items, nowMs, editingId] of steps) {
    const result = trackMessages(current, trackerSnapshot(items, editingId), nowMs, SETTLE_MS);
    current = result.trackerState;
    events.push(...result.messageEvents);
  }
  return { trackerState: current, events };
}

// Summary: trackedTextStateOf shall read the state of the TrackedTextStateMachine of a Text Item that the tracker has seen.
// Why: The tracker keeps the state in the entry: no reported text is New, no pending text is Reported, both are Changed, and
// no entry after the Text Item was seen is Removed.
function trackedTextStateOf(trackerState, id) {
  const entry = trackerState.entries.get(id);
  if (!entry) return "Removed";
  if (!Object.hasOwn(entry, "reportedText")) return "New";
  return Object.hasOwn(entry, "pendingText") ? "Changed" : "Reported";
}

// Summary: trackerIn shall return a tracker whose Text Item "a" is in `source`, with `pendingText` as the text that waits.
// Why: New holds `pendingText` since 0; Reported holds REPORTED_TEXT; Changed holds REPORTED_TEXT and `pendingText` since 0.
function trackerIn(source, pendingText) {
  if (source === "Reported") return { trackerState: createTrackerState([textItem("a", REPORTED_TEXT)]), currentText: REPORTED_TEXT };
  const start = source === "New" ? createTrackerState([]) : createTrackerState([textItem("a", REPORTED_TEXT)]);
  return { trackerState: trackMessages(start, trackerSnapshot([textItem("a", pendingText)]), 0, SETTLE_MS).trackerState, currentText: pendingText };
}

// Why: The halves of a guard with "or" are one test each.
const GUARD_VARIANTS = Object.freeze({ "blank or typing": ["blank", "typing"] });

// Summary: fireTrackedTextEvent shall put Text Item "a" in `source`, raise `trigger` by the next Board snapshot, and return the tick.
// Why: TextRestored in New has no reported text to come back to, so the snapshot keeps the text that waits (the cell is `ignore`).
function fireTrackedTextEvent(source, trigger, variant) {
  const { trackerState, currentText } = trackerIn(source, variant === "blank" ? "   " : "hello world");
  const steps = {
    TextChanged: { items: [textItem("a", "hello again")], nowMs: EVENT_MS, editingId: null },
    TextRestored: { items: [textItem("a", source === "New" ? currentText : REPORTED_TEXT)], nowMs: EVENT_MS, editingId: null },
    TextSettled: { items: [textItem("a", currentText)], nowMs: SETTLE_MS, editingId: variant === "typing" ? "a" : null },
    ItemDeleted: { items: [], nowMs: EVENT_MS, editingId: null },
  };
  const step = steps[trigger];
  assert.ok(step, `no driver for the event ${trigger}`);
  assert.equal(trackedTextStateOf(trackerState, "a"), source, "the Text Item is in the source state");
  const result = trackMessages(trackerState, trackerSnapshot(step.items, step.editingId), step.nowMs, SETTLE_MS);
  return { before: trackerState.entries.get("a"), after: result.trackerState, messageEvents: result.messageEvents, step };
}

// Summary: assertTrackedTextEffect shall check one part of the effect of a cell, as state-machines.json writes it.
function assertTrackedTextEffect(part, { after, messageEvents, step }) {
  const entry = after.entries.get("a");
  const text = step.items.length > 0 ? step.items[0].text : null;
  switch (part) {
    case "pendingText = text": return assert.equal(entry.pendingText, text);
    case "pendingSinceMs = now": return assert.equal(entry.pendingSinceMs, step.nowMs);
    // Why: The state machine of the spec writes "null"; the TrackerState leaves the key out (4.4 TrackerState, R3 Null Trap).
    case "pendingText = null": return assert.equal(Object.hasOwn(entry, "pendingText"), false);
    case "reportedText = text": return assert.equal(entry.reportedText, text);
    case "send MessageReceived":
    case "send MessageEdited": return assert.deepEqual(messageEvents.map((event) => [event.event, event.text]), [[part.slice("send ".length), text]]);
    default: throw new Error(`no check for the effect part "${part}"`);
  }
}

function cellNameOf(cell, variant) {
  const guard = cell.guard ? ` [${cell.guard}]` : "";
  const half = variant ? ` (${variant})` : "";
  const outcome = cell.handling ? cell.handling : `-> ${cell.target}`;
  return `TrackedTextStateMachine: given ${cell.source}, when ${cell.trigger}${guard}${half}, then ${outcome}`;
}

// Spec: FR-011, FR-012, FR-013, FR-015, IMPS-528
for (const cell of [...SPEC_MACHINE.transitions.filter((row) => row.source !== "initial"), ...SPEC_MACHINE.unhandled]) {
  for (const variant of GUARD_VARIANTS[cell.guard] || [null]) {
    test(cellNameOf(cell, variant), () => {
      const fired = fireTrackedTextEvent(cell.source, cell.trigger, variant);
      if (cell.handling === "ignore") {
        assert.equal(trackedTextStateOf(fired.after, "a"), cell.source);
        assert.deepEqual(fired.after.entries.get("a"), fired.before, "the entry stays as it was");
        assert.deepEqual(fired.messageEvents, []);
        return;
      }
      assert.ok(!cell.handling, `no check for the handling ${cell.handling}`);
      assert.equal(trackedTextStateOf(fired.after, "a"), cell.target);
      const parts = cell.effect ? cell.effect.split(", ") : [];
      for (const part of parts) assertTrackedTextEffect(part, fired);
      if (!parts.some((part) => part.startsWith("send "))) assert.deepEqual(fired.messageEvents, [], "no event without a send in the effect");
    });
  }
}

// Spec: FR-004, FR-011
test("TrackedTextStateMachine: given the initial pseudostate, when a Text Item is first seen after the start, then New", () => {
  const row = SPEC_MACHINE.transitions.find((each) => each.source === "initial" && each.guard === "first seen after the start");
  const { trackerState } = runTracker(createTrackerState([]), [[[textItem("a", "hi")], 0]]);
  assert.equal(trackedTextStateOf(trackerState, "a"), row.target);
});

// Spec: FR-004
test("TrackedTextStateMachine: given the initial pseudostate, when a Text Item is on the Board at the start, then Reported", () => {
  const row = SPEC_MACHINE.transitions.find((each) => each.source === "initial" && each.guard === "on the Board at the start");
  assert.equal(trackedTextStateOf(createTrackerState([textItem("a", "hi")]), "a"), row.target);
});

// Spec: FR-011, FR-012, FR-013, FR-015, IMPS-528
test("should find a cell for every pair of a state that is not final and an event of the TrackedTextStateMachine", () => {
  const cells = [...SPEC_MACHINE.transitions, ...SPEC_MACHINE.unhandled].filter((cell) => cell.source !== "initial");
  const pairs = new Set(cells.map((cell) => `${cell.source} ${cell.trigger}`));
  const states = SPEC_MACHINE.states.filter((state) => !SPEC_MACHINE.finalStates.includes(state));
  const triggers = [...new Set(cells.map((cell) => cell.trigger))];
  assert.equal(pairs.size, states.length * triggers.length, "every pair has a cell");
  assert.equal(cells.length, 14, "11 transitions and 3 ignore cells");
});

// Spec: FR-004
test("given a text on the Board at the start, when ticks pass with no change, then the text is never reported", () => {
  const trackerState = createTrackerState([textItem("a", "old note")]);
  const { events } = runTracker(trackerState, [[[textItem("a", "old note")], 0], [[textItem("a", "old note")], 5000]]);
  assert.deepEqual(events, []);
});

// Spec: FR-011
test("given a new text that changes before settleMs, when it stays the same for settleMs after the last change, then one MessageReceived goes out with the last text", () => {
  const { events } = runTracker(createTrackerState([]), [
    [[textItem("a", "he")], 0],
    [[textItem("a", "hello")], 800],
    [[textItem("a", "hello")], 1700],
    [[textItem("a", "hello")], 1800],
  ]);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { event: "MessageReceived", id: "a", text: "hello", x: 10, y: 21, isInShape: false });
});

// Spec: FR-011
test("should report a new text exactly at settleMs and not 1 ms before", () => {
  const before = runTracker(createTrackerState([]), [[[textItem("a", "x")], 0], [[textItem("a", "x")], SETTLE_MS - 1]]);
  assert.equal(before.events.length, 0);
  const at = runTracker(createTrackerState([]), [[[textItem("a", "x")], 0], [[textItem("a", "x")], SETTLE_MS]]);
  assert.equal(at.events.length, 1);
});

// Spec: FR-011
test("given settleMs 0, when a new text appears, then the text is reported at once", () => {
  const result = trackMessages(createTrackerState([]), trackerSnapshot([textItem("a", "x")]), 0, 0);
  assert.equal(result.messageEvents.length, 1);
});

// Spec: FR-015
test("should never report a blank text", () => {
  const { events } = runTracker(createTrackerState([]), [[[textItem("a", "   ")], 0], [[textItem("a", "   ")], 5000]]);
  assert.deepEqual(events, []);
});

// Spec: FR-011, FR-015
test("given a blank new text, when words come into it and it settles, then MessageReceived goes out", () => {
  const { events } = runTracker(createTrackerState([]), [
    [[textItem("a", "")], 0],
    [[textItem("a", "hi")], 100],
    [[textItem("a", "hi")], 1100],
  ]);
  assert.deepEqual(events.map((event) => event.event), ["MessageReceived"]);
});

// Spec: FR-013
test("given a new text that someone types, when settleMs passes while the typing goes on, then the text is not reported", () => {
  const { events } = runTracker(createTrackerState([]), [
    [[textItem("a", "hi")], 0, "a"],
    [[textItem("a", "hi")], 5000, "a"],
  ]);
  assert.deepEqual(events, []);
});

// Spec: FR-013
test("given a new text that someone typed, when the typing ends after settleMs, then the text is reported", () => {
  const after = runTracker(createTrackerState([]), [[[textItem("a", "hi")], 0, "a"], [[textItem("a", "hi")], 5000, null]]);
  assert.equal(after.events.length, 1);
});

// Spec: FR-012
test("given a reported text, when someone changes it and it settles, then MessageEdited goes out with the new text", () => {
  const { events } = runTracker(createTrackerState([textItem("a", "hello")]), [
    [[textItem("a", "hello world")], 0],
    [[textItem("a", "hello world")], 1000],
  ]);
  assert.deepEqual(events.map((event) => [event.event, event.text]), [["MessageEdited", "hello world"]]);
});

// Spec: FR-012
test("given a changed text, when it comes back to the reported text and settleMs passes, then no event goes out", () => {
  const { events } = runTracker(createTrackerState([textItem("a", "abc")]), [
    [[textItem("a", "abcd")], 0],
    [[textItem("a", "abc")], 500],
    [[textItem("a", "abc")], 5000],
  ]);
  assert.deepEqual(events, []);
});

// Spec: FR-011, FR-012
test("given a changed text, when it changes again before settleMs, then the wait starts again and one MessageEdited goes out with the last text", () => {
  const { events } = runTracker(createTrackerState([textItem("a", "a")]), [
    [[textItem("a", "ab")], 0],
    [[textItem("a", "abc")], 900],
    [[textItem("a", "abc")], 1500],
    [[textItem("a", "abc")], 1900],
  ]);
  assert.deepEqual(events.map((event) => event.text), ["abc"]);
});

// Spec: IMPS-528, IMPS-529
test("given two tracked texts, when one is deleted, then only the entry of the other stays", () => {
  const { trackerState } = runTracker(createTrackerState([textItem("a", "x"), textItem("b", "y")]), [[[textItem("b", "y")], 0]]);
  assert.deepEqual([...trackerState.entries.keys()], ["b"]);
});

// Spec: FR-223
test("should mark a reported text inside a shape with isInShape true", () => {
  const inBox = textItem("a", "x", { containerId: "box" });
  const { events } = runTracker(createTrackerState([]), [[[inBox], 0], [[inBox], 1000]]);
  assert.equal(events[0].isInShape, true);
});

// Spec: FR-016
test("given one Drawing at the start, when two more appear, then DrawingAdded goes out once with the counts", () => {
  const draw = (id) => ({ id, type: "freedraw", x: 0, y: 0, width: 1, height: 1, text: null, containerId: null, updatedMs: 1 });
  const { events } = runTracker(createTrackerState([draw("d1")]), [
    [[draw("d1"), draw("d2"), draw("d3")], 0],
    [[draw("d1"), draw("d2"), draw("d3")], 100],
    [[draw("d1")], 200],
  ]);
  assert.deepEqual(events, [{ event: "DrawingAdded", totalDrawingCount: 3, addedDrawingCount: 2 }]);
});

// Spec: FR-011
// Why: The tracker is pure, so a failed tick can keep the old state.
test("should leave the old tracker state as it was after a tick", () => {
  const trackerState = createTrackerState([]);
  trackMessages(trackerState, trackerSnapshot([textItem("a", "x")]), 0, SETTLE_MS);
  assert.equal(trackerState.entries.size, 0);
  assert.ok(Object.isFrozen(trackerState));
});

// Spec: IMPS-16
test("given notBeforeMs, when a text changed last before notBeforeMs first appears, then it is old and only the newer text is reported", () => {
  const trackerState = createTrackerState([], 5000);
  const oldItem = textItem("a", "old talk", { updatedMs: 4000 });
  const newItem = textItem("b", "new talk", { updatedMs: 6000 });
  const { events } = runTracker(trackerState, [[[oldItem, newItem], 7000], [[oldItem, newItem], 9000]]);
  assert.deepEqual(events.map((event) => event.text), ["new talk"]);
});

// Spec: FR-012, IMPS-16
test("given an old text that arrived late, when someone changes it later, then MessageEdited goes out", () => {
  const trackerState = createTrackerState([], 5000);
  const { events } = runTracker(trackerState, [
    [[textItem("a", "old", { updatedMs: 4000 })], 7000],
    [[textItem("a", "old, more", { updatedMs: 8000 })], 8000],
    [[textItem("a", "old, more", { updatedMs: 8000 })], 9000],
  ]);
  assert.deepEqual(events.map((event) => [event.event, event.text]), [["MessageEdited", "old, more"]]);
});

// Spec: IMPS-16
test("should not count the Drawings that changed last before notBeforeMs", () => {
  const draw = (id, updatedMs) => ({ id, type: "freedraw", x: 0, y: 0, width: 1, height: 1, text: null, containerId: null, updatedMs });
  const { events } = runTracker(createTrackerState([], 5000), [[[draw("d1", 1000), draw("d2", 6000)], 7000]]);
  assert.deepEqual(events, [{ event: "DrawingAdded", totalDrawingCount: 1, addedDrawingCount: 1 }]);
});

// Spec: FR-016
test("should count shapes, arrows, and lines as Drawings", () => {
  const shape = (id, type) => ({ id, type, x: 0, y: 0, width: 1, height: 1, text: null, containerId: null, updatedMs: 1 });
  const { events } = runTracker(createTrackerState([]), [
    [[shape("e1", "ellipse"), shape("r1", "rectangle"), shape("a1", "arrow"), shape("l1", "line"), shape("d1", "diamond")], 0],
  ]);
  assert.deepEqual(events, [{ event: "DrawingAdded", totalDrawingCount: 5, addedDrawingCount: 5 }]);
});

// Spec: FR-016
test("should not count a text as a Drawing", () => {
  const textOnly = runTracker(createTrackerState([]), [[[textItem("t", "hi")], 0]]);
  assert.equal(textOnly.events.some((event) => event.event === "DrawingAdded"), false);
});

// Spec: IMPS-17, FR-015
test("hasPendingMessages should be true only while a text with words waits to settle", () => {
  const start = createTrackerState([]);
  assert.equal(hasPendingMessages(start), false);
  const typed = trackMessages(start, trackerSnapshot([textItem("a", "hello")]), 0, 1500).trackerState;
  assert.equal(hasPendingMessages(typed), true);
  assert.equal(hasPendingMessages(trackMessages(typed, trackerSnapshot([textItem("a", "hello")]), 2000, 1500).trackerState), false, "it was sent");
  assert.equal(hasPendingMessages(trackMessages(start, trackerSnapshot([textItem("b", "  ")]), 0, 1500).trackerState), false, "a blank text never goes out");
});

// Spec: FR-912
test("should send no DrawingAdded for a moved, a changed, or a deleted Drawing", () => {
  const box = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, updatedMs: 0, ...extra });
  let trackerState = trackMessages(createTrackerState([]), { items: [box("a"), box("b")], editingIds: new Set() }, 0, 1500).trackerState;
  for (const items of [[box("a", { x: 90 }), box("b")], [box("a", { strokeColor: "#e03131" }), box("b")], [box("a")]]) {
    const result = trackMessages(trackerState, { items, editingIds: new Set() }, 5000, 1500);
    assert.deepEqual(result.messageEvents, []);
    trackerState = result.trackerState;
  }
});

// Spec: FR-913
test("given two text Elements with the same text, when they settle, then two Messages go out", () => {
  const items = ["a", "b"].map((id) => ({ id, type: "text", text: "same", x: 0, y: 0, containerId: null, updatedMs: 0 }));
  const { messageEvents } = trackMessages(createTrackerState([]), { items, editingIds: new Set() }, 0, 0);
  assert.deepEqual(messageEvents.map((event) => [event.event, event.id]), [["MessageReceived", "a"], ["MessageReceived", "b"]]);
});

// Summary: keysWithNull shall return the "id.key" names of every key of the TrackerState entries that holds null.
function keysWithNull(trackerState) {
  return [...trackerState.entries].flatMap(([id, entry]) => Object.keys(entry).filter((key) => entry[key] === null).map((key) => `${id}.${key}`));
}

// Spec: FR-011, FR-012
// Why: 4.4 TrackerState: no key holds null (R3 Null Trap, OMPV); the code before R-325 wrote null for "no report" and "nothing waits".
test("TrackerState: no key of any entry holds null, through New, Changed, Reported, and the start", () => {
  const start = createTrackerState([textItem("old", "kept")]);
  const { trackerState: waiting } = runTracker(start, [[[textItem("old", "changed"), textItem("new", "hi")], 0, null]]);
  assert.deepEqual(keysWithNull(start), []);
  assert.deepEqual(keysWithNull(waiting), []);
  assert.equal(Object.hasOwn(waiting.entries.get("new"), "reportedText"), false, "a text with no report has no reportedText");
  const { trackerState: settled } = runTracker(waiting, [[[textItem("old", "changed"), textItem("new", "hi")], SETTLE_MS, null]]);
  assert.deepEqual(keysWithNull(settled), []);
  assert.deepEqual(Object.keys(settled.entries.get("new")), ["reportedText"], "a reported text has no pendingText and no pendingSinceMs");
});
