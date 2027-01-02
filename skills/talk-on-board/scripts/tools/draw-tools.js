"use strict";

// Summary: DrawTools (Adapter) holds the tools that draw, change, and delete Items, and take that back.
// Spec: IMPS-177, FR-542, NFR-016

const { freeTablePrefix } = require("../../../debug-board-server/scripts/lib/table-grid");
const { BUDGET, boxText, drawnLine, extras, opIdText, quoted } = require("../lib/brief");
const { safeWord } = require("../lib/reply-word");
const { OPERATION_TIMEOUT_MS, errorDetail } = require("../lib/control-client");
const { ToolError } = require("../lib/tool-error");
const { fileError, readUserFile } = require("../lib/file-rule");
const { FIELDS, inputOf } = require("../lib/json-schema");
const {
  markdownTables, pickBlock, pickMermaid, replaceNotEqual, stripStyles,
} = require("../lib/mermaid-pick");
const { COLORS, buildTable } = require("../lib/table");

const MARKDOWN_TYPES = Object.freeze([".md", ".markdown"]);
const COLOR_NAMES = Object.freeze(Object.keys(COLORS));
const MAX_ROWS = 40;
const MAX_COLS = 10;
const MAX_SKELETONS = 500;
// Spec: FR-1130 (5.10.3, R-306)
const MAX_SHORT_FORM_IDS = 2000;
// Spec: FR-1131 (5.1 undoReplyMaxIdCount)
const UNDO_MAX_IDS = 10;
const FIX_ARGUMENT = "fix that argument and call again";
const PICK_OTHER = "pick another blockNumber or heading from the list";

// Spec: IMPS-177
// Why: Replaces the not-equal sign in the text fields of Skeletons and Changes and returns the count. The list is a copy.
// @purity non-pure
function replaceInFields(list) {
  let replaced = 0;
  for (const item of list) {
    for (const holder of [item, item && item.label]) {
      if (!holder || typeof holder.text !== "string") continue;
      const done = replaceNotEqual(holder.text);
      holder.text = done.text;
      replaced += done.replaced;
    }
  }
  return replaced;
}

// @purity pure
function givenCount(...values) {
  return values.filter((value) => value !== undefined).length;
}

// Summary: textFromFile shall return the text that `file` with `blockNumber` or `heading` names: the whole file, or one fenced block.
// Spec: IMPS-186, FR-262, FR-548
// Why: `whole` is the type that counts as one whole source (.mmd, or .json); `pick` finds the block in a Markdown text.
// @purity semi-pure-mutable
function textFromFile(args, whole, pick) {
  const read = readUserFile(args.file, { types: [...MARKDOWN_TYPES, whole], encoding: "utf8" });
  const choices = givenCount(args.blockNumber, args.heading);
  if (read.ext === whole) {
    if (choices > 0) throw fileError("InvalidArguments", "file", args.file, `a ${whole} file takes no blockNumber or heading`);
    return read.data;
  }
  if (choices !== 1) throw fileError("InvalidArguments", "file", args.file, "with a .md file, give exactly one of blockNumber and heading");
  const picked = pick(read.data, { block: args.blockNumber, heading: args.heading });
  if (picked.error) {
    throw new ToolError("InvalidSource", `field=${args.blockNumber === undefined ? "heading" : "blockNumber"} ${picked.error} path=${quoted(args.file)}`, PICK_OTHER);
  }
  return picked.source;
}

// @purity semi-pure-mutable
function readMermaidSource(args) {
  if (givenCount(args.source, args.file) !== 1) throw new ToolError("InvalidArguments", "give exactly one of source and file");
  return args.file === undefined ? args.source : textFromFile(args, ".mmd", pickMermaid);
}

// Spec: FR-264, FR-1141, FR-1142, IMPS-177, IMPS-185, IMPS-187, IMPS-605, IMPS-697
// Why: Without `font` the Leader Page picks the font of FR-1142, so the body carries `font` only when the Agent gave it.
// @purity non-pure
async function drawMermaid(args, context, source) {
  const clean = args.stripsStyles === false ? { source, stripped: 0, dropped: 0 } : stripStyles(source);
  const done = replaceNotEqual(clean.source);
  if (done.text.trim() === "") throw new ToolError("InvalidSource", "the Mermaid source is empty");
  const body = { source: done.text };
  if (args.drawStyle !== undefined) body.drawStyle = args.drawStyle;
  if (args.font !== undefined) body.font = args.font;
  if (args.at) body.at = args.at;
  const { json } = await context.calls.call(args, "POST", "/mermaid", body, OPERATION_TIMEOUT_MS);
  return { text: drawnLine("mermaid", json, { strippedStyleCount: clean.stripped, droppedCount: clean.dropped, convertedSignCount: done.replaced }), count: json.elementCount };
}

