"use strict";

// Summary: Unit tests of BoardDiff: the messages and changes of a Send, and the fold of moves and Mermaid forms.

const test = require("node:test");
const assert = require("node:assert/strict");
const { summarize, summarizeBoard, diffBoards, countOf, toSentEvent } = require("../../skills/debug-board-server/scripts/lib/board-diff");

// @purity pure
function elementOf(id, type, extra = {}) {
  return { id, type, x: 100, y: 100, width: 50, height: 20, angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent", ...extra };
}

// @purity pure
function text(id, words, extra = {}) {
  return elementOf(id, "text", { text: words, ...extra });
}

// @purity pure
function diff(before, after, { firstSeen = new Map(), skip = new Set() } = {}) {
  return diffBoards(summarizeBoard(before), summarizeBoard(after), firstSeen, skip);
}

// Spec: FR-077
test("added texts come first, in the order the Server got them", () => {
  const firstSeen = new Map([["late", 20], ["early", 10]]);
  const result = diff([], [text("late", "second", { y: 0 }), text("early", "first", { y: 500 })], { firstSeen });
  assert.deepEqual(result.messages.map((message) => message.text), ["first", "second"]);
  assert.deepEqual(result.changes, []);
});

// Spec: FR-013, FR-015, FR-092
test("blank texts, texts being typed, and new Answers are not messages", () => {
  const answer = text("ans", "hi", { customData: { grwbKind: "answer" } });
  const result = diff([], [text("blank", "  "), text("typing", "hal"), answer], { skip: new Set(["typing"]) });
  assert.equal(countOf(result), 0);
});

// Spec: FR-075, FR-077
test("every kind of change is listed with its fields, sorted by kind", () => {
  const before = [
    text("t1", "old words"), text("t2", "will go", { y: 300 }), elementOf("box", "rectangle"),
    elementOf("arrow", "arrow", { points: [[0, 0], [50, 0]] }), elementOf("gone", "ellipse", { y: 900 }),
  ];
  const after = [
    text("t1", "new words"),
    elementOf("box", "rectangle", { x: 160, backgroundColor: "#ffc9c9" }),
    elementOf("arrow", "arrow", { points: [[0, 0], [50, 30]] }),
    elementOf("pen", "freedraw", { y: 700 }),
  ];
  const { messages, changes } = diff(before, after);
  assert.deepEqual(messages, []);
  assert.deepEqual(changes.map((change) => [change.changeKind, change.id]), [
    ["edited", "t1"], ["deleted", "t2"], ["added", "pen"], ["changed", "arrow"], ["changed", "box"], ["deleted", "gone"],
  ]);
  const edited = changes[0];
  assert.deepEqual([edited.text, edited.oldText], ["new words", "old words"]);
  assert.equal(changes[1].text, "will go");
  // Why: Same kind: top to bottom, then left to right (the arrow is at x 100, the box now at x 160).
  const box = changes[4];
  assert.deepEqual(box.changedAspects, ["moved", "restyled"]);
  assert.deepEqual(box.oldPosition, { x: 100, y: 100 });
  assert.deepEqual(box.styleFields, ["backgroundColor"]);
  assert.deepEqual(changes[3].changedAspects, ["reshaped"]);
});

// Spec: FR-075, FR-302
test("small nudges, size changes of text, and version-only changes are not news", () => {
  const before = [text("t", "same", { width: 50 }), elementOf("box", "rectangle")];
  const after = [text("t", "same", { width: 80 }), elementOf("box", "rectangle", { x: 102, y: 98 })];
  assert.equal(countOf(diff(before, after)), 0);
});

// Spec: FR-075
test("a deleted or moved Answer is a change, marked isAnswer", () => {
  const answer = (extra) => text("ans", "hi", { customData: { grwbKind: "answer" }, ...extra });
  const moved = diff([answer({})], [answer({ x: 400 })]).changes;
  assert.deepEqual(moved.map((change) => [change.changeKind, change.isAnswer, change.changedAspects]), [["changed", true, ["moved"]]]);
  const deleted = diff([answer({})], []).changes;
  assert.deepEqual(deleted.map((change) => [change.changeKind, change.isAnswer, change.text]), [["deleted", true, "hi"]]);
});

// Spec: FR-075, FR-077
test("a text inside a moved shape is not listed again", () => {
  const before = [elementOf("box", "rectangle"), text("label", "A", { containerId: "box" })];
  const after = [elementOf("box", "rectangle", { x: 300 }), text("label", "A", { containerId: "box", x: 300 })];
  assert.deepEqual(diff(before, after).changes.map((change) => change.id), ["box"]);
});

// Spec: FR-075
test("a deleted Element in the Baseline is not reported again", () => {
  const result = diff([elementOf("a", "rectangle", { isDeleted: true })], []);
  assert.equal(countOf(result), 0);
});

// Spec: FR-077, FR-737
test("toSentEvent puts the messages and the changes into one MessagesSent event", () => {
  assert.deepEqual(toSentEvent({ messages: [1], changes: [2] }), { event: "MessagesSent", messages: [1], boardChanges: [2] });
});

// Spec: FR-077
test("summarize keeps the text of a text Element", () => {
  assert.equal(summarize(text("x", "t")).text, "t");
});

// Spec: FR-084, FR-926
test("a new image is listed as an added Drawing of type image", () => {
  const image = elementOf("img", "image", { fileId: "file0001" });
  const added = diff([], [image]);
  assert.deepEqual(added.changes.map((change) => [change.changeKind, change.type]), [["added", "image"]]);
});

// Spec: FR-084, FR-928
test("a new picture in the same image is listed as restyled with fileId", () => {
  const image = elementOf("img", "image", { fileId: "file0001" });
  const swapped = diff([image], [{ ...image, fileId: "file0002" }]);
  assert.deepEqual(swapped.changes.map((change) => [change.changeKind, change.changedAspects, change.styleFields]), [["changed", ["restyled"], ["fileId"]]]);
});

// Section: 0.8.0 summary fields, Addresses, and foldMoves

const { foldMoves } = require("../../skills/debug-board-server/scripts/lib/board-diff");

// @purity pure
function stamped(figure, kind) {
  const customData = { grwbKind: "claudeItem", grwbFigure: figure };
  if (kind) customData.grwbMermaidKind = kind;
  return { customData };
}

// Why: A box with a bound label, and an arrow bound from one box to another, as the converter draws them.
// @purity pure
function box(id, x, y, words, extra = {}) {
  const shape = elementOf(id, "rectangle", { x, y, width: 100, height: 60, ...extra });
  return words ? [shape, text(`L-${id}`, words, { x: x + 10, y: y + 20, containerId: id, customData: extra.customData })] : [shape];
}

// @purity pure
function link(id, from, to, x, y, points, extra = {}) {
  return elementOf(id, "arrow", {
    x, y, points, startBinding: { elementId: from }, endBinding: { elementId: to }, startArrowhead: null, endArrowhead: "arrow", ...extra,
  });
}

// @purity pure
function shift(list, ids, dx, dy) {
  return list.map((element) => (ids.includes(element.id) ? { ...element, x: element.x + dx, y: element.y + dy } : element));
}

// @purity pure
function folded(before, after) {
  const baseline = summarizeBoard(before);
  const current = summarizeBoard(after);
  return foldMoves(diffBoards(baseline, current, new Map(), new Set()).changes, baseline, current);
}

// Why: A flowchart Start -> Check -> Done, top to bottom, stamped as `mermaid` figure fig-1.
// @purity pure
function flowchart(kind = "flowchart", figure = "fig-1") {
  const mark = stamped(figure, kind);
  return [
    ...box("A", 0, 0, "Start", mark), ...box("B", 0, 150, "Check", mark), ...box("C", 0, 300, "Done", mark), ...box("D", 300, 150, "Other", mark),
    link("e1", "A", "B", 50, 60, [[0, 0], [0, 90]], mark), link("e2", "B", "C", 50, 210, [[0, 0], [0, 90]], mark),
  ];
}

// Spec: IMPS-77, IMPS-235
test("summarize keeps the bound ends, heads, figure, and Mermaid kind", () => {
  const arrow = summarize(link("e1", "A", "B", 0, 0, [[0, 0], [10, 0]], stamped("fig-3", "class")));
  assert.deepEqual([arrow.startId, arrow.endId, arrow.startArrowhead, arrow.endArrowhead, arrow.figure, arrow.mermaidKind],
    ["A", "B", null, "arrow", "fig-3", "class"]);
  const free = summarize(elementOf("x", "line", { points: [[0, 0], [5, 5]] }));
  assert.deepEqual([free.startId, free.endId, free.figure, free.mermaidKind], [null, null, null, null]);
  assert.equal("startId" in summarize(elementOf("r", "rectangle")), false, "only lines and arrows have ends");
});

// Spec: FR-737, FR-960
test("toSentEvent puts `to` on a message with an Address, and none on a message without", () => {
  const event = toSentEvent({ messages: [{ id: "a", text: "please check > bob > Ann" }, { id: "b", text: "no address" }], changes: [] });
  assert.deepEqual(event.messages.map((message) => message.to), [["bob", "Ann"], undefined]);
  assert.equal("to" in event.messages[1], false);
});

// Spec: SC-207, UC-12.OK, FR-302, IMPS-76, FR-447
test("SC-207: A whole figure moves", () => {
  const mark = stamped("fig-7");
  const before = [];
  for (let i = 0; i < 10; i += 1) before.push(...box(`b${i}`, i * 200, 0, null, mark));
  for (let i = 0; i < 9; i += 1) before.push(link(`a${i}`, `b${i}`, `b${i + 1}`, i * 200 + 100, 30, [[0, 0], [100, 0]], mark));
  const after = shift(before, before.map((element) => element.id), 300, 200);
  const changes = folded(before, after);
  assert.deepEqual(changes, [{ changeKind: "movedTogether", figure: "fig-7", movedItemCount: 19, moveDistance: { deltaXPx: 300, deltaYPx: 200 },
    firstIds: ["b0", "b1", "b2", "b3", "b4"], isPartialMove: false }]);
});

// Spec: SC-208, UC-12.OK, FR-443, FR-446, IMPS-77
test("SC-208: A move that changes the meaning (drags one arrow end to another box)", () => {
  const before = flowchart(null, "fig-2");
  const rewired = folded(before, before.map((element) => (element.id === "e2" ? { ...element, endBinding: { elementId: "D" } } : element)));
  const entry = rewired.find((change) => change.changeKind === "rewired");
  assert.deepEqual([entry.id, entry.oldArrowEndItem, entry.newArrowEndItem, entry.oldArrowStartItem, entry.newArrowStartItem, entry.isScreenshotNeeded],
    ["e2", { id: "C", text: "Done" }, { id: "D", text: "Other" }, { id: "B", text: "Check" }, { id: "B", text: "Check" }, true]);
});

// Spec: SC-208, UC-12.OK, FR-445, FR-446
test("SC-208: A move that changes the meaning (moves one arrow above another)", () => {
  const before = flowchart(null, "fig-2");
  const swapped = folded(before, shift(before, ["e1"], 0, 300));
  assert.deepEqual(swapped.find((change) => change.changeKind === "reordered"), { changeKind: "reordered", figure: "fig-2", firstIds: ["e2", "e1"], isScreenshotNeeded: true });
});

// Spec: SC-208, UC-12.OK, FR-302, FR-446
test("SC-208: A move that changes the meaning (moves 5 of the 10 boxes of a figure)", () => {
  const part = [];
  for (let i = 0; i < 10; i += 1) part.push(...box(`b${i}`, i * 200, 0, null, stamped("fig-4")));
  const moved = folded(part, shift(part, ["b0", "b1", "b2", "b3", "b4"], 0, 500));
  assert.deepEqual(moved.map((change) => [change.changeKind, change.movedItemCount, change.isPartialMove, change.isScreenshotNeeded]), [["movedTogether", 5, true, true]]);
});

// Spec: FR-302, IMPS-76
test("a single free Item that moved stays a plain change", () => {
  const one = [elementOf("solo", "rectangle")];
  assert.deepEqual(folded(one, shift(one, ["solo"], 50, 0)).map((change) => [change.changeKind, change.id]), [["changed", "solo"]]);
});

// Spec: FR-302, IMPS-76
test("given no changes, foldMoves gives no change", () => {
  assert.deepEqual(foldMoves([], new Map(), new Map()), []);
});

// Spec: SC-213, UC-12.OK, FR-947, IMPS-235
test("SC-213: The Mermaid form of a figure (flowchart, moves the whole figure)", () => {
  const before = flowchart();
  const whole = folded(before, shift(before, before.map((element) => element.id), 300, 200));
  assert.deepEqual(whole.map((change) => [change.changeKind, change.figure, change.movedItemCount, change.moveDistance, change.isPartialMove, change.isScreenshotNeeded]),
    [["movedTogether", "fig-1", 6, { deltaXPx: 300, deltaYPx: 200 }, false, undefined]]);
});

// Spec: SC-213, UC-12.OK, FR-947, IMPS-235
test("SC-213: The Mermaid form of a figure (flowchart, moves 2 boxes, joins stay)", () => {
  const before = flowchart();
  const after = shift(before, ["A", "L-A", "B", "L-B", "e1"], 200, 0)
    .map((element) => (element.id === "e2" ? { ...element, x: 250, points: [[0, 0], [-200, 90]] } : element));
  const two = folded(before, after);
  assert.deepEqual(two.map((change) => [change.changeKind, change.movedItemCount, change.isPartialMove, change.isScreenshotNeeded]), [["movedTogether", 4, true, undefined]]);
});

// Spec: SC-213, UC-12.OK, FR-305, IMPS-235
test("SC-213: The Mermaid form of a figure (flowchart, drags an arrow end to another box)", () => {
  const before = flowchart();
  const changes = folded(before, before.map((element) => (element.id === "e2" ? { ...element, endBinding: { elementId: "D" } } : element)));
  const mermaid = changes.filter((change) => change.changeKind === "mermaidChanged");
  assert.deepEqual(mermaid, [{ changeKind: "mermaidChanged", figure: "fig-1", mermaidKind: "flowchart",
    removedLineTexts: ["Check --> Done"], addedLineTexts: ["Check --> Other"], isScreenshotNeeded: true }]);
  assert.equal(changes.some((change) => change.changeKind === "rewired"), false);
});

// Why: A sequence A ->> B : one, then B -->> A : two, with lifelines under the actor boxes.
// @purity pure
function sequence() {
  const mark = stamped("fig-9", "sequence");
  return [
    ...box("A", 0, 0, "A", mark), ...box("B", 200, 0, "B", mark),
    elementOf("lA", "line", { x: 50, y: 60, width: 0, height: 300, points: [[0, 0], [0, 300]], strokeStyle: "solid", ...mark }),
    elementOf("lB", "line", { x: 250, y: 60, width: 0, height: 300, points: [[0, 0], [0, 300]], strokeStyle: "solid", ...mark }),
    elementOf("m1", "arrow", { x: 50, y: 120, points: [[0, 0], [200, 0]], endArrowhead: "arrow", strokeStyle: "solid", ...mark }),
    text("L-m1", "one", { x: 120, y: 100, containerId: "m1", ...mark }),
    elementOf("m2", "arrow", { x: 250, y: 200, points: [[0, 0], [-200, 0]], endArrowhead: "arrow", strokeStyle: "dotted", ...mark }),
    text("L-m2", "two", { x: 120, y: 180, containerId: "m2", ...mark }),
  ];
}

// Spec: SC-213, UC-12.OK, FR-305, IMPS-235
test("SC-213: The Mermaid form of a figure (sequence, moves one arrow above another)", () => {
  const before = sequence();
  const reordered = folded(before, shift(before, ["m2", "L-m2"], 0, -150));
  // Why: The moves of a figure whose form changed still follow FR-302: the moved arrow is a part that moved.
  assert.deepEqual(reordered.map((change) => [change.changeKind, change.mermaidKind, change.removedLineTexts, change.addedLineTexts, change.isScreenshotNeeded]), [
    ["mermaidChanged", "sequence", ["A ->> B : one"], ["A ->> B : one"], true],
    ["movedTogether", undefined, undefined, undefined, true],
  ]);
  assert.equal(reordered.some((change) => change.changeKind === "reordered"), false, "mermaidChanged replaces reordered");
});

// Spec: SC-213, UC-12.OK, FR-305, IMPS-235
test("SC-213: The Mermaid form of a figure (sequence, changes the label of one arrow)", () => {
  const before = sequence();
  const relabelled = folded(before, before.map((element) => (element.id === "L-m1" ? { ...element, text: "first" } : element)));
  assert.deepEqual(relabelled.map((change) => change.changeKind), ["edited", "mermaidChanged"]);
});

// Spec: FR-948, IMPS-235
test("given a sequence figure that lost a lifeline, the Send follows FR-302 and has no mermaidChanged", () => {
  const before = sequence();
  const lost = folded(before, before.filter((element) => element.id !== "lB"));
  assert.equal(lost.some((change) => change.changeKind === "mermaidChanged"), false, "a lifeline that is gone follows FR-302");
});

// Spec: SC-213, UC-12.OK, FR-946, IMPS-235
test("SC-213: The Mermaid form of a figure (class, edits a member of a class)", () => {
  const classes = [...flowchart("class", "fig-5"), text("m", "+run()", { x: 10, y: 40, ...stamped("fig-5", "class") })];
  const member = folded(classes, classes.map((element) => (element.id === "m" ? { ...element, text: "+stop()" } : element)));
  assert.deepEqual(member.map((change) => change.changeKind), ["edited"]);
});

// Spec: SC-213, UC-12.OK, FR-305, IMPS-235
test("SC-213: The Mermaid form of a figure (state, drags an arrow end to another state)", () => {
  const states = flowchart("state", "fig-6");
  const state = folded(states, states.map((element) => (element.id === "e1" ? { ...element, endBinding: { elementId: "D" } } : element)));
  assert.deepEqual(state.filter((change) => change.changeKind === "mermaidChanged").map((change) => [change.removedLineTexts, change.addedLineTexts]), [[["Start --> Check"], ["Start --> Other"]]]);
});

// Spec: SC-213, UC-12.OK, FR-305, IMPS-235
test("SC-213: The Mermaid form of a figure (er, changes the head at one line end)", () => {
  const ers = flowchart("er", "fig-8").map((element) => (element.type === "arrow" ? { ...element, startArrowhead: "cardinality_exactly_one", endArrowhead: "cardinality_zero_or_many" } : element));
  const head = folded(ers, ers.map((element) => (element.id === "e1" ? { ...element, endArrowhead: "cardinality_one_or_many" } : element)));
  assert.deepEqual(head.map((change) => [change.changeKind, change.removedLineTexts, change.addedLineTexts]),
    [["mermaidChanged", ["Start ||--o{ Check"], ["Start ||--|{ Check"]]]);
});

// Spec: SC-213, UC-12.OK, FR-302, FR-948
test("SC-213: The Mermaid form of a figure (pie, moves the picture)", () => {
  const before = [elementOf("pic", "image", { fileId: "f1", ...stamped("fig-3", "pie") })];
  assert.deepEqual(folded(before, shift(before, ["pic"], 100, 0)).map((change) => [change.changeKind, change.movedItemCount, change.isScreenshotNeeded]), [["movedTogether", 1, undefined]]);
});

// Spec: IMPS-77
test("an old Baseline without startId gives no rewired and no mermaidChanged", () => {
  const before = flowchart();
  const old = new Map([...summarizeBoard(before)].map(([id, summary]) => {
    const { startId, endId, ...rest } = summary;
    return [id, rest];
  }));
  const current = summarizeBoard(before.map((element) => (element.id === "e2" ? { ...element, endBinding: { elementId: "D" } } : element)));
  const changes = foldMoves(diffBoards(old, current, new Map(), new Set()).changes, old, current);
  assert.deepEqual(changes, []);
});

// Spec: IMPS-235, FR-305
test("given a deleted line of a stamped figure, the Send lists a removed Mermaid line beside the delete", () => {
  const before = flowchart();
  const changes = folded(before, before.filter((element) => element.id !== "e2"));
  assert.deepEqual(changes.map((change) => [change.changeKind, change.id || change.figure]), [["mermaidChanged", "fig-1"], ["deleted", "e2"]]);
  assert.deepEqual(changes[0].removedLineTexts, ["Check --> Done"]);
});

// Spec: IMPS-235, FR-302
test("a line of a Person joins the form of each figure that it is bound to", () => {
  const before = [...flowchart("flowchart", "fig-1"), ...flowchart("flowchart", "fig-2").map((element) => {
    const renamed = { ...element, id: `z${element.id}`, x: element.x + 2000, ...(element.text ? { text: `z${element.text}` } : {}) };
    if (element.containerId) renamed.containerId = `z${element.containerId}`;
    if (element.startBinding) Object.assign(renamed, { startBinding: { elementId: `z${element.startBinding.elementId}` }, endBinding: { elementId: `z${element.endBinding.elementId}` } });
    return renamed;
  }), elementOf("p", "arrow", { x: 100, y: 30, points: [[0, 0], [1900, 0]], startArrowhead: null, endArrowhead: "arrow" })];
  const after = before.map((element) => (element.id === "p" ? { ...element, startBinding: { elementId: "A" }, endBinding: { elementId: "zD" } } : element));
  const forms = folded(before, after).filter((change) => change.changeKind === "mermaidChanged");
  assert.deepEqual(forms.map((change) => [change.figure, change.removedLineTexts, change.addedLineTexts]), [["fig-1", [], ["Start --> zOther"]], ["fig-2", [], ["Start --> zOther"]]]);
});

// Spec: FR-302, NFR-001
test("a Board of 500 figures that all moved is folded in much less than one tick", () => {
  const before = [];
  for (let i = 0; i < 500; i += 1) {
    for (const element of flowchart("flowchart", `fig-${i}`)) {
      const placed = { ...element, id: `${element.id}-${i}`, x: element.x + i * 500 };
      if (element.containerId) placed.containerId = `${element.containerId}-${i}`;
      if (element.startBinding) Object.assign(placed, { startBinding: { elementId: `${element.startBinding.elementId}-${i}` }, endBinding: { elementId: `${element.endBinding.elementId}-${i}` } });
      before.push(placed);
    }
  }
  const baseline = summarizeBoard(before);
  const current = summarizeBoard(shift(before, before.map((element) => element.id), 30, 20));
  const { changes } = diffBoards(baseline, current, new Map(), new Set());
  let visits = 0;
  // Why: Reads of the whole Board are counted, not milliseconds, so a busy computer does not matter.
  for (const board of [baseline, current]) {
    const { values } = board;
    board.values = () => { visits += 1; return values.call(board); };
  }
  const out = foldMoves(changes, baseline, current);
  assert.deepEqual([out.length, out.every((change) => change.changeKind === "movedTogether" && change.movedItemCount === 6 && change.isPartialMove === false)], [500, true]);
  assert.ok(visits < 20, `${visits} reads of the whole Board`);
});

// Spec: FR-1120, IMPS-686
test("moveDistance is the move of the box from the Baseline, not the step of the lines that followed it", () => {
  const before = flowchart();
  const after = before.map((element) => {
    if (element.id === "B" || element.id === "L-B") return { ...element, x: element.x + 136, y: element.y - 18 };
    if (element.id === "e1") return { ...element, x: element.x + 7, y: element.y + 8, points: [[0, 0], [129, 64]] };
    if (element.id === "e2") return { ...element, x: element.x + 7, y: element.y + 8, points: [[0, 0], [-143, 82]] };
    return element;
  });
  const moved = folded(before, after).filter((change) => change.changeKind === "movedTogether");
  assert.deepEqual(moved.map((change) => [change.figure, change.moveDistance]), [["fig-1", { deltaXPx: 136, deltaYPx: -18 }]]);
});

// Why: A flowchart whose labels were laid out again and whose arrows were rerouted, before and after.
// @purity pure
function relaidFlowchart() {
  const before = flowchart();
  const after = before.map((element) => {
    if (element.id === "L-A") return { ...element, y: element.y - 29 };
    if (element.id === "e1") return { ...element, points: [[0, 0], [30, 90]] };
    if (element.id === "e2") return { ...element, x: element.x + 5, width: 90, points: [[0, 0], [10, 95]] };
    return element;
  });
  return { before, after };
}

// Spec: IMPS-235, FR-947, FR-305
test("labels laid out again and arrows rerouted in a stamped figure fold into one movedTogether", () => {
  const { before, after } = relaidFlowchart();
  assert.deepEqual(folded(before, after).map((change) => [change.changeKind, change.movedItemCount, change.isScreenshotNeeded]), [["movedTogether", 3, undefined]]);
});

// Spec: FR-948
test("given a figure with no stamp of the kind, labels laid out again and arrows rerouted stay as plain changes", () => {
  const { before, after } = relaidFlowchart();
  const plain = after.map((element) => ({ ...element, customData: { grwbKind: "claudeItem" } }));
  const unstamped = before.map((element) => ({ ...element, customData: { grwbKind: "claudeItem" } }));
  assert.equal(folded(unstamped, plain).length, 3, "without a stamp the changes stay as they are");
});
