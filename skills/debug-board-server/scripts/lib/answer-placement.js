"use strict";

// Summary: AnswerPlacement (Entity) finds the Board Point of an Answer.

const { boundsOf, FIGURE_KEY, FRAMEWORK_MARK } = require("./board-store");
const { tableGrids } = require("./table-grid");

// Why: Extra space around an Item, so an Answer does not touch it.
const CLEAR_MARGIN_PX = 10;
const MAX_MOVES = 1000;
// Spec: FR-254 (5.1 answerStepPx, R-303)
// Why: The default of `answerStepPx`; the caller passes the setting.
const ANSWER_STEP_PX = 40;
// Spec: FR-422 (5.1 maxAnswerDropPx, R-303)
const TALK_COLUMN_DROP_PX = 600;
// Spec: IMPS-64
// Why: The line height of Excalidraw texts before 0.8.0; a caller without a Board line height gets it.
const DEFAULT_LINE_HEIGHT = 1.25;
const NO_SIZE = Object.freeze({ width: 0, height: 0 });
const NO_IDS = Object.freeze([]);

// @purity pure
function newest(items) {
  let best = null;
  for (const item of items) {
    if (best === null || item.updatedMs > best.updatedMs) best = item;
  }
  return best;
}

// @purity pure
function isFilled(item) {
  return typeof item.backgroundColor === "string" && item.backgroundColor !== "transparent";
}

// Why: True when the box of an Item lies inside `outer` (closed on all sides).
// @purity pure
function isInsideBox(box, outer) {
  return box.x >= outer.x && box.y >= outer.y
    && box.x + box.width <= outer.x + outer.width && box.y + box.height <= outer.y + outer.height;
}

// Spec: FR-253, FR-419
// Why: A frame (the box of a Mermaid subgraph) is a rectangle with a top-aligned label that holds other
// Items; its inside is as free as that of a large empty rectangle (row 4-2 of the [feedback] list). The
// Mermaid group name is an inner name of the converter, so the rule does not use it.
// @purity pure
function isFrame(item, label, items) {
  if (!label || label.verticalAlign !== "top") return false;
  const box = boundsOf(item);
  return items.some((other) => other.id !== item.id && other.id !== label.id && isInsideBox(boundsOf(other), box));
}

// Spec: FR-253, FR-419
// Why: A rectangle with no label and no fill, or a frame, that is larger than the Answer is free inside;
// only its border is an obstacle.
// @purity pure
function isOpenRectangle(item, label, items, size) {
  if (item.type !== "rectangle" || item.angle) return false;
  if (!(item.width > size.width && item.height > size.height)) return false;
  return (!label && !isFilled(item)) || isFrame(item, label, items);
}

// Why: The four sides of a box as boxes with no thickness.
// Spec: FR-419
// @purity pure
function borderBoxes(box, id) {
  return [
    { id, x: box.x, y: box.y, width: box.width, height: 0 },
    { id, x: box.x, y: box.y + box.height, width: box.width, height: 0 },
    { id, x: box.x, y: box.y, width: 0, height: box.height },
    { id, x: box.x + box.width, y: box.y, width: 0, height: box.height },
  ];
}

// Spec: FR-189, FR-253, FR-419, FR-532
// Why: The boxes that an Answer of `size` must not cover. A table of lines is one box, the box of its
// outer lines, so an Answer never lands in an empty cell. A large open rectangle or a frame gives only its
// border. Every other Item gives its box (an arrow or line by the box of its points).
// @purity pure
function obstacleBoxes(items, size = NO_SIZE) {
  const grids = tableGrids(items);
  const tableLineIds = new Set();
  for (const grid of grids) for (const id of [...grid.hIds, ...grid.vIds]) tableLineIds.add(id);
  const labels = new Map();
  for (const item of items) if (item.type === "text" && item.containerId) labels.set(item.containerId, item);
  const boxes = grids.map((grid) => ({ id: grid.prefix, ...grid.box }));
  for (const item of items) {
    if (tableLineIds.has(item.id)) continue;
    if (isOpenRectangle(item, labels.get(item.id), items, size)) {
      boxes.push(...borderBoxes(boundsOf(item), item.id));
      continue;
    }
    boxes.push({ id: item.id, ...boundsOf(item) });
  }
  return boxes;
}

// Why: True when the box (with a margin around the obstacle) overlaps the obstacle; a box with no size is a point.
// @purity pure
function isCovering(obstacle, box, marginPx) {
  return box.x <= obstacle.x + obstacle.width + marginPx && box.x + box.width >= obstacle.x - marginPx
    && box.y <= obstacle.y + obstacle.height + marginPx && box.y + box.height >= obstacle.y - marginPx;
}

