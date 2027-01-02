"use strict";

// Summary: ShowArea (Use Case) shows an area of one Loaded Board as a picture or in the view of the Pages.
// Spec: IMPS-38, FR-275, FR-1143
// Why: The screenshot, the export, and the scroll share the one reading of the area inputs (`resolveArea`).

const { AppError } = require("./app-error");
const { boundsOf, toItems } = require("./board-store");
const { isRegion, overlapsRegion, regionAround, regionOfFigure } = require("./region");

// Spec: FR-275
// Why: The margin around a figure in an export; with none, the outer lines would be cut in half (owner question Q-9).
const EXPORT_FIGURE_MARGIN_PX = 40;
// Spec: FR-1143
const SCROLL_MARGIN_PX = 40;
const SCROLL_TARGET_FIELDS = Object.freeze(["focusId", "figure", "region"]);
const EXPORT_MAX_SCALE = 4;
const EXPORT_FORMATS = Object.freeze(["png", "svg"]);
const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Why: The IHDR chunk follows the signature; the width stands at byte 16 and the height at byte 20.
const PNG_HEAD_BYTES = 24;
// Why: No browser draws a larger canvas.
const MAX_SHOT_SIDE_PX = 16384;

// Summary: pngSizeOf shall return { width, height } of a base64 PNG, or null when its head is no PNG.
// Spec: IMPS-40, IMPS-386
// @purity pure
function pngSizeOf(base64) {
  const head = Buffer.from(String(base64).slice(0, 64), "base64");
  if (head.length < PNG_HEAD_BYTES || PNG_SIGNATURE.some((byte, index) => head[index] !== byte)) return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

// Summary: resolveArea shall turn the area inputs of a tool into `{region, elementIds}`; `region` null is the whole Board.
// Spec: IMPS-38, FR-256, FR-257, IMPS-43, IMPS-44, FR-620, IMPS-227, FR-622, FR-825, ADR-019, FR-118, FR-527
// Why: This is the only place that reads `focusId`, `region`, `figure`, and `excludedIds`. `items` is toItems of the Board.
// Why: The choice by the boxes of FR-118 takes a label inside a chosen shape and the shape around a chosen label (FR-527).
// @purity pure
function resolveArea(items, { focusId = null, region = null, figure = null, excludedIds = null }, figureMarginPx = EXPORT_FIGURE_MARGIN_PX) {
  const inside = (area) => items.filter((item) => overlapsRegion(boundsOf(item), area));
  let area = null;
  let chosen = items;
  if (region !== null) {
    if (!isRegion(region)) throw new AppError("InvalidRegion", 400, "region needs x and y, and width and height above 0");
    area = { x: region.x, y: region.y, width: region.width, height: region.height };
    chosen = inside(area);
  } else if (figure !== null) {
    const box = regionOfFigure(items, figure);
    if (!box) throw new AppError("UnknownFigure", 409, `no item of figure ${figure} is on the Board`, { figure });
    area = {
      x: box.x - figureMarginPx, y: box.y - figureMarginPx,
      width: box.width + 2 * figureMarginPx, height: box.height + 2 * figureMarginPx,
    };
    chosen = items.filter((item) => item.figure === figure);
  } else if (focusId !== null) {
    const focus = items.find((item) => item.id === focusId);
    if (!focus) throw new AppError("JobFailed", 502, `no item ${focusId} is on the Board`);
    area = regionAround(focus, items);
    chosen = inside(area);
  }
  const left = new Set(Array.isArray(excludedIds) ? excludedIds : []);
  // Why: A label goes with its container, as everywhere else.
  const elementIds = chosen.filter((item) => !left.has(item.id) && !left.has(item.containerId)).map((item) => item.id);
  return { region: area, elementIds };
}

// Summary: createShowArea shall return the screenshot, the export, and the scroll of one Loaded Board.
// Why: `boardIdOf()` gives the current Board ID for the name of a screenshot file. `syncPages` and `handOutJobs` are SyncPages and
// HandOutJobs of the Board. The port `store.writePictureFileIn(folder, fileName, base64)` (board-folder-file-store.js) writes the
// screenshot file and returns its path, so this Use Case imports no Adapter.
// @purity non-pure
function createShowArea({ elements, syncPages, handOutJobs, svgLinks, store, config, clock, boardIdOf }) {
  const boardItems = () => toItems(elements);

  // Spec: IMPS-38, IMPS-40, IMPS-41, IMPS-42
  // @purity non-pure
  async function takeScreenshot({ focusId = null, region = null, scale = 1 } = {}) {
    syncPages.throwIfNoPage();
    const { png } = await handOutJobs.requestScreenshot(resolveArea(boardItems(), { focusId, region }).region, scale).done;
    const size = pngSizeOf(png);
    if (!size || Math.min(size.width, size.height) < 1 || Math.max(size.width, size.height) > MAX_SHOT_SIDE_PX) throw new AppError("JobFailed", 502, "the page did not send a PNG image");
    return { path: store.writePictureFileIn(config.screenshotDir, `shot-${boardIdOf()}-${clock.now()}.png`, png) };
  }

  // Summary: scrollView shall ask every Page of the Board to scroll to the area of exactly one of `focusId`, `figure`, and `region`.
  // Spec: FR-1143, FR-1144, IMPS-700
  // @purity non-pure
  function scrollView(body) {
    const given = SCROLL_TARGET_FIELDS.filter((field) => body[field] !== undefined);
    if (given.length !== 1) throw new AppError("InvalidRegion", 400, "give exactly one of focusId, figure, and region");
    if (body.focusId !== undefined && !(elements.has(body.focusId) && !elements.get(body.focusId).isDeleted)) {
      throw new AppError("UnknownItem", 409, `not on the Board: ${body.focusId}`, { ids: [String(body.focusId)] });
    }
    const { region } = resolveArea(boardItems(), { focusId: body.focusId, figure: body.figure, region: body.region }, SCROLL_MARGIN_PX);
    syncPages.sendScroll(region);
    return { openPageCount: syncPages.openPageCount() };
  }

  // Summary: exportArea shall return the picture of the chosen Items, with the links to the original SVG files for `svg`.
  // Spec: FR-275, FR-825, IMPS-386, IMPS-426
  // @purity non-pure
  async function exportArea({ format, region = null, figure = null, excludedIds = null, scale = 1 } = {}) {
    if (!EXPORT_FORMATS.includes(format)) throw new AppError("InvalidFormat", 400, "format must be png or svg");
    if (!Number.isFinite(scale) || scale < 1 || scale > EXPORT_MAX_SCALE) {
      throw new AppError("InvalidScale", 400, `scale must be a number from 1 to ${EXPORT_MAX_SCALE}`);
    }
    syncPages.throwIfNoPage();
    const area = resolveArea(boardItems(), { region, figure, excludedIds });
    const fileIds = area.elementIds.map((elementId) => elements.get(elementId).fileId).filter(Boolean);
    const { png, svg } = await handOutJobs.requestExport({ format, ...area, scale }).done;
    if (format === "svg") {
      if (svg === "") throw new AppError("JobFailed", 502, "the page did not send an SVG image");
      return { svg, originalSvgFiles: svgLinks.linksOf(fileIds) };
    }
    const size = pngSizeOf(png);
    if (!size) throw new AppError("JobFailed", 502, "the page did not send a PNG image");
    return { png, ...size };
  }

  return Object.freeze({ takeScreenshot, scrollView, exportArea });
}

module.exports = { EXPORT_FIGURE_MARGIN_PX, createShowArea, pngSizeOf, resolveArea };
