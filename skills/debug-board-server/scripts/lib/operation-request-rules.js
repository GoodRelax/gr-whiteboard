"use strict";

// Summary: OperationRequestRules (Entity) checks the request bodies of the Operations of Claude (draw, mermaid, edit, delete).

const { AppError } = require("./app-error");
const { MAX_SIZE_PX, figureIdOf, toItems } = require("./board-store");
const { pointOf } = require("./request-rules");
const { tableGrids, cellIdParts } = require("./table-grid");

const SHAPE_TYPES = Object.freeze(["rectangle", "ellipse", "diamond"]);
const LINEAR_TYPES = Object.freeze(["arrow", "line"]);
const SKELETON_TYPES = Object.freeze([...SHAPE_TYPES, "text", ...LINEAR_TYPES]);
// Spec: IMPS-88, NFR-29
// Why: Types and fields that `draw` never takes.
const FORBIDDEN_TYPES = Object.freeze(["image", "freedraw", "frame", "magicframe", "embeddable", "iframe"]);
const FORBIDDEN_FIELDS = Object.freeze([
  "link", "customData", "version", "versionNonce", "isDeleted", "boundElements", "containerId", "groupIds", "frameId",
]);
// Why: Board Item types that an arrow may bind to (`start`, `end` of 5.10.1).
const BIND_TARGET_TYPES = Object.freeze([...SHAPE_TYPES, "text", "image"]);

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_PATTERN = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|transparent)$/;
const MAX_COORD_PX = 100000;
const MAX_ANGLE = 6.3;
const MAX_SKELETONS = 500;
const MAX_CHANGES = 200;
// Spec: FR-1130 (5.10.3, R-306)
// Why: The IDs of the short form of `edit`.
const MAX_SHORT_FORM_IDS = 2000;
const SHORT_FORM_FIELDS = Object.freeze(["color", "backgroundColor", "text", "deltaXPx", "deltaYPx"]);
const MAX_DELETE_IDS = 2000;
const MAX_POINTS = 100;
const FONT_FAMILIES = Object.freeze([1, 2, 3, 5, 6, 7, 8]);
const FILL_STYLES = Object.freeze(["hachure", "cross-hatch", "solid", "zigzag"]);
const STROKE_STYLES = Object.freeze(["solid", "dashed", "dotted"]);
const TEXT_ALIGNS = Object.freeze(["left", "center", "right"]);
const VERTICAL_ALIGNS = Object.freeze(["top", "middle", "bottom"]);
// Spec: FR-263
const ARROWHEADS = Object.freeze([null, "arrow", "bar", "dot", "triangle", "triangle_outline", "diamond", "diamond_outline"]);
// Spec: FR-263
// Why: Excalidraw 0.18.1 knows the roundness types 2 (proportional, for lines and diamonds) and 3 (adaptive).
const ROUNDNESS_TYPES = Object.freeze([2, 3]);
// Spec: FR-629
// Why: The fields of the short form of `edit_items` that an edit of a whole figure takes (no text).
const FIGURE_CHANGE_FIELDS = Object.freeze(["strokeColor", "backgroundColor", "fillStyle", "deltaXPx", "deltaYPx"]);
const MOVE_FIELDS = Object.freeze(["x", "y", "deltaXPx", "deltaYPx"]);

// @purity pure
function isNumberIn(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

// @purity pure
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// @purity pure
function isGoodText(value, maxTextChars) {
  return typeof value === "string" && value.trim() !== "" && value.length <= maxTextChars;
}

// Spec: FR-263
// @purity pure
function isRoundness(value) {
  return value === null || (isPlainObject(value) && Object.keys(value).join() === "type" && ROUNDNESS_TYPES.includes(value.type));
}

// Spec: FR-265
// @purity pure
function isPointList(value) {
  return Array.isArray(value) && value.length >= 2 && value.length <= MAX_POINTS
    && value.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => isNumberIn(n, -MAX_COORD_PX, MAX_COORD_PX)));
}

