"use strict";

// Covers every cell of the TrackedTextStateMachine table (spec 3.4.2).

const test = require("node:test");
const assert = require("node:assert/strict");
const { createTrackerState, hasPendingMessages, trackMessages } = require("../../skills/debug-board-server/scripts/lib/message-tracker");

const SETTLE_MS = 1000;

// @purity pure
function text(id, value, extra = {}) {
  return { id, type: "text", x: 10.4, y: 20.6, width: 50, height: 25, text: value, containerId: null, updatedMs: 1, ...extra };
}

// @purity pure
function snap(items, editingId = null) {
  return { items, editingIds: new Set(editingId ? [editingId] : []) };
}

// @purity pure
function run(state, steps) {
  const events = [];
  let current = state;
  for (const [items, nowMs, editingId] of steps) {
    const result = trackMessages(current, snap(items, editingId), nowMs, SETTLE_MS);
    current = result.trackerState;
    events.push(...result.messageEvents);
  }
  return { state: current, events };
}

// Spec: FR-004
test("seeded text is not reported (FR-004)", () => {
  const state = createTrackerState([text("a", "old note")]);
  const { events } = run(state, [[[text("a", "old note")], 0], [[text("a", "old note")], 5000]]);
  assert.deepEqual(events, []);
});

// Spec: FR-011
test("New + TextChanged restarts the timer; Settled sends MessageReceived (FR-011)", () => {
  const { events } = run(createTrackerState([]), [
    [[text("a", "he")], 0],
    [[text("a", "hello")], 800],
    [[text("a", "hello")], 1700],
    [[text("a", "hello")], 1800],
  ]);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0], { event: "MessageReceived", id: "a", text: "hello", x: 10, y: 21, inShape: false });
});

// Spec: FR-011
test("settleMs boundary: reported exactly at settleMs, not before", () => {
  const before = run(createTrackerState([]), [[[text("a", "x")], 0], [[text("a", "x")], SETTLE_MS - 1]]);
  assert.equal(before.events.length, 0);
  const at = run(createTrackerState([]), [[[text("a", "x")], 0], [[text("a", "x")], SETTLE_MS]]);
  assert.equal(at.events.length, 1);
});

// Spec: FR-011
test("settleMs 0 reports on first sight", () => {
  const result = trackMessages(createTrackerState([]), snap([text("a", "x")]), 0, 0);
  assert.equal(result.messageEvents.length, 1);
});

// Spec: FR-015
test("blank text is not reported (FR-015)", () => {
  const { events } = run(createTrackerState([]), [[[text("a", "   ")], 0], [[text("a", "   ")], 5000]]);
  assert.deepEqual(events, []);
});

// Spec: FR-011, FR-015
test("blank first, then text: reported as MessageReceived", () => {
  const { events } = run(createTrackerState([]), [
    [[text("a", "")], 0],
    [[text("a", "hi")], 100],
    [[text("a", "hi")], 1100],
  ]);
  assert.deepEqual(events.map((e) => e.event), ["MessageReceived"]);
});

// Spec: FR-013
test("text that someone is typing is not reported (FR-013)", () => {
  const { events } = run(createTrackerState([]), [
    [[text("a", "hi")], 0, "a"],
    [[text("a", "hi")], 5000, "a"],
  ]);
  assert.deepEqual(events, []);
  const after = run(createTrackerState([]), [[[text("a", "hi")], 0, "a"], [[text("a", "hi")], 5000, null]]);
  assert.equal(after.events.length, 1);
});

// Spec: FR-012
test("Reported + TextChanged -> Changed; Settled sends MessageEdited (FR-012)", () => {
  const { events } = run(createTrackerState([text("a", "hello")]), [
    [[text("a", "hello world")], 0],
    [[text("a", "hello world")], 1000],
  ]);
  assert.deepEqual(events.map((e) => [e.event, e.text]), [["MessageEdited", "hello world"]]);
});

test("Changed + TextRestored -> Reported, no event (SC-016)", () => {
  const { events } = run(createTrackerState([text("a", "abc")]), [
    [[text("a", "abcd")], 0],
    [[text("a", "abc")], 500],
    [[text("a", "abc")], 5000],
  ]);
  assert.deepEqual(events, []);
});

// Spec: FR-011
test("Changed + TextChanged restarts the timer", () => {
  const { events } = run(createTrackerState([text("a", "a")]), [
    [[text("a", "ab")], 0],
    [[text("a", "abc")], 900],
    [[text("a", "abc")], 1500],
    [[text("a", "abc")], 1900],
  ]);
  assert.deepEqual(events.map((e) => e.text), ["abc"]);
});

// Spec: IMPS-528, IMPS-529
test("ItemDeleted removes the entry (IMPS-528)", () => {
  const { state } = run(createTrackerState([text("a", "x"), text("b", "y")]), [[[text("b", "y")], 0]]);
  assert.deepEqual([...state.entries.keys()], ["b"]);
});

test("text inside a shape has inShape true", () => {
  const { events } = run(createTrackerState([]), [[[text("a", "x", { containerId: "box" })], 0], [[text("a", "x", { containerId: "box" })], 1000]]);
  assert.equal(events[0].inShape, true);
});

