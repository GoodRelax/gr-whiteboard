"use strict";

// Summary: Unit tests of ArrangePlan: the blocks of `arrange_figures` in rows of an aspect ratio.

const test = require("node:test");
const assert = require("node:assert/strict");
const { arrangePlan, blocksOf, parsedArrangeRequest } = require("../../skills/debug-board-server/scripts/lib/arrange-plan");

// @purity pure
function item(id, x, y, width, height, extra = {}) {
  return { id, type: "rectangle", x, y, width, height, containerId: null, figure: null, ...extra };
}

// Spec: FR-1127, IMPS-698, R-306
test("parsedArrangeRequest reads the ratio W:H, the gap (80 by default), and the figures", () => {
  assert.deepEqual(parsedArrangeRequest({ aspectRatio: "16:9" }), { ratio: 16 / 9, figures: null, gapPx: 80 });
  assert.deepEqual(parsedArrangeRequest({ aspectRatio: "4:3", gapPx: 0, figures: ["fig-1"] }), { ratio: 4 / 3, figures: ["fig-1"], gapPx: 0 });
});

// Spec: FR-1127, IMPS-698, R-306
test("given a missing or bad aspectRatio, gapPx, or figures, parsedArrangeRequest refuses with InvalidChanges", () => {
  for (const body of [{}, { aspectRatio: "16x9" }, { aspectRatio: "0:9" }, { aspectRatio: "16:9", gapPx: 2001 }, { aspectRatio: "16:9", figures: [] }]) {
    assert.throws(() => parsedArrangeRequest(body), { code: "InvalidChanges", status: 400 }, JSON.stringify(body));
  }
});

// @purity pure
function figuresAndFreeTexts() {
  return [
    item("b1", 0, 1000, 100, 100, { figure: "fig-2" }),
    item("l1", 10, 1010, 50, 20, { type: "text", containerId: "b1", figure: "fig-2" }),
    item("a1", 0, 0, 100, 100, { figure: "fig-1" }),
    item("t1", 2000, 0, 50, 20, { type: "text" }),
    item("t2", 2000, 500, 50, 20, { type: "text" }),
    item("t3", 5000, 0, 50, 20, { type: "text" }),
    item("free", 9000, 9000, 10, 10),
  ];
}

// Spec: IMPS-698, R-306
test("blocksOf makes a block of each figure (a label goes with its shape) and of each run of free texts within 600 px, in reading order", () => {
  assert.deepEqual(blocksOf(figuresAndFreeTexts(), null).map((block) => block.ids), [["a1"], ["t2", "t1"], ["t3"], ["b1"]]);
});

// Spec: IMPS-698, R-306
test("given figure names, blocksOf keeps only the blocks of those figures", () => {
  assert.deepEqual(blocksOf(figuresAndFreeTexts(), ["fig-2"]).map((block) => block.ids), [["b1"]]);
});

// Spec: IMPS-698, R-306
test("given a figure name that no Item has, blocksOf refuses with UnknownFigure", () => {
  assert.throws(() => blocksOf(figuresAndFreeTexts(), ["fig-9"]), { code: "UnknownFigure" });
});

// Spec: FR-1127, IMPS-698, R-306
test("the blocks fill rows from left to right until a row would pass the width of the ratio", () => {
  const items = [0, 1, 2, 3].map((index) => item(`f${index}`, 0, index * 300, 100, 100, { figure: `fig-${index}` }));
  const plan = arrangePlan(items, { ratio: 1, figures: null, gapPx: 50 });
  assert.deepEqual(plan.changes, [
    { id: "f1", deltaXPx: 150, deltaYPx: -300 },
    { id: "f2", deltaXPx: 0, deltaYPx: -450 },
    { id: "f3", deltaXPx: 150, deltaYPx: -750 },
  ]);
  assert.deepEqual(plan.box, { x: 0, y: 0, width: 250, height: 250 });
  assert.deepEqual(arrangePlan([], { ratio: 1, figures: null, gapPx: 50 }).changes, []);
});
