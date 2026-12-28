"use strict";

// Summary: Unit tests of ElementShape: what a Page, a file, and board.json may put on a Board.

const test = require("node:test");
const assert = require("node:assert/strict");
const { MAX_POINTS, elementFault, elementsFromPage } = require("../../skills/debug-board-server/scripts/lib/element-shape");
const { boundsOf } = require("../../skills/debug-board-server/scripts/lib/board-store");
const { wrappedShapeLabel } = require("../../skills/debug-board-server/scripts/lib/text-wrap");

// Spec: FR-1254
test("given a Japanese diamond label, when it wraps, then the word before the question mark stays together", () => {
  const skeleton = { type: "diamond", width: 180, label: { text: "\u5165\u529b\u306b\u6f0f\u308c\uff1f" } };
  const wrapped = wrappedShapeLabel(skeleton, (text) => [...text].length * 20);
  assert.deepEqual(wrapped.label.text.split("\n"), ["\u5165\u529b\u306b", "\u6f0f\u308c\uff1f"]);
  assert.equal(wrapped.width, skeleton.width);
});

// Spec: FR-1254
test("given a Latin shape label with a word wider than the room, when it wraps, then the shape fits the whole word", () => {
  const skeleton = { type: "rectangle", width: 70, label: { text: "go somewhere" } };
  const wrapped = wrappedShapeLabel(skeleton, (text) => text.length * 10);
  assert.equal(wrapped.label.text, "go\nsomewhere");
  assert.equal(wrapped.width, 100);
});

// Summary: elementOf shall return a rectangle Element of the given id, with the extra fields on top.
// @purity pure
function elementOf(id, extra = {}) {
  return { id, type: "rectangle", version: 1, versionNonce: 1, x: 0, y: 0, width: 5, height: 5, ...extra };
}

// Spec: IMPS-27
test("given Elements of a good shape, also with fields that are missing or null, when elementFault checks them, then it finds no fault", () => {
  const good = [elementOf("a"), elementOf("a", { points: null, link: null, startBinding: null, boundElements: null }), elementOf("a", { type: "freedraw", points: [[0, 0, 0.5], [1, 2]] })];
  for (const element of good) assert.equal(elementFault(element), null);
});

// Spec: IMPS-27
test("given an Element with one field of a wrong shape, when elementFault checks it, then it names that field", () => {
  const bad = [
    ["element", null], ["element", []], ["id", elementOf("")], ["id", elementOf("x".repeat(65))], ["type", elementOf("a", { type: 5 })], ["version", elementOf("a", { version: 1e300 })],
    ["x", elementOf("a", { x: "5" })], ["width", elementOf("a", { width: 1e10 })], ["points", elementOf("a", { points: [null] })], ["points", elementOf("a", { points: [[1]] })],
    ["points", elementOf("a", { points: [["1", 2]] })], ["points", elementOf("a", { points: {} })], ["text", elementOf("a", { text: 5 })], ["strokeColor", elementOf("a", { strokeColor: {} })],
    ["points", elementOf("a", { points: new Array(MAX_POINTS + 1).fill([0, 0]) })], ["boundElements", elementOf("a", { boundElements: [null] })],
    ["startBinding", elementOf("a", { startBinding: 5 })], ["groupIds", elementOf("a", { groupIds: [5] })], ["customData", elementOf("a", { customData: "x" })], ["index", elementOf("a", { index: 5 })],
  ];
  for (const [field, element] of bad) assert.equal(elementFault(element), field);
});

// Summary: boardWithBoxAndOldFrame shall return a Board that holds the rectangle "box" and the iframe "old".
// @purity pure
function boardWithBoxAndOldFrame() {
  return new Map([["box", elementOf("box")], ["old", elementOf("old", { type: "iframe" })]]);
}

// Summary: mixedPageBatch shall read, against boardWithBoxAndOldFrame, a batch of a Page with links, forbidden types, and bad shapes.
// @purity pure
function mixedPageBatch() {
  return elementsFromPage([
    elementOf("new", { link: "https://x.example" }), elementOf("box", { version: 2, link: "https://x.example" }), elementOf("w", { type: "embeddable" }), elementOf("f", { type: "iframe" }),
    elementOf("s", { type: "spaceship" }), elementOf("bad", { points: [null] }), null, elementOf("old", { type: "iframe", isDeleted: true, version: 2 }),
  ], boardWithBoxAndOldFrame());
}

