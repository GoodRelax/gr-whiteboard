"use strict";

// Summary: Unit tests of TableGrid: tables of lines, cells from a point, cell text wrapping, and table growth.

const test = require("node:test");
const assert = require("node:assert/strict");
const tableGrid = require("../../skills/debug-board-server/scripts/lib/table-grid");
const { toItems } = require("../../skills/debug-board-server/scripts/lib/board-store");

// Why: A table of lines as the table builder of FR-181 to FR-183 makes it, as Board Elements.
// @purity pure
function tableElements(prefix, columnWidthsPx, rowHeights, options = {}) {
  const x0 = options.x || 0;
  const y0 = options.y || 0;
  const width = columnWidthsPx.reduce((sum, each) => sum + each, 0);
  const height = rowHeights.reduce((sum, each) => sum + each, 0);
  const list = [];
  const elementBase = { version: 1, versionNonce: 1, isDeleted: false, updated: 1 };
  if (options.head) list.push({ ...elementBase, id: `${prefix}-head`, type: "rectangle", x: x0, y: y0, width, height: rowHeights[0] });
  let y = y0;
  for (let row = 0; row <= rowHeights.length; row += 1) {
    list.push({ ...elementBase, id: `${prefix}-h${row}`, type: "line", x: x0, y, width, height: 0, points: [[0, 0], [width, 0]] });
    y += rowHeights[row] || 0;
  }
  let x = x0;
  for (let column = 0; column <= columnWidthsPx.length; column += 1) {
    list.push({ ...elementBase, id: `${prefix}-v${column}`, type: "line", x, y: y0, width: 0, height, points: [[0, 0], [0, height]] });
    x += columnWidthsPx[column] || 0;
  }
  for (const [row, column, text] of options.cells || []) {
    const cellX = x0 + columnWidthsPx.slice(0, column - 1).reduce((sum, each) => sum + each, 0) + 20;
    const cellY = y0 + rowHeights.slice(0, row - 1).reduce((sum, each) => sum + each, 0) + 20;
    list.push({ ...elementBase, id: `${prefix}-r${row}c${column}`, type: "text", x: cellX, y: cellY, width: 40, height: 25, text });
  }
  return list;
}

// Summary: boardOf shall return a Board map of the given Elements by id.
// @purity pure
function boardOf(list) {
  return new Map(list.map((element) => [element.id, element]));
}

// Summary: byIdOf shall return the changed Elements of a growth plan by id.
// @purity pure
function byIdOf(plan) {
  return new Map(plan.changed.map((element) => [element.id, element]));
}

let nonceCount = 0;
const GROWTH_STAMP = { nowMs: 500, nonce: () => (nonceCount += 1) };

// Spec: IMPS-225
test("given a table whose line ids do not follow their positions, when tableGrids reads it, then it gives one grid with the edges sorted by position", () => {
  const list = tableElements("t1", [100, 200], [50, 60, 70], { x: 10, y: 20 });
  // Why: Swap the ids of two lines: the edges still come out in the order of their positions.
  const h1 = list.find((element) => element.id === "t1-h1");
  const h2 = list.find((element) => element.id === "t1-h2");
  [h1.id, h2.id] = [h2.id, h1.id];
  const [only] = tableGrid.tableGrids(toItems(boardOf(list)));
  assert.equal(only.prefix, "t1");
  assert.deepEqual(only.xs, [10, 110, 310]);
  assert.deepEqual(only.ys, [20, 70, 130, 200]);
  assert.deepEqual(only.box, { x: 10, y: 20, width: 300, height: 180 });
  assert.equal(only.isComplete, true);
});

// Spec: FR-603
test("given an empty Board, when tableGrids reads it, then there is no grid", () => {
  assert.deepEqual(tableGrid.tableGrids([]), []);
});

// Spec: FR-603
test("given one line at the end of the lines across it, when tableGrids reads the Board, then the line is a loose line and no table", () => {
  const loose = tableElements("t1", [100], [50]).filter((element) => element.id !== "t1-v1");
  assert.deepEqual(tableGrid.tableGrids(toItems(boardOf(loose))), [], "one vertical line is no table");
  assert.deepEqual(tableGrid.tableGrids(toItems(boardOf(loose))), []);
});