// Spec: FR-263
// Why: One rule per field: which Skeleton types may have it, and whether its value is good.
// @purity pure
function fieldRules(maxTextChars) {
  const all = SKELETON_TYPES;
  const notText = [...SHAPE_TYPES, ...LINEAR_TYPES];
  const textOnly = ["text"];
  const labelRules = {
    text: (v) => isGoodText(v, maxTextChars),
    fontSize: (v) => isNumberIn(v, 8, 200),
    strokeColor: (v) => typeof v === "string" && COLOR_PATTERN.test(v),
    textAlign: (v) => TEXT_ALIGNS.includes(v),
    verticalAlign: (v) => VERTICAL_ALIGNS.includes(v),
  };
  return {
    type: { types: all, isAllowed: () => true },
    id: { types: all, isAllowed: (v) => typeof v === "string" && ID_PATTERN.test(v) },
    x: { types: all, isAllowed: (v) => isNumberIn(v, -MAX_COORD_PX, MAX_COORD_PX) },
    y: { types: all, isAllowed: (v) => isNumberIn(v, -MAX_COORD_PX, MAX_COORD_PX) },
    width: { types: notText, isAllowed: (v) => isNumberIn(v, 0, MAX_SIZE_PX) },
    height: { types: notText, isAllowed: (v) => isNumberIn(v, 0, MAX_SIZE_PX) },
    angle: { types: [...SHAPE_TYPES, "text"], isAllowed: (v) => isNumberIn(v, -MAX_ANGLE, MAX_ANGLE) },
    strokeColor: { types: all, isAllowed: labelRules.strokeColor },
    backgroundColor: { types: all, isAllowed: labelRules.strokeColor },
    fillStyle: { types: SHAPE_TYPES, isAllowed: (v) => FILL_STYLES.includes(v) },
    strokeWidth: { types: notText, isAllowed: (v) => isNumberIn(v, 0.5, 16) },
    strokeStyle: { types: notText, isAllowed: (v) => STROKE_STYLES.includes(v) },
    roughness: { types: notText, isAllowed: (v) => [0, 1, 2].includes(v) },
    roundness: { types: notText, isAllowed: isRoundness },
    opacity: { types: all, isAllowed: (v) => Number.isInteger(v) && v >= 0 && v <= 100 },
    text: { types: textOnly, isAllowed: labelRules.text },
    fontSize: { types: textOnly, isAllowed: labelRules.fontSize },
    fontFamily: { types: textOnly, isAllowed: (v) => FONT_FAMILIES.includes(v) },
    textAlign: { types: textOnly, isAllowed: labelRules.textAlign },
    verticalAlign: { types: textOnly, isAllowed: labelRules.verticalAlign },
    label: {
      types: [...SHAPE_TYPES, "arrow"],
      isAllowed: (v) => isPlainObject(v) && labelRules.text(v.text)
        && Object.keys(v).every((key) => labelRules[key] && labelRules[key](v[key])),
    },
    points: { types: LINEAR_TYPES, isAllowed: isPointList },
    start: { types: ["arrow"], isAllowed: (v) => isPlainObject(v) && Object.keys(v).join() === "id" && typeof v.id === "string" },
    end: { types: ["arrow"], isAllowed: (v) => isPlainObject(v) && Object.keys(v).join() === "id" && typeof v.id === "string" },
    startArrowhead: { types: LINEAR_TYPES, isAllowed: (v) => ARROWHEADS.includes(v) },
    endArrowhead: { types: LINEAR_TYPES, isAllowed: (v) => ARROWHEADS.includes(v) },
    elbowed: { types: ["arrow"], isAllowed: (v) => typeof v === "boolean" },
  };
}

// @purity pure
function invalid(code, index, field, message, extra = {}) {
  return new AppError(code, 400, message, { index, field, ...extra });
}

