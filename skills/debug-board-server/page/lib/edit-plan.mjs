// Summary: EditPlan (Entity) shall plan the Elements of an `edit` Job, the arrows that follow moved shapes, the labels that fit their
// shapes, and the free place of a new drawing.
// Spec: FR-117, FR-119, IMPS-108, FR-1135, IMPS-695
// Why: The plans read the scene and return new Elements; the Page writes them in one step (R7: the decision apart from the write).
// Why: `measure` is the port that measures a text and lays out a label with the fonts of the browser (TEXT_MEASURE of text-measure.mjs).

import { isPersonText } from "./element-author.mjs";

// Why: The shapes of Excalidraw that hold a label.
export const SHAPE_TYPES = Object.freeze(["rectangle", "ellipse", "diamond"]);

// Why: A segment that changes x or y by less than this is level or upright.
const AXIS_PX = 1;
const LINE_TYPES = Object.freeze(["arrow", "line"]);
export const EDIT_STYLE_FIELDS = Object.freeze(["strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity", "angle"]);
export const EDIT_TEXT_FIELDS = Object.freeze(["text", "fontSize", "fontFamily", "textAlign"]);
const EDIT_MOVE_FIELDS = Object.freeze(["x", "y", "deltaXPx", "deltaYPx"]);
const LABEL_COLOR_FIELDS = Object.freeze(["strokeColor", "opacity"]);
// Why: Mermaid sizes a node with its own font; Excalifont is wider, so a short label can wrap ("DB" became "D", "B") (IMPS-108).
const FIT_LABEL_TRIES = 8;
const FIT_LABEL_GROW = 1.2;
const FIT_LABEL_PADDING_PX = 20;
// Spec: FR-029, FR-1135
const FREE_SPACE_MARGIN_PX = 10;
// Why: A size that differs by less than this is the same size after the rounding of Excalidraw.
const SIZE_ROOM_PX = 0.5;

// @purity pure
export function boxOf(element) {
  return { x: element.x, y: element.y, width: element.width, height: element.height };
}

// @purity pure
function isSameBox(a, b) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

// Summary: shiftOf shall return how far a point on the old box of a shape goes when the shape gets its new box.
// @purity pure
export function shiftOf(move, [pointX, pointY]) {
  if (!move) return [0, 0];
  const nextX = move.to.x + (pointX - move.from.x) * (move.from.width > 0 ? move.to.width / move.from.width : 1);
  const nextY = move.to.y + (pointY - move.from.y) * (move.from.height > 0 ? move.to.height / move.from.height : 1);
  return [nextX - pointX, nextY - pointY];
}

// @purity pure
function isLevel(a, b) {
  return Math.abs(b[1] - a[1]) < AXIS_PX;
}

// @purity pure
function isUpright(a, b) {
  return Math.abs(b[0] - a[0]) < AXIS_PX;
}

// Summary: isRightAngled shall be true for three or more points joined only by level and upright segments.
// @purity pure
export function isRightAngled(points) {
  return points.length >= 3 && points.every((point, i) => i === 0 || isLevel(points[i - 1], point) || isUpright(points[i - 1], point));
}

// @purity pure
function straightRunOf(points, endIndex, step) {
  let limitIndex = endIndex;
  let perpendicularAxis;
  for (let index = endIndex + step; index >= 0 && index < points.length; index += step) {
    const from = points[index - step];
    const to = points[index];
    const isHorizontal = isLevel(from, to);
    const isVertical = isUpright(from, to);
    if (isHorizontal !== isVertical) {
      const segmentPerpendicularAxis = isHorizontal ? 1 : 0;
      if (perpendicularAxis !== undefined && perpendicularAxis !== segmentPerpendicularAxis) break;
      perpendicularAxis = segmentPerpendicularAxis;
    }
    limitIndex = index;
  }
  return { limitIndex, perpendicularAxis: perpendicularAxis ?? 1 };
}

