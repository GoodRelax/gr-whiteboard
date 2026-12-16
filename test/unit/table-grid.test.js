"use strict";

// Summary: Unit tests of TableGrid: tables of lines, cells from a point, cell text wrapping, and table growth.

const test = require("node:test");
const assert = require("node:assert/strict");
const grid = require("../../skills/debug-board-server/scripts/lib/table-grid");
const { toItems } = require("../../skills/debug-board-server/scripts/lib/board-store");

// Why: A table of lines as the table builder of FR-181 to FR-183 makes it, as Board Elements.
function tableElements(prefix, colWidths, rowHeights, options = {}) {
  const x0 = options.x || 0;
  const y0 = options.y || 0;
  const width = colWidths.reduce((a, b) => a + b, 0);
  const height = rowHeights.reduce((a, b) => a + b, 0);
  const list = [];
  const base = { version: 1, versionNonce: 1, isDeleted: false, updated: 1 };
  if (options.head) list.push({ ...base, id: `${prefix}-head`, type: "rectangle", x: x0, y: y0, width, height: rowHeights[0] });
  let y = y0;
  for (let r = 0; r <= rowHeights.length; r += 1) {
    list.push({ ...base, id: `${prefix}-h${r}`, type: "line", x: x0, y, width, height: 0, points: [[0, 0], [width, 0]] });
    y += rowHeights[r] || 0;
  }
  let x = x0;
  for (let c = 0; c <= colWidths.length; c += 1) {
    list.push({ ...base, id: `${prefix}-v${c}`, type: "line", x, y: y0, width: 0, height, points: [[0, 0], [0, height]] });
    x += colWidths[c] || 0;
  }
  for (const [row, col, text] of options.cells || []) {
    const cx = x0 + colWidths.slice(0, col - 1).reduce((a, b) => a + b, 0) + 20;
    const cy = y0 + rowHeights.slice(0, row - 1).reduce((a, b) => a + b, 0) + 20;
    list.push({ ...base, id: `${prefix}-r${row}c${col}`, type: "text", x: cx, y: cy, width: 40, height: 25, text });
  }
  return list;
}

function board(list) {
  return new Map(list.map((element) => [element.id, element]));
}

let nonceCount = 0;
const stamp = { nowMs: 500, nonce: () => (nonceCount += 1) };

// Spec: FR-181, FR-613
test("tableGrids reads one grid per prefix, with edges sorted by position and not by id", () => {
  const list = tableElements("t1", [100, 200], [50, 60, 70], { x: 10, y: 20 });
  // Why: Swap the ids of two lines: the edges still come out in the order of their positions.
  const h1 = list.find((e) => e.id === "t1-h1");
  const h2 = list.find((e) => e.id === "t1-h2");
  [h1.id, h2.id] = [h2.id, h1.id];
  const [only] = grid.tableGrids(toItems(board(list)));
  assert.equal(only.prefix, "t1");
  assert.deepEqual(only.xs, [10, 110, 310]);
  assert.deepEqual(only.ys, [20, 70, 130, 200]);
  assert.deepEqual(only.box, { x: 10, y: 20, width: 300, height: 180 });
  assert.equal(only.isComplete, true);
});

// Spec: FR-189, FR-603
test("tableGrids: an empty Board, loose lines, and a deleted line", () => {
  assert.deepEqual(grid.tableGrids([]), []);
  const loose = tableElements("t1", [100], [50]).filter((e) => e.id !== "t1-v1");
  assert.deepEqual(grid.tableGrids(toItems(board(loose))), [], "one vertical line is no table");
  const list = tableElements("t1", [100, 100, 100], [50, 50]);
  list.find((e) => e.id === "t1-v1").isDeleted = true;
  const [one] = grid.tableGrids(toItems(board(list)));
  assert.equal(one.isComplete, false);
  assert.deepEqual(one.xs, [0, 200, 300], "the table counts by the lines that remain");
});

// Spec: FR-603, FR-604, FR-607
test("locateCell is half-open: a point on a line belongs to the cell right of it or below it", () => {
  const items = toItems(board(tableElements("t1", [100, 200], [50, 60], { x: 0, y: 0 })));
  assert.deepEqual(grid.locateCell(items, 0, 0), { cell: "t1-r1c1", table: "t1", row: 1, col: 1, filled: false, box: { x: 0, y: 0, width: 100, height: 50 } });
  assert.equal(grid.locateCell(items, 100, 50).cell, "t1-r2c2", "a point on inner lines");
  assert.equal(grid.locateCell(items, 99.9, 49.9).cell, "t1-r1c1");
  assert.equal(grid.locateCell(items, 300, 10), null, "a point on the last vertical line is outside");
  assert.equal(grid.locateCell(items, 10, 110), null, "a point on the last horizontal line is outside");
  assert.equal(grid.locateCell(items, -1, 10), null);
  assert.equal(grid.locateCell([], 10, 10), null, "empty Board");
});

