"use strict";

// Summary: Unit tests of ExcalidrawFileCodec (Adapter) and ExcalidrawFileLoadPlan (Entity): reading an `.excalidraw` file and planning its load onto the Board.

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseExcalidrawFile, toExcalidrawFile } = require("../../skills/debug-board-server/scripts/lib/excalidraw-file-codec");
const { highestIndexOf, planLoad } = require("../../skills/debug-board-server/scripts/lib/excalidraw-file-load-plan");
const { tableGrids } = require("../../skills/debug-board-server/scripts/lib/table-grid");
const { toItems } = require("../../skills/debug-board-server/scripts/lib/board-store");

const PNG = `data:image/png;base64,${"A".repeat(20)}`;

// Summary: elementOf shall return a live rectangle Element of the given id, with the extra fields on top.
// @purity pure
function elementOf(id, extra = {}) {
  return { id, type: "rectangle", version: 3, versionNonce: 7, isDeleted: false, x: 0, y: 0, width: 100, height: 50, updated: 1, ...extra };
}

// Summary: excalidrawFileOf shall return the content of an `.excalidraw` file with the given Elements and files.
// @purity pure
function excalidrawFileOf(elements, files = {}, extra = {}) {
  return { type: "excalidraw", version: 2, source: "test", elements, appState: {}, files, ...extra };
}

// Summary: loadStampOf shall return the time, the nonce counter, the id maker, and the figure of one load onto a Board with the given ids.
// @purity non-pure
function loadStampOf(boardIds = []) {
  let count = 0;
  let nonce = 100;
  return { nowMs: 5000, nonce: () => (nonce += 1), newId: () => `new${(count += 1)}`, figureId: "fig-12", boardIds };
}

// Spec: IMPS-385
test("given a file of another type, of an unknown version, with no JSON, or with no list of Elements, when parseExcalidrawFile reads it, then it refuses with InvalidSource", () => {
  for (const input of ["{", "[]", JSON.stringify(excalidrawFileOf([], {}, { type: "other" })), JSON.stringify(excalidrawFileOf([], {}, { version: 3 })),
    JSON.stringify({ type: "excalidraw", version: 2 }), null]) {
    assert.throws(() => parseExcalidrawFile(input), (error) => error.code === "InvalidSource" && error.status === 400, String(input));
  }
});