// Spec: FR-117, FR-524, FR-525, FR-526
// @purity pure
export function movePoints(points, startShiftPx, endShiftPx) {
  const last = points.length - 1;
  const isSameShift = isLevel(startShiftPx, endShiftPx) && isUpright(startShiftPx, endShiftPx);
  if (!isSameShift && isRightAngled(points)) {
    const startRun = straightRunOf(points, 0, 1);
    const endRun = straightRunOf(points, last, -1);
    const isSingleRun = startRun.limitIndex === last;
    const startPerpendicularAxis = startRun.perpendicularAxis;
    const endPerpendicularAxis = endRun.perpendicularAxis;
    return points.map(
      // @purity pure
      ([pointXPx, pointYPx], index) => {
        if (index === 0) return [pointXPx + startShiftPx[0], pointYPx + startShiftPx[1]];
        if (index === last) return [pointXPx + endShiftPx[0], pointYPx + endShiftPx[1]];
        const movedPoint = [pointXPx, pointYPx];
        if (index <= startRun.limitIndex) movedPoint[startPerpendicularAxis] += startShiftPx[startPerpendicularAxis];
        if (isSingleRun) {
          // Why: With no existing bend, the last segment absorbs unequal perpendicular shifts.
          if (index === last - 1 && Math.abs(startShiftPx[startPerpendicularAxis] - endShiftPx[startPerpendicularAxis]) >= AXIS_PX) {
            const alongAxis = 1 - startPerpendicularAxis;
            movedPoint[alongAxis] = points[last][alongAxis] + endShiftPx[alongAxis];
          }
        } else if (index >= endRun.limitIndex) {
          movedPoint[endPerpendicularAxis] += endShiftPx[endPerpendicularAxis];
        }
        return movedPoint;
      },
    );
  }
  const alongPx = [0];
  for (let index = 1; index <= last; index += 1) {
    const [previousXPx, previousYPx] = points[index - 1];
    const [pointXPx, pointYPx] = points[index];
    alongPx.push(alongPx[index - 1] + Math.hypot(pointXPx - previousXPx, pointYPx - previousYPx));
  }
  return points.map(
    // @purity pure
    ([pointXPx, pointYPx], index) => {
      const part = alongPx[last] > 0 ? alongPx[index] / alongPx[last] : index / last;
      return [
        pointXPx + startShiftPx[0] * (1 - part) + endShiftPx[0] * part,
        pointYPx + startShiftPx[1] * (1 - part) + endShiftPx[1] * part,
      ];
    },
  );
}

// Summary: labelIdByContainerOf shall return the id of the label of each container of the scene.
// Why: One look at the scene per Job, so a Job with many changes does not search the whole scene for each label (R5).
// @purity pure
export function labelIdByContainerOf(scene) {
  const labelIdByContainer = new Map();
  for (const element of scene.values()) {
    if (!element.isDeleted && element.type === "text" && element.containerId) labelIdByContainer.set(element.containerId, element.id);
  }
  return labelIdByContainer;
}

// Summary: draftOf shall return a view of the scene with the Elements that a plan changed, and the changed Elements by id.
// @purity pure
function draftOf(scene, labelIdByContainer = labelIdByContainerOf(scene)) {
  const changedById = new Map();
  const get = (id) => changedById.get(id) || scene.get(id);
  return {
    get,
    put: (element) => {
      // @purity non-pure
      changedById.set(element.id, element);
      return element;
    },
    labelOf: (containerId) => (labelIdByContainer.has(containerId) ? get(labelIdByContainer.get(containerId)) : undefined),
    changedById,
  };
}

