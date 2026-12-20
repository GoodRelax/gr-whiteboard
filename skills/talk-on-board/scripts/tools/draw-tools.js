"use strict";

// Summary: DrawTools (Adapter) holds the tools that draw, change, and delete Items, and take that back.
// Spec: IMPS-177, FR-542, NFR-016

const { freeTablePrefix } = require("../../../debug-board-server/scripts/lib/table-grid");
const { drawnLine, extras, quoted, safeWord } = require("../lib/brief");
const { OPERATION_TIMEOUT_MS, ToolError, errorDetail } = require("../lib/control-client");
const { fileError, readUserFile } = require("../lib/file-rule");
const { FIELDS, FILE_RULE, NOT_EQUAL_RULE, inputOf } = require("../lib/json-schema");
const {
  markdownTables, pickBlock, pickMermaid, replaceNotEqual, stripStyles,
} = require("../lib/mermaid-pick");
const { COLORS, buildTable } = require("../lib/table");

const MARKDOWN_TYPES = Object.freeze([".md", ".markdown"]);
const COLOR_NAMES = Object.freeze(Object.keys(COLORS));
const MAX_ROWS = 40;
const MAX_COLS = 10;
const MAX_SKELETONS = 500;
const FIX_ARGUMENT = "fix that argument and call again";
const PICK_OTHER = "pick another block or heading from the list";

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

// Summary: textFromFile shall return the text that `file` with `block` or `heading` names: the whole file, or one fenced block.
// Spec: IMPS-186, FR-262, FR-548
// Why: `whole` is the type that counts as one whole source (.mmd, or .json); `pick` finds the block in a Markdown text.
// @purity semi-pure-mutable
function textFromFile(args, whole, pick) {
  const read = readUserFile(args.file, { types: [...MARKDOWN_TYPES, whole], encoding: "utf8" });
  const choices = givenCount(args.block, args.heading);
  if (read.ext === whole) {
    if (choices > 0) throw fileError("InvalidArguments", "file", args.file, `a ${whole} file takes no block or heading`);
    return read.data;
  }
  if (choices !== 1) throw fileError("InvalidArguments", "file", args.file, "with a .md file, give exactly one of block and heading");
  const picked = pick(read.data, { block: args.block, heading: args.heading });
  if (picked.error) {
    throw new ToolError("InvalidSource", `field=${args.block === undefined ? "heading" : "block"} ${picked.error} path=${quoted(args.file)}`, PICK_OTHER);
  }
  return picked.source;
}

// Spec: FR-264, IMPS-177, IMPS-185, IMPS-187
// @purity non-pure
async function drawMermaid(args, context) {
  if (givenCount(args.source, args.file) !== 1) throw new ToolError("InvalidArguments", "give exactly one of source and file");
  const raw = args.file === undefined ? args.source : textFromFile(args, ".mmd", pickMermaid);
  const clean = args.stripStyles === false ? { source: raw, stripped: 0, dropped: 0 } : stripStyles(raw);
  const done = replaceNotEqual(clean.source);
  if (done.text.trim() === "") throw new ToolError("InvalidSource", "the Mermaid source is empty");
  const body = { source: done.text };
  if (args.style !== undefined) body.style = args.style;
  if (args.at) body.at = args.at;
  const { json } = await context.calls.call(args, "POST", "/mermaid", body, OPERATION_TIMEOUT_MS);
  return { text: drawnLine("mermaid", json, { stripped: clean.stripped, dropped: clean.dropped, replaced: done.replaced }), count: json.count };
}

// Spec: IMPS-181, IMPS-182
// @purity semi-pure-mutable
function tableRows(args) {
  if (givenCount(args.rows, args.file) !== 1) throw new ToolError("InvalidSource", "give exactly one of rows and file", FIX_ARGUMENT);
  if (args.rows !== undefined) return args.rows;
  if (args.block === undefined) throw fileError("InvalidSource", "block", args.file, "with file, give block (the number of the table in the file)", FIX_ARGUMENT);
  const tables = markdownTables(readUserFile(args.file, { types: MARKDOWN_TYPES, encoding: "utf8" }).data);
  const table = tables[args.block - 1];
  if (!table) throw fileError("InvalidSource", "block", args.file, `the file has no table ${args.block}; tables=${tables.length}`, "pick another block");
  return table.rows.slice(0, MAX_ROWS).map((row) => row.slice(0, MAX_COLS));
}