// Spec: FR-016
test("more hand drawings send DrawingAdded once (FR-016)", () => {
  const draw = (id) => ({ id, type: "freedraw", x: 0, y: 0, width: 1, height: 1, text: null, containerId: null, updatedMs: 1 });
  const { events } = run(createTrackerState([draw("d1")]), [
    [[draw("d1"), draw("d2"), draw("d3")], 0],
    [[draw("d1"), draw("d2"), draw("d3")], 100],
    [[draw("d1")], 200],
  ]);
  assert.deepEqual(events, [{ event: "DrawingAdded", drawingCount: 3, added: 2 }]);
});

test("the old state is not changed", () => {
  const state = createTrackerState([]);
  trackMessages(state, snap([text("a", "x")]), 0, SETTLE_MS);
  assert.equal(state.entries.size, 0);
  assert.ok(Object.isFrozen(state));
});

// Spec: IMPS-16
test("text that arrives late but was changed before notBeforeMs is old (IMPS-16)", () => {
  const state = createTrackerState([], 5000);
  const oldItem = text("a", "old talk", { updatedMs: 4000 });
  const newItem = text("b", "new talk", { updatedMs: 6000 });
  const { events } = run(state, [[[oldItem, newItem], 7000], [[oldItem, newItem], 9000]]);
  assert.deepEqual(events.map((e) => e.text), ["new talk"]);
});

// Spec: FR-012, IMPS-16
test("old text that arrives late is reported when someone changes it later", () => {
  const state = createTrackerState([], 5000);
  const { events } = run(state, [
    [[text("a", "old", { updatedMs: 4000 })], 7000],
    [[text("a", "old, more", { updatedMs: 8000 })], 8000],
    [[text("a", "old, more", { updatedMs: 8000 })], 9000],
  ]);
  assert.deepEqual(events.map((e) => [e.event, e.text]), [["MessageEdited", "old, more"]]);
});

// Spec: IMPS-16
test("hand drawings older than notBeforeMs are not counted (IMPS-16)", () => {
  const draw = (id, updatedMs) => ({ id, type: "freedraw", x: 0, y: 0, width: 1, height: 1, text: null, containerId: null, updatedMs });
  const { events } = run(createTrackerState([], 5000), [[[draw("d1", 1000), draw("d2", 6000)], 7000]]);
  assert.deepEqual(events, [{ event: "DrawingAdded", drawingCount: 1, added: 1 }]);
});

// Spec: FR-016
test("shapes, arrows, and lines are Drawings too; text is not (FR-016)", () => {
  const shape = (id, type) => ({ id, type, x: 0, y: 0, width: 1, height: 1, text: null, containerId: null, updatedMs: 1 });
  const { events } = run(createTrackerState([]), [
    [[shape("e1", "ellipse"), shape("r1", "rectangle"), shape("a1", "arrow"), shape("l1", "line"), shape("d1", "diamond")], 0],
  ]);
  assert.deepEqual(events, [{ event: "DrawingAdded", drawingCount: 5, added: 5 }]);
  const textOnly = run(createTrackerState([]), [[[text("t", "hi")], 0]]);
  assert.equal(textOnly.events.some((e) => e.event === "DrawingAdded"), false);
});

// Spec: FR-015
test("a text waits to settle only while it has new words (IMPS-17, FR-015)", () => {
  const start = createTrackerState([]);
  assert.equal(hasPendingMessages(start), false);
  const typed = trackMessages(start, snap([text("a", "hello")]), 0, 1500).trackerState;
  assert.equal(hasPendingMessages(typed), true);
  assert.equal(hasPendingMessages(trackMessages(typed, snap([text("a", "hello")]), 2000, 1500).trackerState), false, "it was sent");
  assert.equal(hasPendingMessages(trackMessages(start, snap([text("b", "  ")]), 0, 1500).trackerState), false, "a blank text never goes out");
});

// Spec: FR-912
test("a moved, a changed, and a deleted Drawing send no DrawingAdded", () => {
  const box = (id, extra = {}) => ({ id, type: "rectangle", x: 0, y: 0, updatedMs: 0, ...extra });
  let state = trackMessages(createTrackerState([]), { items: [box("a"), box("b")], editingIds: new Set() }, 0, 1500).trackerState;
  for (const items of [[box("a", { x: 90 }), box("b")], [box("a", { strokeColor: "#e03131" }), box("b")], [box("a")]]) {
    const result = trackMessages(state, { items, editingIds: new Set() }, 5000, 1500);
    assert.deepEqual(result.messageEvents, []);
    state = result.trackerState;
  }
});

// Spec: FR-913
test("two text Elements with the same text are two Messages", () => {
  const items = ["a", "b"].map((id) => ({ id, type: "text", text: "same", x: 0, y: 0, containerId: null, updatedMs: 0 }));
  const { messageEvents } = trackMessages(createTrackerState([]), { items, editingIds: new Set() }, 0, 0);
  assert.deepEqual(messageEvents.map((event) => [event.event, event.id]), [["MessageReceived", "a"], ["MessageReceived", "b"]]);
});