// Summary: followArrows shall move the arrows bound to shapes that moved or changed size, as Excalidraw does on a drag, in a draft.
// Spec: FR-117, FR-493
// Why: `moves` maps a shape id to `{from, to}` (the old and the new box). `skipIds` are arrows that the Job moves itself.
// @purity semi-pure-mutable
function followArrows(scene, draft, moves, skipIds, measure) {
  for (const { id } of scene.values()) {
    const arrow = draft.get(id);
    if (arrow.isDeleted || skipIds.has(id) || !Array.isArray(arrow.points) || arrow.points.length < 2) continue;
    const startMove = arrow.startBinding ? moves.get(arrow.startBinding.elementId) : undefined;
    const endMove = arrow.endBinding ? moves.get(arrow.endBinding.elementId) : undefined;
    if (!startMove && !endMove) continue;
    const old = arrow.points.map((point) => [arrow.x + point[0], arrow.y + point[1]]);
    const last = old.length - 1;
    const moved = movePoints(old, shiftOf(startMove, old[0]), shiftOf(endMove, old[last]));
    const [startX, startY] = moved[0];
    const points = moved.map(([pointX, pointY]) => [pointX - startX, pointY - startY]);
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const next = draft.put({
      ...arrow, x: startX, y: startY, points, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
    });
    const label = draft.labelOf(id);
    if (label) {
      const placed = measure.layoutLabel(next, label, { fontSize: label.fontSize, fontFamily: label.fontFamily });
      draft.put({ ...label, ...placed.label });
    }
  }
}

// Summary: movesOf shall return the moves of the shapes whose box differs between the scene and the draft.
// @purity pure
function movesOf(scene, draft, shapeIds) {
  const moves = new Map();
  for (const id of shapeIds) {
    const from = boxOf(scene.get(id));
    const to = boxOf(draft.get(id));
    if (!isSameBox(from, to)) moves.set(id, { from, to });
  }
  return moves;
}

// @purity pure
function patchOf(change, element) {
  const patch = {};
  for (const field of EDIT_STYLE_FIELDS) if (change[field] !== undefined) patch[field] = change[field];
  if (change.x !== undefined) patch.x = change.x;
  if (change.y !== undefined) patch.y = change.y;
  if (change.deltaXPx !== undefined) patch.x = element.x + change.deltaXPx;
  if (change.deltaYPx !== undefined) patch.y = element.y + change.deltaYPx;
  if (change.width !== undefined) patch.width = change.width;
  if (change.height !== undefined) patch.height = change.height;
  if (change.points !== undefined) Object.assign(patch, routePatchOf(element, change));
  return patch;
}

// Spec: FR-265, FR-1286, IMPS-778
// @purity pure
function routePatchOf(element, { points, elbowed }) {
  const { width, height } = sizeFromPoints({ ...element, points });
  const route = { points, width, height };
  if (element.type !== "arrow") return route;
  if (elbowed === true) return { ...route, elbowed: true };
  if (element.elbowed === true || elbowed === false) {
    return { ...route, elbowed: false, fixedSegments: null, startIsSpecial: null, endIsSpecial: null };
  }
  return route;
}

// @purity pure
function rotatedOffsetOf([offsetXPx, offsetYPx], angleRad) {
  const cosine = Math.cos(angleRad);
  const sine = Math.sin(angleRad);
  return [offsetXPx * cosine - offsetYPx * sine, offsetXPx * sine + offsetYPx * cosine];
}

// Spec: FR-1287, IMPS-778
// @purity pure
function retainedBindingOf(binding, target, [pointXPx, pointYPx]) {
  if (!binding) return binding;
  if (!target || target.isDeleted) return null;
  const { x, y, width, height, angle = 0 } = target;
  const [offsetXPx, offsetYPx] = rotatedOffsetOf([pointXPx - x - width / 2, pointYPx - y - height / 2], -angle);
  const distancePx = Math.hypot(Math.max(0, Math.abs(offsetXPx) - width / 2), Math.max(0, Math.abs(offsetYPx) - height / 2));
  const gapPx = Number.isFinite(binding.gap) ? Math.max(0, binding.gap) : 0;
  return distancePx <= gapPx + 1e-6 ? binding : null;
}

// Spec: FR-1287, IMPS-778, IMPS-779
// Why: The Board Server removes the reciprocal link after the merge, since a losing arrow must keep it.
// @purity pure
function retainedArrowBindingsOf(arrow, startTarget, endTarget) {
  const { x, y, points, startBinding, endBinding } = arrow;
  const [startXPx, startYPx] = points[0];
  const [endXPx, endYPx] = points.at(-1);
  return {
    startBinding: retainedBindingOf(startBinding, startTarget, [x + startXPx, y + startYPx]),
    endBinding: retainedBindingOf(endBinding, endTarget, [x + endXPx, y + endYPx]),
  };
}