// Spec: FR-606
test("locateCell: filled by the cell Item, or by the center of any text in the cell", () => {
  const list = tableElements("t1", [100, 100], [50, 50], { cells: [[1, 1, "a"]] });
  list.push({ id: "free", type: "text", x: 120, y: 60, width: 20, height: 20, text: "b", version: 1, versionNonce: 1 });
  const items = toItems(board(list));
  assert.equal(grid.locateCell(items, 50, 25).filled, true);
  assert.equal(grid.locateCell(items, 150, 75).filled, true);
  assert.equal(grid.locateCell(items, 150, 25).filled, false);
});

// Spec: FR-603
test("locateCell picks the smallest table when tables overlap", () => {
  const list = [...tableElements("big", [400], [400]), ...tableElements("small", [50, 50], [50], { x: 100, y: 100 })];
  assert.equal(grid.locateCell(toItems(board(list)), 160, 110).cell, "small-r1c2");
  assert.equal(grid.locateCell(toItems(board(list)), 10, 10).cell, "big-r1c1");
});

// Spec: FR-184
test("wrapCellText breaks at the last space that fits, else between characters", () => {
  // Why: 0.6 em of 20 px is 12 px a character, so 60 px holds 5 ASCII characters.
  assert.equal(grid.wrapCellText("aaa bbb ccc", 60), "aaa\nbbb\nccc");
  assert.equal(grid.wrapCellText("abcdefghij", 60), "abcde\nfghij");
  assert.equal(grid.wrapCellText("ab cdefghijk", 60), "ab\ncdefg\nhijk");
  assert.equal(grid.wrapCellText("\u3042\u3044\u3046\u3048\u304a", 40), "\u3042\u3044\n\u3046\u3048\n\u304a", "a wide character takes 1 em");
});

// Spec: FR-184, FR-601
test("wrapCellText keeps line breaks, short texts, and texts with no room", () => {
  assert.equal(grid.wrapCellText("ab\ncd", 60), "ab\ncd");
  assert.equal(grid.wrapCellText("short", 400), "short");
  assert.equal(grid.wrapCellText("abc", 0), "abc");
  assert.equal(grid.wrapCellText("abc", Number.NaN), "abc");
  assert.equal(grid.wrapCellText("\u3042\u3044", 5), "\u3042\n\u3044", "a character wider than the room stays alone");
  assert.equal(grid.wrapCellText("", 60), "");
});

// Spec: FR-184
test("wrapCellText on a text of 2000 characters gives lines that fit", () => {
  const text = "word ".repeat(400).trim();
  const lines = grid.wrapCellText(text, 360).split("\n");
  assert.equal(lines.every((line) => line.length * 12 <= 360), true);
  assert.equal(lines.join(" "), text);
});

// Spec: FR-186
test("wrappedCellChanges wraps a cell text at the wider of the column and 400 px, minus the padding", () => {
  const elements = board(tableElements("t1", [100, 600], [50], { cells: [[1, 1, "a"], [1, 2, "b"]] }));
  const long = "x".repeat(40);
  const [narrow, wide, other] = grid.wrappedCellChanges([
    { id: "t1-r1c1", text: long }, { id: "t1-r1c2", text: long }, { id: "free", text: long },
  ], elements);
  assert.deepEqual(narrow.text.split("\n").map((line) => line.length), [30, 10], "400 - 40 = 360 px = 30 characters");
  assert.equal(wide.text, long, "600 - 40 = 560 px holds 40 characters");
  assert.equal(other.text, long);
});

// Spec: FR-610, FR-611, FR-615, FR-187
test("planTableGrowth widens a column and moves the lines and texts right of it", () => {
  const list = tableElements("t1", [100, 100], [50, 50], { head: true, cells: [[1, 1, "a"], [1, 2, "b"], [2, 2, "c"]] });
  list.push({ id: "other", type: "rectangle", x: 150, y: 10, width: 10, height: 10, version: 1, versionNonce: 1 });
  const elements = board(list);
  const plan = grid.planTableGrowth(elements, { "t1-r1c1": { width: 120, height: 10 } }, stamp);
  assert.deepEqual(plan.grown, ["t1"]);
  assert.deepEqual(plan.skipped, []);
  const by = new Map(plan.changed.map((e) => [e.id, e]));
  assert.equal(by.get("t1-v1").x, 160, "column 1 grows by 120 + 40 - 100 = 60");
  assert.equal(by.get("t1-v2").x, 260);
  assert.equal(by.has("t1-v0"), false);
  assert.deepEqual(by.get("t1-h0").points, [[0, 0], [260, 0]]);
  assert.equal(by.get("t1-h0").width, 260);
  assert.equal(by.get("t1-r1c2").x, 180);
  assert.equal(by.get("t1-r2c2").x, 180);
  assert.equal(by.has("t1-r1c1"), false, "the changed cell itself stays in place");
  assert.equal(by.get("t1-head").width, 260);
  assert.equal(by.has("other"), false, "Items without the prefix stay");
  assert.equal(by.get("t1-v1").version, 2);
  assert.equal(by.get("t1-v1").updated, 500);
});

