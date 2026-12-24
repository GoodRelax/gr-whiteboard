"use strict";

// Summary: FrameBuilder (Entity) shall make the Skeletons of the one table builder and of the frame of each framework shape.
// Spec: ADR-52, IMPS-693, IMPS-696, IMPS-711, FR-336, FR-348, FR-349, FR-1133, FR-1137, FR-1138, FR-1139, FR-1161, FR-1163, FR-1166
// Why: `draw_table` (through table.js), `draw_framework`, and the CLI frame.js of consult-on-board share this
// module, so a table and a frame of the shape `table` come from one builder (ADR-52). Every function here is
// pure: it returns new Skeletons and slots and changes none of its arguments.

const {
  CELL_FONT_SIZE_PX, CELL_PAD_PX, cellLineWidthPx, wrapCellText,
} = require("../../../debug-board-server/scripts/lib/table-grid");

// Spec: IMPS-178
// Why: Colors by name only (closed list): the line and text color, and the light tone of a header row.
const COLORS = Object.freeze({
  blue: Object.freeze({ stroke: "#1971c2", light: "#d0ebff" }),
  red: Object.freeze({ stroke: "#e03131", light: "#ffc9c9" }),
  green: Object.freeze({ stroke: "#2f9e44", light: "#b2f2bb" }),
  orange: Object.freeze({ stroke: "#f08c00", light: "#ffec99" }),
  gray: Object.freeze({ stroke: "#868e96", light: "#e9ecef" }),
  black: Object.freeze({ stroke: "#1e1e1e", light: "#e9ecef" }),
});
const LANGUAGES = Object.freeze(["en", "ja"]);
const PREFIX_PATTERN = /^[A-Za-z0-9_]{1,12}$/;
const OUTER_LINE_WIDTH_PX = 4;
const INNER_LINE_WIDTH_PX = 2;
const THIN_LINE_WIDTH_PX = 1;
const CURVE_LINE_WIDTH_PX = 3;
// Spec: FR-1137
// Why: A line with a Chinese, Japanese, or Korean character breaks at a space only in the last 30 % of the width.
const CJK_SPACE_SHARE = 0.3;
// Spec: FR-1138
const SHORT_LAST_LINE_CHARS = 2;

// Spec: IMPS-178, IMPS-183, FR-601
// Why: The sizes of a `draw_table` table: 20 px text, 25 px a line, 20 px padding, columns of 60 to 400 px.
// The texts carry no font size, so the Page draws them at its default of 20 px, as before R-302.
const TABLE_STYLE = Object.freeze({
  headerFontSizePx: CELL_FONT_SIZE_PX,
  bodyFontSizePx: CELL_FONT_SIZE_PX,
  writesFontSize: false,
  lineHeightPx: 25,
  padPx: CELL_PAD_PX,
  minColumnWidthPx: 60,
  maxColumnWidthPx: 400,
  minHeaderRowHeightPx: 0,
  minBodyRowHeightPx: 0,
  titleFontSizePx: 24,
  titleHeightPx: 30,
  titleGapPx: 12,
});

// Spec: FR-336, FR-348
// Why: The sizes of a frame: Excalidraw M (20 px) for the person's text and the examples, L (28 px) for the
// headings, XL (36 px) for the title. Room matters more than fit: wide columns and tall rows leave space to write.
const FRAME_FONT_SIZE_PX = 20;
const FRAME_LABEL_SIZE_PX = 28;
const FRAME_TITLE_SIZE_PX = 36;
const FRAME_LINE_EM = 1.25;
const FRAME_LINE_PX = Math.round(FRAME_LABEL_SIZE_PX * FRAME_LINE_EM);
const FRAME_PAD_PX = 24;
const FRAME_STYLE = Object.freeze({
  headerFontSizePx: FRAME_LABEL_SIZE_PX,
  bodyFontSizePx: FRAME_FONT_SIZE_PX,
  writesFontSize: true,
  lineHeightPx: FRAME_LINE_PX,
  padPx: FRAME_PAD_PX,
  minColumnWidthPx: 240,
  maxColumnWidthPx: Infinity,
  minHeaderRowHeightPx: FRAME_LINE_PX + 2 * FRAME_PAD_PX,
  minBodyRowHeightPx: 120,
});
// Why: A table of the former shape `contrast` (no row headings and no body row count) has one tall body row.
const TALL_BODY_ROW_HEIGHT_PX = 600;
const TALL_BODY_COLUMN_WIDTH_PX = 480;
// Why: Guide and example texts are gray, so they read as help, not as content.
const HELP_COLOR = COLORS.gray.stroke;
const NARROW_EM = 0.6;
const WIDE_EM = 1.0;

// Why: The default sizes of each shape in px, named so that each number says what it measures.
const SHAPE_SIZES = Object.freeze({
  crossWidthPx: 1200,
  crossHeightPx: 900,
  listWidthPx: 1000,
  listMinLineLengthPx: 400,
  stepWidthPx: 300,
  flowHeightPx: 500,
  funnelWidthPx: 900,
  funnelBandHeightPx: 110,
  // Why: The bottom of the funnel keeps the middle 30 % of the top: each side moves in by 35 %.
  funnelInsetShare: 0.35,
  treeLevelWidthPx: 380,
  treeLeafHeightPx: 120,
  treeEmptyNodeWidthPx: 120,
  treeElbowGapPx: 30,
  treeTwigLengthPx: 20,
  treeElbowMinGapPx: 40,
  fishboneWidthPx: 1300,
  fishboneHeightPx: 620,
  // Why: A bone slants back by 60 % of its height, so the bones read as slanted into the spine.
  fishboneSlantShare: 0.6,
  fishboneLabelGapPx: 4,
  cycleRadiusPx: 300,
  cycleMarginXPx: 80,
  cycleMarginYPx: 40,
  pyramidWidthPx: 900,
  pyramidHeightPx: 700,
  vennRadiusPx: 300,
  // Why: The labels of two upper circles sit 35 % of the radius out from the centers, away from the overlap.
  vennLabelShiftShare: 0.35,
  radialRadiusPx: 380,
  radialMarginXPx: 120,
  radialMarginYPx: 20,
  radialLineStartXPx: 70,
  radialLineStartYPx: 40,
  radialLineEndGapPx: 30,
  radialEmptySlotShiftPx: 140,
  // Why: A branch counts as left or right of the center when its direction leans more than this cosine.
  radialSideCosine: 0.3,
  networkGapPx: 420,
  networkMarginXPx: 120,
  // Why: The labels above and below the center sit at 80 % of the gap, so the figure stays square on the Board.
  networkVerticalShare: 0.8,
  networkArrowStartXPx: 90,
  networkArrowStartYPx: 30,
  networkArrowEndXPx: 100,
  networkArrowEndYPx: 30,
  markWidthPx: 280,
  laneHeightPx: 150,
  laneMinLabelWidthPx: 120,
  timelineAxisOverhangPx: 40,
  timelineTickPx: 8,
  canvasGridUnitPx: 230,
  graphWidthPx: 1000,
  graphHeightPx: 500,
  graphOriginXPx: 40,
  graphAxisOverhangPx: 20,
  graphLabelGapPx: 10,
  graphSlotShiftXPx: 60,
});
// Spec: FR-336
// Why: Venn: the distance of the centers as a share of the radius. Simulated so that the middle (all sets) is
// about as large as one set alone; circles cannot make the pair areas larger than about 9 % of the whole.
const VENN3_GAP_SHARE = 0.85;
const VENN2_GAP_SHARE = 0.8;
// Why: The centroids of the seven areas of the three-set Venn at VENN3_GAP_SHARE, in radii from the middle of the
// three centers (simulated): set 1, 2, 3 alone, the pairs 1-2, 1-3, 2-3, then all. Examples center there.
const VENN3_SPOTS = Object.freeze([
  [-0.9, -0.52], [0.9, -0.52], [0, 1.03], [0, -0.72], [-0.62, 0.36], [0.62, 0.36], [0, 0],
]);
const VENN2_SPOTS = Object.freeze([[-1, 0], [1, 0], [0, 0]]);

// Summary: frameError shall return an Error with the code `code` for a call that the builder refuses.
// @purity pure
function frameError(code, message, more = {}) {
  return Object.assign(new Error(message), { code, ...more });
}