// Spec: FR-029, FR-421
// Why: An Answer on top of another Item is hard to read, so the Answer moves down until no obstacle covers
// it. `size` is the expected size of the Answer. `answeredIds` holds the answered text and its shape: their
// margin stays under the gap, so the answered text itself does not push its Answer down.
// @purity pure
function clearOfItems(point, items, gapPx, size = NO_SIZE, answeredIds = NO_IDS) {
  const answeredMarginPx = Math.min(CLEAR_MARGIN_PX, Math.max(0, gapPx - 1));
  const marginOf = (obstacle) => (answeredIds.includes(obstacle.id) ? answeredMarginPx : CLEAR_MARGIN_PX);
  const obstacles = obstacleBoxes(items, size);
  let y = point.y;
  for (let i = 0; i < MAX_MOVES; i += 1) {
    const box = { x: point.x, y, width: size.width, height: size.height };
    const hit = obstacles.find((obstacle) => isCovering(obstacle, box, marginOf(obstacle)));
    if (!hit) break;
    y = hit.y + hit.height + Math.max(gapPx, marginOf(hit) + 1);
  }
  return Object.freeze({ x: point.x, y });
}

// Spec: FR-420, FR-422
// Why: A talk text is a free text of a Person or an Answer; the rest of the Board is drawings.
// @purity pure
function isTalkText(item) {
  return item.type === "text" && !item.containerId && (item.isAnswer || !item.isByClaude);
}

// Why: The box of the text that an Answer answers; a text inside a shape counts as its shape.
// @purity pure
function answeredBox(items, answered) {
  const container = answered.containerId ? items.find((item) => item.id === answered.containerId) : null;
  return boundsOf(container || answered);
}

// Spec: FR-1116, IMPS-681
// Why: One box per figure of a framework frame: the box around the live Elements of the figure that carry the mark.
// @purity pure
function frameworkBoxesOf(elements) {
  const boxes = new Map();
  for (const element of elements) {
    if (!element || element.isDeleted || !element.customData || element.customData.grwbKind !== FRAMEWORK_MARK) continue;
    const figure = element.customData[FIGURE_KEY];
    const box = boundsOf(element);
    const held = boxes.get(figure);
    if (!held) {
      boxes.set(figure, box);
      continue;
    }
    const right = Math.max(held.x + held.width, box.x + box.width);
    const bottom = Math.max(held.y + held.height, box.y + box.height);
    const x = Math.min(held.x, box.x);
    const y = Math.min(held.y, box.y);
    boxes.set(figure, { x, y, width: right - x, height: bottom - y });
  }
  return [...boxes.values()];
}

// Spec: FR-422, FR-255
// Why: The talk runs down the left of the drawings: the talk column is the talk texts that lie wholly left
// of the leftmost drawing. The Answer goes one step left of the newest text of a Person in the column,
// under the lowest Item of the column, and stays left of the drawings. With no talk column, the Answer goes
// just left of the drawings, at the height of the answered text.
// @purity pure
function talkColumnPoint(items, answered, gapPx, size, stepPx) {
  const drawings = items.filter((item) => !isTalkText(item) && !(item.type === "text" && item.containerId));
  const drawingsLeft = drawings.length > 0 ? Math.min(...drawings.map((item) => boundsOf(item).x)) : Infinity;
  // Why: One px more than the margin, because an obstacle also covers a box that only touches its margin.
  const rightmostX = drawingsLeft - CLEAR_MARGIN_PX - 1 - size.width;
  const column = items.filter((item) => isTalkText(item) && boundsOf(item).x + boundsOf(item).width <= drawingsLeft);
  const anchor = answeredBox(items, answered);
  if (column.length === 0) {
    const x = Number.isFinite(drawingsLeft) ? rightmostX : anchor.x - stepPx;
    return { x, y: anchor.y };
  }
  const persons = column.filter((item) => !item.isAnswer);
  const newestText = newest(persons.length > 0 ? persons : column);
  const lowest = Math.max(...column.map((item) => boundsOf(item).y + boundsOf(item).height));
  const x = Math.min(boundsOf(newestText).x - stepPx, rightmostX);
  return { x, y: lowest + gapPx };
}