// Spec: FR-610
test("planTableGrowth heightens a row and moves the rows below it; the head grows with row 1", () => {
  const elements = board(tableElements("t1", [100, 100], [50, 50], { head: true, cells: [[1, 1, "a"], [2, 1, "b"]] }));
  const plan = grid.planTableGrowth(elements, new Map([["t1-r1c1", { width: 10, height: 75 }]]), stamp);
  const by = new Map(plan.changed.map((e) => [e.id, e]));
  assert.equal(by.get("t1-h1").y, 115, "row 1 grows by 75 + 40 - 50 = 65");
  assert.equal(by.get("t1-h2").y, 165);
  assert.deepEqual(by.get("t1-v0").points, [[0, 0], [0, 165]]);
  assert.equal(by.get("t1-r2c1").y, 135);
  assert.equal(by.get("t1-head").height, 115);
});

// Spec: FR-610
test("planTableGrowth plans each table once for all its changed cells", () => {
  const elements = board(tableElements("t1", [100, 100], [50, 50], { cells: [[1, 1, "a"], [2, 1, "b"]] }));
  const plan = grid.planTableGrowth(elements, { "t1-r1c1": { width: 100, height: 10 }, "t1-r2c1": { width: 130, height: 10 } }, stamp);
  const by = new Map(plan.changed.map((e) => [e.id, e]));
  assert.equal(by.get("t1-v1").x, 170, "the widest text sets the column");
  assert.equal(plan.changed.filter((e) => e.id === "t1-v1").length, 1);
});

// Spec: FR-187
test("planTableGrowth never shrinks a column or a row", () => {
  const elements = board(tableElements("t1", [300], [200], { cells: [[1, 1, "a"]] }));
  const plan = grid.planTableGrowth(elements, { "t1-r1c1": { width: 10, height: 10 } }, stamp);
  assert.deepEqual(plan, { changed: [], grown: [], skipped: [] });
});

// Spec: FR-614
test("planTableGrowth skips a table with a missing line, and one that passes MAX_SIZE", () => {
  const list = tableElements("t1", [100, 100], [50, 50], { cells: [[1, 1, "a"]] });
  list.find((e) => e.id === "t1-h1").isDeleted = true;
  const missing = grid.planTableGrowth(board(list), { "t1-r1c1": { width: 300, height: 10 } }, stamp);
  assert.deepEqual(missing.skipped, [{ table: "t1", reason: "missingLine" }]);
  assert.deepEqual(missing.changed, []);
  const big = board(tableElements("t2", [100], [50], { cells: [[1, 1, "a"]] }));
  const tooLarge = grid.planTableGrowth(big, { "t2-r1c1": { width: 20001, height: 10 } }, stamp);
  assert.deepEqual(tooLarge.skipped, [{ table: "t2", reason: "tooLarge" }]);
});

// Spec: FR-610
test("planTableGrowth on a table of 40 rows and 10 columns moves every Item right of and below the cell", () => {
  const cells = [];
  for (let r = 1; r <= 40; r += 1) for (let c = 1; c <= 10; c += 1) cells.push([r, c, `${r}.${c}`]);
  const elements = board(tableElements("t9", new Array(10).fill(80), new Array(40).fill(65), { cells }));
  const plan = grid.planTableGrowth(elements, { "t9-r20c5": { width: 100, height: 50 } }, stamp);
  const by = new Map(plan.changed.map((e) => [e.id, e]));
  assert.equal(by.get("t9-r40c10").x, elements.get("t9-r40c10").x + 60);
  assert.equal(by.get("t9-r40c10").y, elements.get("t9-r40c10").y + 25);
  assert.equal(by.has("t9-r19c4"), false);
  assert.equal(by.get("t9-r20c6").x, elements.get("t9-r20c6").x + 60);
  assert.equal("y" in by.get("t9-r20c6") && by.get("t9-r20c6").y, elements.get("t9-r20c6").y, "the same row stays at its height");
  assert.equal(by.get("t9-r21c5").y, elements.get("t9-r21c5").y + 25);
  assert.equal(plan.grown.length, 1);
});

// Spec: FR-186
test("planTableGrowth ignores ids that are no table cell, and an empty Board", () => {
  assert.deepEqual(grid.planTableGrowth(new Map(), { "t1-r1c1": { width: 900, height: 10 } }, stamp), { changed: [], grown: [], skipped: [] });
  const elements = board(tableElements("t1", [100], [50]));
  assert.deepEqual(grid.planTableGrowth(elements, { free: { width: 900, height: 900 } }, stamp).changed, []);
});

// Spec: FR-817
test("freeTablePrefix picks the first tN that no id uses", () => {
  assert.equal(grid.freeTablePrefix([]), "t1");
  assert.equal(grid.freeTablePrefix(["t1-h0", "t2-r1c1", "t30"]), "t3");
});
