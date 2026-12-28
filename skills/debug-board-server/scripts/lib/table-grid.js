"use strict";

// Summary: TableGrid (Entity) reads the tables of lines on a Board, finds their cells, and plans how a table grows.

const { boundsOf, bumpedElement, toItems, MAX_SIZE_PX } = require("./board-store");
const { hasEastAsianText, wrappedEastAsianLines } = require("./text-wrap");

// Spec: FR-182, IMPS-216
// Why: The table builder puts a cell text at the top left of the cell plus this padding, at 20 px, and
// estimates a little wide (0.6 em for an ASCII character, 1 em for any other), because only the Leader
// can measure a text (ADR-015).
const CELL_PAD_PX = 20;
const CELL_FONT_SIZE_PX = 20;
const CELL_NARROW_EM = 0.6;
const CELL_WIDE_EM = 1.0;
// Spec: FR-1255
const SENTENCE_BREAK = /(?<=[\u3002\uff01\uff1f])(?![\u3002\uff01\uff1f])[ \t]*(?=\S)|(?<=[.!?])[ \t]+(?=\S)/u;
// Spec: IMPS-219
const CELL_WRAP_MIN_PX = 400;
const LINE_ID = /^(.+)-([hv])(\d+)$/;
const CELL_ID = /^(.+)-r(\d+)c(\d+)$/;

// Spec: FR-181
// @purity pure
function lineIdParts(id) {
  const found = LINE_ID.exec(id);
  return found ? Object.freeze({ prefix: found[1], axis: found[2], index: Number(found[3]) }) : null;
}

// Spec: FR-182
// @purity pure
function cellIdParts(id) {
  const found = CELL_ID.exec(id);
  return found ? Object.freeze({ prefix: found[1], row: Number(found[2]), col: Number(found[3]) }) : null;
}

// @purity pure
function cellIdOf(prefix, row, col) {
  return `${prefix}-r${row}c${col}`;
}

// @purity pure
function isRunFromZero(indexes) {
  const sorted = [...indexes].sort((a, b) => a - b);
  return sorted.every((index, position) => index === position);
}

// Spec: FR-1134, IMPS-694
// Why: A table without outer lines (FR-1133) has its outer edges at the ends of the lines across it: the
// edges of the lines on the axis, plus the first and the last end when no line of the axis stands there.
const EDGE_TOLERANCE_PX = 1;

// Spec: FR-1134, IMPS-694
// @purity pure
function edgesWithEnds(positions, firstEnd, lastEnd) {
  const edges = [...positions];
  if (edges.length === 0 || edges[0] - firstEnd > EDGE_TOLERANCE_PX) edges.unshift(firstEnd);
  if (lastEnd - edges[edges.length - 1] > EDGE_TOLERANCE_PX) edges.push(lastEnd);
  return edges;
}

// Why: The id of the line at each edge, or null at an edge from the ends of the lines (no line stands
// there), so the position of an id in the list is the number of its edge.
// @purity pure
function idsAtEdges(lines, edges) {
  return edges.map((edge) => {
    // @purity pure
    const found = lines.find((line) => line.at === edge);
    return found ? found.id : null;
  });
}

// Why: The indexes of the lines and the numbers of the edges without a line together run from 0 with no
// gap, so no line is missing between the outer edges (a deleted inner line leaves a gap).
// @purity pure
function isRunWithEnds(lines, edges) {
  const lineAts = new Set(lines.map((line) => line.at));
  const endNumbers = edges.map((edge, number) => (lineAts.has(edge) ? -1 : number)).filter((number) => number >= 0);
  return isRunFromZero([...lines.map((line) => line.index), ...endNumbers]);
}

// Why: An axis of a table has two lines or more, or one inner line strictly between the ends of the lines
// across it (a table of two rows or columns without outer lines); one line at an end is a loose line.
// @purity pure
function isAxisOfTable(lines, firstEnd, lastEnd) {
  if (lines.length >= 2) return true;
  return lines[0].at - firstEnd > EDGE_TOLERANCE_PX && lastEnd - lines[0].at > EDGE_TOLERANCE_PX;
}

