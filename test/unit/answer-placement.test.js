"use strict";

// Summary: Unit tests of AnswerPlacement: the Board Point of an Answer.

const test = require("node:test");
const assert = require("node:assert/strict");
const { frameworkBoxesOf, placeAnswer, clearOfItems, estimateSize, obstacleBoxes } = require("../../skills/debug-board-server/scripts/lib/answer-placement");

// @purity pure
function item(id, x, y, height, updatedMs, type = "text") {
  return { id, type, x, y, width: 10, height, text: type === "text" ? "t" : null, containerId: null, updatedMs };
}

// Spec: FR-030, FR-402
// Why: hand-out-jobs puts the Answer at emptyBoardStartPx (FR-402) before it calls placeAnswer, so placeAnswer alone returns the origin.
test("given no Items, placeAnswer returns the origin (0, 0)", () => {
  assert.deepEqual(placeAnswer([], new Set(), 40), { x: 0, y: 0 });
});

// Spec: SC-020, UC-11.OK, FR-030
test("SC-020: Answer below the newest Message, a little to the left", () => {
  const items = [item("a", 100, 900, 100, 1), item("msg", 1410, 500, 25, 5), item("own", 700, 600, 20, 9)];
  assert.deepEqual(placeAnswer(items, new Set(["own"]), 12, 170), { x: 1240, y: 537 });
});

// Spec: FR-030
test("the newest Message wins over a newer drawing", () => {
  const items = [item("msg", 400, 100, 25, 1), item("pen", 0, 0, 50, 9, "freedraw")];
  assert.deepEqual(placeAnswer(items, new Set(), 10, 100), { x: 300, y: 135 });
});

// Spec: FR-030
test("a second Answer to the same Message goes below the first", () => {
  const items = [item("msg", 400, 100, 25, 1), item("ans1", 300, 135, 25, 2)];
  const point = placeAnswer(items, new Set(["ans1"]), 10, 100, { width: 50, height: 25 });
  assert.deepEqual(point, { x: 300, y: 171 });
});

// Spec: FR-030
test("given only own Items, the Answer goes below the newest own Item with no indent", () => {
  const items = [item("o1", 10, 0, 20, 1), item("o2", 30, 50, 20, 2)];
  assert.deepEqual(placeAnswer(items, new Set(["o1", "o2"]), 0, 170), { x: 30, y: 70 + 11 });
});

// Spec: FR-029
test("given a point on an Item, clearOfItems moves the point below the Items until it is free", () => {
  const items = [item("a", 0, 100, 25, 1), item("b", 0, 165, 50, 2)];
  // Why: (5, 110) is on "a"; below "a" is (5, 165), which is on "b"; below "b" is free.
  assert.deepEqual(clearOfItems({ x: 5, y: 110 }, items, 40), { x: 5, y: 255 });
  assert.deepEqual(clearOfItems({ x: 500, y: 110 }, items, 40), { x: 500, y: 110 });
});

// Spec: FR-029
test("the whole expected box of the Answer must be free, not only its corner", () => {
  const items = [item("right", 200, 100, 25, 1)];
  assert.deepEqual(clearOfItems({ x: 0, y: 100 }, items, 10), { x: 0, y: 100 });
  assert.deepEqual(clearOfItems({ x: 0, y: 100 }, items, 10, { width: 250, height: 25 }), { x: 0, y: 136 });
});

// Spec: FR-030, IMPS-64
test("should estimate the width from the longest line and the height from the line count", () => {
  assert.deepEqual(estimateSize("ab\nabcd", 20), { width: 44, height: 50 });
});

// Spec: FR-533
test("estimateSize counts a Chinese or Japanese character as one em", () => {
  assert.deepEqual(estimateSize("ab\n\u65e5\u672c\u8a9e", 20), { width: 60, height: 50 });
});

// Spec: FR-532
test("a vertical line covers the place of an Answer by its points, not its old width and height", () => {
  const line = { id: "v", type: "line", x: 500, y: 0, width: 100, height: 0, points: [[0, 0], [0, 730]], updatedMs: 1 };
  assert.deepEqual(clearOfItems({ x: 450, y: 300 }, [line], 10, { width: 100, height: 25 }), { x: 450, y: 741 });
});

function box(id, x, y, width, height, extra = {}) {
  return { id, type: "rectangle", x, y, width, height, text: null, containerId: null, updatedMs: 1, backgroundColor: "transparent", ...extra };
}

function text(id, x, y, width, height, updatedMs, extra = {}) {
  return { id, type: "text", x, y, width, height, text: "t", containerId: null, updatedMs, isAnswer: false, isByClaude: false, ...extra };
}

