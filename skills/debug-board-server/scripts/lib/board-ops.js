"use strict";

// Summary: BoardOps (Entity) holds the rules for the Operations of Claude: it checks the bodies of draw, mermaid, edit, and delete, plans deletes and undos, chooses the Origin, and filters Job results.

const { AppError } = require("./app-error");
const { CLAUDE_MARK, FIGURE_KEY, MERMAID_KEY, MAX_SIZE, isElement, boundsOf, bump, figureIdOf, toItems } = require("./board-store");
const { anchorPoint } = require("./answer-placement");
const { tableGrids, cellIdParts } = require("./table-grid");

const SHAPE_TYPES = Object.freeze(["rectangle", "ellipse", "diamond"]);
const LINEAR_TYPES = Object.freeze(["arrow", "line"]);
const SKELETON_TYPES = Object.freeze([...SHAPE_TYPES, "text", ...LINEAR_TYPES]);
// Spec: IMPS-88
// Why: Types and fields that `draw` never takes.
const FORBIDDEN_TYPES = Object.freeze(["image", "freedraw", "frame", "magicframe", "embeddable", "iframe"]);
const FORBIDDEN_FIELDS = Object.freeze([
  "link", "customData", "version", "versionNonce", "isDeleted", "boundElements", "containerId", "groupIds", "frameId",
]);
// Why: Element types that a Job result may never add, also for Mermaid.
const NEVER_IN_RESULT = Object.freeze(["frame", "magicframe", "embeddable", "iframe"]);
// Why: Board Item types that an arrow may bind to (`start`, `end` of 5.10.1).
const BIND_TARGET_TYPES = Object.freeze([...SHAPE_TYPES, "text", "image"]);

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const COLOR_PATTERN = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|transparent)$/;
const MAX_COORD = 100000;
const MAX_ANGLE = 6.3;
const MAX_SKELETONS = 500;
const MAX_CHANGES = 200;
const MAX_DELETE_IDS = 2000;
const MAX_POINTS = 100;
const MAX_RESULT_ELEMENTS = 5000;
// Spec: IMPS-142
// Why: A larger deletion needs `confirm: true`.
const CONFIRM_ABOVE = 20;
const EMPTY_BOARD_ORIGIN = Object.freeze({ x: 100, y: 100 });
const ORIGIN_GAP_PX = 40;
const FONT_FAMILIES = Object.freeze([1, 2, 3, 5, 6, 7, 8]);
const FILL_STYLES = Object.freeze(["hachure", "cross-hatch", "solid", "zigzag"]);
const STROKE_STYLES = Object.freeze(["solid", "dashed", "dotted"]);
const TEXT_ALIGNS = Object.freeze(["left", "center", "right"]);
const VERTICAL_ALIGNS = Object.freeze(["top", "middle", "bottom"]);
// Spec: FR-263
const ARROWHEADS = Object.freeze([null, "arrow", "bar", "dot", "triangle", "triangle_outline", "diamond_outline"]);
// Spec: FR-263
// Why: Excalidraw 0.18.1 knows the roundness types 2 (proportional, for lines and diamonds) and 3 (adaptive).
const ROUNDNESS_TYPES = Object.freeze([2, 3]);
// Spec: FR-629
// Why: The fields of the short form of `edit_items` that an edit of a whole figure takes (no text).
const FIGURE_CHANGE_FIELDS = Object.freeze(["strokeColor", "backgroundColor", "fillStyle", "dx", "dy"]);
const MOVE_FIELDS = Object.freeze(["x", "y", "dx", "dy"]);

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
    && value.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => isNumberIn(n, -MAX_COORD, MAX_COORD)));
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
    type: { types: all, ok: () => true },
    id: { types: all, ok: (v) => typeof v === "string" && ID_PATTERN.test(v) },
    x: { types: all, ok: (v) => isNumberIn(v, -MAX_COORD, MAX_COORD) },
    y: { types: all, ok: (v) => isNumberIn(v, -MAX_COORD, MAX_COORD) },
    width: { types: notText, ok: (v) => isNumberIn(v, 0, MAX_SIZE) },
    height: { types: notText, ok: (v) => isNumberIn(v, 0, MAX_SIZE) },
    angle: { types: [...SHAPE_TYPES, "text"], ok: (v) => isNumberIn(v, -MAX_ANGLE, MAX_ANGLE) },
    strokeColor: { types: all, ok: labelRules.strokeColor },
    backgroundColor: { types: all, ok: labelRules.strokeColor },
    fillStyle: { types: SHAPE_TYPES, ok: (v) => FILL_STYLES.includes(v) },
    strokeWidth: { types: notText, ok: (v) => isNumberIn(v, 0.5, 16) },
    strokeStyle: { types: notText, ok: (v) => STROKE_STYLES.includes(v) },
    roughness: { types: notText, ok: (v) => [0, 1, 2].includes(v) },
    roundness: { types: notText, ok: isRoundness },
    opacity: { types: all, ok: (v) => Number.isInteger(v) && v >= 0 && v <= 100 },
    text: { types: textOnly, ok: labelRules.text },
    fontSize: { types: textOnly, ok: labelRules.fontSize },
    fontFamily: { types: textOnly, ok: (v) => FONT_FAMILIES.includes(v) },
    textAlign: { types: textOnly, ok: labelRules.textAlign },
    verticalAlign: { types: textOnly, ok: labelRules.verticalAlign },
    label: {
      types: [...SHAPE_TYPES, "arrow"],
      ok: (v) => isPlainObject(v) && labelRules.text(v.text)
        && Object.keys(v).every((key) => labelRules[key] && labelRules[key](v[key])),
    },
    points: { types: LINEAR_TYPES, ok: isPointList },
    start: { types: ["arrow"], ok: (v) => isPlainObject(v) && Object.keys(v).join() === "id" && typeof v.id === "string" },
    end: { types: ["arrow"], ok: (v) => isPlainObject(v) && Object.keys(v).join() === "id" && typeof v.id === "string" },
    startArrowhead: { types: LINEAR_TYPES, ok: (v) => ARROWHEADS.includes(v) },
    endArrowhead: { types: LINEAR_TYPES, ok: (v) => ARROWHEADS.includes(v) },
    elbowed: { types: ["arrow"], ok: (v) => typeof v === "boolean" },
  };
}