// Spec: FR-603
test("given a table with a deleted inner line, when tableGrids reads it, then the grid is not complete and counts by the lines that remain", () => {
  const list = tableElements("t1", [100, 100, 100], [50, 50]);
  list.find((element) => element.id === "t1-v1").isDeleted = true;
  const [one] = tableGrid.tableGrids(toItems(boardOf(list)));
  assert.equal(one.isComplete, false);
  assert.deepEqual(one.xs, [0, 200, 300], "the table counts by the lines that remain");
});

// Spec: FR-603, IMPS-218
test("given points on and near the lines of a table, when locateCell finds the cell, then a point on a line belongs to the cell right of it or below it", () => {
  const items = toItems(boardOf(tableElements("t1", [100, 200], [50, 60], { x: 0, y: 0 })));
  assert.deepEqual(tableGrid.locateCell(items, 0, 0), { cell: "t1-r1c1", table: "t1", row: 1, col: 1, hasTextItem: false, box: { x: 0, y: 0, width: 100, height: 50 } });
  assert.equal(tableGrid.locateCell(items, 100, 50).cell, "t1-r2c2", "a point on inner lines");
  assert.equal(tableGrid.locateCell(items, 99.9, 49.9).cell, "t1-r1c1");
  assert.equal(tableGrid.locateCell(items, 300, 10), null, "a point on the last vertical line is outside");
  assert.equal(tableGrid.locateCell(items, 10, 110), null, "a point on the last horizontal line is outside");
  assert.equal(tableGrid.locateCell(items, -1, 10), null);
  assert.equal(tableGrid.locateCell([], 10, 10), null, "empty Board");
});

// Spec: FR-606
test("given a cell Item and a free text in another cell, when locateCell finds the cells, then hasTextItem is true for both and false for an empty cell", () => {
  const list = tableElements("t1", [100, 100], [50, 50], { cells: [[1, 1, "a"]] });
  list.push({ id: "free", type: "text", x: 120, y: 60, width: 20, height: 20, text: "b", version: 1, versionNonce: 1 });
  const items = toItems(boardOf(list));
  assert.equal(tableGrid.locateCell(items, 50, 25).hasTextItem, true);
  assert.equal(tableGrid.locateCell(items, 150, 75).hasTextItem, true);
  assert.equal(tableGrid.locateCell(items, 150, 25).hasTextItem, false);
});

// Spec: FR-603
test("given a small table inside a big one, when locateCell finds the cell of a point, then it picks the smallest table that holds the point", () => {
  const list = [...tableElements("big", [400], [400]), ...tableElements("small", [50, 50], [50], { x: 100, y: 100 })];
  assert.equal(tableGrid.locateCell(toItems(boardOf(list)), 160, 110).cell, "small-r1c2");
  assert.equal(tableGrid.locateCell(toItems(boardOf(list)), 10, 10).cell, "big-r1c1");
});

// Spec: IMPS-216
test("given texts longer than the room, when wrapCellText wraps them, then it breaks at the last space that fits, else between characters", () => {
  // Why: 0.6 em of 20 px is 12 px a character, so 60 px holds 5 ASCII characters.
  assert.equal(tableGrid.wrapCellText("aaa bbb ccc", 60), "aaa\nbbb\nccc");
  assert.equal(tableGrid.wrapCellText("abcdefghij", 60), "abcde\nfghij");
  assert.equal(tableGrid.wrapCellText("ab cdefghijk", 60), "ab\ncdefg\nhijk");
  assert.equal(tableGrid.wrapCellText("\u3042\u3044\u3046\u3048\u304a", 40), "\u3042\u3044\n\u3046\u3048\n\u304a", "a wide character takes 1 em");
});

// Spec: IMPS-216
test("given a text with line breaks, a short text, or an empty text, when wrapCellText wraps it, then the text stays as it is", () => {
  assert.equal(tableGrid.wrapCellText("ab\ncd", 60), "ab\ncd");
  assert.equal(tableGrid.wrapCellText("short", 400), "short");
  assert.equal(tableGrid.wrapCellText("", 60), "");
});