// Spec: FR-181, FR-189, IMPS-225, FR-1134, FR-1139, IMPS-694
// Why: One grid per prefix that has horizontal and vertical `line` Items. The lines are sorted by their
// position, not by their ids, so `xs` and `ys` are the edges of the columns and rows from left to right and
// from top to bottom; a table without outer lines takes its outer edges from the ends of the lines (FR-1134).
// `box` is the box of all the lines. `isComplete` is false when an index is missing (a deleted line): such a
// table counts by the lines that remain, and it gets no growth.
// `isFirstRowMerged` is true when every inner vertical line starts at the second edge (FR-1139).
// @purity pure
function tableGrids(items) {
  const byPrefix = new Map();
  for (const item of items) {
    if (item.type !== "line") continue;
    const parts = lineIdParts(item.id);
    if (!parts) continue;
    if (!byPrefix.has(parts.prefix)) byPrefix.set(parts.prefix, { h: [], v: [] });
    const box = boundsOf(item);
    const at = parts.axis === "h" ? box.y : box.x;
    byPrefix.get(parts.prefix)[parts.axis].push({ id: item.id, index: parts.index, at, box });
  }
  const grids = [];
  for (const [prefix, lines] of byPrefix) {
    if (lines.h.length === 0 || lines.v.length === 0) continue;
    lines.h.sort((a, b) => a.at - b.at);
    lines.v.sort((a, b) => a.at - b.at);
    const all = [...lines.h, ...lines.v].map((line) => line.box);
    const left = Math.min(...all.map((box) => box.x));
    const top = Math.min(...all.map((box) => box.y));
    const right = Math.max(...all.map((box) => box.x + box.width));
    const bottom = Math.max(...all.map((box) => box.y + box.height));
    const xs = edgesWithEnds(lines.v.map((line) => line.at), left, right);
    const ys = edgesWithEnds(lines.h.map((line) => line.at), top, bottom);
    if (!isAxisOfTable(lines.v, left, right) || !isAxisOfTable(lines.h, top, bottom)) continue;
    const innerVs = lines.v.filter((line) => line.at > xs[0] && line.at < xs[xs.length - 1]);
    grids.push(Object.freeze({
      prefix,
      xs: Object.freeze(xs),
      ys: Object.freeze(ys),
      vIds: Object.freeze(idsAtEdges(lines.v, xs)),
      hIds: Object.freeze(idsAtEdges(lines.h, ys)),
      box: Object.freeze({ x: left, y: top, width: right - left, height: bottom - top }),
      isComplete: isRunWithEnds(lines.h, ys) && isRunWithEnds(lines.v, xs),
      isFirstRowMerged: ys.length > 2 && innerVs.length > 0 && innerVs.every((line) => line.box.y >= ys[1] - EDGE_TOLERANCE_PX),
    }));
  }
  return grids.sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0));
}

// Why: The 1-based number of the band of `edges` that holds `value`, half-open: a value on an edge belongs
// to the band after it; 0 before the first edge, and edges.length at or after the last edge.
// Spec: FR-603
// @purity pure
function bandNumber(edges, value) {
  let number = 0;
  for (const edge of edges) if (edge <= value) number += 1;
  return number;
}

// Spec: FR-603
// @purity pure
function isInsideGrid(grid, x, y) {
  const lastX = grid.xs[grid.xs.length - 1];
  const lastY = grid.ys[grid.ys.length - 1];
  return grid.xs[0] <= x && x < lastX && grid.ys[0] <= y && y < lastY;
}

// @purity pure
function cellBox(grid, row, col) {
  return Object.freeze({
    x: grid.xs[col - 1], y: grid.ys[row - 1],
    width: grid.xs[col] - grid.xs[col - 1], height: grid.ys[row] - grid.ys[row - 1],
  });
}

// @purity pure
function isPointInBox(x, y, box) {
  return box.x <= x && x < box.x + box.width && box.y <= y && y < box.y + box.height;
}