// Summary: labelText shall return the text of a label `{en, ja}` in `language`; without `ja`, the text of `en`.
// Spec: FR-1163, IMPS-547, FR-342
// Why: A spec of frame.js holds each label as the text in its language already (FR-342), so a string is its own text.
// @purity pure
function labelText(label, language) {
  if (typeof label === "string") return label;
  if (!label || typeof label.en !== "string") return "";
  return language === "ja" && typeof label.ja === "string" ? label.ja : label.en;
}

// Summary: textsOfLabels shall return a copy of `value` with each label `{en, ja}` replaced by its text in `language`.
// Spec: FR-342
// @purity pure
function textsOfLabels(value, language) {
  if (Array.isArray(value)) return value.map((item) => textsOfLabels(item, language));
  if (!value || typeof value !== "object") return value;
  if (typeof value.en === "string") return labelText(value, language);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, textsOfLabels(item, language)]));
}

// Spec: FR-601, IMPS-216
// @purity pure
function frameTextWidthPx(text, fontSizePx = FRAME_LABEL_SIZE_PX) {
  let widestPx = 0;
  for (const line of String(text).split("\n")) {
    let em = 0;
    for (const char of line) em += char.codePointAt(0) < 128 ? NARROW_EM : WIDE_EM;
    widestPx = Math.max(widestPx, em * fontSizePx);
  }
  return Math.ceil(widestPx);
}

// @purity pure
function frameTextHeightPx(text, fontSizePx = FRAME_LABEL_SIZE_PX) {
  return Math.ceil(String(text).split("\n").length * fontSizePx * FRAME_LINE_EM);
}

// @purity pure
function lineSkeleton(id, x1, y1, x2, y2, strokeColor, strokeWidth = INNER_LINE_WIDTH_PX) {
  return {
    id, type: "line", x: x1, y: y1, points: [[0, 0], [x2 - x1, y2 - y1]], strokeColor, strokeWidth, roughness: 0,
  };
}

// Why: An axis is a line with an arrowhead at both ends, so the plus sign reads as coordinates.
// @purity pure
function axisSkeleton(id, x1, y1, x2, y2, strokeColor) {
  return {
    id, type: "arrow", x: x1, y: y1, width: x2 - x1, height: y2 - y1, points: [[0, 0], [x2 - x1, y2 - y1]],
    startArrowhead: "arrow", endArrowhead: "arrow", strokeColor, strokeWidth: INNER_LINE_WIDTH_PX, roughness: 0,
  };
}

// @purity pure
function textSkeleton(id, x, y, text, strokeColor, fontSizePx = FRAME_LABEL_SIZE_PX) {
  return { id, type: "text", x, y, text, fontSize: fontSizePx, strokeColor };
}

// @purity pure
function centeredText(id, x, y, text, strokeColor, fontSizePx = FRAME_LABEL_SIZE_PX) {
  return textSkeleton(
    id, Math.round(x - frameTextWidthPx(text, fontSizePx) / 2), Math.round(y - frameTextHeightPx(text, fontSizePx) / 2), text, strokeColor, fontSizePx,
  );
}

// Why: A line through several absolute points; the points of the Skeleton count from the first point.
// @purity pure
function polylineSkeleton(id, points, strokeColor, more = {}) {
  const [x0, y0] = points[0];
  return {
    id, type: "line", x: Math.round(x0), y: Math.round(y0), points: points.map(([x, y]) => [Math.round(x - x0), Math.round(y - y0)]),
    strokeColor, strokeWidth: INNER_LINE_WIDTH_PX, roughness: 0, ...more,
  };
}

// Why: An arrow through several absolute points. The Board refuses roundness, so a bent arrow is a polyline;
// it also refuses a negative width or height, so the size is the absolute value of the last point.
// @purity pure
function arrowSkeleton(id, points, strokeColor, hasStartArrowhead = false) {
  const arrow = polylineSkeleton(id, points, strokeColor, { type: "arrow", endArrowhead: "arrow", startArrowhead: hasStartArrowhead ? "arrow" : null });
  const last = arrow.points[arrow.points.length - 1];
  return { ...arrow, width: Math.abs(last[0]), height: Math.abs(last[1]) };
}

// @purity pure
function edgesOf(sizes) {
  const edges = [0];
  for (const size of sizes) edges.push(edges[edges.length - 1] + size);
  return edges;
}

// @purity pure
function givenSizePx(sizes, index) {
  const given = Array.isArray(sizes) ? sizes[index] : undefined;
  return Number.isFinite(given) && given > 0 ? Math.round(given) : null;
}

// @purity pure
function hasCjk(text) {
  return /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/.test(text);
}

// Spec: FR-1137, IMPS-696, FR-184
// Why: A line with a Chinese, Japanese, or Korean character breaks between characters at the width, and at a
// space only when the space lies in the last 30 % of the width; a line without one keeps the rule of FR-184.
// @purity pure
function wrapCjkLine(line, widthPx, fontSizePx) {
  const lines = [];
  let current = [];
  for (const char of line) {
    if (current.length > 0 && cellLineWidthPx([...current, char], fontSizePx) > widthPx) {
      const space = current.lastIndexOf(" ");
      const beforeSpacePx = space > 0 ? cellLineWidthPx(current.slice(0, space), fontSizePx) : 0;
      if (space > 0 && beforeSpacePx >= (1 - CJK_SPACE_SHARE) * widthPx) {
        lines.push(current.slice(0, space).join(""));
        current = current.slice(space + 1);
      } else {
        lines.push(current.join("").replace(/ +$/, ""));
        current = [];
      }
      if (char === " " && current.length === 0) continue;
    }
    current.push(char);
  }
  lines.push(current.join(""));
  return lines.join("\n");
}

// Spec: FR-184, FR-1137
// @purity pure
function wrapTableText(text, widthPx, fontSizePx) {
  const value = String(text);
  if (!(Number.isFinite(widthPx) && widthPx > 0)) return value;
  return value.split("\n").map((line) => (hasCjk(line) ? wrapCjkLine(line, widthPx, fontSizePx) : wrapCellText(line, widthPx, fontSizePx))).join("\n");
}

// Spec: FR-1138, IMPS-696
// Why: When the last wrapped line holds one or two characters, the room grows by the width of those characters
// (and one space), up to `maxWidthPx`, so the characters stay on the line above. The room never shrinks.
// @purity pure
function wrapWithoutShortLastLine(text, roomPx, maxRoomPx, fontSizePx) {
  const wrapped = wrapTableText(text, roomPx, fontSizePx);
  const lines = wrapped.split("\n");
  const sourceLineCount = String(text).split("\n").length;
  const last = [...lines[lines.length - 1]];
  if (lines.length <= sourceLineCount || last.length === 0 || last.length > SHORT_LAST_LINE_CHARS) return wrapped;
  const widestPx = Math.max(...lines.map((line) => cellLineWidthPx(line, fontSizePx)));
  const widerRoomPx = Math.min(maxRoomPx, widestPx + cellLineWidthPx([" ", ...last], fontSizePx));
  if (!(widerRoomPx > widestPx)) return wrapped;
  const rewrapped = wrapTableText(text, widerRoomPx, fontSizePx);
  return rewrapped.split("\n").length < lines.length ? rewrapped : wrapped;
}

// @purity pure
function textSizePx(text, fontSizePx, lineHeightPx, padPx) {
  const lines = String(text).split("\n");
  return {
    widthPx: Math.ceil(Math.max(...lines.map((line) => cellLineWidthPx(line, fontSizePx))) + 2 * padPx),
    heightPx: lines.length * lineHeightPx + 2 * padPx,
  };
}