// Spec: IMPS-181, IMPS-182
// @purity pure
function validateTableArguments(args) {
  if (givenCount(args.rows, args.file) !== 1) throw new ToolError("InvalidSource", "give exactly one of rows and file", FIX_ARGUMENT);
  if (args.file !== undefined && args.blockNumber === undefined) {
    throw fileError("InvalidSource", "blockNumber", args.file, "with file, give blockNumber (the number of the table in the file)", FIX_ARGUMENT);
  }
}

// @purity semi-pure-mutable
function tableRows(args) {
  if (args.rows !== undefined) return args.rows;
  const tables = markdownTables(readUserFile(args.file, { types: MARKDOWN_TYPES, encoding: "utf8" }).data);
  const table = tables[args.blockNumber - 1];
  if (!table) throw fileError("InvalidSource", "blockNumber", args.file, `the file has no table ${args.blockNumber}; tables=${tables.length}`, "pick another blockNumber");
  return table.rows.slice(0, MAX_ROWS).map((row) => row.slice(0, MAX_COLS));
}

// Spec: IMPS-177, IMPS-178, IMPS-179, IMPS-180, FR-1133, FR-1139
// @purity non-pure
async function drawTable(args, context, rows) {
  let replaced = 0;
  const clean = (text) => {
    // @purity non-pure
    const done = replaceNotEqual(text);
    replaced += done.replaced;
    return done.text;
  };
  const cells = rows.map((row) => row.map(clean));
  const title = args.tableTitle === undefined ? undefined : clean(args.tableTitle);
  const prefix = args.idPrefix
    || freeTablePrefix(((await context.calls.call(args, "GET", "/board")).json.items || []).map((item) => item.id));
  const built = buildTable(cells, {
    header: args.usesHeaderRow, title, columnWidthsPx: args.columnWidthsPx, color: args.color, prefix,
    drawsOuterFrame: args.drawsOuterFrame, mergesFirstRowCells: args.mergesFirstRowCells,
  });
  const body = { elements: built.skeletons, isTable: true };
  if (args.at) body.at = args.at;
  const { json } = await context.calls.call(args, "POST", "/draw", body, OPERATION_TIMEOUT_MS);
  return { text: drawnLine("table", { elementCount: built.ids.length, ...json }, { idPrefix: prefix, hasIds: false, convertedSignCount: replaced }), count: json.elementCount };
}

// Spec: FR-262, FR-631, FR-632
// Why: The parser quotes the text that it cannot read, so its message stays out of the error.
// @purity semi-pure-mutable
function skeletonsOf(args) {
  if (givenCount(args.elements, args.file) !== 1) throw new ToolError("InvalidArguments", "give exactly one of elements and file");
  if (args.elements !== undefined) return JSON.parse(JSON.stringify(args.elements));
  const text = textFromFile(args, ".json", (markdown, choice) => pickBlock(markdown, "json", choice));
  let value = null;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw fileError("InvalidSource", "elements", args.file, "this is no JSON", "fix the file");
  }
  const list = Array.isArray(value) ? value : value && value.elements;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_SKELETONS || !list.every((item) => item && typeof item === "object")) {
    throw fileError("InvalidSource", "elements", args.file, `the JSON must be a list of 1 to ${MAX_SKELETONS} Skeletons`, "fix the file");
  }
  return list;
}

// Spec: FR-631, FR-632
// Why: A message of the Server can quote a value of the file; the index and the field are enough to find it.
// @purity pure
function withFilePath(error, filePath) {
  if (!(error instanceof ToolError) || error.code !== "InvalidElements" || !error.reply) return error;
  return new ToolError(error.code, `${errorDetail(error.reply, false)} path=${quoted(filePath)}`, "fix that field of that item in the file", error.reply);
}