// Spec: IMPS-383, IMPS-384, FR-083
test("given a file with a frame, bad Elements, an image without a good file, and a bad file, when parseExcalidrawFile reads it, then it leaves them out and counts them", () => {
  const files = {
    good12345: { id: "good12345", mimeType: "image/png", dataURL: PNG, created: 1 },
    bad123456: { id: "bad123456", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AA", created: 1 },
    unused123: { id: "unused123", mimeType: "image/png", dataURL: PNG, created: 1 },
  };
  const parsed = parseExcalidrawFile(excalidrawFileOf([
    elementOf("a"), elementOf("f", { type: "frame" }), elementOf("i1", { type: "image", fileId: "good12345" }), elementOf("i2", { type: "image", fileId: "bad123456" }),
    elementOf("d", { isDeleted: true }), { id: "x" }, elementOf("e", { type: "embeddable" }),
  ], files));
  assert.deepEqual(parsed.elements.map((element) => element.id), ["a", "i1"]);
  assert.deepEqual(parsed.files.map((imageFile) => imageFile.id), ["good12345"]);
  assert.equal(parsed.droppedCount, 5, "frame, image without a good file, bad element, embeddable, bad file");
});

// Summary: linkedFigurePlan shall plan the load at (1000, 1000) of a box with a label, a bound arrow, a group, a web link, and a marked text, and return the plan and its Elements by id.
// @purity non-pure
function linkedFigurePlan() {
  const parsed = parseExcalidrawFile(JSON.stringify(excalidrawFileOf([
    elementOf("box", { x: 100, y: 200, boundElements: [{ id: "lbl", type: "text" }, { id: "arr", type: "arrow" }, { id: "outside", type: "arrow" }], groupIds: ["g1"], link: "https://x.example" }),
    elementOf("lbl", { type: "text", x: 110, y: 210, containerId: "box", text: "Box", groupIds: ["g1"] }),
    elementOf("arr", { type: "arrow", x: 200, y: 225, points: [[0, 0], [100, 0]], startBinding: { elementId: "box", focus: 0, gap: 1 }, endBinding: { elementId: "nowhere" } }),
    elementOf("t", { type: "text", x: 300, y: 400, text: "note", customData: { grwbKind: "answer", grwbFigure: "fig-1", grwbMermaidKind: "er" }, frameId: "f9" }),
  ])));
  const plan = planLoad(parsed, { x: 1000, y: 1000 }, loadStampOf());
  return { plan, byId: new Map(plan.elements.map((element) => [element.id, element])) };
}

// Spec: IMPS-381
test("given a file of good Elements, when planLoad plans the load, then each Element gets a new id and none is left out", () => {
  const { plan } = linkedFigurePlan();
  assert.deepEqual(plan.ids, ["new1", "new2", "new3", "new4"]);
  assert.equal(plan.droppedCount, 0);
});

// Spec: IMPS-381
test("given a drawing at (100, 200), when planLoad plans the load at (1000, 1000), then the top left of the drawing is at (1000, 1000)", () => {
  const { plan, byId } = linkedFigurePlan();
  assert.deepEqual([byId.get("new1").x, byId.get("new1").y], [1000, 1000]);
  assert.deepEqual([byId.get("new4").x, byId.get("new4").y], [1200, 1200]);
  assert.deepEqual(plan.box, { x: 1000, y: 1000, width: 300, height: 250 });
});

// Spec: IMPS-381
test("given a label, a bound arrow, and a group inside the file and a binding outside it, when planLoad plans the load, then the links inside follow the new ids and the link outside is cut", () => {
  const { byId } = linkedFigurePlan();
  assert.equal(byId.get("new2").containerId, "new1");
  assert.deepEqual(byId.get("new1").boundElements, [{ id: "new2", type: "text" }, { id: "new3", type: "arrow" }]);
  assert.deepEqual(byId.get("new3").startBinding, { elementId: "new1", focus: 0, gap: 1 });
  assert.equal(byId.get("new3").endBinding, null, "a link outside the file is cut");
  assert.deepEqual(byId.get("new1").groupIds, ["new5"]);
  assert.deepEqual(byId.get("new2").groupIds, ["new5"], "one group stays one group, with a new id");
});

// Spec: FR-819, IMPS-531
test("given an Element with a web link and one in a frame, when planLoad plans the load, then the link and the frame are cleared", () => {
  const { byId } = linkedFigurePlan();
  assert.equal(byId.get("new1").link, null);
  assert.equal(byId.get("new4").frameId, null);
});

// Spec: FR-818
test("given a text with the mark of an Answer, when planLoad plans the load, then the text is a Claude Item of the new figure", () => {
  const { byId } = linkedFigurePlan();
  assert.deepEqual(byId.get("new4").customData, { grwbKind: "claudeItem", grwbFigure: "fig-12" });
});

// Spec: IMPS-381
test("given an Element of version 3, when planLoad plans the load, then the Element starts at version 1 with a new nonce and the time of the load", () => {
  const { byId } = linkedFigurePlan();
  assert.deepEqual([byId.get("new1").version, byId.get("new1").versionNonce, byId.get("new1").updated], [1, 101, 5000]);
});

// Spec: FR-817
test("given a table of a file whose prefix the Board uses, when planLoad plans the load, then the Elements of the table move to one free prefix and stay a table", () => {
  const lines = [];
  for (let row = 0; row <= 1; row += 1) lines.push(elementOf(`t1-h${row}`, { type: "line", y: row * 50, width: 200, height: 0, points: [[0, 0], [200, 0]] }));
  for (let column = 0; column <= 2; column += 1) lines.push(elementOf(`t1-v${column}`, { type: "line", x: column * 100, width: 0, height: 50, points: [[0, 0], [0, 50]] }));
  const parsed = parseExcalidrawFile(excalidrawFileOf([
    ...lines, elementOf("t1-r1c1", { type: "text", x: 20, y: 20, text: "a" }), elementOf("t1-head", { height: 50, width: 200 }), elementOf("t1-note", { type: "text", text: "loose" }),
  ]));
  const plan = planLoad(parsed, { x: 0, y: 0 }, loadStampOf(["t1-h0", "t2-r1c1"]));
  assert.deepEqual(plan.ids.slice(0, 7), ["t3-h0", "t3-h1", "t3-v0", "t3-v1", "t3-v2", "t3-r1c1", "t3-head"]);
  assert.equal(plan.ids[7], "new1", "an id with the prefix that is no table part gets a new id");
  const [tableGrid] = tableGrids(toItems(new Map(plan.elements.map((element) => [element.id, element]))));
  assert.equal(tableGrid.prefix, "t3");
  assert.equal(tableGrid.isComplete, true);
});

// Spec: IMPS-381
test("given an empty file, when planLoad plans the load, then the plan holds nothing", () => {
  const plan = planLoad(parseExcalidrawFile(excalidrawFileOf([])), { x: 0, y: 0 }, loadStampOf());
  assert.deepEqual([plan.elements, plan.ids, plan.files, plan.droppedCount], [[], [], [], 0]);
});

// Spec: IMPS-380
test("given a live and a deleted Element, when toExcalidrawFile writes them and parseExcalidrawFile reads the file back, then the live Element comes back", () => {
  const elements = new Map([["a", elementOf("a")], ["b", elementOf("b", { isDeleted: true })]]);
  const parsed = parseExcalidrawFile(JSON.stringify(toExcalidrawFile(elements, new Map())));
  assert.deepEqual(parsed.elements.map((element) => element.id), ["a"]);
});

// Summary: foreignPartsFile shall read a file with a web link, unknown types, an embeddable, an iframe, a line of a bad shape, and an SVG image.
// @purity pure
function foreignPartsFile() {
  const svg = { id: "svg123456", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AA", created: 1 };
  return parseExcalidrawFile(excalidrawFileOf([
    elementOf("a", { link: "https://x.example" }), elementOf("s", { type: "spaceship" }), elementOf("m", { type: "selection" }), elementOf("e", { type: "embeddable" }),
    elementOf("i", { type: "iframe" }), elementOf("p", { type: "line", points: [null] }), elementOf("g", { type: "image", fileId: "svg123456" }),
  ], { svg123456: svg }));
}

// Spec: FR-989, IMPS-383, IMPS-384
test("given types that Excalidraw does not have, Elements of a wrong shape, and an SVG image, when parseExcalidrawFile reads the file, then it leaves them out and counts each kind", () => {
  const parsed = foreignPartsFile();
  assert.deepEqual(parsed.leftOut, { link: 1, unknown: 2, embeddable: 1, iframe: 1, bad: 1, image: 1 });
  assert.equal(parsed.droppedCount, 7, "six Elements and the SVG file; a cleared link leaves nothing out");
});

// Spec: FR-819, IMPS-531
test("given an Element with a web link, when parseExcalidrawFile reads the file, then the Element stays with its link cleared", () => {
  assert.deepEqual(foreignPartsFile().elements.map((element) => [element.id, element.link]), [["a", null]]);
});

// Spec: SC-185, UC-22.OK, FR-274, FR-821, FR-989, IMPS-383, IMPS-384
test("SC-185: A load keeps the links and drops the parts outside the rules", () => {
  const svg = { id: "svg123456", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AA", created: 1 };
  const parsed = parseExcalidrawFile(JSON.stringify(excalidrawFileOf([
    elementOf("one", { boundElements: [{ id: "arr", type: "arrow" }] }), elementOf("two", { x: 300, boundElements: [{ id: "arr", type: "arrow" }] }),
    elementOf("arr", { type: "arrow", x: 100, y: 25, points: [[0, 0], [200, 0]], startBinding: { elementId: "one", focus: 0, gap: 1 }, endBinding: { elementId: "two", focus: 0, gap: 1 } }),
    elementOf("f", { type: "frame" }), elementOf("s", { type: "spaceship" }),
  ], { svg123456: svg })));
  const plan = planLoad(parsed, { x: 0, y: 0 }, loadStampOf());
  const byId = new Map(plan.elements.map((element) => [element.id, element]));
  assert.deepEqual([byId.get("new3").startBinding.elementId, byId.get("new3").endBinding.elementId], ["new1", "new2"]);
  assert.deepEqual(plan.elements.map((element) => element.type), ["rectangle", "rectangle", "arrow"]);
  assert.deepEqual(plan.files, []);
  assert.equal(plan.droppedCount, 3);
});

// Spec: IMPS-382, FR-980, FR-816
test("given a Board with a highest layer index, when planLoad plans the load, then each Element gets a new layer index above it, in the order of the file", () => {
  const loadedIndexes = (topIndex, count) => planLoad(parseExcalidrawFile(excalidrawFileOf(Array.from({ length: count }, (_, index) => elementOf(`e${index}`, { index: "a0" })))), { x: 0, y: 0 },
    { ...loadStampOf(), topIndex }).elements.map((element) => element.index);
  assert.deepEqual(loadedIndexes("a1", 2), ["a2", "a3"], "a file that was saved from the same Board has the same values");
  assert.deepEqual(loadedIndexes(null, 2), ["a0", "a1"]);
  assert.deepEqual(loadedIndexes("az", 2), ["b00", "b01"]);
  assert.deepEqual(loadedIndexes("a5V", 1), ["a6"]);
  assert.deepEqual(loadedIndexes("Zz", 1), ["a0"]);
  assert.deepEqual(loadedIndexes("Yzz", 1), ["Z0"]);
  const last = `z${"z".repeat(26)}`;
  const above = loadedIndexes(last, 2);
  assert.ok(last < above[0] && above[0] < above[1], "the longest value still has one above it");
});

// Spec: IMPS-382
test("given Elements with good indexes, bad indexes, and no index, when highestIndexOf reads them, then it takes the highest good index", () => {
  assert.equal(highestIndexOf([elementOf("a", { index: "a1" }), elementOf("b", { index: "b00" }), elementOf("c", { index: "~~" }), elementOf("d", { index: "zz" }), elementOf("e")]), "b00");
  assert.equal(highestIndexOf([]), null);
});
