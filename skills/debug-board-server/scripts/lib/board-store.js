"use strict";

// Summary: BoardStore (Entity) holds the Board, every Excalidraw element with the deleted ones, so all Pages agree on what was deleted.

const { isElement } = require("./element-shape");

// Spec: FR-614
// Why: The largest width or height of an Item in px, also of a grown table.
const MAX_SIZE_PX = 20000;
// Spec: FR-014
// Why: Answers carry this mark, so they are never reported as Messages.
const ANSWER_MARK = "answer";
// Spec: IMPS-101
// Why: Claude Items carry this mark: Elements that the Agent drew with draw or mermaid.
const CLAUDE_MARK = "claudeItem";
// Spec: IMPS-681, IMPS-711
// Why: The Elements of a framework frame of `draw_framework` carry this mark; Claude drew them, so they count as by Claude.
const FRAMEWORK_MARK = "framework";
const LINEAR_TYPES = Object.freeze(["arrow", "line"]);
// Spec: IMPS-230, IMPS-236
// Why: The keys of `customData` that hold the figure id and the Mermaid kind of a figure.
const FIGURE_KEY = "grwbFigure";
const MERMAID_KEY = "grwbMermaidKind";
const STAMP_KEYS = Object.freeze([FIGURE_KEY, MERMAID_KEY]);

// Why: Excalidraw's rule: the higher version wins; for the same version, the lower versionNonce wins.
// Spec: IMPS-20
// @purity pure
function isNewer(incoming, current) {
  if (!current) return true;
  if (incoming.version !== current.version) return incoming.version > current.version;
  return incoming.versionNonce < current.versionNonce;
}

// Summary: newerElements shall return, in their order and with no change of `elements` (a Map of id -> element), the
// Elements of `incoming` that win the merge against `elements` and against the ones before them in `incoming`.
// Why: The caller puts them into the Map with putElements and sends them to the other Pages (CQS).
// Spec: IMPS-20, IMPS-27, FR-314, IMPS-18
// @purity pure
function newerElements(elements, incoming) {
  const winners = new Map();
  const changed = [];
  for (const element of incoming) {
    if (!isElement(element)) continue;
    const current = winners.has(element.id) ? winners.get(element.id) : elements.get(element.id);
    if (!isNewer(element, current)) continue;
    winners.set(element.id, element);
    changed.push(element);
  }
  return changed;
}

// Summary: putElements shall put each Element of `list` into `elements` (a Map of id -> element), the later one last.
// Spec: IMPS-20
// @purity non-pure
function putElements(elements, list) {
  for (const element of list) elements.set(element.id, element);
}

// Summary: bumpedElement shall return a copy of `element` with `patch`, a new version, a new versionNonce, and `updated`
// now, so the change wins the merge on every Page.
// Spec: IMPS-135, IMPS-145
// @purity pure
function bumpedElement(element, patch, nowMs, nonce) {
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
  return mark === ANSWER_MARK || mark === CLAUDE_MARK || mark === FRAMEWORK_MARK;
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

// Spec: FR-532, IMPS-168, FR-118
// Why: For an arrow or line the box is the box of its points: its width and height can be old, and its
// points can go left of or above x and y.
// @purity pure
function boundsOf(item) {
  if (!Array.isArray(item.points) || item.points.length === 0) {
    return { x: item.x, y: item.y, width: item.width, height: item.height };
  }
  // Why: A loop, because a spread call fails for a list with very many points.
  let [minX, minY] = item.points[0];
  let [maxX, maxY] = item.points[0];
  for (const [x, y] of item.points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { x: item.x + minX, y: item.y + minY, width: maxX - minX, height: maxY - minY };
}

// Summary: numberOr shall return `value` when it is a number, else `fallback`.
// Why: ElementShape lets a field of an Element be absent or null, and every other value is a finite number; Excalidraw
// reads an absent geometry field as 0, so 0 here is that value and never a sign of "unknown".
// Spec: IMPS-27
// @purity pure
function numberOr(value, fallback) {
  return typeof value === "number" ? value : fallback;
}

// Summary: valueField shall return `{[key]: value}`, or no field when `value` is null.
// @purity pure
function valueField(key, value) {
  return value === null ? {} : { [key]: value };
}

// Spec: IMPS-157, IMPS-167, IMPS-168, IMPS-231
// Why: The Item view of the Board: no deleted elements, numbers only where needed. A bound text also
// tells its `verticalAlign`, so the placement can tell a frame title (top) from a box label.
// Why: A field with no value is absent, never null (4.4 Item; R3 Null Trap).
// @purity pure
function toItems(elements) {
  const items = [];
  for (const element of elements.values()) {
    if (element.isDeleted) continue;
    const item = {
      id: element.id,
      type: element.type,
      x: numberOr(element.x, 0),
      y: numberOr(element.y, 0),
      width: numberOr(element.width, 0),
      height: numberOr(element.height, 0),
      ...(element.type === "text" && typeof element.text === "string" ? { text: element.text } : {}),
      ...(element.containerId ? { containerId: element.containerId } : {}),
      updatedMs: numberOr(element.updated, 0),
      isAnswer: isAnswer(element),
      isByClaude: isByClaude(element),
      angle: numberOr(element.angle, 0),
      ...(typeof element.strokeColor === "string" ? { strokeColor: element.strokeColor } : {}),
      ...(typeof element.backgroundColor === "string" ? { backgroundColor: element.backgroundColor } : {}),
      ...valueField("figure", figureIdOf(element)),
    };
    if (item.containerId && typeof element.verticalAlign === "string") item.verticalAlign = element.verticalAlign;
    if (LINEAR_TYPES.includes(element.type)) {
      Object.assign(item, valueField("startId", boundId(element.startBinding)), valueField("endId", boundId(element.endBinding)));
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
  return list.filter((element) => !(element.isDeleted && nowMs - numberOr(element.updated, 0) > keepMs));
}

module.exports = {
  ANSWER_MARK, CLAUDE_MARK, FRAMEWORK_MARK, FIGURE_KEY, MERMAID_KEY, MAX_SIZE_PX,
  isElement, isAnswer, isByClaude, isNewer, newerElements, putElements, bumpedElement, figureIdOf, figureStampsDropped, toItems, boundsOf,
  pruneDeleted,
};