// Summary: buildTableFrame shall return `{elements, slots, widthPx, heightPx}`: the Skeletons of a table of lines.
// Spec: ADR-52, IMPS-693, FR-181, FR-182, FR-183, FR-184, FR-598, FR-599, FR-600, FR-601, FR-1133, FR-1137, FR-1138, FR-1139
// Why: `input` is `{rows, columnWidthsPx?, rowHeightsPx?, usesHeaderRow, isFirstColumnEmphasized, drawsOuterFrame,
// mergesFirstRowCells, title?, color?, prefix, style, bodyTopPx?}`. The caller decides the outer lines (ADR-52).
// The order is title, header fill, horizontal lines, vertical lines, cell texts, so the fill lies behind the rest.
// A slot is the top left (plus the padding) of an empty body cell, row by row; heading cells hold no slot.
// @purity pure
function buildTableFrame(input) {
  const style = input.style || TABLE_STYLE;
  const { prefix } = input;
  const color = COLORS[input.color || "blue"];
  if (!color) throw frameError("InvalidArguments", `color=${input.color} is not one of ${Object.keys(COLORS).join(", ")}`);
  if (!Array.isArray(input.rows) || input.rows.length === 0) throw frameError("InvalidArguments", "rows must hold at least one row");
  const usesHeaderRow = input.usesHeaderRow !== false;
  const isMerged = input.mergesFirstRowCells === true;
  const rowCount = input.rows.length;
  const columnCount = Math.max(1, ...input.rows.map((row) => row.length));
  const isHeadingCell = (row, column) => (usesHeaderRow && row === 0) || (input.isFirstColumnEmphasized === true && column === 0);
  const fontSizeOf = (row, column) => (isHeadingCell(row, column) ? style.headerFontSizePx : style.bodyFontSizePx);
  const isMergedCell = (row, column) => isMerged && row === 0 && column > 0;
  const columnLimitPx = (column) => givenSizePx(input.columnWidthsPx, column) || style.maxColumnWidthPx;
  const texts = input.rows.map((row, rowIndex) => Array.from({ length: columnCount }, (_, column) => {
    // @purity pure
    const raw = row[column] === undefined || isMergedCell(rowIndex, column) ? "" : String(row[column]);
    if (isMerged && rowIndex === 0) return raw;
    const roomPx = columnLimitPx(column) - 2 * style.padPx;
    return wrapWithoutShortLastLine(raw, roomPx, roomPx, fontSizeOf(rowIndex, column));
  }));
  const columnWidths = Array.from({ length: columnCount }, (_, column) => {
    // @purity pure
    const given = givenSizePx(input.columnWidthsPx, column);
    if (given) return given;
    const widestPx = Math.max(0, ...texts.map((row, rowIndex) => (isMerged && rowIndex === 0 ? 0
      : textSizePx(row[column], fontSizeOf(rowIndex, column), style.lineHeightPx, style.padPx).widthPx)));
    return Math.min(style.maxColumnWidthPx, Math.max(style.minColumnWidthPx, widestPx));
  });
  const xs = edgesOf(columnWidths);
  const widthPx = xs[columnCount];
  if (isMerged) texts[0][0] = wrapWithoutShortLastLine(texts[0][0], widthPx - 2 * style.padPx, widthPx - 2 * style.padPx, fontSizeOf(0, 0));
  const rowHeights = texts.map((row, rowIndex) => {
    // @purity pure
    const given = givenSizePx(input.rowHeightsPx, rowIndex);
    if (given) return given;
    const leastPx = usesHeaderRow && rowIndex === 0 ? style.minHeaderRowHeightPx : style.minBodyRowHeightPx;
    return Math.max(leastPx, ...row.map((text, column) => textSizePx(text, fontSizeOf(rowIndex, column), style.lineHeightPx, style.padPx).heightPx));
  });
  const ys = edgesOf(rowHeights);
  const bodyHeightPx = ys[rowCount];
  const elements = [];
  let topPx = Number.isFinite(input.bodyTopPx) ? input.bodyTopPx : 0;
  if (input.title) {
    elements.push({
      id: `${prefix}-title`, type: "text", x: 0, y: topPx, text: input.title, fontSize: style.titleFontSizePx, textAlign: "left", strokeColor: color.stroke,
    });
    topPx += style.titleHeightPx + style.titleGapPx;
  }
  if (usesHeaderRow) {
    elements.push({
      id: `${prefix}-head`, type: "rectangle", x: 0, y: topPx, width: widthPx, height: ys[1],
      strokeColor: "transparent", backgroundColor: color.light, fillStyle: "solid", roughness: 0,
    });
  }
  const drawsOuterFrame = input.drawsOuterFrame !== false;
  ys.forEach((y, row) => {
    // @purity non-pure
    const isOuter = row === 0 || row === rowCount;
    if (isOuter && !drawsOuterFrame) return;
    const isThick = isOuter || (usesHeaderRow && row === 1);
    elements.push(lineSkeleton(`${prefix}-h${row}`, 0, topPx + y, widthPx, topPx + y, color.stroke, isThick ? OUTER_LINE_WIDTH_PX : INNER_LINE_WIDTH_PX));
  });
  xs.forEach((x, column) => {
    // @purity non-pure
    const isOuter = column === 0 || column === columnCount;
    if (isOuter && !drawsOuterFrame) return;
    const startY = isMerged && !isOuter && rowCount > 1 ? ys[1] : 0;
    elements.push(lineSkeleton(`${prefix}-v${column}`, x, topPx + startY, x, topPx + bodyHeightPx, color.stroke, isOuter ? OUTER_LINE_WIDTH_PX : INNER_LINE_WIDTH_PX));
  });
  const slots = [];
  texts.forEach((row, rowIndex) => row.forEach((text, column) => {
    // @purity non-pure
    const x = xs[column] + style.padPx;
    const y = topPx + ys[rowIndex] + style.padPx;
    if (text.trim() === "") {
      if (!isHeadingCell(rowIndex, column) && !isMergedCell(rowIndex, column)) slots.push({ x, y, isCentered: false });
      return;
    }
    const skeleton = {
      id: `${prefix}-r${rowIndex + 1}c${column + 1}`, type: "text", x, y, text, textAlign: "left", strokeColor: color.stroke,
    };
    elements.push(style.writesFontSize ? { ...skeleton, fontSize: fontSizeOf(rowIndex, column) } : skeleton);
  }));
  return { elements, slots, widthPx, heightPx: topPx + bodyHeightPx };
}

// Summary: frameHeader shall return `{elements, bodyTopPx}`: the title, the gray guide under it, and the y where the body starts.
// Spec: FR-336, FR-1161
// @purity pure
function frameHeader(prefix, title, guide, strokeColor) {
  const elements = [];
  let y = 0;
  if (title) {
    elements.push(textSkeleton(`${prefix}-title`, 0, 0, title, strokeColor, FRAME_TITLE_SIZE_PX));
    y = frameTextHeightPx(title, FRAME_TITLE_SIZE_PX) + FRAME_PAD_PX / 2;
  }
  if (guide) {
    elements.push(textSkeleton(`${prefix}-guide`, 0, y, guide, HELP_COLOR, FRAME_FONT_SIZE_PX));
    y += frameTextHeightPx(guide, FRAME_FONT_SIZE_PX);
  }
  return { elements, bodyTopPx: y ? y + 2 * FRAME_PAD_PX : 0 };
}

// Why: Each shape builder takes `(parts, layout, context)`: `parts` and `layout` are `frameParts` and
// `frameLayout` of frameworks.json version 2, and `context` is `{prefix, language, strokeColor, bodyTopPx}`.
// It returns `{elements, slots}`; a slot is `{x, y, isCentered}`, where an example text starts, or with
// `isCentered` true, the middle of the example text.

// Summary: buildCross shall draw a plus sign of two double-headed arrows with the four quadrant labels in the outer corners, mirrored.
// Why: The mirrored corners keep any quadrant from looking first. Slots: the four quadrants, in the order of `quadrants`.
// @purity pure
function buildCross(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const widthPx = SHAPE_SIZES.crossWidthPx;
  const heightPx = SHAPE_SIZES.crossHeightPx;
  const axes = parts.axes || {};
  const axisText = (side) => labelText(axes[side], language);
  const elements = [];
  const leftRoomPx = axisText("left") ? frameTextWidthPx(axisText("left")) + FRAME_PAD_PX : 0;
  const topRoomPx = axisText("top") ? FRAME_LINE_PX + FRAME_PAD_PX : 0;
  const originX = leftRoomPx;
  const originY = bodyTopPx + topRoomPx;
  const centerX = originX + widthPx / 2;
  const centerY = originY + heightPx / 2;
  elements.push(axisSkeleton(`${prefix}-h`, originX, centerY, originX + widthPx, centerY, strokeColor));
  elements.push(axisSkeleton(`${prefix}-v`, centerX, originY, centerX, originY + heightPx, strokeColor));
  if (axisText("left")) elements.push(textSkeleton(`${prefix}-axL`, 0, centerY - FRAME_LINE_PX / 2, axisText("left"), strokeColor));
  if (axisText("right")) elements.push(textSkeleton(`${prefix}-axR`, originX + widthPx + FRAME_PAD_PX, centerY - FRAME_LINE_PX / 2, axisText("right"), strokeColor));
  if (axisText("top")) elements.push(textSkeleton(`${prefix}-axT`, centerX - frameTextWidthPx(axisText("top")) / 2, bodyTopPx, axisText("top"), strokeColor));
  if (axisText("bottom")) {
    elements.push(textSkeleton(`${prefix}-axB`, centerX - frameTextWidthPx(axisText("bottom")) / 2, originY + heightPx + FRAME_PAD_PX, axisText("bottom"), strokeColor));
  }
  (parts.quadrants || []).slice(0, 4).forEach((label, index) => {
    // @purity non-pure
    const text = labelText(label, language);
    if (!text) return;
    const isRight = index % 2 === 1;
    const isBottom = index >= 2;
    const x = isRight ? originX + widthPx - FRAME_PAD_PX - frameTextWidthPx(text) : originX + FRAME_PAD_PX;
    const y = isBottom ? originY + heightPx - FRAME_PAD_PX - frameTextHeightPx(text) : originY + FRAME_PAD_PX;
    elements.push(textSkeleton(`${prefix}-q${index + 1}`, x, y, text, strokeColor));
  });
  // Why: The example of a quadrant sits near the axes, away from its corner label.
  const slots = [[originX, originY], [centerX, originY], [originX, centerY], [centerX, centerY]].map(([x, y], index) => ({
    x: x + 2 * FRAME_PAD_PX, y: index < 2 ? y + FRAME_LINE_PX + 3 * FRAME_PAD_PX : y + 2 * FRAME_PAD_PX, isCentered: false,
  }));
  return { elements, slots };
}