// @purity pure
function textPatchOf(change) {
  const textPatch = {};
  for (const field of EDIT_TEXT_FIELDS) if (change[field] !== undefined) textPatch[field] = change[field];
  return textPatch;
}

// Summary: fontTextsOfEdit shall return each text with its font that the changes of an `edit` Job lay out, so the fonts load first.
// @purity pure
export function fontTextsOfEdit(scene, changes) {
  const draft = draftOf(scene);
  const texts = [];
  for (const change of changes) {
    const element = scene.get(change.id);
    const label = element && element.type !== "text" ? draft.labelOf(element.id) : element;
    if (label && label.type === "text") {
      texts.push({ text: change.text || label.text, fontFamily: change.fontFamily || label.fontFamily, fontSize: change.fontSize || label.fontSize });
    }
  }
  return texts;
}

// Summary: editPlanOf shall return the changed Elements of an `edit` Job by id, as plain copies of the scene Elements.
// If a change names an id that the scene does not have, then editPlanOf shall throw an Error that names the id.
// Temporary: The summary has two sentences. Until: 5.10.2 names the plan of an edit.
// Spec: FR-117, FR-484, FR-491, FR-492, FR-493, FR-523, IMPS-129, IMPS-130, IMPS-131
// @purity semi-pure-mutable
export function editPlanOf(scene, changes, measure) {
  const draft = draftOf(scene);
  // Why: An explicit route or move already gives the line its own geometry for this Job.
  const movedLineIds = new Set(changes
    .filter((change) => change.points !== undefined || EDIT_MOVE_FIELDS.some((field) => change[field] !== undefined))
    .map((change) => change.id)
    .filter((id) => scene.has(id) && LINE_TYPES.includes(scene.get(id).type)));
  const shapeIds = new Set();
  for (const change of changes) {
    const element = draft.get(change.id);
    if (!element) throw new Error(`no item with id ${change.id}`);
    // Why: A label of a shape is changed through its shape.
    const container = element.type === "text" && element.containerId ? draft.get(element.containerId) : undefined;
    const patch = patchOf(change, element);
    const textPatch = textPatchOf(change);
    if (element.type === "text" && !container) {
      Object.assign(patch, textPatch);
      if (Object.keys(textPatch).length > 0) {
        const text = textPatch.text !== undefined ? textPatch.text : element.text;
        const size = measure.measureText(text, {
          fontSize: patch.fontSize || element.fontSize, fontFamily: patch.fontFamily || element.fontFamily,
          textAlign: patch.textAlign || element.textAlign, lineHeight: element.lineHeight,
        });
        Object.assign(patch, { originalText: text, width: size.width, height: size.height, lineHeight: size.lineHeight });
      }
      draft.put({ ...element, ...patch });
      continue;
    }
    // Why: A shape or arrow (or the label of one): change the shape, then lay out its label again.
    const shape = container || element;
    const shapePatch = container ? {} : patch;
    const labelStylePatch = container ? patch : {};
    let nextShape = Object.keys(shapePatch).length > 0 ? draft.put({ ...shape, ...shapePatch }) : shape;
    const label = draft.labelOf(shape.id);
    if (label) {
      const style = {
        fontSize: textPatch.fontSize || label.fontSize,
        fontFamily: textPatch.fontFamily || label.fontFamily,
        textAlign: textPatch.textAlign || label.textAlign,
      };
      // Why: The shown text has the line breaks of the old width; the original text wraps again in the new width.
      const text = textPatch.text !== undefined ? textPatch.text : label.originalText || label.text;
      const placed = measure.layoutLabel(nextShape, { text, verticalAlign: label.verticalAlign }, style);
      if (Object.keys(placed.container).length > 0) nextShape = draft.put({ ...nextShape, ...placed.container });
      const colors = {};
      for (const field of LABEL_COLOR_FIELDS) if (labelStylePatch[field] !== undefined) colors[field] = labelStylePatch[field];
      draft.put({ ...label, ...style, ...colors, originalText: text, ...placed.label });
    }
    shapeIds.add(shape.id);
  }
  // Spec: FR-1287, IMPS-778
  for (const { id, points } of changes) {
    const arrow = draft.get(id);
    if (points === undefined || arrow.type !== "arrow" || arrow.elbowed === true || arrow.angle) continue;
    const startTarget = draft.get(arrow.startBinding?.elementId);
    const endTarget = draft.get(arrow.endBinding?.elementId);
    draft.put({ ...arrow, ...retainedArrowBindingsOf(arrow, startTarget, endTarget) });
  }
  // Why: Every shape moves its arrows once, from its box before the Job to its box after all changes.
  followArrows(scene, draft, movesOf(scene, draft, shapeIds), movedLineIds, measure);
  return new Map([...draft.changedById].filter(([id, element]) => JSON.stringify(element) !== JSON.stringify(scene.get(id))));
}