// Spec: FR-603, FR-604, FR-605, FR-606, IMPS-218
// Why: Half-open: a point on a line belongs to the cell to the right of the line or below it; a point on
// the last line is outside. When tables overlap, the smallest table that holds the point wins. Returns
// `{cell, table, row, col, hasTextItem, box}`, or null when no table holds the point.
// @purity pure
function locateCell(items, x, y) {
  const hits = tableGrids(items).filter((grid) => isInsideGrid(grid, x, y));
  if (hits.length === 0) return null;
  const area = (grid) => (grid.xs[grid.xs.length - 1] - grid.xs[0]) * (grid.ys[grid.ys.length - 1] - grid.ys[0]);
  const grid = hits.reduce((best, next) => (area(next) < area(best) ? next : best));
  const row = bandNumber(grid.ys, y);
  // Spec: FR-1140
  // Why: A merged first row is one cell across all columns: its cell is the cell of the first column, and the
  // result holds `isMergedCell: true` and no column.
  const isMergedCell = grid.isFirstRowMerged && row === 1;
  const col = isMergedCell ? 1 : bandNumber(grid.xs, x);
  const cell = cellIdOf(grid.prefix, row, col);
  const box = isMergedCell
    ? Object.freeze({ x: grid.xs[0], y: grid.ys[0], width: grid.xs[grid.xs.length - 1] - grid.xs[0], height: grid.ys[1] - grid.ys[0] })
    : cellBox(grid, row, col);
  const hasTextItem = items.some((item) => item.id === cell
    || (item.type === "text" && isPointInBox(item.x + item.width / 2, item.y + item.height / 2, box)));
  if (isMergedCell) return Object.freeze({ cell, table: grid.prefix, row, isMergedCell, hasTextItem, box });
  return Object.freeze({ cell, table: grid.prefix, row, col, hasTextItem, box });
}

// Spec: IMPS-216
// @purity pure
function cellCharWidthPx(char, fontSizePx) {
  return (char.codePointAt(0) < 128 ? CELL_NARROW_EM : CELL_WIDE_EM) * fontSizePx;
}

// @purity pure
function cellLineWidthPx(chars, fontSizePx) {
  let width = 0;
  for (const char of chars) width += cellCharWidthPx(char, fontSizePx);
  return width;
}

// Spec: IMPS-216
// Why: Breaks one line at the last space that fits, else between characters; a single character wider
// than the limit stays alone on its line, so the loop always ends.
// @purity pure
function wrappedLine(line, widthPx, fontSizePx) {
  const lines = [];
  let current = [];
  let width = 0;
  for (const char of line) {
    const charWidth = cellCharWidthPx(char, fontSizePx);
    if (current.length > 0 && width + charWidth > widthPx) {
      if (char === " ") {
        lines.push(current.join(""));
        current = [];
        width = 0;
        continue;
      }
      const space = current.lastIndexOf(" ");
      if (space > 0) {
        lines.push(current.slice(0, space).join(""));
        current = current.slice(space + 1);
        width = cellLineWidthPx(current, fontSizePx);
      }
      if (current.length > 0 && width + charWidth > widthPx) {
        lines.push(current.join(""));
        current = [];
        width = 0;
      }
    }
    current.push(char);
    width += charWidth;
  }
  lines.push(current.join(""));
  return lines.join("\n");
}

// Spec: IMPS-216, IMPS-696, FR-1255
// Why: Each sentence wraps independently within the column limit minus the padding on both sides.
// @purity pure
function wrapCellText(text, widthPx, fontSizePx = CELL_FONT_SIZE_PX) {
  const sentences = String(text).split("\n").flatMap((line) => line.split(SENTENCE_BREAK));
  if (!(Number.isFinite(widthPx) && widthPx > 0)) return sentences.join("\n");

  const measureWidthPx = (line) => cellLineWidthPx(line, fontSizePx);
  return sentences.map((sentence) => (
    hasEastAsianText(sentence)
      ? wrappedEastAsianLines(sentence, widthPx, measureWidthPx).join("\n")
      : wrappedLine(sentence, widthPx, fontSizePx)
  )).join("\n");
}

// Why: The cell that a text Item stands in, by the top left corner of the text (the text sits at the top
// left of its cell plus the padding); null when the text lies outside the grid.
// @purity pure
function cellOfPoint(grid, x, y) {
  if (!isInsideGrid(grid, x, y)) return null;
  return Object.freeze({ row: bandNumber(grid.ys, y), col: bandNumber(grid.xs, x) });
}

// Spec: IMPS-219, IMPS-226
// Why: The table of a cell id, when the Board has the lines of its prefix; null for any other id.
// @purity pure
function gridOfCell(grids, id) {
  const parts = cellIdParts(id);
  if (!parts) return null;
  return grids.find((grid) => grid.prefix === parts.prefix) || null;
}