// Spec: FR-262, IMPS-177
// @purity non-pure
async function drawSkeletons(args, context, elements) {
  const replaced = replaceInFields(elements);
  const body = { elements };
  if (args.at) body.at = args.at;
  try {
    const { json } = await context.calls.call(args, "POST", "/draw", body, OPERATION_TIMEOUT_MS);
    return { text: drawnLine("draw", json, { convertedSignCount: replaced }), count: json.elementCount };
  } catch (error) {
    throw args.file === undefined ? error : withFilePath(error, args.file);
  }
}

// Summary: shortChange shall return the fields of the short form of `edit_items` for one change.
// Spec: FR-311
// @purity pure
function shortChange(args) {
  const change = {};
  if (args.color) change.strokeColor = args.color === "transparent" ? "transparent" : COLORS[args.color].stroke;
  if (args.backgroundColor === "transparent") change.backgroundColor = "transparent";
  else if (args.backgroundColor) Object.assign(change, { backgroundColor: COLORS[args.backgroundColor].light, fillStyle: "solid" });
  for (const field of ["text", "deltaXPx", "deltaYPx"]) if (args[field] !== undefined) change[field] = args[field];
  return change;
}

// Summary: shortFormOf shall return the fields of the short form of the Control API `edit` for one change (5.3).
// Spec: FR-1130
// Why: The short form names the stroke `color`; `fillStyle` follows a background color on the Board Server.
// @purity pure
function shortFormOf(change) {
  const { strokeColor, fillStyle, ...rest } = change;
  return strokeColor === undefined ? rest : { color: strokeColor, ...rest };
}

// Summary: editBody shall return the body of an edit: { changes }, the short form { ids, fields }, or { figure, change }.
// Spec: FR-261, FR-629, FR-1130
// @purity pure
function editBody(args) {
  if (givenCount(args.changes, args.ids, args.figure) !== 1) throw new ToolError("InvalidArguments", "give exactly one of changes, ids, and figure");
  const short = shortChange(args);
  const hasShort = Object.keys(short).length > 0;
  if (args.changes !== undefined) {
    if (hasShort) throw new ToolError("InvalidArguments", "with changes, put the fields into each change");
    return { changes: JSON.parse(JSON.stringify(args.changes)) };
  }
  if (!hasShort) throw new ToolError("InvalidArguments", "give color, backgroundColor, deltaXPx, deltaYPx, or text");
  if (args.ids !== undefined) {
    const ids = args.ids.split(",").map((id) => id.trim()).filter(Boolean);
    if (ids.length > MAX_SHORT_FORM_IDS) throw new ToolError("InvalidArguments", `field=ids ${quoted(`give 1 to ${MAX_SHORT_FORM_IDS} ids`)}`);
    return { ids: [...new Set(ids)], ...shortFormOf(short) };
  }
  if (short.text !== undefined) throw new ToolError("InvalidArguments", `field=text ${quoted("a figure takes no text; use ids or changes")}`);
  return { figure: args.figure, change: short };
}

// Spec: FR-943
// @purity pure
function skippedText(skipped) {
  const reasons = (Array.isArray(skipped) ? skipped : [skipped]).filter(Boolean).map((entry) => String(entry.reason || entry));
  if (reasons.length === 0) return "";
  return ` tableResizeSkipReason=${[...new Set(reasons.join(",").split(","))].map(safeWord).join(",")}`;
}

// Spec: FR-261, FR-943, IMPS-177
// @purity non-pure
async function editItems(args, context, body) {
  const replaced = replaceInFields(body.changes || (body.ids ? [body] : []));
  const { json } = await context.calls.call(args, "POST", "/edit", body, OPERATION_TIMEOUT_MS);
  const count = (json.ids || []).length;
  return { text: `ok opId=${opIdText(json)} opKind=edit editedCount=${count}${skippedText(json.tableResizeSkipReason)}${extras({ convertedSignCount: replaced })}`, count };
}

// @purity pure
function validateDeleteArguments(args) {
  if (givenCount(args.ids, args.figure, args.deletesAllItems) !== 1) throw new ToolError("InvalidIds", "give exactly one of ids, figure, and deletesAllItems");
}

