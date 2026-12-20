"use strict";

// Summary: BoardStore (Entity) holds the Board, every Excalidraw element with the deleted ones, so all Pages agree on what was deleted.

const MAX_ID_CHARS = 64;
// Spec: FR-614
// Why: The largest width or height of an Item in px, also of a grown table.
const MAX_SIZE = 20000;
// Spec: FR-014
// Why: Answers carry this mark, so they are never reported as Messages.
const ANSWER_MARK = "answer";
// Spec: IMPS-101
// Why: Claude Items carry this mark: Elements that the Agent drew with draw or mermaid.
const CLAUDE_MARK = "claudeItem";
const LINEAR_TYPES = Object.freeze(["arrow", "line"]);
// Spec: IMPS-230, IMPS-236
// Why: The keys of `customData` that hold the figure id and the Mermaid kind of a figure.
const FIGURE_KEY = "grwbFigure";
const MERMAID_KEY = "grwbMermaid";
const STAMP_KEYS = Object.freeze([FIGURE_KEY, MERMAID_KEY]);

// Spec: IMPS-27
// @purity pure
function isElement(value) {
  return value !== null && typeof value === "object"
    && typeof value.id === "string" && value.id.length > 0 && value.id.length <= MAX_ID_CHARS
    && typeof value.type === "string"
    && Number.isInteger(value.version) && value.version >= 0
    && Number.isFinite(value.versionNonce);
}

// Why: Excalidraw's rule: the higher version wins; for the same version, the lower versionNonce wins.
// Spec: IMPS-20
// @purity pure
function isNewer(incoming, current) {
  if (!current) return true;
  if (incoming.version !== current.version) return incoming.version > current.version;
  return incoming.versionNonce < current.versionNonce;
}

// Why: Changes `elements` (a Map of id -> element) and returns the elements of `incoming` that changed it;
// the caller sends them to the other pages.
// Spec: IMPS-20, IMPS-27
// @purity non-pure
function mergeElements(elements, incoming) {
  const changed = [];
  for (const element of incoming) {
    if (!isElement(element)) continue;
    if (!isNewer(element, elements.get(element.id))) continue;
    elements.set(element.id, element);
    changed.push(element);
  }
  return changed;
}

// Why: A copy of `element` with `patch`, a new version, a new versionNonce, and `updated` now, so the
// change wins the merge on every Page.
// Spec: IMPS-135, IMPS-145
// @purity pure
function bump(element, patch, nowMs, nonce) {
  return { ...element, ...patch, version: element.version + 1, versionNonce: nonce, updated: nowMs };
}

// Spec: FR-014
// @purity pure
function isAnswer(element) {
  return Boolean(element.customData && element.customData.grwbKind === ANSWER_MARK);
}

// Spec: IMPS-101, IMPS-157
// Why: Answers and Claude Items are "by Claude".
// @purity pure
function isByClaude(element) {
  const mark = element.customData && element.customData.grwbKind;
  return mark === ANSWER_MARK || mark === CLAUDE_MARK;
}

// Spec: IMPS-231
// @purity pure
function figureIdOf(element) {
  const figure = element && element.customData ? element.customData[FIGURE_KEY] : undefined;
  return typeof figure === "string" && figure !== "" ? figure : null;
}

// Spec: IMPS-232, IMPS-233
// Why: A Page decides no figure id and no Mermaid kind. An Element id that the Server has never seen (a
// paste, a drop, a hand-made Item) loses both keys: a figure id of another Board, or one that a Page made
// up, would join the Item to a figure that it is not part of. An Element that the Board holds gets the
// values that the Board holds, or none. A Job result is stamped after this drop. An Element whose keys
// are right stays the same object.
// @purity pure
function figureStampsDropped(incoming, elements) {
  return incoming.map((element) => {
    // @purity pure
    if (!element) return element;
    const held = elements.get(element.id);
    const heldData = (held && held.customData) || {};
    const pageData = element.customData || {};
    if (STAMP_KEYS.every((key) => pageData[key] === heldData[key])) return element;
    const customData = { ...pageData };
    for (const key of STAMP_KEYS) {
      if (heldData[key] === undefined) delete customData[key];
      else customData[key] = heldData[key];
    }
    return { ...element, customData };
  });
}

// @purity pure
function boundId(binding) {
  return binding && typeof binding.elementId === "string" ? binding.elementId : null;
}

// Spec: IMPS-167
// Why: The points of an arrow or line, relative to its x and y, rounded to 0.1 px; null when there are none.
// @purity pure
function pointsOf(element) {
  if (!Array.isArray(element.points)) return null;
  const points = element.points
    .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);
  return points.length > 0 ? points : null;
}

// Spec: FR-532, IMPS-168
// Why: For an arrow or line the box is the box of its points: its width and height can be old, and its
// points can go left of or above x and y.
// @purity pure
function boundsOf(item) {
  if (!Array.isArray(item.points) || item.points.length === 0) {
    return { x: item.x, y: item.y, width: item.width, height: item.height };
  }
  const xs = item.points.map((p) => p[0]);
  const ys = item.points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  return { x: item.x + minX, y: item.y + minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY };
}

// Spec: IMPS-157, IMPS-167, IMPS-168, IMPS-231
// Why: The Item view of the Board: no deleted elements, numbers only where needed. A bound text also
// tells its `verticalAlign`, so the placement can tell a frame title (top) from a box label.
// @purity pure
function toItems(elements) {
  const items = [];
  for (const element of elements.values()) {
    if (element.isDeleted) continue;
    const item = {
      id: element.id,
      type: element.type,
      x: Number(element.x) || 0,
      y: Number(element.y) || 0,
      width: Number(element.width) || 0,
      height: Number(element.height) || 0,
      text: element.type === "text" && typeof element.text === "string" ? element.text : null,
      containerId: element.containerId || null,
      updatedMs: Number(element.updated) || 0,
      isAnswer: isAnswer(element),
      byClaude: isByClaude(element),
      angle: Number(element.angle) || 0,
      strokeColor: typeof element.strokeColor === "string" ? element.strokeColor : null,
      backgroundColor: typeof element.backgroundColor === "string" ? element.backgroundColor : null,
      figure: figureIdOf(element),
    };
    if (item.containerId && typeof element.verticalAlign === "string") item.verticalAlign = element.verticalAlign;
    if (LINEAR_TYPES.includes(element.type)) {
      item.startId = boundId(element.startBinding);
      item.endId = boundId(element.endBinding);
      const points = pointsOf(element);
      if (points) {
        item.points = points;
        const box = boundsOf(item);
        item.width = box.width;
        item.height = box.height;
      }
    }
    items.push(Object.freeze(item));
  }
  return items;
}

// Why: Deleted elements are kept for a while, so that a page that was away also deletes them.
// Spec: IMPS-419
// @purity pure
function pruneDeleted(list, nowMs, keepMs) {
  return list.filter((element) => !(element.isDeleted && nowMs - (Number(element.updated) || 0) > keepMs));
}

module.exports = {
  ANSWER_MARK, CLAUDE_MARK, FIGURE_KEY, MERMAID_KEY, MAX_SIZE,
  isElement, isByClaude, isNewer, mergeElements, bump, figureIdOf, figureStampsDropped, toItems, boundsOf, pruneDeleted,
};