// Spec: IMPS-88, IMPS-89, NFR-29
// Why: Checks a `draw` body (5.10.1); `elements` is the Board (Map id -> Element). Returns
// `{skeletons, at, boardTargets, reused}` or throws AppError (InvalidElements 400, InvalidAt 400, DuplicateId
// 409). `boardTargets` are the ids of Board Items that an arrow binds to; `reused` is `{id: version}` of the
// deleted Elements whose ids the list takes again.
// @purity pure
function parsedDrawRequest(body, elements, maxTextChars) {
  const list = body && body.elements;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_SKELETONS) {
    throw invalid("InvalidElements", null, "elements", `elements must be a list of 1 to ${MAX_SKELETONS} Skeletons`);
  }
  const at = pointOf(body.at);
  const rules = fieldRules(maxTextChars);
  const listIds = new Map();
  list.forEach((skeleton, index) => {
    // @purity pure
    if (!isPlainObject(skeleton)) throw invalid("InvalidElements", index, null, "a Skeleton must be a JSON object");
    if (!SKELETON_TYPES.includes(skeleton.type)) {
      const why = FORBIDDEN_TYPES.includes(skeleton.type) ? "is not allowed" : "is unknown";
      throw invalid("InvalidElements", index, "type", `type ${JSON.stringify(skeleton.type)} ${why}`);
    }
    for (const field of Object.keys(skeleton)) {
      const rule = rules[field];
      if (FORBIDDEN_FIELDS.includes(field) || !rule) throw invalid("InvalidElements", index, field, `field ${field} is not allowed`);
      if (!rule.types.includes(skeleton.type)) throw invalid("InvalidElements", index, field, `field ${field} is not for type ${skeleton.type}`);
      if (!rule.isAllowed(skeleton[field])) throw invalid("InvalidElements", index, field, `field ${field} has a bad value`);
    }
    for (const field of ["x", "y"]) {
      if (skeleton[field] === undefined) throw invalid("InvalidElements", index, field, `field ${field} is required`);
    }
    if (skeleton.type === "text" && skeleton.text === undefined) throw invalid("InvalidElements", index, "text", "field text is required");
    if (skeleton.id !== undefined) {
      if (listIds.has(skeleton.id)) throw invalid("InvalidElements", index, "id", `id ${skeleton.id} is twice in the list`);
      listIds.set(skeleton.id, skeleton.type);
    }
  });
  // Spec: IMPS-88, FR-929, FR-930
  // Why: A deleted Element (a tombstone) does not hold its id: Claude may draw it again (R-184).
  const taken = [...listIds.keys()].filter((id) => elements.has(id) && !elements.get(id).isDeleted);
  if (taken.length > 0) throw new AppError("DuplicateId", 409, `ids already on the Board: ${taken.join(", ")}`, { ids: taken });
  const boardTargets = new Set();
  list.forEach((skeleton, index) => {
    // @purity pure
    for (const end of ["start", "end"]) {
      if (!skeleton[end]) continue;
      const id = skeleton[end].id;
      if (listIds.has(id)) {
        if (![...SHAPE_TYPES, "text"].includes(listIds.get(id))) throw invalid("InvalidElements", index, end, `${id} is not a shape`);
        continue;
      }
      const target = elements.get(id);
      if (!target || target.isDeleted || !BIND_TARGET_TYPES.includes(target.type)) {
        throw invalid("InvalidElements", index, end, `${id} is not a shape in the list or on the Board`);
      }
      boardTargets.add(id);
    }
  });
  const reused = {};
  for (const id of listIds.keys()) if (elements.has(id)) reused[id] = elements.get(id).version;
  return { skeletons: list, at, boardTargets: [...boardTargets], reused };
}

