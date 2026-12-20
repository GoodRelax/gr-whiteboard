"use strict";

// Summary: Unit tests of BoardStore: merge rules, the Item view, figure stamps, and pruning.

const test = require("node:test");
const assert = require("node:assert/strict");
const { isElement, isNewer, mergeElements, toItems, boundsOf, pruneDeleted, bump, figureStampsDropped } = require("../../skills/debug-board-server/scripts/lib/board-store");

// @purity pure
function element(id, version, versionNonce, extra = {}) {
  return { id, type: "text", version, versionNonce, x: 1, y: 2, width: 3, height: 4, text: "t", updated: 10, ...extra };
}

// Spec: IMPS-27
test("isElement needs id, type, version and versionNonce", () => {
  assert.equal(isElement(element("a", 1, 5)), true);
  assert.equal(isElement({ id: "a", type: "text", version: 1 }), false);
  assert.equal(isElement({ id: "", type: "text", version: 1, versionNonce: 1 }), false);
  assert.equal(isElement({ id: "x".repeat(65), type: "text", version: 1, versionNonce: 1 }), false);
  assert.equal(isElement(null), false);
});

// Spec: IMPS-20
test("higher version wins; same version: lower versionNonce wins (IMPS-20)", () => {
  assert.equal(isNewer(element("a", 2, 9), element("a", 1, 1)), true);
  assert.equal(isNewer(element("a", 1, 1), element("a", 2, 9)), false);
  assert.equal(isNewer(element("a", 3, 4), element("a", 3, 5)), true);
  assert.equal(isNewer(element("a", 3, 5), element("a", 3, 4)), false);
  assert.equal(isNewer(element("a", 3, 5), element("a", 3, 5)), false);
  assert.equal(isNewer(element("a", 1, 1), undefined), true);
});

// Spec: IMPS-20
test("mergeElements keeps the newer element and returns only the changed ones", () => {
  const board = new Map([["a", element("a", 2, 1)]]);
  const changed = mergeElements(board, [element("a", 1, 1), element("b", 1, 1), { id: "bad" }]);
  assert.deepEqual(changed.map((e) => e.id), ["b"]);
  assert.equal(board.get("a").version, 2);
  assert.equal(board.size, 2);
});

// Spec: FR-014
test("toItems leaves out deleted elements and marks Answers (FR-014)", () => {
  const board = new Map([
    ["a", element("a", 1, 1)],
    ["b", element("b", 1, 1, { isDeleted: true })],
    ["c", element("c", 1, 1, { customData: { grwbKind: "answer" } })],
    ["d", element("d", 1, 1, { type: "freedraw", text: undefined, containerId: "box" })],
  ]);
  const items = toItems(board);
  assert.deepEqual(items.map((i) => [i.id, i.isAnswer]), [["a", false], ["c", true], ["d", false]]);
  assert.deepEqual(items[0], {
    id: "a", type: "text", x: 1, y: 2, width: 3, height: 4, text: "t", containerId: null, updatedMs: 10, isAnswer: false,
    byClaude: false, angle: 0, strokeColor: null, backgroundColor: null, figure: null,
  });
  assert.equal(items[2].text, null);
  assert.equal(items[2].containerId, "box");
});

test("pruneDeleted drops only old deleted elements", () => {
  const list = [element("a", 1, 1, { isDeleted: true, updated: 0 }), element("b", 1, 1, { isDeleted: true, updated: 900 }), element("c", 1, 1, { updated: 0 })];
  assert.deepEqual(pruneDeleted(list, 1000, 500).map((e) => e.id), ["b", "c"]);
});

