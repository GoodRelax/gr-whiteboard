"use strict";

// Summary: Unit tests of Region: the area of a figure or an Item, the half-open overlap test, and the overlaps of new Items.

const test = require("node:test");
const assert = require("node:assert/strict");
const region = require("../../skills/debug-board-server/scripts/lib/region");

// Summary: rectangleItemOf shall return a rectangle Item of the given id, place, and size, with the extra fields on top.
// @purity pure
function rectangleItemOf(id, x, y, width, height, extra = {}) {
  return { id, type: "rectangle", x, y, width, height, containerId: null, figure: null, ...extra };
}

// Spec: FR-256, FR-621
test("given boxes of many forms, when isRegion checks them, then only four numbers with a width and a height above 0 make a Region", () => {
  assert.equal(region.isRegion({ x: -5, y: 0, width: 1, height: 0.5 }), true);
  for (const bad of [null, {}, { x: 0, y: 0, width: 0, height: 1 }, { x: 0, y: 0, width: 1, height: -1 }, { x: "1", y: 0, width: 1, height: 1 },
    { x: 0, y: 0, width: Infinity, height: 1 }]) {
    assert.equal(region.isRegion(bad), false, JSON.stringify(bad));
  }
});

// Spec: FR-256, FR-620
test("given points and boxes on and near the edges of a Region, when overlapsRegion checks them, then the right and bottom edges count as outside", () => {
  const area = { x: 0, y: 0, width: 100, height: 100 };
  assert.equal(region.overlapsRegion({ x: 50, y: 50, width: 0, height: 0 }, area), true, "a point inside");
  assert.equal(region.overlapsRegion({ x: 0, y: 0, width: 0, height: 0 }, area), true, "a point on the top left corner");
  assert.equal(region.overlapsRegion({ x: 100, y: 50, width: 0, height: 0 }, area), false, "a point on the right edge");
  assert.equal(region.overlapsRegion({ x: 50, y: 100, width: 10, height: 10 }, area), false, "a box that starts on the bottom edge");
  assert.equal(region.overlapsRegion({ x: -10, y: -10, width: 10, height: 10 }, area), true, "a box that ends on the top left corner");
  assert.equal(region.overlapsRegion({ x: -10, y: -10, width: 9, height: 9 }, area), false);
  assert.equal(region.overlapsRegion({ x: -50, y: 20, width: 500, height: 1 }, area), true, "a box across the region");
});

// Summary: twoFigureItems shall return the boxes and the arrow of fig-3 and one box of fig-4.
// @purity pure
function twoFigureItems() {
  return [
    rectangleItemOf("a", 0, 0, 100, 50, { figure: "fig-3" }),
    rectangleItemOf("b", 300, 200, 50, 50, { figure: "fig-3" }),
    { id: "c", type: "arrow", x: 100, y: 25, width: 1, height: 1, points: [[0, 0], [-150, 300]], figure: "fig-3" },
    rectangleItemOf("d", 900, 900, 10, 10, { figure: "fig-4" }),
  ];
}

// Spec: FR-257
test("given a figure of boxes and an arrow, when regionOfFigure measures it, then the Region is the box of every Item of the figure, the arrow by its points", () => {
  assert.deepEqual(region.regionOfFigure(twoFigureItems(), "fig-3"), { x: -50, y: 0, width: 400, height: 325 });
});

// Spec: FR-257
test("given a figure that no Item has, or no Items, when regionOfFigure measures it, then there is no Region", () => {
  assert.equal(region.regionOfFigure(twoFigureItems(), "fig-9"), null);
  assert.equal(region.regionOfFigure([], "fig-3"), null);
});

// Spec: FR-257, FR-622
test("given an Item of a figure, when regionAround measures it, then the Region is the box of the figure plus 40 px", () => {
  const items = [rectangleItemOf("a", 0, 0, 100, 50, { figure: "fig-1" }), rectangleItemOf("b", 200, 100, 100, 50, { figure: "fig-1" })];
  assert.deepEqual(region.regionAround(items[0], items), { x: -40, y: -40, width: 380, height: 230 });
});

// Spec: FR-622
test("given an Item with no figure, or no Items given, when regionAround measures it, then the Region is 1600 x 1000 around the Item", () => {
  assert.deepEqual(region.regionAround(rectangleItemOf("z", 100, 100, 200, 100)), { x: -600, y: -350, width: 1600, height: 1000 });
  assert.deepEqual(region.regionAround(rectangleItemOf("a", 0, 0, 100, 50, { figure: "fig-1" })), { x: -750, y: -475, width: 1600, height: 1000 }, "no items given");
});

// Summary: boardWithNewLabelledBox shall return the Items of others (a labelled box, a far box, a flat line) and a new labelled box new1.
// @purity pure
function boardWithNewLabelledBox() {
  return [
    rectangleItemOf("box", 0, 0, 100, 100),
    { id: "lbl", type: "text", x: 10, y: 40, width: 50, height: 20, containerId: "box" },
    rectangleItemOf("far", 1000, 0, 50, 50),
    { id: "flat", type: "line", x: 200, y: 50, width: 100, height: 0, points: [[0, 0], [100, 0]] },
    rectangleItemOf("new1", 50, 50, 200, 10),
    { id: "newLbl", type: "text", x: 60, y: 50, width: 20, height: 10, containerId: "new1" },
  ];
}

// Spec: IMPS-238, FR-950
test("given a new box with a label over the Items of others, when overlapsOf checks it, then it lists those Items, a bound text as its container", () => {
  const items = boardWithNewLabelledBox();
  const fresh = items.filter((each) => each.id.startsWith("new"));
  assert.deepEqual(region.overlapsOf(fresh, items), ["box", "flat"]);
});

// Spec: IMPS-238, FR-950
test("given a new Item far from the others, no new Item, or an empty Board, when overlapsOf checks it, then it lists nothing", () => {
  const items = boardWithNewLabelledBox();
  assert.deepEqual(region.overlapsOf([rectangleItemOf("new2", 500, 500, 10, 10)], items), []);
  assert.deepEqual(region.overlapsOf([], items), []);
  assert.deepEqual(region.overlapsOf([rectangleItemOf("n", 0, 0, 10, 10)], []), [], "empty Board");
});

// Spec: IMPS-238
test("given a new arrow bound to two boxes, when overlapsOf checks it, then the boxes it binds to do not count", () => {
  const items = [rectangleItemOf("box", 0, 0, 100, 100), rectangleItemOf("other", 300, 0, 100, 100)];
  const arrow = { id: "a1", type: "arrow", x: 90, y: 50, width: 210, height: 0, points: [[0, 0], [210, 0]], startId: "box", endId: "other" };
  assert.deepEqual(region.overlapsOf([arrow], [...items, arrow]), []);
  assert.deepEqual(region.overlapsOf([{ ...arrow, startId: null }], [...items, arrow]), ["box"]);
});