// Spec: IMPS-104, IMPS-105
// Why: Mermaid diagram types that the Server lets through: the first word of the source (R-022).
const MERMAID_TYPES = Object.freeze([
  "graph", "flowchart", "sequenceDiagram", "classDiagram", "stateDiagram", "stateDiagram-v2", "erDiagram", "pie",
]);
// Why: Statements that set styles, links, or classes; Mermaid 11.13.0 has open advisories there (FR-093a).
const MERMAID_REFUSED_WORDS = Object.freeze(["classDef", "class", "cssClass", "style", "linkStyle", "click"]);
const MERMAID_DIRECTIVE = "%%{";
// Why: The short form that puts a classDef class on a node, for example `A:::foo`.
const MERMAID_CLASS_SHORTHAND = ":::";
// Spec: IMPS-236
// Why: The kind that the Server stamps on a figure, by the first word of the source; other words get none.
const MERMAID_KINDS = Object.freeze({
  graph: "flowchart",
  flowchart: "flowchart",
  sequenceDiagram: "sequence",
  classDiagram: "class",
  "classDiagram-v2": "class",
  stateDiagram: "state",
  "stateDiagram-v2": "state",
  erDiagram: "er",
});

// Why: The statements of a Mermaid source: they end at a newline, ";", "{", or "}"; blank ones and `%%`
// comments do not count.
// @purity pure
function mermaidStatements(source) {
  return source.split(/[\n;{}]/).map((s) => s.trim()).filter((s) => s !== "" && !s.startsWith("%%"));
}

// Spec: IMPS-236
// Why: The source after a front matter block (`---` lines at the start), if it has one.
// @purity pure
function sourceAfterFrontMatter(source) {
  const lines = source.replace(/^\s+/, "").split("\n");
  if (lines[0].trim() !== "---") return source;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  return end < 0 ? source : lines.slice(end + 1).join("\n");
}

// Spec: IMPS-236
// Why: The kind of a Mermaid source (`flowchart`, `sequence`, `class`, `state`, `er`), from its first word
// after any front matter and directive; null for any other kind, such as `pie`.
// @purity pure
function mermaidKindOf(source) {
  const statements = mermaidStatements(sourceAfterFrontMatter(String(source)));
  const word = statements.length > 0 ? statements[0].split(/\s/)[0] : "";
  return Object.prototype.hasOwnProperty.call(MERMAID_KINDS, word) ? MERMAID_KINDS[word] : null;
}

// Spec: IMPS-104, IMPS-105
// Why: Refuses a Mermaid source with a type or a statement outside FR-093a. A statement ends at a newline,
// ";", "{", or "}", so a refused word right after a brace is a statement too.
// @purity pure
function assertMermaidSourceAllowed(source) {
  if (source.includes(MERMAID_DIRECTIVE)) {
    throw new AppError("InvalidSource", 400, "source must not contain a %%{ directive");
  }
  if (source.includes(MERMAID_CLASS_SHORTHAND)) {
    throw new AppError("InvalidSource", 400, "source must not use \":::\"; set colors with edit");
  }
  const statements = mermaidStatements(source);
  const type = statements.length > 0 ? statements[0].split(/\s/)[0] : "";
  if (!MERMAID_TYPES.includes(type)) {
    throw new AppError("InvalidSource", 400, `diagram type must be one of: ${MERMAID_TYPES.join(", ")}`);
  }
  for (const statement of statements.slice(1)) {
    const word = statement.split(/\s/)[0].toLowerCase();
    const refused = MERMAID_REFUSED_WORDS.find((w) => w.toLowerCase() === word);
    if (refused) {
      throw new AppError("InvalidSource", 400, `source must not use "${refused}"; set colors with edit`);
    }
  }
}

// Spec: FR-1141, IMPS-697, R-307
const MERMAID_FONTS = Object.freeze(["handDrawn", "normal", "code"]);