// @purity pure
function lineCountOf(text) {
  return String(text || "").split("\n").length;
}

// Summary: fittedLabelsOf shall return the Elements of one new diagram, with each shape wide enough for its label on as many lines as the
// source has, and with the bound arrow ends moved along.
// Spec: IMPS-108
// @purity semi-pure-mutable
export function fittedLabelsOf(made, measure) {
  const scene = new Map(made.map((element) => [element.id, element]));
  const draft = draftOf(scene);
  const shapeIds = new Set();
  for (const label of made) {
    if (label.type !== "text" || !label.containerId || lineCountOf(label.text) <= lineCountOf(label.originalText)) continue;
    const shape = scene.get(label.containerId);
    if (!shape || !SHAPE_TYPES.includes(shape.type)) continue;
    const style = { fontSize: label.fontSize, fontFamily: label.fontFamily, textAlign: label.textAlign };
    const wanted = { text: label.originalText, verticalAlign: label.verticalAlign };
    let widthPx = Math.max(shape.width, measure.measureText(label.originalText, style).width + FIT_LABEL_PADDING_PX);
    let wider = null;
    for (let i = 0; i < FIT_LABEL_TRIES && wider === null; i += 1) {
      const candidate = { ...shape, x: shape.x - (widthPx - shape.width) / 2, width: widthPx };
      if (lineCountOf(measure.layoutLabel(candidate, wanted, style).label.text) <= lineCountOf(label.originalText)) wider = candidate;
      widthPx *= FIT_LABEL_GROW;
    }
    if (wider === null) continue;
    const placed = measure.layoutLabel(wider, wanted, style);
    draft.put({ ...wider, ...placed.container });
    draft.put({ ...label, ...placed.label });
    shapeIds.add(shape.id);
  }
  followArrows(scene, draft, movesOf(scene, draft, shapeIds), new Set(), measure);
  return made.map((element) => draft.get(element.id));
}

