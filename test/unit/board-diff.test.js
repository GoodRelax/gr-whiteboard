"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize, summarizeBoard, diffBoards, countOf, toSentEvent } = require("../../skills/debug-board-server/scripts/lib/board-diff");

// @purity pure
function el(id, type, extra = {}) {
  return { id, type, x: 100, y: 100, width: 50, height: 20, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", ...extra };
}

// @purity pure
function text(id, words, extra = {}) {
  return el(id, "text", { text: words, ...extra });
}

// @purity pure
function diff(before, after, { firstSeen = new Map(), skip = new Set() } = {}) {
  return diffBoards(summarizeBoard(before), summarizeBoard(after), firstSeen, skip);
}

// Spec: FR-077
test("added texts come first, in the order the Server got them (FR-077)", () => {
  const firstSeen = new Map([["late", 20], ["early", 10]]);
  const result = diff([], [text("late", "second", { y: 0 }), text("early", "first", { y: 500 })], { firstSeen });
  assert.deepEqual(result.messages.map((m) => m.text), ["first", "second"]);
  assert.deepEqual(result.changes, []);
});

test("blank texts, texts being typed, and new Answers are not messages", () => {
  const answer = text("ans", "hi", { customData: { grwbKind: "answer" } });
  const result = diff([], [text("blank", "  "), text("typing", "hal"), answer], { skip: new Set(["typing"]) });
  assert.equal(countOf(result), 0);
});

// Spec: FR-075, FR-077
test("every kind of change is listed, sorted by kind (FR-070, FR-075)", () => {
  const before = [
    text("t1", "old words"), text("t2", "will go", { y: 300 }), el("box", "rectangle"),
    el("arrow", "arrow", { points: [[0, 0], [50, 0]] }), el("gone", "ellipse", { y: 900 }),
  ];
  const after = [
    text("t1", "new words"),
    el("box", "rectangle", { x: 160, backgroundColor: "#ffc9c9" }),
    el("arrow", "arrow", { points: [[0, 0], [50, 30]] }),
    el("pen", "freedraw", { y: 700 }),
  ];
  const { messages, changes } = diff(before, after);
  assert.deepEqual(messages, []);
  assert.deepEqual(changes.map((c) => [c.kind, c.id]), [
    ["edited", "t1"], ["deleted", "t2"], ["added", "pen"], ["changed", "arrow"], ["changed", "box"], ["deleted", "gone"],
  ]);
  const edited = changes[0];
  assert.deepEqual([edited.text, edited.oldText], ["new words", "old words"]);
  assert.equal(changes[1].text, "will go");
  // Why: Same kind: top to bottom, then left to right (the arrow is at x 100, the box now at x 160).
  const box = changes[4];
  assert.deepEqual(box.what, ["moved", "restyled"]);
  assert.deepEqual(box.from, { x: 100, y: 100 });
  assert.deepEqual(box.style, ["backgroundColor"]);
  assert.deepEqual(changes[3].what, ["reshaped"]);
});

test("small nudges, size changes of text, and version-only changes are not news", () => {
  const before = [text("t", "same", { width: 50 }), el("box", "rectangle")];
  const after = [text("t", "same", { width: 80 }), el("box", "rectangle", { x: 102, y: 98 })];
  assert.equal(countOf(diff(before, after)), 0);
});

// Spec: FR-075
test("a deleted or moved Answer is a change, marked isAnswer", () => {
  const answer = (extra) => text("ans", "hi", { customData: { grwbKind: "answer" }, ...extra });
  const moved = diff([answer({})], [answer({ x: 400 })]).changes;
  assert.deepEqual(moved.map((c) => [c.kind, c.isAnswer, c.what]), [["changed", true, ["moved"]]]);
  const deleted = diff([answer({})], []).changes;
  assert.deepEqual(deleted.map((c) => [c.kind, c.isAnswer, c.text]), [["deleted", true, "hi"]]);
});

test("a text inside a moved shape is not listed again", () => {
  const before = [el("box", "rectangle"), text("label", "A", { containerId: "box" })];
  const after = [el("box", "rectangle", { x: 300 }), text("label", "A", { containerId: "box", x: 300 })];
  assert.deepEqual(diff(before, after).changes.map((c) => c.id), ["box"]);
});

test("deleted items in the Baseline are not reported again; the event has both lists", () => {
  const result = diff([el("a", "rectangle", { isDeleted: true })], []);
  assert.equal(countOf(result), 0);
  assert.deepEqual(toSentEvent({ messages: [1], changes: [2] }), { event: "MessagesSent", messages: [1], changes: [2] });
  assert.equal(summarize(text("x", "t")).text, "t");
});

// Spec: FR-084, FR-926, FR-928
test("an image is a Drawing: added, then a new picture is restyled with fileId (FR-084)", () => {
  const image = el("img", "image", { fileId: "file0001" });
  const added = diff([], [image]);
  assert.deepEqual(added.changes.map((c) => [c.kind, c.type]), [["added", "image"]]);
  const swapped = diff([image], [{ ...image, fileId: "file0002" }]);
  assert.deepEqual(swapped.changes.map((c) => [c.kind, c.what, c.style]), [["changed", ["restyled"], ["fileId"]]]);
});

// Section: 0.8.0 summary fields, Addresses, and foldMoves

const { foldMoves } = require("../../skills/debug-board-server/scripts/lib/board-diff");

function stamped(figure, kind) {
  const customData = { grwbKind: "claudeItem", grwbFigure: figure };
  if (kind) customData.grwbMermaid = kind;
  return { customData };
}

// Why: A box with a bound label, and an arrow bound from one box to another, as the converter draws them.
function box(id, x, y, words, extra = {}) {
  const shape = el(id, "rectangle", { x, y, width: 100, height: 60, ...extra });
  return words ? [shape, text(`L-${id}`, words, { x: x + 10, y: y + 20, containerId: id, customData: extra.customData })] : [shape];
}

function link(id, from, to, x, y, points, extra = {}) {
  return el(id, "arrow", {
    x, y, points, startBinding: { elementId: from }, endBinding: { elementId: to }, startArrowhead: null, endArrowhead: "arrow", ...extra,
  });
}

function shift(list, ids, dx, dy) {
  return list.map((element) => (ids.includes(element.id) ? { ...element, x: element.x + dx, y: element.y + dy } : element));
}

function folded(before, after) {
  const baseline = summarizeBoard(before);
  const current = summarizeBoard(after);
  return foldMoves(diffBoards(baseline, current, new Map(), new Set()).changes, baseline, current);
}

// Why: A flowchart Start -> Check -> Done, top to bottom, stamped as `mermaid` figure fig-1.
function flowchart(kind = "flowchart", figure = "fig-1") {
  const mark = stamped(figure, kind);
  return [
    ...box("A", 0, 0, "Start", mark), ...box("B", 0, 150, "Check", mark), ...box("C", 0, 300, "Done", mark), ...box("D", 300, 150, "Other", mark),
    link("e1", "A", "B", 50, 60, [[0, 0], [0, 90]], mark), link("e2", "B", "C", 50, 210, [[0, 0], [0, 90]], mark),
  ];
}

// Spec: IMPS-77, IMPS-235
test("summarize keeps the bound ends, heads, figure, and Mermaid kind (IMPS-77)", () => {
  const arrow = summarize(link("e1", "A", "B", 0, 0, [[0, 0], [10, 0]], stamped("fig-3", "class")));
  assert.deepEqual([arrow.startId, arrow.endId, arrow.startArrowhead, arrow.endArrowhead, arrow.figure, arrow.mermaid],
    ["A", "B", null, "arrow", "fig-3", "class"]);
  const free = summarize(el("x", "line", { points: [[0, 0], [5, 5]] }));
  assert.deepEqual([free.startId, free.endId, free.figure, free.mermaid], [null, null, null, null]);
  assert.equal("startId" in summarize(el("r", "rectangle")), false, "only lines and arrows have ends");
});

// Spec: FR-737, FR-960
test("toSentEvent puts `to` on a message with an Address, and none on a message without (FR-737)", () => {
  const event = toSentEvent({ messages: [{ id: "a", text: "please check > bob > Ann" }, { id: "b", text: "no address" }], changes: [] });
  assert.deepEqual(event.messages.map((m) => m.to), [["bob", "Ann"], undefined]);
  assert.equal("to" in event.messages[1], false);
});

// Spec: FR-302, IMPS-76, FR-447
test("SC-207: a whole figure of 19 Items moved by (300, 200) is one movedTogether, no shot (FR-302)", () => {
  const mark = stamped("fig-7");
  const before = [];
  for (let i = 0; i < 10; i += 1) before.push(...box(`b${i}`, i * 200, 0, null, mark));
  for (let i = 0; i < 9; i += 1) before.push(link(`a${i}`, `b${i}`, `b${i + 1}`, i * 200 + 100, 30, [[0, 0], [100, 0]], mark));
  const after = shift(before, before.map((e) => e.id), 300, 200);
  const changes = folded(before, after);
  assert.deepEqual(changes, [{ kind: "movedTogether", figure: "fig-7", count: 19, by: { dx: 300, dy: 200 },
    firstIds: ["b0", "b1", "b2", "b3", "b4"], partial: false }]);
});

// Spec: FR-302, FR-443, FR-445, FR-446
test("SC-208: a rewire, a reorder, and a part of a figure each ask for a shot (FR-443, FR-445, FR-446)", () => {
  const before = flowchart(null, "fig-2");
  const rewired = folded(before, before.map((e) => (e.id === "e2" ? { ...e, endBinding: { elementId: "D" } } : e)));
  const entry = rewired.find((c) => c.kind === "rewired");
  assert.deepEqual([entry.id, entry.oldEnd, entry.newEnd, entry.oldStart, entry.newStart, entry.shot],
    ["e2", { id: "C", text: "Done" }, { id: "D", text: "Other" }, { id: "B", text: "Check" }, { id: "B", text: "Check" }, true]);
  const swapped = folded(before, shift(before, ["e1"], 0, 300));
  assert.deepEqual(swapped.find((c) => c.kind === "reordered"), { kind: "reordered", figure: "fig-2", firstIds: ["e2", "e1"], shot: true });
  const part = [];
  for (let i = 0; i < 10; i += 1) part.push(...box(`b${i}`, i * 200, 0, null, stamped("fig-4")));
  const moved = folded(part, shift(part, ["b0", "b1", "b2", "b3", "b4"], 0, 500));
  assert.deepEqual(moved.map((c) => [c.kind, c.count, c.partial, c.shot]), [["movedTogether", 5, true, true]]);
});

// Spec: FR-302, IMPS-76
test("a single free Item that moved stays a plain change, and an empty Board gives nothing (FR-302)", () => {
  const one = [el("solo", "rectangle")];
  assert.deepEqual(folded(one, shift(one, ["solo"], 50, 0)).map((c) => [c.kind, c.id]), [["changed", "solo"]]);
  assert.deepEqual(foldMoves([], new Map(), new Map()), []);
});

// Spec: IMPS-235, FR-947
test("SC-213 flowchart: a whole move and a move of 2 boxes keep the form: movedTogether, no shot (FR-305)", () => {
  const before = flowchart();
  const whole = folded(before, shift(before, before.map((e) => e.id), 300, 200));
  assert.deepEqual(whole.map((c) => [c.kind, c.figure, c.count, c.by, c.partial, c.shot]),
    [["movedTogether", "fig-1", 6, { dx: 300, dy: 200 }, false, undefined]]);
  const after = shift(before, ["A", "L-A", "B", "L-B", "e1"], 200, 0)
    .map((e) => (e.id === "e2" ? { ...e, x: 250, points: [[0, 0], [-200, 90]] } : e));
  const two = folded(before, after);
  assert.deepEqual(two.map((c) => [c.kind, c.count, c.partial, c.shot]), [["movedTogether", 4, true, undefined]]);
});

// Spec: IMPS-235
test("SC-213 flowchart: an end dragged to another box is one mermaidChanged, 1 - and 1 +, in place of rewired (FR-305)", () => {
  const before = flowchart();
  const changes = folded(before, before.map((e) => (e.id === "e2" ? { ...e, endBinding: { elementId: "D" } } : e)));
  const mermaid = changes.filter((c) => c.kind === "mermaidChanged");
  assert.deepEqual(mermaid, [{ kind: "mermaidChanged", figure: "fig-1", diagram: "flowchart",
    removed: ["Check --> Done"], added: ["Check --> Other"], shot: true }]);
  assert.equal(changes.some((c) => c.kind === "rewired"), false);
});

// Why: A sequence A ->> B : one, then B -->> A : two, with lifelines under the actor boxes.
function sequence() {
  const mark = stamped("fig-9", "sequence");
  return [
    ...box("A", 0, 0, "A", mark), ...box("B", 200, 0, "B", mark),
    el("lA", "line", { x: 50, y: 60, width: 0, height: 300, points: [[0, 0], [0, 300]], strokeStyle: "solid", ...mark }),
    el("lB", "line", { x: 250, y: 60, width: 0, height: 300, points: [[0, 0], [0, 300]], strokeStyle: "solid", ...mark }),
    el("m1", "arrow", { x: 50, y: 120, points: [[0, 0], [200, 0]], endArrowhead: "arrow", strokeStyle: "solid", ...mark }),
    text("L-m1", "one", { x: 120, y: 100, containerId: "m1", ...mark }),
    el("m2", "arrow", { x: 250, y: 200, points: [[0, 0], [-200, 0]], endArrowhead: "arrow", strokeStyle: "dotted", ...mark }),
    text("L-m2", "two", { x: 120, y: 180, containerId: "m2", ...mark }),
  ];
}

// Spec: IMPS-235
test("SC-213 sequence: an arrow moved above another, and a changed label, give mermaidChanged with a shot (FR-305)", () => {
  const before = sequence();
  const reordered = folded(before, shift(before, ["m2", "L-m2"], 0, -150));
  // Why: The moves of a figure whose form changed still follow FR-302: the moved arrow is a part that moved.
  assert.deepEqual(reordered.map((c) => [c.kind, c.diagram, c.removed, c.added, c.shot]), [
    ["mermaidChanged", "sequence", ["A ->> B : one"], ["A ->> B : one"], true],
    ["movedTogether", undefined, undefined, undefined, true],
  ]);
  assert.equal(reordered.some((c) => c.kind === "reordered"), false, "mermaidChanged replaces reordered");
  const relabelled = folded(before, before.map((e) => (e.id === "L-m1" ? { ...e, text: "first" } : e)));
  assert.deepEqual(relabelled.map((c) => c.kind), ["edited", "mermaidChanged"]);
  const lost = folded(before, before.filter((e) => e.id !== "lB"));
  assert.equal(lost.some((c) => c.kind === "mermaidChanged"), false, "a lifeline that is gone follows FR-302");
});

// Spec: IMPS-235, FR-946
test("SC-213 class, state, er: member edits stay ordinary; a head change and a rewire are mermaidChanged (FR-305)", () => {
  const classes = [...flowchart("class", "fig-5"), text("m", "+run()", { x: 10, y: 40, ...stamped("fig-5", "class") })];
  const member = folded(classes, classes.map((e) => (e.id === "m" ? { ...e, text: "+stop()" } : e)));
  assert.deepEqual(member.map((c) => c.kind), ["edited"]);
  const states = flowchart("state", "fig-6");
  const state = folded(states, states.map((e) => (e.id === "e1" ? { ...e, endBinding: { elementId: "D" } } : e)));
  assert.deepEqual(state.filter((c) => c.kind === "mermaidChanged").map((c) => [c.removed, c.added]), [[["Start --> Check"], ["Start --> Other"]]]);
  const ers = flowchart("er", "fig-8").map((e) => (e.type === "arrow" ? { ...e, startArrowhead: "cardinality_exactly_one", endArrowhead: "cardinality_zero_or_many" } : e));
  const head = folded(ers, ers.map((e) => (e.id === "e1" ? { ...e, endArrowhead: "cardinality_one_or_many" } : e)));
  assert.deepEqual(head.map((c) => [c.kind, c.removed, c.added]),
    [["mermaidChanged", ["Start ||--o{ Check"], ["Start ||--|{ Check"]]]);
});

// Spec: FR-302, FR-948
test("SC-213 pie: the picture moves as movedTogether with no shot (FR-302, FR-948)", () => {
  const before = [el("pic", "image", { fileId: "f1", ...stamped("fig-3", "pie") })];
  assert.deepEqual(folded(before, shift(before, ["pic"], 100, 0)).map((c) => [c.kind, c.count, c.shot]), [["movedTogether", 1, undefined]]);
});

// Spec: IMPS-77
test("an old Baseline without startId gives no rewired and no mermaidChanged (IMPS-77)", () => {
  const before = flowchart();
  const old = new Map([...summarizeBoard(before)].map(([id, s]) => {
    const { startId, endId, ...rest } = s;
    return [id, rest];
  }));
  const current = summarizeBoard(before.map((e) => (e.id === "e2" ? { ...e, endBinding: { elementId: "D" } } : e)));
  const changes = foldMoves(diffBoards(old, current, new Map(), new Set()).changes, old, current);
  assert.deepEqual(changes, []);
});

// Spec: IMPS-235
test("a deleted line of a stamped figure is a removed Mermaid line; the delete stays listed (FR-305)", () => {
  const before = flowchart();
  const changes = folded(before, before.filter((e) => e.id !== "e2"));
  assert.deepEqual(changes.map((c) => [c.kind, c.id || c.figure]), [["mermaidChanged", "fig-1"], ["deleted", "e2"]]);
  assert.deepEqual(changes[0].removed, ["Check --> Done"]);
});

// Spec: IMPS-235, FR-947
test("row 49: labels laid out again and arrows rerouted in a stamped figure fold into one movedTogether (FR-305)", () => {
  const before = flowchart();
  const after = before.map((e) => {
    if (e.id === "L-A") return { ...e, y: e.y - 29 };
    if (e.id === "e1") return { ...e, points: [[0, 0], [30, 90]] };
    if (e.id === "e2") return { ...e, x: e.x + 5, width: 90, points: [[0, 0], [10, 95]] };
    return e;
  });
  assert.deepEqual(folded(before, after).map((c) => [c.kind, c.count, c.shot]), [["movedTogether", 3, undefined]]);
  const plain = after.map((e) => ({ ...e, customData: { grwbKind: "claudeItem" } }));
  const unstamped = before.map((e) => ({ ...e, customData: { grwbKind: "claudeItem" } }));
  assert.equal(folded(unstamped, plain).length, 3, "without a stamp the changes stay as they are");
});