// Spec: IMPS-102, IMPS-103, IMPS-104, IMPS-105, FR-264, FR-931, IMPS-236, IMPS-607, FR-1141
// Why: Checks a `mermaid` body. Returns `{source, at, kind}`, and `drawStyle` and `font` when the call has them; `kind` is
// the stamp for the figure, or null.
// @purity pure
function parsedMermaidRequest(body) {
  const source = body && body.source;
  if (typeof source !== "string" || source.trim() === "" || source.length > 20000) {
    throw new AppError("InvalidSource", 400, "source must be 1 to 20000 characters and not blank");
  }
  assertMermaidSourceAllowed(source);
  if (body.drawStyle !== undefined && body.drawStyle !== "clean") throw new AppError("InvalidSource", 400, "drawStyle must be clean");
  if (body.font !== undefined && !MERMAID_FONTS.includes(body.font)) {
    throw new AppError("InvalidSource", 400, `font must be one of ${MERMAID_FONTS.join(", ")}`);
  }
  const checked = { source, at: pointOf(body.at), kind: mermaidKindOf(source) };
  if (body.drawStyle !== undefined) checked.drawStyle = body.drawStyle;
  if (body.font !== undefined) checked.font = body.font;
  return checked;
}

// Why: The not-deleted text bound to the container (its label), or null.
// @purity pure
function boundTextOf(elements, containerId) {
  for (const element of elements.values()) {
    if (!element.isDeleted && element.type === "text" && element.containerId === containerId) return element;
  }
  return null;
}

// Why: The live container of a bound text, or null for a free text or any other Element.
// @purity pure
function containerOf(elements, element) {
  if (!element || element.type !== "text" || !element.containerId) return null;
  const container = elements.get(element.containerId);
  return container && !container.isDeleted ? container : null;
}

// Spec: FR-261, FR-627
// Why: The ids of the live Elements of a figure, in the order of the Board.
// @purity pure
function itemsOfFigure(elements, figureId) {
  const ids = [];
  for (const element of elements.values()) {
    if (!element.isDeleted && figureIdOf(element) === figureId) ids.push(element.id);
  }
  return ids;
}

// Spec: IMPS-231
// Why: The figure ids that live Elements of `list` carry, each once, sorted.
// @purity pure
function figureIdsOf(list) {
  const ids = new Set();
  for (const element of list) {
    const figure = element && !element.isDeleted ? figureIdOf(element) : null;
    if (figure) ids.add(figure);
  }
  return [...ids].sort();
}

// Spec: IMPS-234
// @purity pure
function unknownFigure(figureId) {
  return new AppError("UnknownFigure", 409, `no item of figure ${figureId} is on the Board`, { figure: figureId });
}

// Why: Change fields that need a look at the Element, as types of 5.10.1.
const CHANGE_STYLE_TYPES = Object.freeze({
  fillStyle: SHAPE_TYPES,
  strokeWidth: "notText",
  strokeStyle: "notText",
  roughness: "notText",
  points: LINEAR_TYPES,
  elbowed: Object.freeze(["arrow"]),
});
const CHANGE_TEXT_FIELDS = Object.freeze(["text", "fontSize", "fontFamily", "textAlign"]);

// Spec: FR-261, FR-627, IMPS-234, FR-629, FR-944
// Why: Turns `{figure, change}` into one Change per Item of the figure. A move goes to every Item but the
// bound texts, which move with their containers; the line color goes to every Item; the fill goes to the
// Items that can have one. Throws InvalidChanges for a field outside the short form, UnknownFigure for a
// figure with no Item on the Board.
// @purity pure
function figureChanges(body, elements) {
  if (typeof body.figure !== "string" || body.figure === "") throw invalid("InvalidChanges", null, "figure", "figure must be a figure id");
  const change = body.change;
  if (!isPlainObject(change) || Object.keys(change).length === 0) {
    throw invalid("InvalidChanges", null, "change", "change must be an object with at least one field");
  }
  for (const field of Object.keys(change)) {
    if (!FIGURE_CHANGE_FIELDS.includes(field)) throw invalid("InvalidChanges", null, field, `field ${field} cannot be changed for a figure`);
  }
  const ids = itemsOfFigure(elements, body.figure);
  if (ids.length === 0) throw unknownFigure(body.figure);
  const changes = [];
  for (const id of ids) {
    const element = elements.get(id);
    const isLabel = containerOf(elements, element) !== null;
    const out = { id };
    for (const field of Object.keys(change)) {
      if ((field === "deltaXPx" || field === "deltaYPx") && isLabel) continue;
      if (field === "backgroundColor" && element.type === "text") continue;
      if (field === "fillStyle" && !SHAPE_TYPES.includes(element.type)) continue;
      out[field] = change[field];
    }
    if (Object.keys(out).length > 1) changes.push(out);
  }
  return changes;
}