// Summary: tableRowsOf shall return the rows of cell texts of a frame of the shape `table`.
// Spec: IMPS-547, FR-1167
// Why: The column headings are the first row; each row heading starts a body row; without row headings the
// table has `bodyRowCount` empty body rows, or one tall body row (the former shape `contrast`).
// @purity pure
function tableRowsOf(parts, language) {
  const headings = (parts.columnHeadings || []).map((label) => labelText(label, language));
  const columnCount = Math.max(1, headings.length);
  const emptyRow = () => Array(columnCount).fill("");
  if (Array.isArray(parts.rowHeadings)) {
    return [headings, ...parts.rowHeadings.map((label) => [labelText(label, language), ...Array(columnCount - 1).fill("")])];
  }
  return [headings, ...Array.from({ length: parts.bodyRowCount || 1 }, emptyRow)];
}

// Summary: buildTableShape shall draw a frame of the shape `table` with the one table builder and no outer lines.
// Spec: ADR-52, FR-1166, IMPS-693
// Why: Slots: the empty body cells, row by row.
// @purity pure
function buildTableShape(parts, layout, context) {
  const rows = tableRowsOf(parts, context.language);
  const isTall = !Array.isArray(parts.rowHeadings) && parts.bodyRowCount === undefined;
  const columnCount = rows[0].length;
  const columnWidthsPx = layout.columnWidthsPx || (isTall ? Array(columnCount).fill(TALL_BODY_COLUMN_WIDTH_PX) : undefined);
  const rowHeightsPx = layout.rowHeightsPx || (isTall ? [FRAME_STYLE.minHeaderRowHeightPx, TALL_BODY_ROW_HEIGHT_PX] : undefined);
  const built = buildTableFrame({
    rows, columnWidthsPx, rowHeightsPx, usesHeaderRow: true, isFirstColumnEmphasized: layout.isFirstColumnEmphasized === true,
    drawsOuterFrame: false, mergesFirstRowCells: false, color: context.colorName, prefix: context.prefix, style: FRAME_STYLE, bodyTopPx: context.bodyTopPx,
  });
  return { elements: built.elements, slots: built.slots };
}

// Summary: buildBoxGrid shall draw a grid of boxes with every edge drawn and no headings (Mandalart).
// Spec: FR-1166, ADR-52
// Why: Slots: the boxes without a label, row by row.
// @purity pure
function buildBoxGrid(parts, layout, context) {
  const rows = Array.from({ length: parts.rowCount }, () => Array(parts.columnCount).fill(""));
  for (const box of parts.labeledBoxes || []) {
    if (box.row < parts.rowCount && box.column < parts.columnCount) rows[box.row][box.column] = labelText(box.label, context.language);
  }
  const built = buildTableFrame({
    rows, columnWidthsPx: layout.columnWidthsPx, rowHeightsPx: layout.rowHeightsPx, usesHeaderRow: false, isFirstColumnEmphasized: false,
    drawsOuterFrame: true, mergesFirstRowCells: false, color: context.colorName, prefix: context.prefix, style: FRAME_STYLE, bodyTopPx: context.bodyTopPx,
  });
  return { elements: built.elements, slots: built.slots };
}

// Summary: buildList shall draw a checklist of items, each with a line to write on.
// Why: Slots: right of each item.
// @purity pure
function buildList(parts, layout, context) {
  const { prefix, language, strokeColor } = context;
  const items = parts.items.map((label) => labelText(label, language));
  const textStartX = Math.max(0, ...items.map((item) => frameTextWidthPx(item))) + 2 * FRAME_PAD_PX;
  const lineEndX = Math.max(SHAPE_SIZES.listWidthPx, textStartX + SHAPE_SIZES.listMinLineLengthPx);
  const elements = [];
  const slots = [];
  let y = context.bodyTopPx;
  items.forEach((item, index) => {
    // @purity non-pure
    elements.push(textSkeleton(`${prefix}-i${index + 1}`, 0, y + FRAME_PAD_PX, item, strokeColor));
    slots.push({ x: textStartX, y: y + FRAME_PAD_PX + FRAME_PAD_PX / 6, isCentered: false });
    y += Math.max(FRAME_STYLE.minBodyRowHeightPx, frameTextHeightPx(item) + 2 * FRAME_PAD_PX);
    elements.push(lineSkeleton(`${prefix}-l${index + 1}`, 0, y, lineEndX, y, strokeColor));
  });
  return { elements, slots };
}

// Summary: buildFlow shall draw steps from left to right: one arrow, the step names above it, thin dividers below.
// Why: Slots: under each step.
// @purity pure
function buildFlow(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const steps = parts.steps.map((label) => labelText(label, language));
  const stepWidthPx = SHAPE_SIZES.stepWidthPx;
  const arrowY = bodyTopPx + 2 * FRAME_LINE_PX + FRAME_PAD_PX;
  const elements = [];
  const slots = [];
  steps.forEach((step, index) => {
    // @purity non-pure
    elements.push(centeredText(`${prefix}-s${index + 1}`, index * stepWidthPx + stepWidthPx / 2, bodyTopPx + FRAME_LINE_PX, step, strokeColor));
    slots.push({ x: index * stepWidthPx + FRAME_PAD_PX, y: arrowY + 2 * FRAME_PAD_PX, isCentered: false });
  });
  elements.push(arrowSkeleton(`${prefix}-a`, [[0, arrowY], [steps.length * stepWidthPx, arrowY]], strokeColor));
  for (let index = 1; index < steps.length; index += 1) {
    const x = index * stepWidthPx;
    elements.push(lineSkeleton(`${prefix}-d${index}`, x, arrowY + FRAME_PAD_PX, x, arrowY + SHAPE_SIZES.flowHeightPx, strokeColor, THIN_LINE_WIDTH_PX));
  }
  return { elements, slots };
}

// Summary: buildFunnel shall draw bands that narrow from top to bottom.
// Why: Slots: right of each band.
// @purity pure
function buildFunnel(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const stages = parts.stages.map((label) => labelText(label, language));
  const widthPx = SHAPE_SIZES.funnelWidthPx;
  const bandHeightPx = SHAPE_SIZES.funnelBandHeightPx;
  const share = SHAPE_SIZES.funnelInsetShare;
  const heightPx = stages.length * bandHeightPx;
  const insetAt = (y) => (widthPx * share * (y - bodyTopPx)) / heightPx;
  const elements = [lineSkeleton(`${prefix}-b0`, 0, bodyTopPx, widthPx, bodyTopPx, strokeColor)];
  elements.push(polylineSkeleton(`${prefix}-L`, [[0, bodyTopPx], [widthPx * share, bodyTopPx + heightPx]], strokeColor));
  elements.push(polylineSkeleton(`${prefix}-R`, [[widthPx, bodyTopPx], [widthPx * (1 - share), bodyTopPx + heightPx]], strokeColor));
  const slots = [];
  stages.forEach((stage, index) => {
    // @purity non-pure
    const y = bodyTopPx + (index + 1) * bandHeightPx;
    elements.push(lineSkeleton(`${prefix}-b${index + 1}`, insetAt(y), y, widthPx - insetAt(y), y, strokeColor));
    elements.push(centeredText(`${prefix}-s${index + 1}`, widthPx / 2, y - bandHeightPx / 2, stage, strokeColor));
    slots.push({ x: widthPx + 2 * FRAME_PAD_PX, y: y - bandHeightPx / 2 - FRAME_FONT_SIZE_PX / 2, isCentered: false });
  });
  return { elements, slots };
}