// Spec: FR-261, FR-301, FR-498, FR-636
// Why: `ids` of the reply holds every deleted Element; `deletedCount` leaves out the labels that went with their shapes.
// @purity non-pure
async function deleteItems(args, context) {
  const body = {};
  for (const field of ["ids", "figure", "deletesAllItems"]) if (args[field] !== undefined) body[field] = args[field];
  if (args.isDeletionPermitted) body.isDeletionPermitted = true;
  const { json } = await context.calls.call(args, "POST", "/delete-items", body);
  const { deletedCount } = json;
  // Why: `askedCount` stands only when it differs from `deletedCount` (FR-498); with no difference the reply leaves it out.
  const askedText = args.ids && args.ids.length !== deletedCount ? ` askedCount=${args.ids.length}` : "";
  const labelText = extras({ labelCount: Array.isArray(json.ids) ? json.ids.length - deletedCount : 0 });
  return { text: `ok opId=${opIdText(json)} opKind=delete deletedCount=${deletedCount}${askedText}${labelText}`, count: deletedCount };
}

// Summary: undoLine shall return the reply of `undo_operation`: at most 10 ids of the Items that came back, then unlistedItemCount,
// then labelCount.
// Spec: FR-509, FR-1131, FR-1132, NFR-015
// Why: `unlistedItemCount` counts the Items that the Board Server left out of `ids` and the ids that the reply budget leaves out (R-311).
// @purity pure
function undoLine(json) {
  const head = `ok undo opId=${json.opId} opKind=${json.opKind} restoredCount=${json.restoredCount}`;
  const ids = Array.isArray(json.ids) ? json.ids : [];
  const serverUnlisted = Number.isInteger(json.unlistedItemCount) && json.unlistedItemCount > 0 ? json.unlistedItemCount : 0;
  const labelText = extras({ labelCount: Number.isInteger(json.labelCount) ? json.labelCount : 0 });
  const unlistedRoom = ` unlistedItemCount=${ids.length + serverUnlisted}`.length;
  const room = BUDGET.answer - head.length - " ids=".length - unlistedRoom - labelText.length;
  const shown = [];
  for (const id of ids.slice(0, UNDO_MAX_IDS)) {
    if ([...shown, safeWord(id)].join(",").length > room) break;
    shown.push(safeWord(id));
  }
  const unlisted = ids.length - shown.length + serverUnlisted;
  const unlistedText = unlisted > 0 ? ` unlistedItemCount=${unlisted}` : "";
  return `${head}${shown.length > 0 ? ` ids=${shown.join(",")}` : ""}${unlistedText}${labelText}`;
}

// Spec: FR-509, FR-1131, FR-1132
// @purity non-pure
async function undoOperation(args, context) {
  const { json } = await context.calls.call(args, "POST", "/undo", args.overridesConflict ? { overridesConflict: true } : {});
  return { text: undoLine(json), count: json.restoredCount };
}

// Spec: FR-1127, FR-1128, IMPS-698
// @purity non-pure
async function arrangeFigures(args, context) {
  const body = { aspectRatio: args.aspectRatio };
  if (args.figures !== undefined) body.figures = args.figures;
  if (args.gapPx !== undefined) body.gapPx = args.gapPx;
  const { json } = await context.calls.call(args, "POST", "/arrange", body, OPERATION_TIMEOUT_MS);
  const count = (json.ids || []).length;
  return { text: `ok opId=${opIdText(json)} opKind=edit editedCount=${count} box=${boxText(json)}`, count };
}

const NUMBER = Object.freeze({ type: "number" });

// Why: The Server checks each object and names the wrong field, so the description lists only the common fields.
// @purity pure
function objectList(maxItems, description) {
  return { type: "array", minItems: 1, maxItems, items: { type: "object" }, description };
}