// Spec: IMPS-216
test("given a room of 0 or NaN, when wrapCellText wraps a text, then the text stays as it is", () => {
  assert.equal(tableGrid.wrapCellText("abc", 0), "abc");
  assert.equal(tableGrid.wrapCellText("abc", Number.NaN), "abc");
});

// Spec: IMPS-216
test("given characters wider than the room, when wrapCellText wraps them, then each character stays alone on its line", () => {
  assert.equal(tableGrid.wrapCellText("\u3042\u3044", 5), "\u3042\n\u3044", "a character wider than the room stays alone");
});

// Spec: IMPS-216
test("given a text of 2000 characters, when wrapCellText wraps it at 360 px, then every line fits and no word is lost", () => {
  const text = "word ".repeat(400).trim();
  const lines = tableGrid.wrapCellText(text, 360).split("\n");
  assert.equal(lines.every((line) => line.length * 12 <= 360), true);
  assert.equal(lines.join(" "), text);
});

// Spec: IMPS-219
test("given long texts in a narrow and a wide column and outside a table, when wrappedCellChanges runs, then a cell text wraps at the wider of the column and 400 px, minus the padding", () => {
  const elements = boardOf(tableElements("t1", [100, 600], [50], { cells: [[1, 1, "a"], [1, 2, "b"]] }));
  const long = "x".repeat(40);
  const [narrow, wide, other] = tableGrid.wrappedCellChanges([
    { id: "t1-r1c1", text: long }, { id: "t1-r1c2", text: long }, { id: "free", text: long },
  ], elements);
  assert.deepEqual(narrow.text.split("\n").map((line) => line.length), [30, 10], "400 - 40 = 360 px = 30 characters");
  assert.equal(wide.text, long, "600 - 40 = 560 px holds 40 characters");
  assert.equal(other.text, long);
});

// Spec: FR-1255, FR-1138
test("given a long Japanese sentence and a second sentence, when a cell is edited, then each sentence wraps independently", () => {
  const elements = boardOf(tableElements("t1", [400], [50], { cells: [[1, 1, "a"]] }));
  const first = `${"\u3042".repeat(36)}\u3002`;
  const second = "\u660e\u65e5\u306f\u96e8\u3002";
  const [change] = tableGrid.wrappedCellChanges([{ id: "t1-r1c1", text: first + second }], elements);
  const lines = change.text.split("\n");
  assert.equal(lines.pop(), second);
  assert.equal(lines.join(""), first);
  assert.ok(lines.every((line) => line.length >= 2 && line.length <= 18), change.text);
});

// Spec: IMPS-222, FR-615
test("given a cell text wider than its column, when planTableGrowth plans the growth, then the column widens and the lines and texts right of it move", () => {
  const list = tableElements("t1", [100, 100], [50, 50], { head: true, cells: [[1, 1, "a"], [1, 2, "b"], [2, 2, "c"]] });
  list.push({ id: "other", type: "rectangle", x: 150, y: 10, width: 10, height: 10, version: 1, versionNonce: 1 });
  const elements = boardOf(list);
  const plan = tableGrid.planTableGrowth(elements, { "t1-r1c1": { width: 120, height: 10 } }, GROWTH_STAMP);
  assert.deepEqual(plan.grown, ["t1"]);
  assert.deepEqual(plan.skipped, []);
  const byId = byIdOf(plan);
  assert.equal(byId.get("t1-v1").x, 160, "column 1 grows by 120 + 40 - 100 = 60");
  assert.equal(byId.get("t1-v2").x, 260);
  assert.equal(byId.has("t1-v0"), false);
  assert.deepEqual(byId.get("t1-h0").points, [[0, 0], [260, 0]]);
  assert.equal(byId.get("t1-h0").width, 260);
  assert.equal(byId.get("t1-r1c2").x, 180);
  assert.equal(byId.get("t1-r2c2").x, 180);
  assert.equal(byId.has("t1-r1c1"), false, "the changed cell itself stays in place");
  assert.equal(byId.get("t1-head").width, 260);
  assert.equal(byId.has("other"), false, "Items without the prefix stay");
  assert.equal(byId.get("t1-v1").version, 2);
  assert.equal(byId.get("t1-v1").updated, 500);
});