// Summary: buildTree shall draw a tree from left to right with elbow lines.
// Why: Slots: the nodes without a label, in drawing order (leaves first, depth first). Element ids: `-nN` a node,
// `-eN` the line out of a node, `-kN` the knee that joins the children, `-twigN_M` the short line into child M.
// @purity pure
function buildTree(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const levelWidthPx = SHAPE_SIZES.treeLevelWidthPx;
  const leafHeightPx = SHAPE_SIZES.treeLeafHeightPx;
  const elements = [];
  const slots = [];
  let leafCount = 0;
  let nodeNumber = 0;
  // Why: Returns the y of the node; places the children first, so a parent sits in the middle of its children.
  const placeNode = (node, depth) => {
    // @purity non-pure
    const childYs = (node.children || []).map((child) => placeNode(child, depth + 1));
    const y = childYs.length > 0 ? (childYs[0] + childYs[childYs.length - 1]) / 2 : bodyTopPx + leafHeightPx / 2 + leafHeightPx * leafCount;
    if (childYs.length === 0) leafCount += 1;
    const x = depth * levelWidthPx;
    nodeNumber += 1;
    const number = nodeNumber;
    const text = labelText(node.label, language);
    if (text) elements.push(textSkeleton(`${prefix}-n${number}`, x, y - FRAME_LINE_PX / 2, text, strokeColor));
    else slots.push({ x, y: y - FRAME_FONT_SIZE_PX / 2, isCentered: false });
    if (childYs.length > 0) {
      const joinX = x + Math.min((text ? frameTextWidthPx(text) : SHAPE_SIZES.treeEmptyNodeWidthPx) + FRAME_PAD_PX, levelWidthPx - SHAPE_SIZES.treeElbowMinGapPx);
      const kneeX = (depth + 1) * levelWidthPx - SHAPE_SIZES.treeElbowGapPx;
      elements.push(lineSkeleton(`${prefix}-e${number}`, joinX, y, kneeX, y, strokeColor));
      if (childYs.length > 1) elements.push(lineSkeleton(`${prefix}-k${number}`, kneeX, childYs[0], kneeX, childYs[childYs.length - 1], strokeColor));
      childYs.forEach((childY, index) => elements.push(lineSkeleton(`${prefix}-twig${number}_${index + 1}`, kneeX, childY, kneeX + SHAPE_SIZES.treeTwigLengthPx, childY, strokeColor)));
    }
    return y;
  };
  placeNode({ label: parts.root, children: parts.children || [] }, 0);
  return { elements, slots };
}

// Summary: buildFishbone shall draw a spine arrow to the effect and bones slanting into the spine.
// Why: Slots: beside each bone. Element ids: `-boneN` a bone, `-causeN` its label.
// @purity pure
function buildFishbone(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const causes = parts.causes.map((label) => labelText(label, language));
  const widthPx = SHAPE_SIZES.fishboneWidthPx;
  const heightPx = SHAPE_SIZES.fishboneHeightPx;
  const spineY = bodyTopPx + heightPx / 2;
  const elements = [arrowSkeleton(`${prefix}-spine`, [[0, spineY], [widthPx, spineY]], strokeColor)];
  elements.push(textSkeleton(`${prefix}-effect`, widthPx + FRAME_PAD_PX, spineY - FRAME_LINE_PX / 2, labelText(parts.effect, language), strokeColor));
  const stepPx = widthPx / (Math.ceil(causes.length / 2) + 1);
  const slots = [];
  causes.forEach((cause, index) => {
    // @purity non-pure
    const isUp = index % 2 === 0;
    const boneX = stepPx * (Math.floor(index / 2) + 1);
    const endY = isUp ? bodyTopPx + FRAME_LINE_PX + FRAME_PAD_PX : bodyTopPx + heightPx - FRAME_LINE_PX - FRAME_PAD_PX;
    const endX = boneX - (heightPx / 2 - FRAME_LINE_PX) * SHAPE_SIZES.fishboneSlantShare;
    elements.push(polylineSkeleton(`${prefix}-bone${index + 1}`, [[endX, endY], [boneX, spineY]], strokeColor));
    const labelY = isUp ? endY - FRAME_LINE_PX / 2 - SHAPE_SIZES.fishboneLabelGapPx : endY + FRAME_LINE_PX / 2 + SHAPE_SIZES.fishboneLabelGapPx;
    elements.push(centeredText(`${prefix}-cause${index + 1}`, endX, labelY, cause, strokeColor));
    slots.push({ x: (endX + boneX) / 2 + FRAME_PAD_PX, y: (endY + spineY) / 2 - FRAME_FONT_SIZE_PX / 2, isCentered: false });
  });
  return { elements, slots };
}

// Summary: buildCycle shall draw steps on a ring, joined by curved arrows.
// Why: Slots: under each step.
// @purity pure
function buildCycle(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const steps = parts.steps.map((label) => labelText(label, language));
  const radiusPx = SHAPE_SIZES.cycleRadiusPx;
  const centerX = radiusPx + SHAPE_SIZES.cycleMarginXPx;
  const centerY = bodyTopPx + radiusPx + SHAPE_SIZES.cycleMarginYPx;
  const pointAt = (turn) => {
    // @purity pure
    const angle = -Math.PI / 2 + (2 * Math.PI * turn) / steps.length;
    return [centerX + radiusPx * Math.cos(angle), centerY + radiusPx * Math.sin(angle)];
  };
  const elements = [];
  const slots = [];
  steps.forEach((step, index) => {
    // @purity non-pure
    const [x, y] = pointAt(index);
    elements.push(centeredText(`${prefix}-s${index + 1}`, x, y, step, strokeColor));
    slots.push({ x: x - frameTextWidthPx(step) / 2, y: y + frameTextHeightPx(step) / 2 + FRAME_PAD_PX / 2, isCentered: false });
    // Why: An arc of short segments from a quarter to three quarters of the way to the next step.
    const arc = [0.25, 0.375, 0.5, 0.625, 0.75].map((share) => pointAt(index + share));
    elements.push(arrowSkeleton(`${prefix}-a${index + 1}`, arc, strokeColor));
  });
  return { elements, slots };
}

// Summary: buildPyramid shall draw a pyramid cut into levels, top first.
// Why: Slots: right of each level.
// @purity pure
function buildPyramid(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const levels = parts.levels.map((label) => labelText(label, language));
  const widthPx = SHAPE_SIZES.pyramidWidthPx;
  const heightPx = SHAPE_SIZES.pyramidHeightPx;
  const levelHeightPx = heightPx / levels.length;
  const elements = [polylineSkeleton(`${prefix}-edge`, [[0, bodyTopPx + heightPx], [widthPx / 2, bodyTopPx], [widthPx, bodyTopPx + heightPx]], strokeColor)];
  const slots = [];
  levels.forEach((level, index) => {
    // @purity non-pure
    const y = bodyTopPx + (index + 1) * levelHeightPx;
    const halfWidthPx = (widthPx / 2) * ((index + 1) / levels.length);
    elements.push(lineSkeleton(`${prefix}-b${index + 1}`, widthPx / 2 - halfWidthPx, y, widthPx / 2 + halfWidthPx, y, strokeColor));
    // Why: The top level is a narrow triangle, so its label sits a quarter level lower, where the room is.
    elements.push(centeredText(`${prefix}-s${index + 1}`, widthPx / 2, y - levelHeightPx / 2 + (index === 0 ? levelHeightPx / 4 : 0), level, strokeColor));
    slots.push({ x: widthPx / 2 + halfWidthPx - widthPx / 2 / levels.length / 2 + 2 * FRAME_PAD_PX, y: y - levelHeightPx / 2 - FRAME_FONT_SIZE_PX / 2, isCentered: false });
  });
  return { elements, slots };
}

