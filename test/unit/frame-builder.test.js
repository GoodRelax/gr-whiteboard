"use strict";

// Summary: Unit tests of the one table builder of frame-builder.js: outer lines, wrapping of Chinese, Japanese, and Korean text, and a merged first row.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "talk-on-board", "scripts", "lib");
const { FRAME_STYLE, TABLE_STYLE, buildTableFrame, wrapTableText } = require(path.join(LIB, "frame-builder"));
const { buildTable } = require(path.join(LIB, "table"));

function lineIds(skeletons) {
  return skeletons.filter((skeleton) => skeleton.type === "line").map((skeleton) => skeleton.id).sort();
}

// Spec: SCN-590, UC-13.OK, FR-1133, FR-598, IMPS-693
test("SCN-590: A table without outer lines", () => {
  const table = buildTable([["a", "b"], ["c", "d"], ["e", "f"]], { prefix: "t1", header: true, drawsOuterFrame: false });
  assert.deepEqual(lineIds(table.skeletons), ["t1-h1", "t1-h2", "t1-v1"]);
  assert.equal(table.skeletons.find((skeleton) => skeleton.id === "t1-h1").strokeWidth, 4);
});

// Spec: SCN-591, UC-13.OK, FR-598
test("SCN-591: A data table keeps the outer lines", () => {
  const table = buildTable([["Item", "Cost"], ["Rent", "1000"]], { prefix: "t1" });
  const byId = new Map(table.skeletons.map((skeleton) => [skeleton.id, skeleton]));
  assert.deepEqual(["t1-h0", "t1-h2", "t1-v0", "t1-v2"].map((id) => byId.get(id).strokeWidth), [4, 4, 4, 4]);
});

// Spec: SCN-594, UC-13.OK, FR-1137, IMPS-696
test("SCN-594: A Japanese cell text with a space", () => {
  const text = `1 ${"\u3042".repeat(24)}`;
  const wrapped = wrapTableText(text, 200, 20);
  assert.ok(wrapped.includes("\n"));
  assert.ok(wrapped.split("\n").every((line) => line.trim() !== "1"), wrapped);
  const table = buildTable([[text]], { prefix: "t", header: false, columnWidthsPx: [240] });
  assert.ok(table.skeletons.find((skeleton) => skeleton.type === "text").text.split("\n").every((line) => line.trim() !== "1"));
});

// Spec: FR-1137, IMPS-696
test("given a Japanese text with a space in the last 30 % of the width, when wrapTableText wraps it, then the line breaks at the space", () => {
  const text = `${"\u3042".repeat(8)} ${"\u3044".repeat(4)}`;
  assert.equal(wrapTableText(text, 200, 20), `${"\u3042".repeat(8)}\n${"\u3044".repeat(4)}`);
});

// Spec: FR-184
test("given an ASCII text, when wrapTableText wraps it, then each line breaks at the last space that fits", () => {
  assert.equal(wrapTableText("aaa bbb ccc", 50, 20), "aaa\nbbb\nccc");
});

// Spec: FR-1137, FR-1138
test("given Japanese cells with room for five characters, when the table is built, then each line holds several characters", () => {
  const enjoyable = "\u3068\u3066\u3082\u697d\u3057\u3044";
  const skewers = "\u4e32\u30ab\u30c4";
  const favorite = `${skewers}\u304c\u597d\u304d`;
  const table = buildTable([[enjoyable, favorite]], { prefix: "t", header: false, columnWidthsPx: [140, 140] });
  const cells = table.skeletons.filter((skeleton) => skeleton.type === "text");
  assert.deepEqual(cells.map((cell) => cell.text.replace(/\n/g, "")), [enjoyable, favorite]);
  for (const cell of cells) {
    const lines = cell.text.split("\n");
    assert.equal(lines.length, 2);
    assert.ok(lines.every((line) => [...line].length >= 2 && [...line].length <= 5), cell.text);
  }
  assert.ok(cells[1].text.split("\n").some((line) => line.includes(skewers)));
});

// Spec: FR-1137
test("given a cell whose width reaches into a katakana run, when the text wraps, then the run stays together", () => {
  const run = "\u30ab\u30bf\u30ab\u30ca";
  const text = `\u3042\u3044\u3046${run}\u3048\u304a`;
  const table = buildTable([[text]], { prefix: "t", header: false, columnWidthsPx: [120] });
  const cell = table.skeletons.find((skeleton) => skeleton.id === "t-r1c1");
  assert.deepEqual(cell.text.split("\n"), ["\u3042\u3044\u3046", run, "\u3048\u304a"]);
});