// Spec: IMPS-167, IMPS-168
test("toItems gives arrows and lines their points and the size of their points (FR-119)", () => {
  const line = element("v", 1, 1, { type: "line", x: 5, y: 6, width: 100, height: 0, points: [[0, 0], [0.04, 730.06]], text: undefined });
  const arrow = element("a", 1, 1, { type: "arrow", width: 1, height: 1, points: [[0, 0], [-40, 20]], text: undefined });
  const [v, a] = toItems(new Map([["v", line], ["a", arrow]]));
  assert.deepEqual([v.points, v.width, v.height, v.x, v.y], [[[0, 0], [0, 730.1]], 0, 730.1, 5, 6]);
  assert.deepEqual([a.points, a.width, a.height], [[[0, 0], [-40, 20]], 40, 20]);
  assert.deepEqual(boundsOf(a), { x: -39, y: 2, width: 40, height: 20 });
  assert.equal("points" in toItems(new Map([["t", element("t", 1, 1)]]))[0], false, "only arrows and lines have points");
});

// Spec: IMPS-231
test("toItems shows the figure id of an Item, and the verticalAlign of a bound text", () => {
  const board = new Map([
    ["box", element("box", 1, 1, { type: "rectangle", text: undefined, customData: { grwbKind: "claudeItem", grwbFigure: "fig-7" } })],
    ["lbl", element("lbl", 1, 1, { containerId: "box", verticalAlign: "top" })],
    ["free", element("free", 1, 1, { verticalAlign: "top", customData: { grwbFigure: "" } })],
  ]);
  const [box, lbl, free] = toItems(board);
  assert.equal(box.figure, "fig-7");
  assert.equal(lbl.verticalAlign, "top");
  assert.equal("verticalAlign" in free, false, "only a bound text tells its verticalAlign");
  assert.equal(free.figure, null, "an empty figure id counts as none");
});

// Spec: IMPS-232
test("figureStampsDropped drops the figure id and the Mermaid kind of an Element id that the Board does not hold", () => {
  const known = element("known", 1, 1, { customData: { grwbFigure: "fig-1", grwbMermaid: "flowchart" } });
  const board = new Map([["known", known]]);
  const pasted = element("pasted", 1, 1, { customData: { grwbKind: "claudeItem", grwbFigure: "fig-9", grwbMermaid: "er" } });
  const plain = element("plain", 1, 1);
  const out = figureStampsDropped([known, pasted, plain], board);
  assert.equal(out[0], known, "a known Element keeps its stamp");
  assert.deepEqual(out[1].customData, { grwbKind: "claudeItem" });
  assert.equal(out[2], plain);
  assert.deepEqual(pasted.customData.grwbFigure, "fig-9", "the input stays as it was");
});

// Spec: IMPS-233
test("figureStampsDropped gives a known Element the figure id and the Mermaid kind that the Board holds", () => {
  const board = new Map([
    ["stamped", element("stamped", 1, 1, { customData: { grwbFigure: "fig-1", grwbMermaid: "flowchart" } })],
    ["person", element("person", 1, 1)],
  ]);
  const changed = element("stamped", 2, 1, { customData: { grwbKind: "claudeItem", grwbFigure: "fig-9" } });
  const cleared = element("stamped", 2, 1);
  const tagged = element("person", 2, 1, { customData: { grwbFigure: "fig-1", grwbMermaid: "er", own: 1 } });
  const out = figureStampsDropped([changed, cleared, tagged], board);
  assert.deepEqual(out[0].customData, { grwbKind: "claudeItem", grwbFigure: "fig-1", grwbMermaid: "flowchart" });
  assert.deepEqual(out[1].customData, { grwbFigure: "fig-1", grwbMermaid: "flowchart" });
  assert.deepEqual(out[2].customData, { own: 1 }, "a Page cannot tag an Item of a Person");
  assert.deepEqual(out.map((e) => e.version), [2, 2, 2], "the rest of the change stays");
});

// Spec: IMPS-135
test("bump gives a copy with the patch, the next version, the nonce, and the time", () => {
  const before = element("a", 3, 9);
  assert.deepEqual(bump(before, { x: 50 }, 777, 4), { ...before, x: 50, version: 4, versionNonce: 4, updated: 777 });
  assert.equal(before.version, 3);
});