// Summary: sizeFromPoints shall return an arrow or a line with the size of the box of its points.
// Spec: FR-119
// Why: Excalidraw keeps the default width 100 and height 0 of an arrow or line made from a Skeleton with points.
// @purity pure
export function sizeFromPoints(element) {
  if (!LINE_TYPES.includes(element.type) || !Array.isArray(element.points) || element.points.length < 2) return element;
  const xs = element.points.map((point) => point[0]);
  const ys = element.points.map((point) => point[1]);
  return { ...element, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
}

// Summary: isTallerOrWider shall be true when a measured size does not fit in a box.
// @purity pure
export function isTallerOrWider(box, size) {
  return size.width > box.width + SIZE_ROOM_PX || size.height > box.height + SIZE_ROOM_PX;
}

// @purity pure
function isOverlapping(box, other, marginPx) {
  return box.x < other.x + other.width + marginPx && other.x - marginPx < box.x + box.width
    && box.y < other.y + other.height + marginPx && other.y - marginPx < box.y + box.height;
}

// Summary: freeSpaceShiftOf shall return how far down a box goes to the first place where it overlaps no obstacle box.
// Spec: FR-029, FR-1135, IMPS-695
// Why: Each step moves below the lowest overlapping obstacle, so the loop ends after at most one step per obstacle.
// @purity pure
export function freeSpaceShiftOf(box, obstacles) {
  let y = box.y;
  for (let step = 0; step <= obstacles.length; step += 1) {
    const covering = obstacles.filter((other) => isOverlapping({ ...box, y }, other, FREE_SPACE_MARGIN_PX));
    if (covering.length === 0) break;
    y = Math.max(...covering.map((other) => other.y + other.height)) + FREE_SPACE_MARGIN_PX;
  }
  return y - box.y;
}

// Why: For rotated Elements, clear both the drawn bounds and the bounds the Server uses in its overlap reply.
// @purity semi-pure-mutable
function placementBoxOf(elements, boundsOf, measuredBounds = boundsOf(elements)) {
  let [left, top, right, bottom] = measuredBounds;
  const rotatedElements = elements.filter((element) => element.angle);
  if (rotatedElements.length > 0) {
    const [storedLeft, storedTop, storedRight, storedBottom] = boundsOf(rotatedElements.map((element) => ({ ...element, angle: 0 })));
    left = Math.min(left, storedLeft);
    top = Math.min(top, storedTop);
    right = Math.max(right, storedRight);
    bottom = Math.max(bottom, storedBottom);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// Spec: FR-1135, FR-1136, IMPS-695
// Why: The Server already chose free space for drawings without a requested point.
// @purity semi-pure-mutable
export function freeSpacePlacementOf(job, fresh, scene, boundsOf) {
  if (!job.requestedPoint || fresh.length === 0) return { elements: fresh, shift: { isShifted: false } };
  const freshIds = new Set(fresh.map((element) => element.id));
  const existingElements = [...scene.values()].filter((element) => !element.isDeleted && !freshIds.has(element.id));
  const drawingBounds = boundsOf(fresh);
  const [minX, minY, maxX, maxY] = drawingBounds;
  const drawingBox = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  const isPersonTextCovered = existingElements.some((element) => isPersonText(element) && isOverlapping(drawingBox, boxOf(element), FREE_SPACE_MARGIN_PX));
  if (!isPersonTextCovered) return { elements: fresh, shift: { isShifted: false } };
  const obstacles = existingElements.map((element) => placementBoxOf([element], boundsOf));
  const shiftY = freeSpaceShiftOf(placementBoxOf(fresh, boundsOf, drawingBounds), obstacles);
  if (shiftY <= 0) return { elements: fresh, shift: { isShifted: false } };
  return {
    elements: fresh.map((element) => ({ ...element, y: element.y + shiftY })),
    shift: { isShifted: true, drawingStartPoint: { x: job.x, y: job.y + shiftY } },
  };
}

// Summary: mergedBoundElementsOf shall return the bound Elements of a Board shape with the new ones of its copy in a drawing.
// Spec: FR-460
// @purity pure
export function mergedBoundElementsOf(shape, copy) {
  const old = Array.isArray(shape.boundElements) ? shape.boundElements : [];
  const oldIds = new Set(old.map((bound) => bound.id));
  return [...old, ...((copy && copy.boundElements) || []).filter((bound) => !oldIds.has(bound.id))];
}

// Summary: versionFloorOf shall return the version that a new Element with the id of a deleted one must pass, or 0.
// Spec: FR-930, IMPS-99
// Why: An Element that takes the id of a deleted one gets a higher version, so it wins the merge.
// @purity pure
export function versionFloorOf(old, serverVersion) {
  return Math.max(old && old.isDeleted ? old.version : 0, Number.isFinite(Number(serverVersion)) ? Number(serverVersion) : 0);
}

// Summary: elementAboveTombstoneOf shall return the Element with a version above the floor of a deleted Element of the same id.
// Spec: FR-930, IMPS-99
// Why: `versionNonce` is a new random number for the raised version, as Excalidraw gives one to each version.
// @purity pure
export function elementAboveTombstoneOf(element, floor, versionNonce) {
  if (floor === 0 || element.version > floor) return element;
  return { ...element, version: floor + 1, versionNonce };
}