// Summary: buildVenn shall draw two or three overlapping circles, close enough that the overlaps have room to write in.
// Why: Slots: each set alone, then each pair (1-2, 1-3, 2-3), then all sets. Element ids: `-circleN`, `-sN` its label.
// @purity pure
function buildVenn(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const sets = parts.sets.map((label) => labelText(label, language));
  const radiusPx = SHAPE_SIZES.vennRadiusPx;
  const originY = bodyTopPx + FRAME_LINE_PX + FRAME_PAD_PX;
  const isThree = sets.length === 3;
  const distancePx = radiusPx * (isThree ? VENN3_GAP_SHARE : VENN2_GAP_SHARE);
  const centers = isThree
    ? [[radiusPx, originY + radiusPx], [radiusPx + distancePx, originY + radiusPx], [radiusPx + distancePx / 2, originY + radiusPx + (distancePx * Math.sqrt(3)) / 2]]
    : [[radiusPx, originY + radiusPx], [radiusPx + distancePx, originY + radiusPx]];
  const middleX = centers.reduce((sum, center) => sum + center[0], 0) / centers.length;
  const middleY = centers.reduce((sum, center) => sum + center[1], 0) / centers.length;
  const elements = [];
  sets.forEach((set, index) => {
    // @purity non-pure
    const [x, y] = centers[index];
    elements.push({
      id: `${prefix}-circle${index + 1}`, type: "ellipse", x: Math.round(x - radiusPx), y: Math.round(y - radiusPx), width: 2 * radiusPx, height: 2 * radiusPx,
      strokeColor, strokeWidth: INNER_LINE_WIDTH_PX, roughness: 0, backgroundColor: "transparent",
    });
    const isBelow = isThree && index === 2;
    const shiftPx = radiusPx * SHAPE_SIZES.vennLabelShiftShare;
    const labelX = isBelow ? x : x + (index === 0 ? -shiftPx : shiftPx);
    elements.push(centeredText(`${prefix}-s${index + 1}`, labelX, isBelow ? y + radiusPx + FRAME_PAD_PX + FRAME_LINE_PX / 2 : originY - FRAME_PAD_PX, set, strokeColor));
  });
  const slots = (isThree ? VENN3_SPOTS : VENN2_SPOTS).map(([shareX, shareY]) => ({ x: middleX + shareX * radiusPx, y: middleY + shareY * radiusPx, isCentered: true }));
  return { elements, slots };
}

// Summary: buildRadial shall draw branches from a center (mind map).
// Why: Slots: the ends of the branches without a label.
// @purity pure
function buildRadial(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const radiusPx = SHAPE_SIZES.radialRadiusPx;
  const centerX = radiusPx + SHAPE_SIZES.radialMarginXPx;
  const centerY = bodyTopPx + radiusPx + SHAPE_SIZES.radialMarginYPx;
  const elements = [centeredText(`${prefix}-center`, centerX, centerY, labelText(parts.center, language), strokeColor, FRAME_TITLE_SIZE_PX)];
  const slots = [];
  parts.branches.forEach((label, index) => {
    // @purity non-pure
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / parts.branches.length;
    const [unitX, unitY] = [Math.cos(angle), Math.sin(angle)];
    const startPoint = [centerX + SHAPE_SIZES.radialLineStartXPx * unitX, centerY + SHAPE_SIZES.radialLineStartYPx * unitY];
    const endRadiusPx = radiusPx - SHAPE_SIZES.radialLineEndGapPx;
    elements.push(polylineSkeleton(`${prefix}-l${index + 1}`, [startPoint, [centerX + endRadiusPx * unitX, centerY + endRadiusPx * unitY]], strokeColor));
    const text = labelText(label, language);
    if (text) {
      elements.push(centeredText(`${prefix}-b${index + 1}`, centerX + radiusPx * unitX, centerY + radiusPx * unitY, text, strokeColor));
      return;
    }
    // Why: A branch without a label leaves the line only, for the person to write at its end.
    const shiftPx = unitX < -SHAPE_SIZES.radialSideCosine ? SHAPE_SIZES.radialEmptySlotShiftPx : unitX > SHAPE_SIZES.radialSideCosine ? 0 : SHAPE_SIZES.radialEmptySlotShiftPx / 2;
    slots.push({ x: centerX + radiusPx * unitX - shiftPx, y: centerY + radiusPx * unitY - FRAME_FONT_SIZE_PX / 2, isCentered: false });
  });
  return { elements, slots };
}

// Summary: buildNetwork shall draw a center with up to four forces around it (top, right, bottom, left).
// Why: Slots: under each label around, then under the center.
// @purity pure
function buildNetwork(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const around = parts.around.slice(0, 4).map((label) => labelText(label, language));
  const gapPx = SHAPE_SIZES.networkGapPx;
  const verticalShare = SHAPE_SIZES.networkVerticalShare;
  const centerX = gapPx + SHAPE_SIZES.networkMarginXPx;
  const centerY = bodyTopPx + gapPx;
  const center = labelText(parts.center, language);
  const elements = [centeredText(`${prefix}-center`, centerX, centerY, center, strokeColor, FRAME_TITLE_SIZE_PX)];
  const slots = [];
  const directions = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  around.forEach((text, index) => {
    // @purity non-pure
    const [unitX, unitY] = directions[index];
    const labelX = centerX + gapPx * unitX;
    const labelY = centerY + gapPx * unitY * verticalShare;
    elements.push(centeredText(`${prefix}-n${index + 1}`, labelX, labelY, text, strokeColor));
    slots.push({ x: labelX - frameTextWidthPx(text) / 2, y: labelY + frameTextHeightPx(text) / 2 + FRAME_PAD_PX / 2, isCentered: false });
    const from = [centerX + (unitX ? gapPx - SHAPE_SIZES.networkArrowStartXPx : 0) * unitX, centerY + (unitY ? gapPx * verticalShare - SHAPE_SIZES.networkArrowStartYPx : 0) * unitY];
    const to = [centerX + (unitX ? SHAPE_SIZES.networkArrowEndXPx : 0) * unitX, centerY + (unitY ? SHAPE_SIZES.networkArrowEndYPx : 0) * unitY];
    elements.push(arrowSkeleton(`${prefix}-a${index + 1}`, [from, to], strokeColor));
  });
  slots.push({ x: centerX - frameTextWidthPx(center, FRAME_TITLE_SIZE_PX) / 2, y: centerY + frameTextHeightPx(center, FRAME_TITLE_SIZE_PX) / 2 + FRAME_PAD_PX / 2, isCentered: false });
  return { elements, slots };
}

// Summary: buildTimeline shall draw a time axis on top with marks, and lanes below divided by lines.
// Why: Slots: each lane and mark, lane by lane.
// @purity pure
function buildTimeline(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const marks = parts.marks.map((label) => labelText(label, language));
  const lanes = parts.lanes.map((label) => labelText(label, language));
  const markWidthPx = SHAPE_SIZES.markWidthPx;
  const laneHeightPx = SHAPE_SIZES.laneHeightPx;
  const laneLabelWidthPx = Math.max(SHAPE_SIZES.laneMinLabelWidthPx, ...lanes.map((lane) => frameTextWidthPx(lane) + 2 * FRAME_PAD_PX));
  const axisY = bodyTopPx + FRAME_LINE_PX + FRAME_PAD_PX;
  const endX = laneLabelWidthPx + marks.length * markWidthPx;
  const tickPx = SHAPE_SIZES.timelineTickPx;
  const elements = [arrowSkeleton(`${prefix}-axis`, [[laneLabelWidthPx, axisY], [endX + SHAPE_SIZES.timelineAxisOverhangPx, axisY]], strokeColor)];
  marks.forEach((mark, index) => {
    // @purity non-pure
    const x = laneLabelWidthPx + index * markWidthPx;
    elements.push(textSkeleton(`${prefix}-m${index + 1}`, x + tickPx, bodyTopPx, mark, strokeColor));
    elements.push(lineSkeleton(`${prefix}-t${index + 1}`, x, axisY - tickPx, x, axisY + lanes.length * laneHeightPx + FRAME_PAD_PX, strokeColor, THIN_LINE_WIDTH_PX));
  });
  const slots = [];
  lanes.forEach((lane, index) => {
    // @purity non-pure
    const y = axisY + FRAME_PAD_PX + index * laneHeightPx;
    elements.push(textSkeleton(`${prefix}-n${index + 1}`, 0, y + laneHeightPx / 2 - FRAME_LINE_PX / 2, lane, strokeColor));
    if (index > 0) elements.push(lineSkeleton(`${prefix}-g${index}`, 0, y, endX, y, strokeColor));
    marks.forEach((_, markIndex) => slots.push({ x: laneLabelWidthPx + markIndex * markWidthPx + FRAME_PAD_PX / 2, y: y + FRAME_PAD_PX, isCentered: false }));
  });
  return { elements, slots };
}

