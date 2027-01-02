"use strict";

// Summary: TableBuilder (Entity) shall make the Skeletons of a `draw_table` table with the one table builder of frame-builder.js.
// Spec: IMPS-178, IMPS-183, IMPS-693, ADR-52
// Why: The MCP Server cannot measure a text (only the Leader can, ADR-003), so it estimates a little wide,
// with the same numbers as the table grid of the Server.

const { CELL_FONT_SIZE_PX, CELL_PAD_PX } = require("../../../debug-board-server/scripts/lib/table-grid");
const { COLORS, TABLE_STYLE, buildTableFrame, textSizePx } = require("./frame-builder");

// Summary: cellSize shall return the estimated size of a cell text with its padding.
// Spec: FR-601
// @purity pure
function cellSize(text) {
  const size = textSizePx(text, CELL_FONT_SIZE_PX, TABLE_STYLE.lineHeightPx, CELL_PAD_PX);
  return { width: size.widthPx, height: size.heightPx };
}

// Summary: buildTable shall return `{skeletons, ids, prefix, width, height}` of a table of lines.
// Spec: IMPS-178, IMPS-693, FR-181, FR-182, FR-183, IMPS-216, FR-598, FR-599, FR-600, FR-601, FR-1133, FR-1139
// Why: `rows` is a list of lists of texts; `options` is `{header (default true), title, columnWidthsPx, color, prefix,
// drawsOuterFrame (default true), mergesFirstRowCells (default false)}`. `draw_table` draws the outer lines
// unless `drawsOuterFrame` is false (ADR-52, R-202).
// @purity pure
function buildTable(rows, options = {}) {
  const built = buildTableFrame({
    rows,
    columnWidthsPx: options.columnWidthsPx,
    usesHeaderRow: options.header !== false,
    isFirstColumnEmphasized: false,
    drawsOuterFrame: options.drawsOuterFrame !== false,
    mergesFirstRowCells: options.mergesFirstRowCells === true,
    title: options.title,
    color: options.color,
    prefix: options.prefix,
    style: TABLE_STYLE,
  });
  return {
    skeletons: built.elements, ids: built.elements.map((skeleton) => skeleton.id), prefix: options.prefix, width: built.widthPx, height: built.heightPx,
  };
}

module.exports = { COLORS, buildTable, cellSize };