function tableLines(prefix, x, y, width, height, cols, rows) {
  const lines = [];
  for (let r = 0; r <= rows; r += 1) {
    lines.push({ id: `${prefix}-h${r}`, type: "line", x, y: y + (height / rows) * r, width, height: 0, points: [[0, 0], [width, 0]], updatedMs: 1 });
  }
  for (let c = 0; c <= cols; c += 1) {
    lines.push({ id: `${prefix}-v${c}`, type: "line", x: x + (width / cols) * c, y, width: 0, height, points: [[0, 0], [0, height]], updatedMs: 1 });
  }
  return lines;
}

const SIZE = { width: 100, height: 25 };

// Spec: FR-253
test("the inside of a large rectangle with no label and no fill is free", () => {
  const frame = box("big", 0, 0, 600, 400);
  assert.deepEqual(clearOfItems({ x: 100, y: 100 }, [frame], 10, SIZE), { x: 100, y: 100 });
});

// Spec: FR-419
test("the border of a large rectangle with no label and no fill is an obstacle", () => {
  const frame = box("big", 0, 0, 600, 400);
  assert.deepEqual(clearOfItems({ x: 100, y: -10 }, [frame], 10, SIZE), { x: 100, y: 11 }, "the top border pushes the Answer in");
});

// Spec: FR-253
test("a filled, labeled, or smaller rectangle is an obstacle as a whole", () => {
  assert.deepEqual(clearOfItems({ x: 100, y: 100 }, [box("filled", 0, 0, 600, 400, { backgroundColor: "#ffc9c9" })], 10, SIZE), { x: 100, y: 411 });
  assert.deepEqual(clearOfItems({ x: 100, y: 100 }, [box("labeled", 0, 0, 600, 400), text("l", 280, 190, 40, 20, 1, { containerId: "labeled" })], 10, SIZE),
    { x: 100, y: 411 }, "a label makes it an ordinary box");
  assert.deepEqual(clearOfItems({ x: 10, y: 10 }, [box("small", 0, 0, 90, 400)], 10, SIZE), { x: 10, y: 411 }, "smaller than the Answer");
});

// @purity pure
function subgraphFrameParts() {
  return {
    frame: box("sub", 0, 0, 600, 400),
    title: text("st", 270, 5, 60, 25, 1, { containerId: "sub", verticalAlign: "top" }),
    inner: box("node", 50, 60, 100, 60, { backgroundColor: "#fff" }),
  };
}

// Spec: FR-253, FR-419
test("a frame (a rectangle with a top label that holds other Items) is free inside, and its title is an obstacle", () => {
  const { frame, title, inner } = subgraphFrameParts();
  assert.deepEqual(clearOfItems({ x: 300, y: 200 }, [frame, title, inner], 10, SIZE), { x: 300, y: 200 });
  assert.deepEqual(clearOfItems({ x: 280, y: 10 }, [frame, title, inner], 10, SIZE), { x: 280, y: 41 }, "the title is still an obstacle");
});

// Spec: FR-253
test("a labeled rectangle with nothing inside, or with a middle label, is no frame and blocks its inside", () => {
  const { frame, title, inner } = subgraphFrameParts();
  const empty = [frame, title];
  assert.deepEqual(clearOfItems({ x: 300, y: 200 }, empty, 10, SIZE), { x: 300, y: 411 }, "a top label with nothing inside is no frame");
  const middle = [frame, { ...title, verticalAlign: "middle" }, inner];
  assert.deepEqual(clearOfItems({ x: 300, y: 200 }, middle, 10, SIZE), { x: 300, y: 411 });
});

// Spec: FR-189
test("a table of lines is one obstacle, so an Answer never lands in an empty cell", () => {
  const lines = tableLines("t1", 0, 0, 400, 300, 4, 3);
  const boxes = obstacleBoxes(lines, SIZE);
  assert.deepEqual(boxes, [{ id: "t1", x: 0, y: 0, width: 400, height: 300 }]);
  assert.deepEqual(clearOfItems({ x: 150, y: 120 }, lines, 10, SIZE), { x: 150, y: 311 });
  assert.deepEqual(obstacleBoxes([], SIZE), [], "empty Board");
});

// Spec: FR-254, FR-1117
test("given an answeredId, the Answer goes just below the answered text, one step to the left", () => {
  const items = [text("q", 100, 100, 200, 50, 5), text("older", 100, 0, 80, 25, 1)];
  assert.deepEqual(placeAnswer(items, new Set(), 8, 170, SIZE, { answeredId: "q", stepPx: 40 }), { x: 60, y: 158 });
  assert.deepEqual(placeAnswer(items, new Set(), 8, 170, SIZE, { answeredId: "q" }), { x: 60, y: 158 }, "default step 40");
});