// @purity pure
function invalid(code, index, field, message, extra = {}) {
  return new AppError(code, 400, message, { index, field, ...extra });
}

// Spec: IMPS-88, IMPS-89
// Why: Checks a `draw` body (5.10.1); `elements` is the Board (Map id -> Element). Returns
// `{skeletons, at, boardTargets, reused}` or throws AppError (InvalidElements 400, InvalidAt 400, DuplicateId
// 409). `boardTargets` are the ids of Board Items that an arrow binds to; `reused` is `{id: version}` of the
// deleted Elements whose ids the list takes again.
// @purity pure
function checkDraw(body, elements, maxTextChars) {
  const list = body && body.elements;
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_SKELETONS) {
    throw invalid("InvalidElements", null, "elements", `elements must be a list of 1 to ${MAX_SKELETONS} Skeletons`);
  }
  const at = checkAt(body.at);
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
      if (!rule.ok(skeleton[field])) throw invalid("InvalidElements", index, field, `field ${field} has a bad value`);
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

// @purity pure
function checkAt(at) {
  if (at === undefined || at === null) return null;
  if (!(isPlainObject(at) && Number.isFinite(at.x) && Number.isFinite(at.y))) {
    throw new AppError("InvalidAt", 400, "at must be {\"x\": number, \"y\": number}");
  }
  return { x: at.x, y: at.y };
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
function checkMermaidSource(source) {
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

// Spec: IMPS-102, IMPS-103, IMPS-104, IMPS-105, FR-931, IMPS-236
// Why: Checks a `mermaid` body. Returns `{source, at, kind}`; `kind` is the stamp for the figure, or null.
// @purity pure
function checkMermaid(body) {
  const source = body && body.source;
  if (typeof source !== "string" || source.trim() === "" || source.length > 20000) {
    throw new AppError("InvalidSource", 400, "source must be 1 to 20000 characters and not blank");
  }
  checkMermaidSource(source);
  return { source, at: checkAt(body.at), kind: mermaidKindOf(source) };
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
      if ((field === "dx" || field === "dy") && isLabel) continue;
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

// Spec: IMPS-123, IMPS-124, IMPS-125, IMPS-126, FR-261, FR-265, IMPS-226, FR-629, FR-944
// Why: Checks an `edit` body: `{changes}` (5.10.2), or `{figure, change}`, which has no limit of 200
// Changes. `busyIds` are the Items that a Person types in. A move given to the label of a shape names the
// shape to move instead (row 42 of the [feedback] list: the Page would ignore it). Returns the list of
// Changes or throws AppError (InvalidChanges 400, UnknownItem 409, UnknownFigure 409, ItemBusy 409).
// @purity pure
function checkEdit(body, elements, busyIds, maxTextChars) {
  const hasFigure = Boolean(body) && body.figure !== undefined;
  if (hasFigure && body.changes !== undefined) throw invalid("InvalidChanges", null, "figure", "give changes or figure, not both");
  const list = hasFigure ? figureChanges(body, elements) : body && body.changes;
  if (!hasFigure && (!Array.isArray(list) || list.length < 1 || list.length > MAX_CHANGES)) {
    throw invalid("InvalidChanges", null, "changes", `changes must be a list of 1 to ${MAX_CHANGES} Changes`);
  }
  const rules = fieldRules(maxTextChars);
  const value = {
    x: (v) => isNumberIn(v, -MAX_COORD, MAX_COORD),
    y: (v) => isNumberIn(v, -MAX_COORD, MAX_COORD),
    dx: (v) => isNumberIn(v, -MAX_COORD, MAX_COORD),
    dy: (v) => isNumberIn(v, -MAX_COORD, MAX_COORD),
    width: (v) => isNumberIn(v, 1, MAX_SIZE),
    height: (v) => isNumberIn(v, 1, MAX_SIZE),
    angle: rules.angle.ok,
    text: rules.text.ok,
    strokeColor: rules.strokeColor.ok,
    backgroundColor: rules.backgroundColor.ok,
    fillStyle: rules.fillStyle.ok,
    strokeWidth: rules.strokeWidth.ok,
    strokeStyle: rules.strokeStyle.ok,
    roughness: rules.roughness.ok,
    opacity: rules.opacity.ok,
    fontSize: rules.fontSize.ok,
    fontFamily: rules.fontFamily.ok,
    textAlign: rules.textAlign.ok,
    points: rules.points.ok,
  };
  const seen = new Set();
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
    const moves = ["dx", "dy"].find((field) => field in change);
    if (moves && ("x" in change || "y" in change)) throw invalid("InvalidChanges", index, moves, "use x/y or dx/dy, not both");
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
  return list;
}

// Why: An Item is busy while a Person types in it or in its label.
// @purity pure
function isBusy(elements, id, busyIds) {
  if (busyIds.has(id)) return true;
  const label = boundTextOf(elements, id);
  return Boolean(label && busyIds.has(label.id));
}

// Spec: IMPS-135, FR-261
// Why: Checks a `delete` body: exactly one of `ids`, `figure`, and `all: true`. Returns
// `{ids, figure, all, confirm}` or throws InvalidIds.
// @purity pure
function checkDeleteBody(body) {
  const hasIds = Boolean(body) && body.ids !== undefined;
  const hasFigure = Boolean(body) && body.figure !== undefined;
  const all = Boolean(body && body.all === true);
  if ([hasIds, hasFigure, all].filter(Boolean).length !== 1) {
    throw new AppError("InvalidIds", 400, "give one of ids (1 to 2000), figure, and all: true");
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
    all,
    confirm: Boolean(body && body.confirm === true),
  };
}

// @purity pure
function boundTo(binding) {
  return binding && typeof binding.elementId === "string" ? binding.elementId : null;
}

// Spec: IMPS-135, IMPS-136, IMPS-139, IMPS-140, IMPS-141, IMPS-142, FR-627, IMPS-234, FR-630
// Why: Plans a `delete`; `request` is from checkDeleteBody and `nonce()` gives a random versionNonce. A
// figure turns into its Items (labels go with their shapes). Returns `{changed, ids, count}`: `changed` =
// deleted Elements and Elements whose bindings lost a deleted id; `ids` = every deleted Element (labels
// too); `count` = the Items counted for FR-101 (labels not counted). Throws UnknownItem, UnknownFigure,
// ItemBusy, or ConfirmNeeded.
// @purity pure
function planDelete(elements, request, busyIds, nowMs, nonce) {
  const live = (id) => {
    // @purity pure
    const element = elements.get(id);
    return element && !element.isDeleted ? element : null;
  };
  // Why: A label is counted with its shape.
  const isLabel = (element) => element.type === "text" && element.containerId && live(element.containerId);
  let targets;
  if (request.all) {
    targets = [...elements.values()].filter((element) => !element.isDeleted && !isLabel(element)
      && !isBusy(elements, element.id, busyIds)).map((element) => element.id);
  } else {
    const asked = request.figure ? itemsOfFigure(elements, request.figure).filter((id) => !isLabel(live(id))) : request.ids;
    if (request.figure && asked.length === 0) throw unknownFigure(request.figure);
    const unknown = asked.filter((id) => !live(id));
    if (unknown.length > 0) throw new AppError("UnknownItem", 409, `not on the Board: ${unknown.join(", ")}`, { ids: unknown });
    const busy = asked.filter((id) => isBusy(elements, id, busyIds));
    if (busy.length > 0) throw new AppError("ItemBusy", 409, `a person is typing in: ${busy.join(", ")}`, { ids: busy });
    targets = asked;
  }
  const targetSet = new Set(targets);
  const count = targets.filter((id) => {
    // @purity pure
    const element = live(id);
    return !(isLabel(element) && targetSet.has(element.containerId));
  }).length;
  if (count > CONFIRM_ABOVE && !request.confirm) {
    throw new AppError("ConfirmNeeded", 409, `this deletes ${count} items; ask the user, then repeat with confirm`, { count });
  }
  const gone = new Set(targetSet);
  for (const element of elements.values()) {
    if (!element.isDeleted && element.type === "text" && targetSet.has(element.containerId) && !busyIds.has(element.id)) {
      gone.add(element.id);
    }
  }
  const changed = [];
  for (const id of gone) changed.push(bump(live(id), { isDeleted: true }, nowMs, nonce()));
  for (const element of elements.values()) {
    if (element.isDeleted || gone.has(element.id)) continue;
    const patch = {};
    if (Array.isArray(element.boundElements) && element.boundElements.some((bound) => bound && gone.has(bound.id))) {
      patch.boundElements = element.boundElements.filter((bound) => !(bound && gone.has(bound.id)));
    }
    if (gone.has(boundTo(element.startBinding))) patch.startBinding = null;
    if (gone.has(boundTo(element.endBinding))) patch.endBinding = null;
    if (Object.keys(patch).length > 0) changed.push(bump(element, patch, nowMs, nonce()));
  }
  return { changed, ids: [...gone], count };
}

// Spec: IMPS-143
// Why: The `changed` list of an Operation: each Element with its version after the Operation.
// @purity pure
function changedList(list) {
  return list.map((element) => ({ id: element.id, version: element.version }));
}

// Spec: IMPS-150
// Why: The ids of the Elements of the Operation that changed after it.
// @purity pure
function undoConflicts(changed, elements) {
  return changed.filter((entry) => {
    // @purity pure
    const now = elements.get(entry.id);
    return now && now.version !== entry.version;
  }).map((entry) => entry.id);
}

// Spec: IMPS-145
// Why: Each Element of the Operation gets its state from the Snapshot (an added Element becomes deleted),
// with version = current version + 1. An Element that comes back keeps its `updated` from the Snapshot, so
// old texts do not look like the newest Message to the Answer placement; an added Element gets `updated`
// now. `snapshot` is the Map id -> Element before the Operation. Returns `{restored, restoredCount}`.
// @purity pure
function planUndo(changed, snapshot, elements, nowMs, nonce) {
  const restored = [];
  for (const entry of changed) {
    const before = snapshot.get(entry.id);
    const now = elements.get(entry.id);
    if (!now && !before) continue;
    const version = (now ? now.version : before.version) + 1;
    const base = before ? { ...before } : { ...now, isDeleted: true, updated: nowMs };
    restored.push({ ...base, version, versionNonce: nonce() });
  }
  // Why: Count Items as planDelete does: a label counts with its shape, and alone when the shape did not change.
  const restoredIds = new Set(restored.map((element) => element.id));
  const restoredCount = restored.filter((element) => !(element.type === "text" && restoredIds.has(element.containerId))).length;
  return { restored, restoredCount };
}

// Spec: IMPS-90
// Why: The Origin of a draw or mermaid Job (5.10.4). `items` is toItems of the Board; `ownIds` are ids by Claude.
// @purity pure
function chooseOrigin(items, at, ownIds, indentPx) {
  if (at) return Object.freeze({ x: Math.round(at.x), y: Math.round(at.y) });
  if (items.length === 0) return EMPTY_BOARD_ORIGIN;
  const x = anchorPoint(items, ownIds, 0, indentPx).x;
  const bottom = Math.max(...items.map((item) => {
    // @purity pure
    const box = boundsOf(item);
    return box.y + box.height;
  }));
  return Object.freeze({ x: Math.round(x), y: Math.round(bottom + ORIGIN_GAP_PX) });
}

// Why: The box around Elements (arrows and lines by their points).
// @purity pure
function boxOf(list) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const element of list) {
    const x = Number(element.x) || 0;
    const y = Number(element.y) || 0;
    const points = Array.isArray(element.points) && element.points.length > 0
      ? element.points.map((p) => [x + (Number(p[0]) || 0), y + (Number(p[1]) || 0)])
      : [[x, y], [x + (Number(element.width) || 0), y + (Number(element.height) || 0)]];
    for (const [px, py] of points) {
      left = Math.min(left, px);
      top = Math.min(top, py);
      right = Math.max(right, px);
      bottom = Math.max(bottom, py);
    }
  }
  if (left === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
}

// Spec: IMPS-101, IMPS-230, IMPS-236
// Why: The mark of a Claude Item with the stamps of its Operation; a figure id or a Mermaid kind that the
// Page sent is replaced, so only the Server stamps a figure.
// @purity pure
function withMark(element, mark, figureId = null, mermaidKind = null) {
  const customData = { ...(element.customData || {}), grwbKind: mark };
  delete customData[FIGURE_KEY];
  delete customData[MERMAID_KEY];
  if (figureId) customData[FIGURE_KEY] = figureId;
  if (figureId && mermaidKind) customData[MERMAID_KEY] = mermaidKind;
  return { ...element, customData };
}

// Spec: IMPS-99, IMPS-100, IMPS-101, IMPS-230, IMPS-236, FR-095, NFR-28
// Why: Takes from a draw or mermaid result only the new Elements (marked "claudeItem", stamped with the
// figure id `figureId` and, for a Mermaid kind, `mermaidKind`, with no link) and the Board shapes that got a
// new arrow end (their mark stays). `boardTargets` are the Board ids that the arrows of the Job bind to, and
// `allowImage` is true for mermaid. An Element that takes the id of a deleted Element must have a higher
// version, or it would lose the merge to the tombstone on every Page (R-184). Returns `{added, targets}` or
// throws JobFailed for a bad result.
// @purity pure
function filterDrawResult(list, elements, boardTargets, allowImage, figureId = null, mermaidKind = null) {
  if (!Array.isArray(list) || list.length === 0) throw new AppError("JobFailed", 502, "the page made no elements");
  if (list.length > MAX_RESULT_ELEMENTS) throw new AppError("JobFailed", 502, `more than ${MAX_RESULT_ELEMENTS} elements`);
  const targetSet = new Set(boardTargets);
  const added = [];
  const targets = [];
  for (const element of list) {
    if (!isElement(element)) throw new AppError("JobFailed", 502, "the page sent a bad element");
    const current = elements.get(element.id);
    if (current && !current.isDeleted) {
      if (targetSet.has(element.id)) targets.push({ ...element, customData: current.customData });
      continue;
    }
    if (current && element.version <= current.version) {
      throw new AppError("JobFailed", 502, `the page drew ${element.id} with a version not above its deleted one`);
    }
    if (NEVER_IN_RESULT.includes(element.type) || (element.type === "image" && !allowImage)) {
      throw new AppError("JobFailed", 502, `the page made an element of type ${element.type}`);
    }
    added.push({ ...withMark(element, CLAUDE_MARK, figureId, mermaidKind), link: null });
  }
  if (added.length === 0) throw new AppError("JobFailed", 502, "the page made no new elements");
  return { added, targets };
}

// Spec: IMPS-132, IMPS-133, IMPS-134, FR-945
// Why: From an edit result, only the listed Elements, their labels, and the arrows bound to them; the mark
// of each Element stays as it was.
// @purity pure
function filterEditResult(list, elements, changeIds) {
  if (!Array.isArray(list)) throw new AppError("JobFailed", 502, "the page sent no elements");
  if (list.length > MAX_RESULT_ELEMENTS) throw new AppError("JobFailed", 502, `more than ${MAX_RESULT_ELEMENTS} elements`);
  const listed = new Set(changeIds);
  const allowed = new Set(listed);
  for (const element of elements.values()) {
    if (element.isDeleted) continue;
    if (element.type === "text" && listed.has(element.containerId)) allowed.add(element.id);
    if (listed.has(boundTo(element.startBinding)) || listed.has(boundTo(element.endBinding))) allowed.add(element.id);
  }
  for (const id of listed) {
    const element = elements.get(id);
    for (const bound of (element && Array.isArray(element.boundElements) ? element.boundElements : [])) {
      if (bound && (bound.type === "arrow" || bound.type === "text")) allowed.add(bound.id);
    }
  }
  const out = [];
  for (const element of list) {
    if (!isElement(element) || !allowed.has(element.id)) continue;
    const current = elements.get(element.id);
    if (!current || current.isDeleted) continue;
    out.push({ ...element, customData: current.customData, isDeleted: false });
  }
  return out;
}

module.exports = {
  CONFIRM_ABOVE,
  NEVER_IN_RESULT,
  checkDraw,
  checkMermaid,
  mermaidKindOf,
  checkEdit,
  checkDeleteBody,
  planDelete,
  planUndo,
  undoConflicts,
  changedList,
  chooseOrigin,
  boxOf,
  bump,
  figureIdsOf,
  itemsOfFigure,
  filterDrawResult,
  filterEditResult,
};
