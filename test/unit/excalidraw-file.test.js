"use strict";

// Summary: Unit tests of ExcalidrawFile: reading an `.excalidraw` file and planning its load onto the Board.

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseExcalidrawFile, planLoad, toExcalidrawFile } = require("../../skills/debug-board-server/scripts/lib/excalidraw-file");
const { tableGrids } = require("../../skills/debug-board-server/scripts/lib/table-grid");
const { toItems } = require("../../skills/debug-board-server/scripts/lib/board-store");

const PNG = `data:image/png;base64,${"A".repeat(20)}`;

function el(id, extra = {}) {
  return { id, type: "rectangle", version: 3, versionNonce: 7, isDeleted: false, x: 0, y: 0, width: 100, height: 50, updated: 1, ...extra };
}

function file(elements, files = {}, extra = {}) {
  return { type: "excalidraw", version: 2, source: "test", elements, appState: {}, files, ...extra };
}

function stampOf(boardIds = []) {
  let count = 0;
  let nonce = 100;
  return { nowMs: 5000, nonce: () => (nonce += 1), newId: () => `new${(count += 1)}`, figureId: "fig-12", boardIds };
}

// Spec: IMPS-385
test("parseExcalidrawFile refuses another type, an unknown version, text that is not JSON, and no list", () => {
  for (const input of ["{", "[]", JSON.stringify(file([], {}, { type: "other" })), JSON.stringify(file([], {}, { version: 3 })),
    JSON.stringify({ type: "excalidraw", version: 2 }), null]) {
    assert.throws(() => parseExcalidrawFile(input), (error) => error.code === "InvalidSource" && error.status === 400, String(input));
  }
});

// Spec: IMPS-383, IMPS-384, FR-083
test("parseExcalidrawFile leaves out frames, bad Elements, images without a good file, and bad files, and counts them", () => {
  const files = {
    good12345: { id: "good12345", mimeType: "image/png", dataURL: PNG, created: 1 },
    bad123456: { id: "bad123456", mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,AA", created: 1 },
    unused123: { id: "unused123", mimeType: "image/png", dataURL: PNG, created: 1 },
  };
  const parsed = parseExcalidrawFile(file([
    el("a"), el("f", { type: "frame" }), el("i1", { type: "image", fileId: "good12345" }), el("i2", { type: "image", fileId: "bad123456" }),
    el("d", { isDeleted: true }), { id: "x" }, el("e", { type: "embeddable" }),
  ], files));
  assert.deepEqual(parsed.elements.map((e) => e.id), ["a", "i1"]);
  assert.deepEqual(parsed.files.map((f) => f.id), ["good12345"]);
  assert.equal(parsed.dropped, 5, "frame, image without a good file, bad element, embeddable, bad file");
});

// Spec: IMPS-381, IMPS-531, FR-818, FR-819
test("planLoad gives new ids, moves the drawing to at, keeps the links, and marks Claude Items", () => {
  const parsed = parseExcalidrawFile(JSON.stringify(file([
    el("box", { x: 100, y: 200, boundElements: [{ id: "lbl", type: "text" }, { id: "arr", type: "arrow" }, { id: "outside", type: "arrow" }], groupIds: ["g1"], link: "https://x.example" }),
    el("lbl", { type: "text", x: 110, y: 210, containerId: "box", text: "Box", groupIds: ["g1"] }),
    el("arr", { type: "arrow", x: 200, y: 225, points: [[0, 0], [100, 0]], startBinding: { elementId: "box", focus: 0, gap: 1 }, endBinding: { elementId: "nowhere" } }),
    el("t", { type: "text", x: 300, y: 400, text: "note", customData: { grwbKind: "answer", grwbFigure: "fig-1", grwbMermaid: "er" }, frameId: "f9" }),
  ])));
  const plan = planLoad(parsed, { x: 1000, y: 1000 }, stampOf());
  const by = new Map(plan.elements.map((e) => [e.id, e]));
  assert.deepEqual(plan.ids, ["new1", "new2", "new3", "new4"]);
  assert.deepEqual([by.get("new1").x, by.get("new1").y], [1000, 1000]);
  assert.deepEqual([by.get("new4").x, by.get("new4").y], [1200, 1200]);
  assert.equal(by.get("new2").containerId, "new1");
  assert.deepEqual(by.get("new1").boundElements, [{ id: "new2", type: "text" }, { id: "new3", type: "arrow" }]);
  assert.deepEqual(by.get("new3").startBinding, { elementId: "new1", focus: 0, gap: 1 });
  assert.equal(by.get("new3").endBinding, null, "a link outside the file is cut");
  assert.deepEqual(by.get("new1").groupIds, ["new5"]);
  assert.deepEqual(by.get("new2").groupIds, ["new5"], "one group stays one group, with a new id");
  assert.equal(by.get("new1").link, null);
  assert.equal(by.get("new4").frameId, null);
  assert.deepEqual(by.get("new4").customData, { grwbKind: "claudeItem", grwbFigure: "fig-12" });
  assert.deepEqual([by.get("new1").version, by.get("new1").versionNonce, by.get("new1").updated], [1, 101, 5000]);
  assert.deepEqual(plan.box, { x: 1000, y: 1000, width: 300, height: 250 });
  assert.equal(plan.dropped, 0);
});

// Spec: FR-817
test("planLoad moves the Elements of one table to one new free prefix, so they stay a table", () => {
  const lines = [];
  for (let r = 0; r <= 1; r += 1) lines.push(el(`t1-h${r}`, { type: "line", y: r * 50, width: 200, height: 0, points: [[0, 0], [200, 0]] }));
  for (let c = 0; c <= 2; c += 1) lines.push(el(`t1-v${c}`, { type: "line", x: c * 100, width: 0, height: 50, points: [[0, 0], [0, 50]] }));
  const parsed = parseExcalidrawFile(file([
    ...lines, el("t1-r1c1", { type: "text", x: 20, y: 20, text: "a" }), el("t1-head", { height: 50, width: 200 }), el("t1-note", { type: "text", text: "loose" }),
  ]));
  const plan = planLoad(parsed, { x: 0, y: 0 }, stampOf(["t1-h0", "t2-r1c1"]));
  assert.deepEqual(plan.ids.slice(0, 7), ["t3-h0", "t3-h1", "t3-v0", "t3-v1", "t3-v2", "t3-r1c1", "t3-head"]);
  assert.equal(plan.ids[7], "new1", "an id with the prefix that is no table part gets a new id");
  const [grid] = tableGrids(toItems(new Map(plan.elements.map((e) => [e.id, e]))));
  assert.equal(grid.prefix, "t3");
  assert.equal(grid.isComplete, true);
});

// Spec: IMPS-381
test("planLoad of an empty file gives nothing", () => {
  const plan = planLoad(parseExcalidrawFile(file([])), { x: 0, y: 0 }, stampOf());
  assert.deepEqual([plan.elements, plan.ids, plan.files, plan.dropped], [[], [], [], 0]);
});

// Spec: IMPS-380
test("toExcalidrawFile and parseExcalidrawFile go round", () => {
  const elements = new Map([["a", el("a")], ["b", el("b", { isDeleted: true })]]);
  const parsed = parseExcalidrawFile(JSON.stringify(toExcalidrawFile(elements, new Map())));
  assert.deepEqual(parsed.elements.map((e) => e.id), ["a"]);
});
