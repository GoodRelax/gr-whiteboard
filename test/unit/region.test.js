"use strict";

// Summary: Unit tests of Region: the area of a figure or an Item, the half-open overlap test, and the overlaps of new Items.

const test = require("node:test");
const assert = require("node:assert/strict");
const region = require("../../skills/debug-board-server/scripts/lib/region");

function item(id, x, y, width, height, extra = {}) {
  return { id, type: "rectangle", x, y, width, height, containerId: null, figure: null, ...extra };
}

// Spec: FR-256, FR-621
test("isRegion needs four numbers with a width and a height above 0", () => {
  assert.equal(region.isRegion({ x: -5, y: 0, width: 1, height: 0.5 }), true);
  for (const bad of [null, {}, { x: 0, y: 0, width: 0, height: 1 }, { x: 0, y: 0, width: 1, height: -1 }, { x: "1", y: 0, width: 1, height: 1 },
    { x: 0, y: 0, width: Infinity, height: 1 }]) {
    assert.equal(region.isRegion(bad), false, JSON.stringify(bad));
  }
});

// Spec: FR-256, FR-620
test("overlapsRegion is half-open: the right and bottom edges of the region are outside", () => {
  const area = { x: 0, y: 0, width: 100, height: 100 };
  assert.equal(region.overlapsRegion({ x: 50, y: 50, width: 0, height: 0 }, area), true, "a point inside");
  assert.equal(region.overlapsRegion({ x: 0, y: 0, width: 0, height: 0 }, area), true, "a point on the top left corner");
  assert.equal(region.overlapsRegion({ x: 100, y: 50, width: 0, height: 0 }, area), false, "a point on the right edge");
  assert.equal(region.overlapsRegion({ x: 50, y: 100, width: 10, height: 10 }, area), false, "a box that starts on the bottom edge");
  assert.equal(region.overlapsRegion({ x: -10, y: -10, width: 10, height: 10 }, area), true, "a box that ends on the top left corner");
  assert.equal(region.overlapsRegion({ x: -10, y: -10, width: 9, height: 9 }, area), false);
  assert.equal(region.overlapsRegion({ x: -50, y: 20, width: 500, height: 1 }, area), true, "a box across the region");
});

// Spec: FR-257
test("regionOfFigure is the box of every Item of the figure, arrows by their points", () => {
  const items = [
    item("a", 0, 0, 100, 50, { figure: "fig-3" }),
    item("b", 300, 200, 50, 50, { figure: "fig-3" }),
    { id: "c", type: "arrow", x: 100, y: 25, width: 1, height: 1, points: [[0, 0], [-150, 300]], figure: "fig-3" },
    item("d", 900, 900, 10, 10, { figure: "fig-4" }),
  ];
  assert.deepEqual(region.regionOfFigure(items, "fig-3"), { x: -50, y: 0, width: 400, height: 325 });
  assert.equal(region.regionOfFigure(items, "fig-9"), null);
  assert.equal(region.regionOfFigure([], "fig-3"), null);
});

// Spec: FR-257, FR-622
test("regionAround: the figure box plus 40 px, else 1600 x 1000 around the Item", () => {
  const items = [item("a", 0, 0, 100, 50, { figure: "fig-1" }), item("b", 200, 100, 100, 50, { figure: "fig-1" })];
  assert.deepEqual(region.regionAround(items[0], items), { x: -40, y: -40, width: 380, height: 230 });
  assert.deepEqual(region.regionAround(item("z", 100, 100, 200, 100)), { x: -600, y: -350, width: 1600, height: 1000 });
  assert.deepEqual(region.regionAround(items[0]), { x: -750, y: -475, width: 1600, height: 1000 }, "no items given");
});

// Spec: IMPS-238, FR-950
test("overlapsOf lists the Items of others that a new Item overlaps, a bound text as its container", () => {
  const items = [
    item("box", 0, 0, 100, 100),
    { id: "lbl", type: "text", x: 10, y: 40, width: 50, height: 20, containerId: "box" },
    item("far", 1000, 0, 50, 50),
    { id: "flat", type: "line", x: 200, y: 50, width: 100, height: 0, points: [[0, 0], [100, 0]] },
    item("new1", 50, 50, 200, 10),
    { id: "newLbl", type: "text", x: 60, y: 50, width: 20, height: 10, containerId: "new1" },
  ];
  const fresh = items.filter((each) => each.id.startsWith("new"));
  assert.deepEqual(region.overlapsOf(fresh, items), ["box", "flat"]);
  assert.deepEqual(region.overlapsOf([item("new2", 500, 500, 10, 10)], items), []);
  assert.deepEqual(region.overlapsOf([], items), []);
  assert.deepEqual(region.overlapsOf([item("n", 0, 0, 10, 10)], []), [], "empty Board");
});

// Spec: IMPS-238
test("overlapsOf does not count the Item that a new arrow binds to", () => {
  const items = [item("box", 0, 0, 100, 100), item("other", 300, 0, 100, 100)];
  const arrow = { id: "a1", type: "arrow", x: 90, y: 50, width: 210, height: 0, points: [[0, 0], [210, 0]], startId: "box", endId: "other" };
  assert.deepEqual(region.overlapsOf([arrow], [...items, arrow]), []);
  assert.deepEqual(region.overlapsOf([{ ...arrow, startId: null }], [...items, arrow]), ["box"]);
});