// Spec: IMPS-226
// Why: True when a Person types in an Item of the table that holds the cell: an Item with the prefix of
// the table, or a text whose top left corner lies inside the table.
// @purity pure
function isTableBusy(grids, elements, cellId, busyIds) {
  const parts = cellIdParts(cellId);
  const grid = parts ? grids.find((each) => each.prefix === parts.prefix) : null;
  if (!grid) return false;
  for (const id of busyIds) {
    if (id.startsWith(`${grid.prefix}-`)) return true;
    const element = elements.get(id);
    if (!element || element.type !== "text") continue;
    const x = Number(element.x) || 0;
    const y = Number(element.y) || 0;
    if (x >= grid.box.x && x < grid.box.x + grid.box.width && y >= grid.box.y && y < grid.box.y + grid.box.height) return true;
  }
  return false;
}

// Summary: shortFormChanges shall return the Changes of the short form `{ids, color?, backgroundColor?, text?, deltaXPx?, deltaYPx?}`: one Change per ID.
// Spec: FR-1129, FR-1130
// Why: `color` is the stroke; a background other than transparent fills the shape, as a color name of `edit_items` does.
// @purity pure
function shortFormChanges(body) {
  const ids = body.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_SHORT_FORM_IDS || !ids.every((id) => typeof id === "string" && id !== "")) {
    throw invalid("InvalidChanges", null, "ids", `ids must be a list of 1 to ${MAX_SHORT_FORM_IDS} Item IDs`);
  }
  if (new Set(ids).size !== ids.length) throw invalid("InvalidChanges", null, "ids", "an ID is twice in ids");
  const change = {};
  for (const field of Object.keys(body)) {
    if (field === "ids") continue;
    if (!SHORT_FORM_FIELDS.includes(field)) throw invalid("InvalidChanges", null, field, `field ${field} is not in the short form`);
  }
  if (body.color !== undefined) change.strokeColor = body.color;
  if (body.backgroundColor !== undefined) {
    change.backgroundColor = body.backgroundColor;
    if (body.backgroundColor !== "transparent") change.fillStyle = "solid";
  }
  for (const field of ["text", "deltaXPx", "deltaYPx"]) if (body[field] !== undefined) change[field] = body[field];
  if (Object.keys(change).length === 0) throw invalid("InvalidChanges", null, "ids", "the short form needs a field besides ids");
  return ids.map((id) => ({ id, ...change }));
}