// Summary: rowOneGrowth shall plan the growth of a table with a head whose cell t1-r1c1 gets a text of 75 px height.
// @purity non-pure
function rowOneGrowth() {
  const elements = boardOf(tableElements("t1", [100, 100], [50, 50], { head: true, cells: [[1, 1, "a"], [2, 1, "b"]] }));
  return byIdOf(tableGrid.planTableGrowth(elements, new Map([["t1-r1c1", { width: 10, height: 75 }]]), GROWTH_STAMP));
}

// Spec: IMPS-222
test("given a cell text higher than its row, when planTableGrowth plans the growth, then the row heightens and the rows below it move", () => {
  const byId = rowOneGrowth();
  assert.equal(byId.get("t1-h1").y, 115, "row 1 grows by 75 + 40 - 50 = 65");
  assert.equal(byId.get("t1-h2").y, 165);
  assert.deepEqual(byId.get("t1-v0").points, [[0, 0], [0, 165]]);
  assert.equal(byId.get("t1-r2c1").y, 135);
});

// Spec: IMPS-222
test("given a table with a head and a text higher than row 1, when planTableGrowth plans the growth, then the head grows with row 1", () => {
  assert.equal(rowOneGrowth().get("t1-head").height, 115);
});

// Spec: IMPS-222
test("given two changed cells in one column, when planTableGrowth plans the growth, then the table is planned once and the widest text sets the column", () => {
  const elements = boardOf(tableElements("t1", [100, 100], [50, 50], { cells: [[1, 1, "a"], [2, 1, "b"]] }));
  const plan = tableGrid.planTableGrowth(elements, { "t1-r1c1": { width: 100, height: 10 }, "t1-r2c1": { width: 130, height: 10 } }, GROWTH_STAMP);
  assert.equal(byIdOf(plan).get("t1-v1").x, 170, "the widest text sets the column");
  assert.equal(plan.changed.filter((element) => element.id === "t1-v1").length, 1);
});

// Spec: FR-187
test("given a cell text smaller than its cell, when planTableGrowth plans the growth, then no column or row shrinks", () => {
  const elements = boardOf(tableElements("t1", [300], [200], { cells: [[1, 1, "a"]] }));
  const plan = tableGrid.planTableGrowth(elements, { "t1-r1c1": { width: 10, height: 10 } }, GROWTH_STAMP);
  assert.deepEqual(plan, { changed: [], grown: [], skipped: [] });
});

// Spec: FR-614
test("given a table with a missing line, when planTableGrowth plans the growth, then it skips the table with the reason missingLine", () => {
  const list = tableElements("t1", [100, 100], [50, 50], { cells: [[1, 1, "a"]] });
  list.find((element) => element.id === "t1-h1").isDeleted = true;
  const missing = tableGrid.planTableGrowth(boardOf(list), { "t1-r1c1": { width: 300, height: 10 } }, GROWTH_STAMP);
  assert.deepEqual(missing.skipped, [{ table: "t1", reason: "missingLine" }]);
  assert.deepEqual(missing.changed, []);
});

// Spec: FR-614
test("given a growth that passes MAX_SIZE, when planTableGrowth plans it, then it skips the table with the reason tooLarge", () => {
  const big = boardOf(tableElements("t2", [100], [50], { cells: [[1, 1, "a"]] }));
  const tooLarge = tableGrid.planTableGrowth(big, { "t2-r1c1": { width: 20001, height: 10 } }, GROWTH_STAMP);
  assert.deepEqual(tooLarge.skipped, [{ table: "t2", reason: "tooLarge" }]);
});