// Spec: IMPS-219
// Why: Before the Leader measures an edited cell text, the Server wraps it at the width of its column, or
// at 400 px when 400 px is wider, minus the padding on both sides. `elements` is the Board (Map id ->
// Element). Changes that set no text of a table cell stay the same object.
// @purity pure
function wrappedCellChanges(changes, elements) {
  const grids = tableGrids(toItems(elements));
  return changes.map((change) => {
    // @purity pure
    if (typeof change.text !== "string") return change;
    const grid = gridOfCell(grids, change.id);
    const element = elements.get(change.id);
    if (!grid || !element || element.type !== "text") return change;
    const cell = cellOfPoint(grid, Number(element.x) || 0, Number(element.y) || 0);
    if (!cell) return change;
    const columnPx = grid.xs[cell.col] - grid.xs[cell.col - 1];
    const fontSizePx = change.fontSize || Number(element.fontSize) || CELL_FONT_SIZE_PX;
    const text = wrapCellText(change.text, Math.max(columnPx, CELL_WRAP_MIN_PX) - 2 * CELL_PAD_PX, fontSizePx);
    return text === change.text ? change : { ...change, text };
  });
}

// @purity pure
function sumOf(values, from, to) {
  let sum = 0;
  for (let index = from; index <= to; index += 1) sum += values[index] || 0;
  return sum;
}

// Spec: IMPS-222, FR-187
// Why: How much each column and row of one table grows: by the most that one text of it needs beyond its
// cell minus the padding, never less than 0. Index 0 of each list is unused (rows and columns count from 1).
// @purity pure
function growthOfGrid(grid, boxes, elements) {
  const addCol = new Array(grid.xs.length).fill(0);
  const addRow = new Array(grid.ys.length).fill(0);
  for (const [id, box] of boxes) {
    const element = elements.get(id);
    if (!element || element.isDeleted) continue;
    const cell = cellOfPoint(grid, Number(element.x) || 0, Number(element.y) || 0);
    if (!cell) continue;
    const size = cellBox(grid, cell.row, cell.col);
    addCol[cell.col] = Math.max(addCol[cell.col], Math.ceil((Number(box.width) || 0) + 2 * CELL_PAD_PX - size.width));
    addRow[cell.row] = Math.max(addRow[cell.row], Math.ceil((Number(box.height) || 0) + 2 * CELL_PAD_PX - size.height));
  }
  return { addCol, addRow };
}

// Why: The new points of a table line that grows by `extraPx` along its axis: each point at the far end
// moves by `extraPx`, so a straight line from one edge of the table to the other stays one.
// @purity pure
function lengthenedPoints(points, axis, extraPx) {
  const coordinate = axis === "h" ? 0 : 1;
  const far = Math.max(...points.map((point) => point[coordinate]));
  return points.map((point) => {
    // @purity pure
    if (point[coordinate] !== far) return point;
    const moved = [...point];
    moved[coordinate] += extraPx;
    return moved;
  });
}

// Spec: IMPS-222, FR-615
// Why: The patch of one Element of the table `grid`: a line moves past the grown columns or rows before
// it and gets longer by the growth across it; `PREFIX-head` grows with the table and with the first row;
// any other Item of the prefix inside the table moves with the cell that holds its top left corner.
// @purity pure
function growthPatch(element, grid, growth) {
  const { addCol, addRow } = growth;
  const lastCol = grid.xs.length - 1;
  const lastRow = grid.ys.length - 1;
  const line = element.type === "line" ? lineIdParts(element.id) : null;
  if (line && Array.isArray(element.points) && element.points.length > 0) {
    const position = (line.axis === "h" ? grid.hIds : grid.vIds).indexOf(element.id);
    if (position < 0) return null;
    const shift = sumOf(line.axis === "h" ? addRow : addCol, 1, position);
    const extra = sumOf(line.axis === "h" ? addCol : addRow, 1, line.axis === "h" ? lastCol : lastRow);
    const patch = {};
    if (shift !== 0) patch[line.axis === "h" ? "y" : "x"] = element[line.axis === "h" ? "y" : "x"] + shift;
    if (extra !== 0) {
      patch.points = lengthenedPoints(element.points, line.axis, extra);
      const size = line.axis === "h" ? "width" : "height";
      patch[size] = (Number(element[size]) || 0) + extra;
    }
    return patch;
  }
  if (element.id === `${grid.prefix}-head`) {
    const grow = { width: sumOf(addCol, 1, lastCol), height: addRow[1] || 0 };
    const patch = {};
    if (grow.width !== 0) patch.width = (Number(element.width) || 0) + grow.width;
    if (grow.height !== 0) patch.height = (Number(element.height) || 0) + grow.height;
    return patch;
  }
  const cell = cellOfPoint(grid, Number(element.x) || 0, Number(element.y) || 0);
  if (!cell) return null;
  const patch = {};
  const dx = sumOf(addCol, 1, cell.col - 1);
  const dy = sumOf(addRow, 1, cell.row - 1);
  if (dx !== 0) patch.x = element.x + dx;
  if (dy !== 0) patch.y = element.y + dy;
  return patch;
}