// Spec: IMPS-123, IMPS-124, IMPS-125, IMPS-126, FR-261, FR-265, IMPS-226, FR-629, FR-944, FR-1130
// Why: Checks an `edit` body: `{changes}` (5.10.2), the short form `{ids, ...}` (up to 2000 IDs), or `{figure, change}`, which has no limit of 200
// Changes. `busyIds` are the Items that a Person types in. A move given to the label of a shape names the
// shape to move instead (row 42 of the [feedback] list: the Page would ignore it). Returns the list of
// Changes or throws AppError (InvalidChanges 400, UnknownItem 409, UnknownFigure 409, ItemBusy 409).
// @purity pure
function parsedEditRequest(body, elements, busyIds, maxTextChars, maxChanges = MAX_CHANGES) {
  const hasFigure = Boolean(body) && body.figure !== undefined;
  const hasIds = Boolean(body) && body.ids !== undefined;
  if ([hasFigure, hasIds, Boolean(body) && body.changes !== undefined].filter(Boolean).length > 1) {
    throw invalid("InvalidChanges", null, hasFigure ? "figure" : "ids", "give one of changes, ids, and figure");
  }
  const isWholeList = hasFigure || hasIds;
  const list = hasFigure ? figureChanges(body, elements) : (hasIds ? shortFormChanges(body) : body && body.changes);
  if (!isWholeList && (!Array.isArray(list) || list.length < 1 || list.length > maxChanges)) {
    throw invalid("InvalidChanges", null, "changes", `changes must be a list of 1 to ${maxChanges} Changes`);
  }
  const rules = fieldRules(maxTextChars);
  const value = {
    x: (v) => isNumberIn(v, -MAX_COORD_PX, MAX_COORD_PX),
    y: (v) => isNumberIn(v, -MAX_COORD_PX, MAX_COORD_PX),
    deltaXPx: (v) => isNumberIn(v, -MAX_COORD_PX, MAX_COORD_PX),
    deltaYPx: (v) => isNumberIn(v, -MAX_COORD_PX, MAX_COORD_PX),
    width: (v) => isNumberIn(v, 1, MAX_SIZE_PX),
    height: (v) => isNumberIn(v, 1, MAX_SIZE_PX),
    angle: rules.angle.isAllowed,
    text: rules.text.isAllowed,
    strokeColor: rules.strokeColor.isAllowed,
    backgroundColor: rules.backgroundColor.isAllowed,
    fillStyle: rules.fillStyle.isAllowed,
    strokeWidth: rules.strokeWidth.isAllowed,
    strokeStyle: rules.strokeStyle.isAllowed,
    roughness: rules.roughness.isAllowed,
    opacity: rules.opacity.isAllowed,
    fontSize: rules.fontSize.isAllowed,
    fontFamily: rules.fontFamily.isAllowed,
    textAlign: rules.textAlign.isAllowed,
    points: rules.points.isAllowed,
    elbowed: rules.elbowed.isAllowed,
  };
  const seen = new Set();
  const changesById = new Map(list.map((change) => [isPlainObject(change) ? change.id : undefined, change]));
  // Spec: FR-1129, IMPS-699
  // Why: A label that the same edit moves by the same deltaXPx and deltaYPx as its container moves with the container anyway.
  // @purity pure
  const isMovedWithContainer = (change, container) => {
    const outer = changesById.get(container.id);
    return isPlainObject(outer) && !("x" in change) && !("y" in change) && !("x" in outer) && !("y" in outer)
      && (change.deltaXPx || 0) === (outer.deltaXPx || 0) && (change.deltaYPx || 0) === (outer.deltaYPx || 0);
  };
  const followingLabelIds = new Set();
  list.forEach((change, index) => {
    // @purity pure
    if (!isPlainObject(change)) throw invalid("InvalidChanges", index, null, "a Change must be a JSON object");
    if (typeof change.id !== "string" || change.id === "") throw invalid("InvalidChanges", index, "id", "field id is required");
    if (seen.has(change.id)) throw invalid("InvalidChanges", index, "id", `id ${change.id} is twice in the list`);
    seen.add(change.id);
    const fields = Object.keys(change).filter((field) => field !== "id");
    if (fields.length === 0) throw invalid("InvalidChanges", index, null, "a Change needs at least one field besides id");
    for (const field of fields) {
      if (!value[field]) throw invalid("InvalidChanges", index, field, `field ${field} cannot be changed`);
      if (!value[field](change[field])) throw invalid("InvalidChanges", index, field, `field ${field} has a bad value`);
    }
    // Spec: FR-1286
    if ("elbowed" in change && !("points" in change)) throw invalid("InvalidChanges", index, "elbowed", "give points with elbowed");
    const moves = ["deltaXPx", "deltaYPx"].find((field) => field in change);
    if (moves && ("x" in change || "y" in change)) throw invalid("InvalidChanges", index, moves, "use x/y or deltaXPx/deltaYPx, not both");
  });
  const unknown = list.map((change) => change.id).filter((id) => {
    // @purity pure
    const element = elements.get(id);
    return !element || element.isDeleted;
  });
  if (unknown.length > 0) throw new AppError("UnknownItem", 409, `not on the Board: ${unknown.join(", ")}`, { ids: unknown });
  list.forEach((change, index) => {
    // @purity pure
    const element = elements.get(change.id);
    const label = boundTextOf(elements, change.id);
    const container = containerOf(elements, element);
    const isText = element.type === "text";
    for (const field of Object.keys(change)) {
      if (MOVE_FIELDS.includes(field) && container) {
        if (isMovedWithContainer(change, container)) {
          followingLabelIds.add(change.id);
          continue;
        }
        throw invalid("InvalidChanges", index, field, `${change.id} is the label of ${container.id}; move ${container.id} instead`,
          { container: container.id });
      }
      if ((field === "width" || field === "height") && isText) {
        throw invalid("InvalidChanges", index, field, "the size of a text follows its words");
      }
      if (CHANGE_TEXT_FIELDS.includes(field) && !isText && !label) {
        throw invalid("InvalidChanges", index, field, `${change.id} has no text`);
      }
      const types = CHANGE_STYLE_TYPES[field];
      if (types === "notText" && isText) throw invalid("InvalidChanges", index, field, `field ${field} is not for text`);
      if (Array.isArray(types) && !types.includes(element.type)) {
        throw invalid("InvalidChanges", index, field, `field ${field} is not for type ${element.type}`);
      }
    }
  });
  const grids = busyIds.size > 0 ? tableGrids(toItems(elements)) : [];
  const busy = list.filter((change) => isBusy(elements, change.id, busyIds)
    || (CHANGE_TEXT_FIELDS.some((field) => field in change) && isTableBusy(grids, elements, change.id, busyIds)))
    .map((change) => change.id);
  if (busy.length > 0) throw new AppError("ItemBusy", 409, `a person is typing in: ${busy.join(", ")}`, { ids: busy });
  return list.map((change) => {
    // @purity pure
    if (!followingLabelIds.has(change.id)) return change;
    const { deltaXPx, deltaYPx, ...rest } = change;
    return rest;
  }).filter((change) => Object.keys(change).length > 1);
}