// Spec: FR-029, FR-254, FR-420, FR-421, FR-422, FR-1116
// Why: Just below the answered text and one step to the left, or below the last Answer for a text inside a framework
// frame; if taken, down to the first free spot at the same x; if that lies more than 600 px below, in the talk column.
// @purity pure
function belowAnsweredPoint(items, answered, gapPx, size, stepPx, frameworkBoxes) {
  const answeredIds = [answered.id, answered.containerId];
  const anchor = answeredBox(items, answered);
  const lastAnswer = newest(items.filter((item) => item.isAnswer));
  const isInFramework = frameworkBoxes.some((box) => isInsideBox(anchor, box));
  const wanted = isInFramework && lastAnswer
    ? { x: lastAnswer.x, y: lastAnswer.y + lastAnswer.height + gapPx }
    : { x: anchor.x - stepPx, y: anchor.y + anchor.height + gapPx };
  const spot = clearOfItems(wanted, items, gapPx, size, answeredIds);
  if (spot.y - wanted.y <= TALK_COLUMN_DROP_PX) return spot;
  return clearOfItems(talkColumnPoint(items, answered, gapPx, size, stepPx), items, gapPx, size, answeredIds);
}

// Spec: FR-254, FR-1117, FR-1118, FR-030
// Why: `options.answeredId` is the text that the Answer answers, `options.stepPx` is `answerStepPx`, and
// `options.frameworkBoxes` are the boxes of `frameworkBoxesOf`. Without an answered text on the Board, the rule of
// 5.5 holds: right below the newest Message, `indentPx` to the left; later Answers to the same Message go below the
// earlier ones.
// @purity pure
function placeAnswer(items, ownIds, gapPx, indentPx = 0, size = NO_SIZE, options = {}) {
  if (items.length === 0) return Object.freeze({ x: 0, y: 0 });
  const answered = options.answeredId
    ? items.find((item) => item.id === options.answeredId && item.type === "text")
    : null;
  if (answered) {
    const stepPx = Number.isFinite(options.stepPx) ? options.stepPx : ANSWER_STEP_PX;
    return belowAnsweredPoint(items, answered, gapPx, size, stepPx, options.frameworkBoxes || NO_IDS);
  }
  const start = anchorPoint(items, ownIds, gapPx, indentPx);
  return clearOfItems(start, items, gapPx, size);
}

// Why: Steps 3 and 4 of 5.5: the newest Message, else the newest other Item, else the newest own Item;
// the point right below it, `indentPx` to the left (no indent below an own Item). `items` is not empty.
// @purity pure
function anchorPoint(items, ownIds, gapPx, indentPx = 0) {
  const others = items.filter((item) => !ownIds.has(item.id));
  const messages = others.filter((item) => item.type === "text");
  const anchor = newest(messages.length > 0 ? messages : others.length > 0 ? others : items);
  const shift = ownIds.has(anchor.id) ? 0 : indentPx;
  return Object.freeze({ x: anchor.x - shift, y: anchor.y + anchor.height + gapPx });
}

// Why: True for a character that takes a full em: Chinese, Japanese, and Korean characters and full-width forms.
// Spec: FR-533
// @purity pure
function isWide(codePoint) {
  return (codePoint >= 0x1100 && codePoint <= 0x115f) || (codePoint >= 0x2e80 && codePoint <= 0xa4cf)
    || (codePoint >= 0xac00 && codePoint <= 0xd7a3) || (codePoint >= 0xf900 && codePoint <= 0xfaff)
    || (codePoint >= 0xfe30 && codePoint <= 0xfe4f) || (codePoint >= 0xff00 && codePoint <= 0xff60)
    || (codePoint >= 0xffe0 && codePoint <= 0xffe6) || (codePoint >= 0x20000 && codePoint <= 0x3fffd);
}

// Spec: FR-533
// Why: The width of a line in em: 1 for a wide character, 0.55 for any other.
// @purity pure
function lineEm(line) {
  let em = 0;
  for (const char of line) em += isWide(char.codePointAt(0)) ? 1 : 0.55;
  return em;
}

// Spec: IMPS-64
// Why: A rough size of an Answer before the Page measures it: lineEm of the longest line, and the line
// height of the Board per line.
// @purity pure
function estimateSize(text, fontSizePx, lineHeight = DEFAULT_LINE_HEIGHT) {
  const lines = String(text).split("\n");
  const longest = Math.max(...lines.map(lineEm));
  return Object.freeze({ width: Math.ceil(longest * fontSizePx), height: Math.ceil(lines.length * fontSizePx * lineHeight) });
}

module.exports = { ANSWER_STEP_PX, frameworkBoxesOf, placeAnswer, anchorPoint, clearOfItems, obstacleBoxes, estimateSize, lineEm };