const TOOLS = Object.freeze([
  {
    name: "draw_mermaid",
    description: "Draw Mermaid. Use file with blockNumber or heading (first block below it). Retype only to add <br> to a long condition or to draw erDiagram as classDiagram.",
    inputSchema: inputOf({
      source: { type: "string", minLength: 1, maxLength: 20000 }, file: FIELDS.text, blockNumber: FIELDS.count, heading: FIELDS.text,
      stripsStyles: { type: "boolean", default: true }, drawStyle: { enum: ["clean"] }, font: { enum: ["handDrawn", "normal", "code"] }, at: FIELDS.at, board: FIELDS.board,
    }),
    prepare: readMermaidSource,
    run: drawMermaid,
  },
  {
    name: "draw_table",
    description: "Draw a data table: rows of cell texts, or file and blockNumber. Cell ids are idPrefix-rRcC. Frameworks: draw_framework.",
    inputSchema: inputOf({
      rows: { type: "array", minItems: 1, maxItems: MAX_ROWS, items: { type: "array", minItems: 1, maxItems: MAX_COLS, items: { type: "string", maxLength: 2000 } } },
      file: FIELDS.text,
      blockNumber: FIELDS.count,
      usesHeaderRow: FIELDS.flag,
      tableTitle: { type: "string", minLength: 1, maxLength: 200 },
      columnWidthsPx: { type: "array", maxItems: MAX_COLS, items: { type: "number", minimum: 20, maximum: 2000 } },
      color: { enum: COLOR_NAMES },
      idPrefix: { type: "string", pattern: "^[A-Za-z0-9_]{1,12}$" },
      at: FIELDS.at,
      board: FIELDS.board,
      drawsOuterFrame: FIELDS.flag,
      mergesFirstRowCells: FIELDS.flag,
    }),
    validateArguments: validateTableArguments,
    prepare: tableRows,
    run: drawTable,
  },
  {
    // Spec: FR-263, FR-308, FR-638, FR-639
    name: "draw_skeletons",
    description: "Draw shapes, only when Mermaid and a table do not fit. Coordinates count from the Drawing Start Point: at, else below the lowest item;"
      + " at (0,0) makes them board coordinates.",
    inputSchema: inputOf({
      elements: objectList(MAX_SKELETONS, "{type: rectangle|ellipse|diamond|text|arrow|line, id, x, y, width, height, label: {text}, text, points, start/end: {id}}"
        + " startArrowhead/endArrowhead: null|arrow|bar|dot|triangle|triangle_outline|diamond|diamond_outline."),
      file: FIELDS.text,
      blockNumber: FIELDS.count,
      heading: FIELDS.text,
      at: FIELDS.at,
      board: FIELDS.board,
    }),
    prepare: skeletonsOf,
    run: drawSkeletons,
  },
  {
    // Spec: FR-633
    name: "edit_items",
    description: "Change items by changes, ids=\"ID1,ID2\", or figure=ID. Negative width: give x and width of the left edge.",
    inputSchema: inputOf({
      changes: objectList(200, "{id, x, y, deltaXPx, deltaYPx, width, height, angle, text, points, strokeColor, backgroundColor, ...} Use points to reroute an arrow; elbowed:true opts into automatic routing."),
      ids: FIELDS.text,
      figure: FIELDS.text,
      color: { enum: [...COLOR_NAMES, "transparent"] },
      backgroundColor: { enum: [...COLOR_NAMES, "transparent"] },
      text: { type: "string", minLength: 1, maxLength: 2000 },
      deltaXPx: NUMBER,
      deltaYPx: NUMBER,
      board: FIELDS.board,
    }),
    prepare: editBody,
    run: editItems,
  },
  {
    // Spec: FR-714
    name: "delete_items",
    description: "Delete ids, a figure, or all items. Over 20: isDeletionPermitted=true, only after a permission in the Claude Code chat.",
    inputSchema: inputOf({ ids: { ...FIELDS.ids, minItems: 1, maxItems: 2000 }, figure: FIELDS.text, deletesAllItems: { enum: [true] }, isDeletionPermitted: FIELDS.flag, board: FIELDS.board }),
    validateArguments: validateDeleteArguments,
    run: deleteItems,
  },
  {
    // Spec: FR-714
    name: "undo_operation",
    description: "Take back your last Operation. overridesConflict=true only after a permission in the Claude Code chat.",
    inputSchema: inputOf({ overridesConflict: FIELDS.flag, board: FIELDS.board }),
    run: undoOperation,
  },
  {
    // Spec: FR-1127
    name: "arrange_figures",
    description: "Move all figures (or figures=[...]) as whole blocks into rows that fit aspectRatio W:H, e.g. \"16:9\"; gapPx default 80.",
    inputSchema: inputOf({
      aspectRatio: { type: "string", pattern: "^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$" },
      figures: { type: "array", minItems: 1, maxItems: 200, items: { type: "string", pattern: "^fig-[0-9]+$" } },
      gapPx: { type: "number", minimum: 0, maximum: 2000 },
      board: FIELDS.board,
    }, ["aspectRatio"]),
    run: arrangeFigures,
  },
]);

module.exports = { TOOLS, editBody, undoLine };
