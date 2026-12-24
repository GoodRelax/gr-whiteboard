"use strict";

// Summary: ArrangePlan (Entity) plans the move of `arrange_figures`: the blocks of the Board in rows that fit an aspect ratio.
// Spec: FR-1127, FR-1128, IMPS-698, R-306

const { AppError } = require("./app-error");
const { boundsOf } = require("./board-store");

// Spec: FR-1127
const DEFAULT_GAP_PX = 80;
const MAX_GAP_PX = 2000;
// Spec: IMPS-698
// Why: Free texts and Answers whose boxes lie this near to each other form one block, as one run of talk.
const TALK_RUN_GAP_PX = 600;
const ASPECT_RATIO_PATTERN = /^([0-9]+(?:\.[0-9]+)?):([0-9]+(?:\.[0-9]+)?)$/;

// Summary: parsedArrangeRequest shall return `{ratio, figures, gapPx}` of an `arrange` body, or throw InvalidChanges.
// Spec: FR-1127, IMPS-698
// Why: `ratio` is the width over the height; `figures` is null when the body names none.
// @purity pure
function parsedArrangeRequest(body) {
  const match = ASPECT_RATIO_PATTERN.exec(typeof body.aspectRatio === "string" ? body.aspectRatio : "");
  const width = match ? Number(match[1]) : 0;
  const height = match ? Number(match[2]) : 0;
  if (!(width > 0 && height > 0)) {
    throw new AppError("InvalidChanges", 400, "aspectRatio must be W:H with two numbers above 0, for example 16:9", { field: "aspectRatio" });
  }
  const gapPx = body.gapPx === undefined ? DEFAULT_GAP_PX : body.gapPx;
  if (!Number.isInteger(gapPx) || gapPx < 0 || gapPx > MAX_GAP_PX) {
    throw new AppError("InvalidChanges", 400, `gapPx must be a whole number from 0 to ${MAX_GAP_PX}`, { field: "gapPx" });
  }
  const figures = body.figures === undefined ? null : body.figures;
  if (figures !== null && (!Array.isArray(figures) || figures.length === 0 || !figures.every((figure) => typeof figure === "string" && figure !== ""))) {
    throw new AppError("InvalidChanges", 400, "figures must be a list of figure ids", { field: "figures" });
  }
  return { ratio: width / height, figures, gapPx };
}

// @purity pure
function unionBox(boxes) {
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

// @purity pure
function boxGapPx(a, b) {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
  return Math.max(dx, dy);
}

// Summary: talkRuns shall return the free texts and Answers in runs whose boxes lie within 600 px of each other.
// Spec: IMPS-698
// @purity pure
function talkRuns(texts) {
  const runs = [];
  for (const text of texts) {
    const box = boundsOf(text);
    const near = runs.filter((run) => run.some((member) => boxGapPx(boundsOf(member), box) <= TALK_RUN_GAP_PX));
    const joined = [text, ...near.flat()];
    for (const run of near) runs.splice(runs.indexOf(run), 1);
    runs.push(joined);
  }
  return runs;
}

// Summary: blocksOf shall return the blocks to arrange, each `{ids, box}`, in reading order: top to bottom, then left to right.
// Spec: FR-1127, IMPS-698
// Why: A label moves with its shape, so it is in no block; without `figures`, the free texts and Answers form runs too.
// @purity pure
function blocksOf(items, figures) {
  const containerIds = new Set(items.map((item) => item.id));
  const movable = items.filter((item) => !(item.type === "text" && item.containerId && containerIds.has(item.containerId)));
  const byFigure = new Map();
  for (const item of movable) {
    if (!item.figure || (figures !== null && !figures.includes(item.figure))) continue;
    if (!byFigure.has(item.figure)) byFigure.set(item.figure, []);
    byFigure.get(item.figure).push(item);
  }
  for (const figure of figures || []) {
    if (!byFigure.has(figure)) throw new AppError("UnknownFigure", 409, `no item of figure ${figure} is on the Board`, { figure });
  }
  const groups = [...byFigure.values()];
  if (figures === null) groups.push(...talkRuns(movable.filter((item) => item.type === "text" && !item.figure && !item.containerId)));
  return groups
    .map((group) => ({ ids: group.map((item) => item.id), box: unionBox(group.map(boundsOf)) }))
    .sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
}

// Summary: arrangePlan shall return `{changes, box}`: one move `{id, deltaXPx, deltaYPx}` per Item of the blocks, and the box after the move.
// Spec: FR-1127, IMPS-698
// Why: The rows start at the top left of the blocks. The width of a row is the width that the ratio gives for the area of
// all blocks, each with its gap; a row takes blocks from left to right until the next block would pass that width, and
// holds at least one.
// @purity pure
function arrangePlan(items, { ratio, figures, gapPx }) {
  const blocks = blocksOf(items, figures);
  if (blocks.length === 0) return { changes: [], box: { x: 0, y: 0, width: 0, height: 0 } };
  const start = unionBox(blocks.map((block) => block.box));
  const area = blocks.reduce((sum, block) => sum + (block.box.width + gapPx) * (block.box.height + gapPx), 0);
  const rowWidthPx = Math.sqrt(area * ratio);
  const changes = [];
  const placed = [];
  let x = start.x;
  let y = start.y;
  let rowHeightPx = 0;
  for (const block of blocks) {
    const isRowFull = x > start.x && x + block.box.width - start.x > rowWidthPx;
    if (isRowFull) {
      x = start.x;
      y += rowHeightPx + gapPx;
      rowHeightPx = 0;
    }
    const dx = Math.round(x - block.box.x);
    const dy = Math.round(y - block.box.y);
    if (dx !== 0 || dy !== 0) for (const id of block.ids) changes.push({ id, deltaXPx: dx, deltaYPx: dy });
    placed.push({ ...block.box, x: block.box.x + dx, y: block.box.y + dy });
    x += block.box.width + gapPx;
    rowHeightPx = Math.max(rowHeightPx, block.box.height);
  }
  const box = unionBox(placed);
  return { changes, box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) } };
}

module.exports = { DEFAULT_GAP_PX, arrangePlan, blocksOf, parsedArrangeRequest };
