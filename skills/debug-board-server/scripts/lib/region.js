"use strict";

// Summary: Region (Entity) turns a figure or an Item into an area of the Board and tells which boxes fall in an area.

const { boundsOf } = require("./board-store");

// Spec: FR-257
const FIGURE_MARGIN_PX = 40;
// Spec: FR-622
const AROUND_WIDTH_PX = 1600;
const AROUND_HEIGHT_PX = 1000;

// Spec: FR-256, FR-621
// Why: A region is `{x, y, width, height}` of Board coordinates with a width and a height above 0.
// @purity pure
function isRegion(value) {
  return value !== null && typeof value === "object"
    && ["x", "y", "width", "height"].every((field) => Number.isFinite(value[field]))
    && value.width > 0 && value.height > 0;
}

// Why: The box around many boxes; null for none.
// @purity pure
function unionBox(boxes) {
  if (boxes.length === 0) return null;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  return Object.freeze({ x: left, y: top, width: right - left, height: bottom - top });
}

// Spec: FR-257, FR-625
// Why: The box of every Item of the figure (arrows and lines by their points, FR-119); null when no Item
// of the Board has the figure id.
// @purity pure
function regionOfFigure(items, figureId) {
  return unionBox(items.filter((item) => item.figure === figureId).map(boundsOf));
}

// Spec: FR-257, FR-622
// Why: With `items` given and the Item in a figure, the area is the box of the whole figure plus 40 px on
// each side; else the fixed box of 1600 x 1000 px around the center of the Item.
// @purity pure
function regionAround(item, items = []) {
  const figure = item.figure ? regionOfFigure(items, item.figure) : null;
  if (figure) {
    return Object.freeze({
      x: figure.x - FIGURE_MARGIN_PX, y: figure.y - FIGURE_MARGIN_PX,
      width: figure.width + 2 * FIGURE_MARGIN_PX, height: figure.height + 2 * FIGURE_MARGIN_PX,
    });
  }
  const box = boundsOf(item);
  return Object.freeze({
    x: box.x + box.width / 2 - AROUND_WIDTH_PX / 2, y: box.y + box.height / 2 - AROUND_HEIGHT_PX / 2,
    width: AROUND_WIDTH_PX, height: AROUND_HEIGHT_PX,
  });
}

// Spec: FR-256, FR-620
// Why: The region is half-open, from `x` up to but not with `x + width`; the box is closed, so a box of no
// size (a point) or a box that ends on the left or top edge of the region still overlaps it, and a box
// that starts on the right or bottom edge does not.
// @purity pure
function overlapsRegion(box, region) {
  return box.x < region.x + region.width && box.x + box.width >= region.x
    && box.y < region.y + region.height && box.y + box.height >= region.y;
}

// Spec: IMPS-238
// Why: A box as a region for the overlap test: a line that is flat across has no height, so it gets 1 px,
// else nothing could ever overlap it.
// @purity pure
function regionOfBox(box) {
  return Object.freeze({ x: box.x, y: box.y, width: Math.max(box.width, 1), height: Math.max(box.height, 1) });
}

// Spec: IMPS-238, FR-950
// Why: The Items of other Operations and of Persons whose box a new Item overlaps. A bound text counts as
// its container, and an arrow end does not overlap the Item that the arrow binds to. Returns the ids in the
// order of `items`, each once; the caller cuts the list to 5 for the reply.
// @purity pure
function overlapsOf(newItems, items) {
  const newIds = new Set(newItems.map((item) => item.id));
  const byId = new Map(items.map((item) => [item.id, item]));
  const ownerOf = (item) => (item.containerId && byId.has(item.containerId) ? item.containerId : item.id);
  const hits = new Set();
  for (const newItem of newItems) {
    const box = boundsOf(newItem);
    const bound = new Set([newItem.startId, newItem.endId].filter(Boolean));
    for (const item of items) {
      const owner = ownerOf(item);
      if (newIds.has(item.id) || newIds.has(owner) || bound.has(owner) || hits.has(owner)) continue;
      if (overlapsRegion(box, regionOfBox(boundsOf(item)))) hits.add(owner);
    }
  }
  return Object.freeze([...items.map((item) => item.id).filter((id) => hits.has(id))]);
}

module.exports = { isRegion, regionOfFigure, regionAround, overlapsRegion, overlapsOf, unionBox };