// Spec: SCN-595, FR-1138, IMPS-696
test("SCN-595: A long Japanese cell text keeps at least two characters on the last line within the column limit", () => {
  const text = "\u3042".repeat(37);
  const table = buildTable([[text]], { prefix: "t", header: false });
  const cell = table.skeletons.find((skeleton) => skeleton.id === "t-r1c1");
  const lines = cell.text.split("\n");
  assert.equal(lines.length, 3);
  assert.equal(lines.join(""), text);
  assert.ok(lines.every((line) => line.length >= 2 && line.length <= 18), cell.text);
  assert.ok(table.width <= 400);
});

// Spec: FR-1255
test("given Japanese and Latin sentences in wide cells, when the table is built, then each sentence starts on its own line", () => {
  const japanese = "\u4eca\u65e5\u306f\u6674\u308c\u3002\n\u660e\u65e5\u306f\u96e8\u3002";
  const latin = "It is sunny.\nIt rains tomorrow.";
  const rows = [[japanese.replace("\n", ""), latin.replace("\n", " ")]];
  const table = buildTable(rows, { prefix: "t", header: false, columnWidthsPx: [400, 400] });
  const frame = buildTableFrame({ rows, prefix: "f", style: FRAME_STYLE });
  for (const elements of [table.skeletons, frame.elements]) {
    assert.deepEqual(elements.filter((element) => element.type === "text").map((element) => element.text), [japanese, latin]);
  }
});

// Spec: SCN-596, UC-13.OK, FR-1139, IMPS-693
test("SCN-596: A title in a merged first row", () => {
  const table = buildTable([["Budget 2027", "", ""], ["Item", "Cost", "Note"], ["Rent", "1000", ""], ["Food", "500", ""]], { prefix: "t1", mergesFirstRowCells: true });
  const byId = new Map(table.skeletons.map((skeleton) => [skeleton.id, skeleton]));
  const h1 = byId.get("t1-h1");
  for (const id of ["t1-v1", "t1-v2"]) assert.equal(byId.get(id).y, h1.y, id);
  assert.equal(byId.get("t1-v0").y, byId.get("t1-h0").y, "the outer lines run the whole height");
  const firstRow = table.skeletons.filter((skeleton) => /^t1-r1c\d$/.test(skeleton.id));
  assert.deepEqual(firstRow.map((skeleton) => skeleton.text), ["Budget 2027"]);
});

// Summary: frameStyleTable shall build a table of 3 rows in the frame style, with the first column emphasized and two empty body cells.
// @purity pure
function frameStyleTable() {
  return buildTableFrame({
    rows: [["H1", "H2"], ["R1", ""], ["R2", ""]], usesHeaderRow: true, isFirstColumnEmphasized: true, drawsOuterFrame: false, mergesFirstRowCells: false, prefix: "g", style: FRAME_STYLE,
  });
}

// Spec: IMPS-693, FR-1166
test("given a table in the frame style, when buildTableFrame builds it, then the headings and the first column are at 28 px", () => {
  const sizes = Object.fromEntries(frameStyleTable().elements.filter((element) => element.type === "text").map((element) => [element.id, element.fontSize]));
  assert.deepEqual(sizes, { "g-r1c1": 28, "g-r1c2": 28, "g-r2c1": 28, "g-r3c1": 28 });
});

// Spec: IMPS-693, FR-1166
test("given a table in the frame style with two empty body cells, when buildTableFrame builds it, then it holds one slot per empty body cell", () => {
  assert.equal(frameStyleTable().slots.length, 2);
});

// Spec: IMPS-693
test("given the style of draw_table, when its font rule is read, then it writes no font size", () => {
  assert.equal(TABLE_STYLE.writesFontSize, false);
});

// Spec: IMPS-693
test("given an unknown color or no rows, when buildTableFrame builds the table, then it refuses with InvalidArguments", () => {
  assert.throws(() => buildTableFrame({ rows: [["a"]], prefix: "t", color: "pink" }), { code: "InvalidArguments" });
  assert.throws(() => buildTableFrame({ rows: [], prefix: "t" }), { code: "InvalidArguments" });
});