// Summary: runsOf shall return the runs `{lineAt, from, to}` of unit segments, one run per stretch of touching segments.
// Why: `segments` maps the place of a line (in grid units) to the unit steps along it.
// @purity pure
function runsOf(segments) {
  const runs = [];
  [...segments.keys()].sort((a, b) => a - b).forEach((lineAt) => {
    // @purity non-pure
    const steps = [...segments.get(lineAt)].sort((a, b) => a - b);
    let from = steps[0];
    steps.forEach((step, index) => {
      // @purity non-pure
      if (index + 1 < steps.length && steps[index + 1] === step + 1) return;
      runs.push({ lineAt, from, to: step + 1 });
      from = steps[index + 1];
    });
  });
  return runs;
}

// Summary: buildCanvas shall draw fixed areas of different sizes as shared lines without an outer frame.
// Why: Each shared edge is drawn once. `x`, `y`, `widthGridUnits`, `heightGridUnits` of an area count in grid units. Slots: under the label of
// each area. Element ids: `-eN` an edge, `-areaN` the label of area N.
// @purity pure
function buildCanvas(parts, layout, context) {
  const { prefix, language, strokeColor, bodyTopPx } = context;
  const { areas } = parts;
  const unitPx = SHAPE_SIZES.canvasGridUnitPx;
  const maxX = Math.max(...areas.map((area) => area.x + area.widthGridUnits));
  const maxY = Math.max(...areas.map((area) => area.y + area.heightGridUnits));
  const horizontal = new Map();
  const vertical = new Map();
  const addStep = (segments, lineAt, step) => {
    // @purity non-pure
    if (!segments.has(lineAt)) segments.set(lineAt, new Set());
    segments.get(lineAt).add(step);
  };
  for (const area of areas) {
    for (let x = area.x; x < area.x + area.widthGridUnits; x += 1) for (const y of [area.y, area.y + area.heightGridUnits]) if (y > 0 && y < maxY) addStep(horizontal, y, x);
    for (let y = area.y; y < area.y + area.heightGridUnits; y += 1) for (const x of [area.x, area.x + area.widthGridUnits]) if (x > 0 && x < maxX) addStep(vertical, x, y);
  }
  const edges = [
    ...runsOf(horizontal).map((run) => [run.from * unitPx, bodyTopPx + run.lineAt * unitPx, run.to * unitPx, bodyTopPx + run.lineAt * unitPx]),
    ...runsOf(vertical).map((run) => [run.lineAt * unitPx, bodyTopPx + run.from * unitPx, run.lineAt * unitPx, bodyTopPx + run.to * unitPx]),
  ];
  const elements = edges.map(([x1, y1, x2, y2], index) => lineSkeleton(`${prefix}-e${index + 1}`, x1, y1, x2, y2, strokeColor));
  const slots = [];
  areas.forEach((area, index) => {
    // @purity non-pure
    const text = labelText(area.label, language);
    elements.push(textSkeleton(`${prefix}-area${index + 1}`, area.x * unitPx + FRAME_PAD_PX / 2, bodyTopPx + area.y * unitPx + FRAME_PAD_PX / 2, text, strokeColor));
    slots.push({ x: area.x * unitPx + FRAME_PAD_PX / 2, y: bodyTopPx + area.y * unitPx + FRAME_PAD_PX + frameTextHeightPx(text), isCentered: false });
  });
  return { elements, slots };
}

// Summary: buildGraph shall draw two axes and a curve through points given from 0 to 1.
// Why: Slots: above each label along the x axis, under the curve.
// @purity pure
function buildGraph(parts, layout, context) {
  const { prefix, language, strokeColor } = context;
  const widthPx = SHAPE_SIZES.graphWidthPx;
  const heightPx = SHAPE_SIZES.graphHeightPx;
  const topPx = context.bodyTopPx + FRAME_LINE_PX;
  const originX = SHAPE_SIZES.graphOriginXPx;
  const originY = topPx + heightPx;
  const elements = [
    arrowSkeleton(`${prefix}-y`, [[originX, originY], [originX, topPx - FRAME_LINE_PX]], strokeColor),
    arrowSkeleton(`${prefix}-x`, [[originX, originY], [originX + widthPx + SHAPE_SIZES.graphAxisOverhangPx, originY]], strokeColor),
  ];
  const yLabel = labelText(parts.yLabel, language);
  const xLabel = labelText(parts.xLabel, language);
  if (yLabel) elements.push(textSkeleton(`${prefix}-yl`, originX + SHAPE_SIZES.graphLabelGapPx, topPx - FRAME_LINE_PX * 2, yLabel, strokeColor));
  if (xLabel) elements.push(textSkeleton(`${prefix}-xl`, originX + widthPx + SHAPE_SIZES.graphLabelGapPx * 3, originY - FRAME_LINE_PX / 2, xLabel, strokeColor));
  const curve = parts.points.map(([x, y]) => [originX + x * widthPx, originY - y * heightPx]);
  elements.push(polylineSkeleton(`${prefix}-curve`, curve, strokeColor, { strokeWidth: CURVE_LINE_WIDTH_PX }));
  const labels = parts.labels || [];
  const slots = [];
  labels.forEach((item, index) => {
    // @purity non-pure
    elements.push(centeredText(`${prefix}-lb${index + 1}`, originX + item.x * widthPx, originY + FRAME_LINE_PX, labelText(item.label, language), strokeColor));
    slots.push({ x: originX + item.x * widthPx - SHAPE_SIZES.graphSlotShiftXPx, y: originY - 2 * FRAME_LINE_PX, isCentered: false });
    if (index > 0) {
      const x = originX + ((labels[index - 1].x + item.x) / 2) * widthPx;
      elements.push(lineSkeleton(`${prefix}-sep${index}`, x, topPx, x, originY, strokeColor, THIN_LINE_WIDTH_PX));
    }
  });
  return { elements, slots };
}

// Spec: FR-348
// Why: The builder table of the frame builder: one builder per shape value of frameworks.schema.json.
const BUILDERS = Object.freeze({
  cross: buildCross,
  table: buildTableShape,
  boxGrid: buildBoxGrid,
  list: buildList,
  flow: buildFlow,
  funnel: buildFunnel,
  tree: buildTree,
  fishbone: buildFishbone,
  cycle: buildCycle,
  pyramid: buildPyramid,
  venn: buildVenn,
  radial: buildRadial,
  network: buildNetwork,
  timeline: buildTimeline,
  canvas: buildCanvas,
  graph: buildGraph,
});

// Why: The least count of items of each list of `frameParts` that a shape needs to draw a frame, so an empty
// list is refused with a reason instead of a frame of NaN or Infinity (the same floors as the schema where it has one).
const LEAST_ITEMS = Object.freeze({
  list: Object.freeze({ items: 1 }),
  flow: Object.freeze({ steps: 1 }),
  cycle: Object.freeze({ steps: 1 }),
  funnel: Object.freeze({ stages: 1 }),
  pyramid: Object.freeze({ levels: 1 }),
  venn: Object.freeze({ sets: 2 }),
  radial: Object.freeze({ branches: 1 }),
  network: Object.freeze({ around: 1 }),
  timeline: Object.freeze({ marks: 1, lanes: 1 }),
  fishbone: Object.freeze({ causes: 1 }),
  canvas: Object.freeze({ areas: 1 }),
  graph: Object.freeze({ points: 2 }),
  table: Object.freeze({ columnHeadings: 1 }),
});
const MOST_ITEMS = Object.freeze({ venn: Object.freeze({ sets: 3 }), network: Object.freeze({ around: 4 }), cross: Object.freeze({ quadrants: 4 }) });