// @purity pure
function frameworkFigureElements() {
  return [
    { id: "f1", type: "rectangle", x: 0, y: 0, width: 400, height: 300, customData: { grwbKind: "framework", grwbFigure: "fig-3" } },
    { id: "f2", type: "line", x: 200, y: 0, width: 0, height: 300, points: [[0, 0], [0, 300]], customData: { grwbKind: "framework", grwbFigure: "fig-3" } },
    { id: "gone", type: "rectangle", x: 0, y: 0, width: 900, height: 900, isDeleted: true, customData: { grwbKind: "framework", grwbFigure: "fig-3" } },
  ];
}

// Spec: IMPS-681
test("frameworkBoxesOf takes one box from the live framework Elements of a figure", () => {
  assert.deepEqual(frameworkBoxesOf(frameworkFigureElements()), [{ x: 0, y: 0, width: 400, height: 300 }]);
});

// Spec: FR-1116, IMPS-681
test("given an answered text inside a framework frame, the Answer goes below the last Answer, at its x", () => {
  const boxes = frameworkBoxesOf(frameworkFigureElements());
  const items = [text("q", 50, 50, 100, 25, 5), text("last", 900, 40, 100, 25, 4, { isAnswer: true, isByClaude: true })];
  assert.deepEqual(placeAnswer(items, new Set(["last"]), 8, 170, SIZE, { answeredId: "q", frameworkBoxes: boxes }), { x: 900, y: 76 });
  assert.deepEqual(placeAnswer(items, new Set(["last"]), 8, 170, SIZE, { answeredId: "q" }), { x: 10, y: 83 }, "no frame: the step rule");
});

// Spec: FR-1118, FR-030
test("given an answeredId that no text of the Board has, the Answer follows the newest Message rule of 5.5", () => {
  const items = [text("q", 400, 100, 10, 25, 5)];
  assert.deepEqual(placeAnswer(items, new Set(), 10, 100, { width: 0, height: 0 }, { answeredId: "gone" }), { x: 300, y: 135 });
});

// Spec: FR-420, FR-421
test("a taken spot moves the Answer down to the first free spot at the same x, never onto a text of a Person", () => {
  const items = [text("q", 100, 100, 200, 50, 5), text("next", 100, 160, 200, 50, 6), box("pic", 500, 0, 100, 100)];
  assert.deepEqual(placeAnswer(items, new Set(), 8, 170, SIZE, { answeredId: "q" }), { x: 60, y: 221 });
});

// Spec: FR-029, FR-254
test("should keep the 10 px margin to every Item but the answered text, which has the small margin", () => {
  const answered = text("q", 100, 100, 200, 50, 5);
  const besideBy8 = box("pic", 168, 160, 50, 20, { backgroundColor: "#fff" });
  assert.deepEqual(placeAnswer([answered, besideBy8], new Set(), 8, 170, SIZE, { answeredId: "q" }), { x: 60, y: 191 });
  const besideBy11 = { ...besideBy8, x: 171 };
  assert.deepEqual(placeAnswer([answered, besideBy11], new Set(), 8, 170, SIZE, { answeredId: "q" }), { x: 60, y: 158 });
});

// Spec: FR-422
test("when the free spot lies more than 600 px below, the Answer goes into the talk column left of the drawings", () => {
  const items = [
    text("t0", 0, 0, 200, 25, 1),
    text("a0", 40, 33, 200, 25, 2, { isAnswer: true, isByClaude: true }),
    box("diagram", 400, 0, 600, 2000, { backgroundColor: "#fff" }),
    text("q", 500, 100, 100, 25, 9),
  ];
  const point = placeAnswer(items, new Set(["a0"]), 8, 170, SIZE, { answeredId: "q" });
  assert.deepEqual(point, { x: -40, y: 69 }, "one step left of the newest text of the Person, 11 px below the lowest text of the column");
});

// Spec: FR-422
test("with no talk column, the Answer goes just left of the drawings at the height of the answered text", () => {
  const items = [box("diagram", 400, 0, 600, 2000, { backgroundColor: "#fff" }), text("q", 500, 100, 100, 25, 9)];
  assert.deepEqual(placeAnswer(items, new Set(), 8, 170, SIZE, { answeredId: "q" }), { x: 289, y: 100 });
});

// Spec: FR-254
test("a text inside a shape counts as its shape", () => {
  const items = [box("shape", 100, 100, 200, 100, { backgroundColor: "#fff" }), text("q", 150, 140, 100, 20, 9, { containerId: "shape" })];
  assert.deepEqual(placeAnswer(items, new Set(), 8, 170, SIZE, { answeredId: "q" }), { x: 60, y: 208 });
});

// Spec: IMPS-64
test("estimateSize uses the line height of the Board", () => {
  assert.deepEqual(estimateSize("ab\nabcd", 20, 1.6), { width: 44, height: 64 });
  assert.deepEqual(estimateSize("ab", 20), { width: 22, height: 25 }, "1.25 without a Board line height");
});