// Spec: IMPS-222, IMPS-225, FR-187, FR-614, FR-615
// Why: Plans the growth of each table once, for all its changed cells. `elements` is the Board (Map id ->
// Element); `textBoxes` maps each changed cell id to the measured box of its text (`{width, height}`), as a
// Map or a plain object; `stamp` is `{nowMs, nonce}` as for `planDelete`. A table with a missing line, or
// one that would pass MAX_SIZE_PX, gets no growth and a reason (`missingLine`, `tooLarge`). A column or row
// never shrinks, and Items without the prefix of the table stay in place. Returns
// `{changed, grown, skipped}`: the bumped Elements, the prefixes that grew, and `[{table, reason}]`.
// @purity pure
function planTableGrowth(elements, textBoxes, stamp) {
  const entries = textBoxes instanceof Map ? [...textBoxes] : Object.entries(textBoxes || {});
  const grids = tableGrids(toItems(elements));
  const boxesByGrid = new Map();
  for (const [id, box] of entries) {
    const grid = gridOfCell(grids, id);
    if (!grid || !box) continue;
    if (!boxesByGrid.has(grid)) boxesByGrid.set(grid, []);
    boxesByGrid.get(grid).push([id, box]);
  }
  const changed = [];
  const grown = [];
  const skipped = [];
  for (const [grid, boxes] of boxesByGrid) {
    if (!grid.isComplete) {
      skipped.push(Object.freeze({ table: grid.prefix, reason: "missingLine" }));
      continue;
    }
    const growth = growthOfGrid(grid, boxes, elements);
    const widthAdded = sumOf(growth.addCol, 1, growth.addCol.length - 1);
    const heightAdded = sumOf(growth.addRow, 1, growth.addRow.length - 1);
    if (widthAdded === 0 && heightAdded === 0) continue;
    if (grid.box.width + widthAdded > MAX_SIZE_PX || grid.box.height + heightAdded > MAX_SIZE_PX) {
      skipped.push(Object.freeze({ table: grid.prefix, reason: "tooLarge" }));
      continue;
    }
    for (const element of elements.values()) {
      if (element.isDeleted || !element.id.startsWith(`${grid.prefix}-`)) continue;
      const patch = growthPatch(element, grid, growth);
      if (patch && Object.keys(patch).length > 0) changed.push(bumpedElement(element, patch, stamp.nowMs, stamp.nonce()));
    }
    grown.push(grid.prefix);
  }
  return Object.freeze({ changed, grown, skipped });
}

// Spec: FR-817
// Why: The first prefix `tN` that no id of `ids` uses, as the table tool picks one.
// @purity pure
function freeTablePrefix(ids) {
  const list = [...ids];
  for (let number = 1; ; number += 1) {
    const prefix = `t${number}`;
    if (!list.some((id) => id.startsWith(`${prefix}-`))) return prefix;
  }
}

module.exports = {
  freeTablePrefix,
  CELL_PAD_PX,
  CELL_FONT_SIZE_PX,
  cellIdParts,
  lineIdParts,
  tableGrids,
  locateCell,
  wrapCellText,
  wrappedCellChanges,
  planTableGrowth,
  cellLineWidthPx,
};
