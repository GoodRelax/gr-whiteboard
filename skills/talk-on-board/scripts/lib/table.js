"use strict";

// Summary: TableBuilder (Entity) makes the Skeletons of a table of lines from rows of cell texts.
// Spec: FR-134, FR-136, FR-181, FR-182, FR-183, FR-184, FR-598, FR-599, FR-600, FR-601
// Why: The MCP Server cannot measure a text (only the Leader can, ADR-003), so it estimates a little wide,
// with the same numbers as the table grid of the Server.

const {
  CELL_PAD_PX, CELL_FONT_SIZE_PX, cellLineWidthPx, wrapCellText,
} = require("../../../debug-board-server/scripts/lib/table-grid");

const LINE_PX = 25;
const MAX_COL_PX = 400;
const MIN_COL_PX = 60;
const OUTER_LINE_PX = 4;
const INNER_LINE_PX = 2;
const TITLE_FONT_SIZE_PX = 24;
const TITLE_LINE_PX = 30;
const TITLE_GAP_PX = 12;
// Why: Colors by name only (closed list): the line and text color, and the light tone of the header row.
const COLORS = Object.freeze({
  blue: { stroke: "#1971c2", light: "#d0ebff" },
  red: { stroke: "#e03131", light: "#ffc9c9" },
  green: { stroke: "#2f9e44", light: "#b2f2bb" },
  orange: { stroke: "#f08c00", light: "#ffec99" },
  gray: { stroke: "#868e96", light: "#e9ecef" },
  black: { stroke: "#1e1e1e", light: "#e9ecef" },
});

// Summary: cellSize shall return the estimated size of a cell text with its padding.
// @purity pure
function cellSize(text) {
  const lines = String(text).split("\n");
  return {
    width: Math.ceil(Math.max(...lines.map((line) => cellLineWidthPx(line, CELL_FONT_SIZE_PX))) + 2 * CELL_PAD_PX),
    height: lines.length * LINE_PX + 2 * CELL_PAD_PX,
  };
}

// @purity pure
function givenWidth(colWidths, col) {
  const given = Array.isArray(colWidths) ? colWidths[col] : undefined;
  return Number.isFinite(given) && given > 0 ? Math.round(given) : null;
}

// Why: The places of the lines: 0, then the running sum of the sizes.
// @purity pure
function edgesOf(sizes) {
  const edges = [0];
  for (const size of sizes) edges.push(edges[edges.length - 1] + size);
  return edges;
}

// Summary: buildTable shall return { skeletons, ids, prefix, width, height } of a table of lines.
// Spec: FR-181, FR-182, FR-183, FR-184
// Why: `rows` is a list of lists of texts; `options` is { header (default true), title, colWidths, color, prefix }.
// Why: The order is title, head, horizontal lines, vertical lines, cell texts, so the fill lies behind the rest.
// @purity pure
function buildTable(rows, options = {}) {
  const prefix = options.prefix;
  const hasHeader = options.header !== false;
  const color = COLORS[options.color || "blue"];
  const cols = Math.max(...rows.map((row) => row.length));
  const roomOf = (col) => (givenWidth(options.colWidths, col) || MAX_COL_PX) - 2 * CELL_PAD_PX;
  const grid = rows.map((row) => Array.from({ length: cols }, (_, col) => (row[col] === undefined ? "" : wrapCellText(row[col], roomOf(col)))));
  const xs = edgesOf(Array.from({ length: cols }, (_, col) => {
    // @purity pure
    const widest = Math.max(...grid.map((row) => cellSize(row[col]).width));
    return givenWidth(options.colWidths, col) || Math.min(MAX_COL_PX, Math.max(MIN_COL_PX, widest));
  }));
  const ys = edgesOf(grid.map((row) => Math.max(...row.map((text) => cellSize(text).height))));
  const width = xs[cols];
  const bodyHeight = ys[rows.length];
  const skeletons = [];
  let top = 0;
  if (options.title) {
    skeletons.push({
      id: `${prefix}-title`, type: "text", x: 0, y: 0, text: options.title, fontSize: TITLE_FONT_SIZE_PX, textAlign: "left", strokeColor: color.stroke,
    });
    top = TITLE_LINE_PX + TITLE_GAP_PX;
  }
  if (hasHeader) {
    skeletons.push({
      id: `${prefix}-head`, type: "rectangle", x: 0, y: top, width, height: ys[1],
      strokeColor: "transparent", backgroundColor: color.light, fillStyle: "solid", roughness: 0,
    });
  }
  const line = (id, x, y, end, isOuter) => ({
    id, type: "line", x, y, points: [[0, 0], end], strokeColor: color.stroke, strokeWidth: isOuter ? OUTER_LINE_PX : INNER_LINE_PX, roughness: 0,
  });
  ys.forEach((y, row) => skeletons.push(line(`${prefix}-h${row}`, 0, top + y, [width, 0], row === 0 || row === rows.length || (hasHeader && row === 1))));
  xs.forEach((x, col) => skeletons.push(line(`${prefix}-v${col}`, x, top, [0, bodyHeight], col === 0 || col === cols)));
  grid.forEach((row, r) => row.forEach((text, c) => {
    // @purity non-pure
    if (text.trim() === "") return;
    skeletons.push({
      id: `${prefix}-r${r + 1}c${c + 1}`, type: "text", x: xs[c] + CELL_PAD_PX, y: top + ys[r] + CELL_PAD_PX, text, textAlign: "left", strokeColor: color.stroke,
    });
  }));
  return { skeletons, ids: skeletons.map((skeleton) => skeleton.id), prefix, width, height: top + bodyHeight };
}

module.exports = { COLORS, buildTable, cellSize };