// Spec: IMPS-177, IMPS-178, IMPS-179, IMPS-180
// @purity non-pure
async function drawTable(args, context) {
  const rows = tableRows(args);
  let replaced = 0;
  const clean = (text) => {
    // @purity non-pure
    const done = replaceNotEqual(text);
    replaced += done.replaced;
    return done.text;
  };
  const cells = rows.map((row) => row.map(clean));
  const title = args.title === undefined ? undefined : clean(args.title);
  const prefix = args.prefix
    || freeTablePrefix(((await context.calls.call(args, "GET", "/board")).json.items || []).map((item) => item.id));
  const built = buildTable(cells, { header: args.header, title, colWidths: args.colWidths, color: args.color, prefix });
  const body = { elements: built.skeletons, isTable: true };
  if (args.at) body.at = args.at;
  const { json } = await context.calls.call(args, "POST", "/draw", body, OPERATION_TIMEOUT_MS);
  return { text: drawnLine("table", { count: built.ids.length, ...json }, { prefix, hasIds: false, replaced }), count: json.count };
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
async function drawSkeletons(args, context) {
  const elements = skeletonsOf(args);
  const replaced = replaceInFields(elements);
  const body = { elements };
  if (args.at) body.at = args.at;
  try {
    const { json } = await context.calls.call(args, "POST", "/draw", body, OPERATION_TIMEOUT_MS);
    return { text: drawnLine("draw", json, { replaced }), count: json.count };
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
  if (args.bg === "none" || args.bg === "transparent") change.backgroundColor = "transparent";
  else if (args.bg) Object.assign(change, { backgroundColor: COLORS[args.bg].light, fillStyle: "solid" });
  for (const field of ["text", "dx", "dy"]) if (args[field] !== undefined) change[field] = args[field];
  return change;
}

// Summary: editBody shall return the body of an edit: { changes }, or { figure, change }.
// Spec: FR-261, FR-629
// @purity pure
function editBody(args) {
  if (givenCount(args.changes, args.set, args.figure) !== 1) throw new ToolError("InvalidArguments", "give exactly one of changes, set, and figure");
  const short = shortChange(args);
  const hasShort = Object.keys(short).length > 0;
  if (args.changes !== undefined) {
    if (hasShort) throw new ToolError("InvalidArguments", "with changes, put the fields into each change");
    return { changes: JSON.parse(JSON.stringify(args.changes)) };
  }
  if (!hasShort) throw new ToolError("InvalidArguments", "give color, bg, dx, dy, or text");
  if (args.set !== undefined) return { changes: args.set.split(",").map((id) => id.trim()).filter(Boolean).map((id) => ({ id, ...short })) };
  if (short.text !== undefined) throw new ToolError("InvalidArguments", `field=text ${quoted("a figure takes no text; use set or changes")}`);
  return { figure: args.figure, change: short };
}

// Spec: FR-943
// @purity pure
function skippedText(skipped) {
  const reasons = (Array.isArray(skipped) ? skipped : [skipped]).filter(Boolean).map((entry) => String(entry.reason || entry));
  if (reasons.length === 0) return "";
  return ` tableResizeSkipped=${[...new Set(reasons.join(",").split(","))].map(safeWord).join(",")}`;
}

// Spec: FR-261, FR-943, IMPS-177
// @purity non-pure
async function editItems(args, context) {
  const body = editBody(args);
  const replaced = body.changes ? replaceInFields(body.changes) : 0;
  const { json } = await context.calls.call(args, "POST", "/edit", body, OPERATION_TIMEOUT_MS);
  const count = (json.ids || []).length;
  return { text: `ok op=${json.opId} kind=edit ids=${count}${skippedText(json.tableResizeSkipped)}${extras({ replaced })}`, count };
}

// Spec: FR-261, FR-301, FR-498, FR-636
// Why: `ids` of the reply holds every deleted Element; `count` leaves out the labels that went with their shapes.
// @purity non-pure
async function deleteItems(args, context) {
  if (givenCount(args.ids, args.figure, args.all) !== 1) throw new ToolError("InvalidIds", "give exactly one of ids, figure, and all");
  const body = {};
  for (const field of ["ids", "figure", "all"]) if (args[field] !== undefined) body[field] = args[field];
  if (args.confirm) body.confirm = true;
  const { json } = await context.calls.call(args, "POST", "/delete", body);
  const asked = args.ids ? args.ids.length : json.count;
  const counts = { asked: asked === json.count ? 0 : asked, withLabels: Array.isArray(json.ids) ? json.ids.length - json.count : 0 };
  return { text: `ok op=${json.opId === null ? "none" : json.opId} kind=delete count=${json.count}${extras(counts)}`, count: json.count };
}

// Spec: FR-509
// @purity non-pure
async function undoOperation(args, context) {
  const { json } = await context.calls.call(args, "POST", "/undo", args.force ? { force: true } : {});
  return { text: `ok undo op=${json.opId} kind=${json.kind} restored=${json.restored}`, count: json.restored };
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
    description: `Draw Mermaid. For a diagram in a file, pass file and block or heading; never type it again. ${FILE_RULE} ${NOT_EQUAL_RULE}`,
    inputSchema: inputOf({
      source: { type: "string", minLength: 1, maxLength: 20000 }, file: FIELDS.text, block: FIELDS.count, heading: FIELDS.text,
      stripStyles: FIELDS.flag, style: { enum: ["clean"] }, at: FIELDS.at, board: FIELDS.board,
    }),
    run: drawMermaid,
  },
  {
    name: "draw_table",
    description: `Draw a table: rows of cell texts, or file and block. Cell ids are PREFIX-rRcC. ${FILE_RULE} ${NOT_EQUAL_RULE}`,
    inputSchema: inputOf({
      rows: { type: "array", minItems: 1, maxItems: MAX_ROWS, items: { type: "array", minItems: 1, maxItems: MAX_COLS, items: { type: "string", maxLength: 2000 } } },
      file: FIELDS.text,
      block: FIELDS.count,
      header: FIELDS.flag,
      title: { type: "string", minLength: 1, maxLength: 200 },
      colWidths: { type: "array", maxItems: MAX_COLS, items: { type: "number", minimum: 20, maximum: 2000 } },
      color: { enum: COLOR_NAMES },
      prefix: { type: "string", pattern: "^[A-Za-z0-9_]{1,12}$" },
      at: FIELDS.at,
      board: FIELDS.board,
    }),
    run: drawTable,
  },
  {
    // Spec: FR-308, FR-638, FR-639
    name: "draw_skeletons",
    description: "Draw shapes, only when Mermaid and a table do not fit. Coordinates count from the Origin: at, else below the lowest item;"
      + ` at (0,0) makes them board coordinates. ${NOT_EQUAL_RULE}`,
    inputSchema: inputOf({
      elements: objectList(MAX_SKELETONS, "{type: rectangle|ellipse|diamond|text|arrow|line, id, x, y, width, height, label: {text}, text, points, start/end: {id}}"),
      file: FIELDS.text,
      block: FIELDS.count,
      heading: FIELDS.text,
      at: FIELDS.at,
      board: FIELDS.board,
    }),
    run: drawSkeletons,
  },
  {
    // Spec: FR-633
    name: "edit_items",
    description: `Change items by changes, set="ID1,ID2", or figure=ID. Negative width: give x and width of the left edge. ${NOT_EQUAL_RULE}`,
    inputSchema: inputOf({
      changes: objectList(200, "{id, x, y, dx, dy, width, height, angle, text, points, strokeColor, backgroundColor, ...}"),
      set: FIELDS.text,
      figure: FIELDS.text,
      color: { enum: [...COLOR_NAMES, "transparent"] },
      bg: { enum: [...COLOR_NAMES, "none", "transparent"] },
      text: { type: "string", minLength: 1, maxLength: 2000 },
      dx: NUMBER,
      dy: NUMBER,
      board: FIELDS.board,
    }),
    run: editItems,
  },
  {
    name: "delete_items",
    description: "Delete ids, one figure, or all=true. More than 20 items: confirm=true, only after a yes in the Claude Code chat.",
    inputSchema: inputOf({ ids: { ...FIELDS.ids, minItems: 1, maxItems: 2000 }, figure: FIELDS.text, all: { enum: [true] }, confirm: FIELDS.flag, board: FIELDS.board }),
    run: deleteItems,
  },
  {
    name: "undo_operation",
    description: "Take back your last Operation. force=true only after a yes in the Claude Code chat.",
    inputSchema: inputOf({ force: FIELDS.flag, board: FIELDS.board }),
    run: undoOperation,
  },
]);

module.exports = { TOOLS, editBody };