// Summary: checkedFrameParts shall return the entry when its shape and the lists of its `frameParts` can be drawn, else throw `InvalidArguments`.
// Spec: FR-1167
// @purity pure
function checkedFrameParts(entry) {
  const shape = entry && entry.shape;
  if (!BUILDERS[shape]) throw frameError("InvalidArguments", `shape=${shape} is not one of ${Object.keys(BUILDERS).join(", ")}`);
  const parts = entry.frameParts;
  if (!parts || typeof parts !== "object") throw frameError("InvalidArguments", `the entry with shape=${shape} has no frameParts`);
  for (const [key, least] of Object.entries(LEAST_ITEMS[shape] || {})) {
    if (!Array.isArray(parts[key]) || parts[key].length < least) throw frameError("InvalidArguments", `frameParts.${key} of shape=${shape} needs at least ${least} items`);
  }
  for (const [key, most] of Object.entries(MOST_ITEMS[shape] || {})) {
    if (Array.isArray(parts[key]) && parts[key].length > most) throw frameError("InvalidArguments", `frameParts.${key} of shape=${shape} takes at most ${most} items`);
  }
  if (shape === "boxGrid" && !(Number.isInteger(parts.rowCount) && parts.rowCount > 0 && Number.isInteger(parts.columnCount) && parts.columnCount > 0)) {
    throw frameError("InvalidArguments", "frameParts of shape=boxGrid needs rowCount and columnCount of at least 1");
  }
  return entry;
}

// Summary: frameworkEntryOf shall return the entry `id` of frameworks.json, or throw `UnknownFramework` or `FrameworkNeedsSkill`.
// Spec: FR-1164, FR-1165
// @purity pure
function frameworkEntryOf(data, id) {
  const entry = (data && Array.isArray(data.frameworks) ? data.frameworks : []).find((item) => item.id === id);
  if (!entry) throw frameError("UnknownFramework", `framework=${id} names no entry of frameworks.json`);
  if (entry.skill) throw frameError("FrameworkNeedsSkill", `framework=${id} has skill=${entry.skill}`, { skill: entry.skill });
  return entry;
}

// Summary: frameTitleOf shall return the title of a frame: the name of the framework in `language`, then the subject.
// Spec: FR-1161, FR-1163
// @purity pure
function frameTitleOf(entry, language, subject) {
  const name = labelText(entry.displayName, language);
  return subject ? `${name}  ${subject}` : name;
}

// Summary: frameSpecOf shall return the spec `{shape, prefix, title, guide, frameParts, frameLayout}` of one entry of frameworks.json in `language`.
// Spec: FR-342, FR-1161, FR-1163
// Why: `options` is `{subject?, language? (en or ja, default en), prefix}`. The labels of `frameParts` become their texts in `language`.
// @purity pure
function frameSpecOf(entry, options) {
  const language = options.language === undefined ? "en" : options.language;
  if (!LANGUAGES.includes(language)) throw frameError("InvalidArguments", `language=${language} is not one of ${LANGUAGES.join(", ")}`);
  const spec = {
    shape: entry.shape,
    prefix: options.prefix,
    title: frameTitleOf(entry, language, options.subject),
    guide: labelText(entry.guide, language),
    frameParts: textsOfLabels(entry.frameParts, language),
  };
  return entry.frameLayout ? { ...spec, frameLayout: entry.frameLayout } : spec;
}

// Summary: buildFrame shall return `{elements, slots, shape, prefix}`: the Skeletons of the frame of a spec, with its top left corner at 0,0.
// Spec: FR-336, FR-343, FR-348, FR-349, FR-350, FR-1166, FR-1174
// Why: `spec` is `{shape, prefix, title?, guide?, frameParts, frameLayout?, color? (default blue)}`. Slots count from the top
// left of the frame and carry `slotNumber` from 1, in the slot order of the shape.
// @purity pure
function buildFrame(spec) {
  if (!spec || typeof spec !== "object") throw frameError("InvalidArguments", "a spec must be an object");
  if (!BUILDERS[spec.shape]) throw frameError("InvalidArguments", `unknown shape: ${spec.shape} (use ${Object.keys(BUILDERS).join(", ")})`);
  if (!PREFIX_PATTERN.test(typeof spec.prefix === "string" ? spec.prefix : "")) throw frameError("InvalidArguments", "prefix must be 1 to 12 letters, digits, or _");
  const colorName = spec.color === undefined ? "blue" : spec.color;
  if (!COLORS[colorName]) throw frameError("InvalidArguments", `color=${colorName} is not one of ${Object.keys(COLORS).join(", ")}`);
  checkedFrameParts(spec);
  const strokeColor = COLORS[colorName].stroke;
  const header = frameHeader(spec.prefix, spec.title, spec.guide, strokeColor);
  const body = BUILDERS[spec.shape](spec.frameParts, spec.frameLayout || {}, {
    prefix: spec.prefix, language: "en", strokeColor, colorName, bodyTopPx: header.bodyTopPx,
  });
  const slots = body.slots.map((slot, index) => ({ slotNumber: index + 1, x: Math.round(slot.x), y: Math.round(slot.y), isCentered: slot.isCentered }));
  return { elements: [...header.elements, ...body.elements], slots, shape: spec.shape, prefix: spec.prefix };
}

// Summary: buildFrameworkFrame shall return `{elements, slots, shape, prefix}`: the Skeletons of the frame of one entry of frameworks.json,
// then the gray examples of `options.examples`.
// Spec: FR-336, FR-348, FR-1161, FR-1163, FR-1166, FR-1200, IMPS-711
// Why: `options` is `{subject?, language? (en or ja, default en), prefix, examples? ([{slotNumber, text}])}`; the frame is the
// frame of the spec of the entry, and `slotNumber` counts in the slot order of FR-345.
// @purity pure
function buildFrameworkFrame(entry, options) {
  const frame = buildFrame(frameSpecOf(entry, options));
  const examples = Array.isArray(options.examples) ? options.examples : [];
  return { ...frame, elements: [...frame.elements, ...exampleSkeletons(frame.slots, examples, frame.prefix)] };
}

// Summary: freeFramePrefix shall return the default prefix of a frame: `frameN` with the smallest N from 1 that no id of `ids` uses.
// Spec: FR-1201
// @purity pure
function freeFramePrefix(ids) {
  const list = [...ids];
  for (let number = 1; ; number += 1) {
    const prefix = `frame${number}`;
    if (!list.some((id) => id === prefix || String(id).startsWith(`${prefix}-`))) return prefix;
  }
}

// Summary: exampleSkeletons shall return one gray example text `PREFIX-exN` per example `{slotNumber, text}` at its slot.
// Spec: FR-336, FR-1200, FR-1205
// @purity pure
function exampleSkeletons(slots, examples, prefix) {
  return examples.map((example) => {
    // @purity pure
    const slot = slots.find((item) => item.slotNumber === example.slotNumber);
    if (!slot) throw frameError("InvalidArguments", `slotNumber=${example.slotNumber} is not a slot of the frame; slotCount=${slots.length}`);
    if (typeof example.text !== "string" || example.text.trim() === "") throw frameError("InvalidArguments", `the example of slotNumber=${example.slotNumber} has no text`);
    const x = slot.isCentered ? slot.x - frameTextWidthPx(example.text, FRAME_FONT_SIZE_PX) / 2 : slot.x;
    const y = slot.isCentered ? slot.y - frameTextHeightPx(example.text, FRAME_FONT_SIZE_PX) / 2 : slot.y;
    return textSkeleton(`${prefix}-ex${example.slotNumber}`, Math.round(x), Math.round(y), example.text, HELP_COLOR, FRAME_FONT_SIZE_PX);
  });
}

// Summary: nearestSlotOf shall return the slot nearest to a point given from the top left of the frame, with `distancePx`.
// @purity pure
function nearestSlotOf(slots, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw frameError("InvalidArguments", "x and y must be numbers");
  if (slots.length === 0) throw frameError("InvalidArguments", "the frame has no slots");
  return slots
    .map((slot) => ({ ...slot, distancePx: Math.round(Math.hypot(slot.x - x, slot.y - y)) }))
    .reduce((best, next) => (next.distancePx < best.distancePx ? next : best));
}

module.exports = {
  BUILDERS,
  COLORS,
  FRAME_STYLE,
  HELP_COLOR,
  LANGUAGES,
  TABLE_STYLE,
  buildFrame,
  buildFrameworkFrame,
  buildTableFrame,
  exampleSkeletons,
  frameSpecOf,
  frameTextWidthPx,
  frameworkEntryOf,
  freeFramePrefix,
  labelText,
  nearestSlotOf,
  textSizePx,
  wrapTableText,
};
