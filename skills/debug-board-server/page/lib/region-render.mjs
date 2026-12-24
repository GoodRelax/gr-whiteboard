// Summary: RegionRender (Entity) shall give the options with which the Page draws a Screenshot and an export.
// Spec: FR-787, FR-994, FR-995, IMPS-356, IMPS-357, IMPS-358, ADR-019

// Spec: FR-529
// Why: Room around the drawing, so rough strokes and labels at the edge are not cut.
export const EXPORT_PADDING_PX = 40;
const SHOT_MAX_PX = 2000;
// Why: A small board is drawn at up to twice its size, so its texts stay sharp.
const SHOT_MAX_SCALE = 2;
const EXPORT_MAX_PX = 8000;

// Summary: frameOf shall return a frame object of the size of a Region, which never enters the scene.
// Spec: IMPS-357
// @purity pure
function frameOf(region) {
  return {
    id: "grwb-region", type: "frame", name: null, x: region.x, y: region.y, width: region.width, height: region.height,
    angle: 0, strokeColor: "transparent", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid",
    roughness: 0, roundness: null, opacity: 100, seed: 1, version: 1, versionNonce: 0, index: null, isDeleted: false,
    groupIds: [], frameId: null, boundElements: null, updated: 1, link: null, locked: false,
  };
}

// Summary: exportOptionsOf shall return the options of `exportToBlob` and `exportToSvg` that the area of a Job needs.
// Spec: FR-787, FR-994, FR-995, IMPS-358, FR-619
// Why: `exportingFrame` ignores `exportPadding`, so the padding stands only without a Region.
// Why: The options name each value of the state of Excalidraw that counts, so a setting of a Person never changes a picture.
// @purity pure
export function exportOptionsOf(job, appState) {
  return {
    appState: {
      ...appState,
      exportBackground: true,
      viewBackgroundColor: "#ffffff",
      exportEmbedScene: false,
      exportWithDarkMode: false,
      theme: "light",
      exportScale: 1,
    },
    ...(job.region ? { exportingFrame: frameOf(job.region) } : { exportPadding: EXPORT_PADDING_PX }),
  };
}

// Summary: elementsOfJob shall return the Elements of the scene that a Job draws: those of `elementIds`, or all of them.
// Spec: IMPS-356
// @purity pure
export function elementsOfJob(job, elements) {
  if (!Array.isArray(job.elementIds)) return elements;
  const wanted = new Set(job.elementIds);
  return elements.filter((element) => wanted.has(element.id) || wanted.has(element.containerId));
}

// Summary: pictureSizeOf shall return `{width, height, scale}` of the PNG of a Job for a drawing of the given size.
// Spec: FR-403, FR-123, FR-825
// @purity pure
export function pictureSizeOf(job, width, height) {
  const longSide = Math.max(width, height, 1);
  const wanted = Number(job.scale) > 0 ? Number(job.scale) : 1;
  const scale = job.jobKind === "export"
    ? Math.min(wanted, EXPORT_MAX_PX / longSide)
    : wanted * Math.min(SHOT_MAX_SCALE, SHOT_MAX_PX / longSide);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}