// Spec: IMPS-27, FR-1011, FR-1045
test("given Elements of types that a Page may not bring and of bad shapes, when elementsFromPage reads them, then each is refused with its reason", () => {
  assert.deepEqual(mixedPageBatch().refused, [
    { id: "w", reason: "type" }, { id: "f", reason: "type" }, { id: "s", reason: "type" }, { id: "bad", reason: "points" }, { id: null, reason: "element" },
  ]);
});

// Spec: FR-1046, FR-1012
test("given a first Element with a link and a known Element with a link, when elementsFromPage reads them, then the first one loses its link and the known one keeps it", () => {
  assert.deepEqual(mixedPageBatch().elements.map((element) => [element.id, element.link]), [["new", null], ["box", "https://x.example"], ["old", undefined]]);
});

// Spec: FR-1048
test("given an Item of the Board, when a Page sends it with the type iframe, then elementsFromPage refuses it, so the Item keeps its type", () => {
  assert.deepEqual(elementsFromPage([elementOf("box", { version: 2, type: "iframe" })], boardWithBoxAndOldFrame()).refused, [{ id: "box", reason: "type" }], "an Item keeps its type");
});

// Spec: IMPS-27
test("given a Board at its limit of Elements, when a Page brings more, then elementsFromPage refuses each one above the limit with boardFull", () => {
  assert.deepEqual(elementsFromPage([elementOf("a"), elementOf("b")], boardWithBoxAndOldFrame(), 3).refused, [{ id: "b", reason: "boardFull" }]);
});

// Spec: FR-075, FR-1047
test("given Elements of a Page with and without the mark of Claude, when elementsFromPage reads them, then each keeps only the mark that its Item on the Board has", () => {
  const answer = { customData: { grwbKind: "answer", other: 1 } };
  const board = new Map([["ans", elementOf("ans", answer)], ["mine", elementOf("mine")]]);
  const { elements } = elementsFromPage([elementOf("copy", answer), elementOf("ans", { version: 2 }), elementOf("mine", { version: 2, ...answer })], board);
  assert.deepEqual(elements.map((element) => element.customData), [{ other: 1 }, { grwbKind: "answer" }, { other: 1 }]);
});

// Spec: FR-532
test("given a line with 200000 points, when boundsOf measures it, then the box holds every point", () => {
  const points = Array.from({ length: 200000 }, (_, index) => [index, -index]);
  assert.deepEqual(boundsOf({ x: 1, y: 1, points }), { x: 1, y: -199998, width: 199999, height: 199999 });
});

// Spec: SCN-517, UC-10.OK, FR-020, IMPS-629
test("SCN-517: A known Element with a high version", () => {
  const board = new Map([["box", elementOf("box", { version: 2e11 })]]);
  const { elements, refused } = elementsFromPage([elementOf("box", { version: 2e11 + 1, x: 40 })], board);
  assert.deepEqual(elements.map((element) => [element.id, element.x]), [["box", 40]]);
  assert.deepEqual(refused, []);
});

// Spec: IMPS-629, FR-020
test("given a new Element above version 10^11 beside a known one and a low one, when elementsFromPage reads them, then only the new one is left out with the reason version", () => {
  const board = new Map([["old", elementOf("old", { version: 5e11 })]]);
  const { elements, refused } = elementsFromPage([elementOf("new", { version: 1e12 }), elementOf("old", { version: 5e11 + 1 }), elementOf("ok", { version: 1e9 })], board);
  assert.deepEqual(elements.map((element) => element.id), ["old", "ok"]);
  assert.deepEqual(refused, [{ id: "new", reason: "version" }]);
});

// Spec: IMPS-629
test("given an Element of the Board Server above version 10^11, when elementFault checks it, then the shape is good", () => {
  assert.equal(elementFault(elementOf("a", { version: 1e12 })), null, "the Server itself may go higher");
});