// Spec: IMPS-222
test("given a table of 40 rows and 10 columns, when a middle cell grows, then every Item right of and below the cell moves and the others stay", () => {
  const cells = [];
  for (let row = 1; row <= 40; row += 1) for (let column = 1; column <= 10; column += 1) cells.push([row, column, `${row}.${column}`]);
  const elements = boardOf(tableElements("t9", new Array(10).fill(80), new Array(40).fill(65), { cells }));
  const plan = tableGrid.planTableGrowth(elements, { "t9-r20c5": { width: 100, height: 50 } }, GROWTH_STAMP);
  const byId = byIdOf(plan);
  assert.equal(byId.get("t9-r40c10").x, elements.get("t9-r40c10").x + 60);
  assert.equal(byId.get("t9-r40c10").y, elements.get("t9-r40c10").y + 25);
  assert.equal(byId.has("t9-r19c4"), false);
  assert.equal(byId.get("t9-r20c6").x, elements.get("t9-r20c6").x + 60);
  assert.equal("y" in byId.get("t9-r20c6") && byId.get("t9-r20c6").y, elements.get("t9-r20c6").y, "the same row stays at its height");
  assert.equal(byId.get("t9-r21c5").y, elements.get("t9-r21c5").y + 25);
  assert.equal(plan.grown.length, 1);
});

// Spec: IMPS-222
test("given an empty Board, when planTableGrowth plans the growth of a cell id, then the plan is empty", () => {
  assert.deepEqual(tableGrid.planTableGrowth(new Map(), { "t1-r1c1": { width: 900, height: 10 } }, GROWTH_STAMP), { changed: [], grown: [], skipped: [] });
});

// Spec: IMPS-222
test("given an id that is no table cell, when planTableGrowth plans its growth, then nothing changes", () => {
  const elements = boardOf(tableElements("t1", [100], [50]));
  assert.deepEqual(tableGrid.planTableGrowth(elements, { free: { width: 900, height: 900 } }, GROWTH_STAMP).changed, []);
});

// Spec: FR-817
test("given the ids of a Board, when freeTablePrefix picks a prefix, then it is the first tN that no id uses", () => {
  assert.equal(tableGrid.freeTablePrefix([]), "t1");
  assert.equal(tableGrid.freeTablePrefix(["t1-h0", "t2-r1c1", "t30"]), "t3");
});

// Why: The Board Elements of a table that the table builder drew, with the options of `draw_table`.
// @purity pure
function builtTableElements(rows, options) {
  const { buildTable } = require("../../skills/talk-on-board/scripts/lib/table");
  const elementBase = { version: 1, versionNonce: 1, isDeleted: false, updated: 1 };
  return buildTable(rows, { prefix: "t1", ...options }).skeletons.map((skeleton) => {
    // Why: A line Element has the size of its points, as the Board stores it.
    if (skeleton.type !== "line") return { ...elementBase, width: 40, height: 25, ...skeleton };
    const [, end] = skeleton.points;
    return { ...elementBase, ...skeleton, width: Math.abs(end[0]), height: Math.abs(end[1]) };
  });
}

// Spec: SCN-592, UC-14.OK, FR-1134, IMPS-694
test("SCN-592: A cell of a table without outer lines", () => {
  const items = toItems(boardOf(builtTableElements([["a", "b"], ["c", "d"], ["e", "f"]], { drawsOuterFrame: false })));
  const [only] = tableGrid.tableGrids(items);
  assert.equal(only.isComplete, true);
  const found = tableGrid.locateCell(items, 5, 5);
  assert.deepEqual([found.cell, found.table, found.row, found.col], ["t1-r1c1", "t1", 1, 1]);
  assert.equal(tableGrid.locateCell(items, only.box.x + only.box.width - 1, only.box.y + only.box.height - 1).cell, "t1-r3c2");
});

// Spec: SCN-596, UC-14.OK, FR-1140, FR-1139
test("SCN-596: A title in a merged first row", () => {
  const items = toItems(boardOf(builtTableElements([["Budget", "", ""], ["a", "b", "c"], ["d", "e", "f"]], { mergesFirstRowCells: true })));
  const [only] = tableGrid.tableGrids(items);
  assert.equal(only.isFirstRowMerged, true);
  const right = tableGrid.locateCell(items, only.box.x + only.box.width - 1, only.ys[0] + 5);
  assert.deepEqual([right.cell, right.row, right.isMergedCell, right.box.width], ["t1-r1c1", 1, true, only.box.width]);
  assert.equal("col" in right, false, "a merged cell has no column");
  assert.equal(tableGrid.locateCell(items, only.box.x + only.box.width - 1, only.ys[1] + 5).col, 3);
});