// Why: An Item is busy while a Person types in it or in its label.
// @purity pure
function isBusy(elements, id, busyIds) {
  if (busyIds.has(id)) return true;
  const label = boundTextOf(elements, id);
  return Boolean(label && busyIds.has(label.id));
}

// Spec: IMPS-135, FR-261
// Why: Checks a `delete-items` body: exactly one of `ids`, `figure`, and `deletesAllItems: true`. Returns
// `{ids, figure, deletesAllItems, isDeletionPermitted}` or throws InvalidIds.
// @purity pure
function parsedDeleteRequest(body) {
  const hasIds = Boolean(body) && body.ids !== undefined;
  const hasFigure = Boolean(body) && body.figure !== undefined;
  const deletesAllItems = Boolean(body && body.deletesAllItems === true);
  if ([hasIds, hasFigure, deletesAllItems].filter(Boolean).length !== 1) {
    throw new AppError("InvalidIds", 400, "give one of ids (1 to 2000), figure, and deletesAllItems: true");
  }
  if (hasIds) {
    const ids = body.ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_DELETE_IDS || !ids.every((id) => typeof id === "string" && id !== "")) {
      throw new AppError("InvalidIds", 400, `ids must be a list of 1 to ${MAX_DELETE_IDS} IDs`);
    }
  }
  if (hasFigure && (typeof body.figure !== "string" || body.figure === "")) {
    throw new AppError("InvalidIds", 400, "figure must be a figure id");
  }
  return {
    ids: hasIds ? [...new Set(body.ids)] : null,
    figure: hasFigure ? body.figure : null,
    deletesAllItems,
    isDeletionPermitted: Boolean(body && body.isDeletionPermitted === true),
  };
}

module.exports = {
  parsedDrawRequest,
  parsedMermaidRequest,
  mermaidKindOf,
  parsedEditRequest,
  parsedDeleteRequest,
  figureIdsOf,
  itemsOfFigure,
  isBusy,
  unknownFigure,
};
