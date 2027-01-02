"use strict";

// Summary: OperationPlans (Entity) plans the Elements that an Operation of Claude changes on the Board (delete, undo, the Drawing Start Point, the kept part of a Job result).

const { AppError } = require("./app-error");
const { CLAUDE_MARK, FIGURE_KEY, MERMAID_KEY, isElement, boundsOf, bumpedElement } = require("./board-store");
const { anchorPoint } = require("./answer-placement");
const { isKnownType } = require("./element-shape");
const { isBusy, itemsOfFigure, unknownFigure } = require("./operation-request-rules");

// Why: Element types that a Job result may never add, also for Mermaid.
const NEVER_IN_RESULT = Object.freeze(["frame", "magicframe", "embeddable", "iframe"]);
const MAX_RESULT_ELEMENTS = 5000;
// Spec: IMPS-142
// Why: A larger deletion needs `isDeletionPermitted: true`.
const PERMISSION_ABOVE = 20;
const EMPTY_BOARD_ORIGIN = Object.freeze({ x: 100, y: 100 });
const ORIGIN_GAP_PX = 40;

// @purity pure
function boundTo(binding) {
  return binding && typeof binding.elementId === "string" ? binding.elementId : null;
}

// Spec: IMPS-135, IMPS-136, IMPS-139, IMPS-140, IMPS-141, IMPS-142, FR-627, IMPS-234, FR-630, FR-500, FR-502, FR-504
// Why: Plans a `delete`; `request` is from parsedDeleteRequest and `nonce()` gives a random versionNonce. A
// figure turns into its Items (labels go with their shapes). Returns `{changed, ids, count}`: `changed` =
// deleted Elements and Elements whose bindings lost a deleted id; `ids` = every deleted Element (labels
// too); `count` = the Items counted for FR-101 (labels not counted). Throws UnknownItem, UnknownFigure,
// ItemBusy, or PermissionNeeded.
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
  if (request.deletesAllItems) {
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
  if (count > PERMISSION_ABOVE && !request.isDeletionPermitted) {
    throw new AppError("PermissionNeeded", 409, `this deletes ${count} items; ask the user, then repeat with isDeletionPermitted`, { itemsToDeleteCount: count });
  }
  const gone = new Set(targetSet);
  for (const element of elements.values()) {
    if (!element.isDeleted && element.type === "text" && targetSet.has(element.containerId) && !busyIds.has(element.id)) {
      gone.add(element.id);
    }
  }
  const changed = [];
  for (const id of gone) changed.push(bumpedElement(live(id), { isDeleted: true }, nowMs, nonce()));
  for (const element of elements.values()) {
    if (element.isDeleted || gone.has(element.id)) continue;
    const patch = {};
    if (Array.isArray(element.boundElements) && element.boundElements.some((bound) => bound && gone.has(bound.id))) {
      patch.boundElements = element.boundElements.filter((bound) => !(bound && gone.has(bound.id)));
    }
    if (gone.has(boundTo(element.startBinding))) patch.startBinding = null;
    if (gone.has(boundTo(element.endBinding))) patch.endBinding = null;
    if (Object.keys(patch).length > 0) changed.push(bumpedElement(element, patch, nowMs, nonce()));
  }
  return { changed, ids: [...gone], count };
}

// Spec: IMPS-143
// Why: The `changedElements` list of an Operation: each Element with its version after the Operation.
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
// now. `snapshot` is the Map id -> Element before the Operation. Returns `{restored, restoredCount, restoredIds, labelCount}`:
// `restoredIds` are the Items that came back (not deleted after the undo, a label left out when its shape came back too),
// and `labelCount` the labels that came back with their shapes.
// Spec: IMPS-145, IMPS-692, FR-1131, FR-1132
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
  const isLabelWithShape = (element) => element.type === "text" && restoredIds.has(element.containerId);
  const restoredCount = restored.filter((element) => !isLabelWithShape(element)).length;
  const cameBack = restored.filter((element) => element.isDeleted !== true);
  return {
    restored,
    restoredCount,
    restoredIds: cameBack.filter((element) => !isLabelWithShape(element)).map((element) => element.id),
    labelCount: cameBack.filter(isLabelWithShape).length,
  };
}

// Spec: IMPS-90
// Why: The Drawing Start Point of a draw or mermaid Job (5.10.4). `items` is toItems of the Board; `ownIds` are ids by Claude.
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

// Spec: IMPS-99, IMPS-100, IMPS-101, IMPS-230, IMPS-236, FR-095, NFR-28, IMPS-711
// Why: Takes from a draw or mermaid result only the new Elements (marked "claudeItem", or "framework" for a draw with
// `isFramework`, `mark`, stamped with the
// figure id `figureId` and, for a Mermaid kind, `mermaidKind`, with no link) and the Board shapes that got a
// new arrow end (their mark stays). `boardTargets` are the Board ids that the arrows of the Job bind to, and
// `allowImage` is true for mermaid. An Element that takes the id of a deleted Element must have a higher
// version, or it would lose the merge to the tombstone on every Page (R-184). Returns `{added, targets}` or
// throws JobFailed for a bad result.
// @purity pure
function filterDrawResult(list, elements, boardTargets, allowImage, figureId = null, mermaidKind = null, mark = CLAUDE_MARK) {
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
    if (!isKnownType(element.type) || NEVER_IN_RESULT.includes(element.type) || (element.type === "image" && !allowImage)) {
      throw new AppError("JobFailed", 502, `the page made an element of type ${element.type}`);
    }
    added.push({ ...withMark(element, mark, figureId, mermaidKind), link: null });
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
    if (!current || current.isDeleted || current.type !== element.type) continue;
    out.push({ ...element, customData: current.customData, isDeleted: false });
  }
  return out;
}

// Spec: FR-1287, IMPS-779
// @purity pure
function detachedArrowPatchesOf(elements, editedById, changes) {
  const removedArrowIdsByTarget = new Map();
  for (const { id, points } of changes) {
    if (points === undefined) continue;
    const arrow = editedById.get(id);
    if (arrow?.type !== "arrow" || arrow.elbowed === true) continue;
    const previousArrow = elements.get(id);
    const keptTargetIds = new Set([boundTo(arrow.startBinding), boundTo(arrow.endBinding)]);
    for (const targetId of [boundTo(previousArrow.startBinding), boundTo(previousArrow.endBinding)]) {
      if (targetId === null || keptTargetIds.has(targetId)) continue;
      if (!removedArrowIdsByTarget.has(targetId)) removedArrowIdsByTarget.set(targetId, new Set());
      removedArrowIdsByTarget.get(targetId).add(id);
    }
  }
  const patches = new Map();
  for (const [targetId, removedArrowIds] of removedArrowIdsByTarget) {
    const target = editedById.get(targetId) || elements.get(targetId);
    if (!target || target.isDeleted || !Array.isArray(target.boundElements)) continue;
    const boundElements = target.boundElements.filter((bound) => !removedArrowIds.has(bound.id));
    if (boundElements.length < target.boundElements.length) patches.set(targetId, { boundElements });
  }
  return patches;
}

module.exports = {
  PERMISSION_ABOVE,
  NEVER_IN_RESULT,
  planDelete,
  planUndo,
  undoConflicts,
  changedList,
  chooseOrigin,
  boxOf,
  filterDrawResult,
  filterEditResult,
  detachedArrowPatchesOf,
};
