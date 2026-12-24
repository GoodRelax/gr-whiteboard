// Summary: ClaudeJobs (Framework) shall run the Jobs of Claude on the Leader Page: Answers, pictures, Skeletons, edits, Mermaid, and imports.
// Spec: FR-399, FR-403, FR-415, FR-426, IMPS-35, IMPS-36, IMPS-37, IMPS-98
// Why: Each runner reads the scene only after its last wait, then plans and writes in one step, so a change of the Person during
// the wait is not written over (R4).

import { convertToExcalidrawElements, exportToBlob, exportToSvg, getCommonBounds } from "@excalidraw/excalidraw";
import { ANSWER_FONT_SIZE, ANSWER_MARK, CLAUDE_COLOR, CLAUDE_MARK, SHAPE_TYPES } from "./board-look.mjs";
import {
  boxOf, editPlanOf, fittedLabelsOf, fontTextsOfEdit, freeSpaceShiftOf, mergedBoundElementsOf, sizeFromPoints, versionFloorOf,
} from "./edit-plan.mjs";
import { boardSkeleton, mermaidLookOf, mermaidOptionsOf } from "./mermaid-look.mjs";
import { elementsOfJob, exportOptionsOf, pictureSizeOf } from "./region-render.mjs";
import { svgSizeOf, svgWithSize } from "./svg-size.mjs";
import { TEXT_MEASURE, loadFonts, measureAnswer } from "./text-measure.mjs";

const MERMAID_PNG_MAX_PX = 2000;
// Why: Draw the picture at up to twice its size, so it stays sharp when a Person zooms in.
const MERMAID_PNG_SCALE = 2;
// Why: A picture whose size the browser does not know is drawn at this size.
const PICTURE_FALLBACK_SIZE = Object.freeze({ width: 800, height: 600 });
const MERMAID_FRAME_TYPES = Object.freeze(["frame", "magicframe"]);

// Summary: jobError shall return an Error with an error code of the Job result.
// @purity pure
export function jobError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

// @purity pure
async function sha1Hex(text) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// @purity non-pure
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    // @purity non-pure
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// Summary: svgToPng shall return the PNG data URL of an SVG data URL, drawn on a background color or on nothing.
// Why: The Server refuses SVG files (FR-083), so a Mermaid picture becomes a PNG file (FR-095).
// @purity non-pure
async function svgToPng(svgDataUrl, widthPx, heightPx, backgroundColor) {
  const image = new Image();
  image.src = svgDataUrl;
  await image.decode();
  const width = widthPx || image.naturalWidth || PICTURE_FALLBACK_SIZE.width;
  const height = heightPx || image.naturalHeight || PICTURE_FALLBACK_SIZE.height;
  const scale = Math.min(MERMAID_PNG_SCALE, MERMAID_PNG_MAX_PX / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  if (backgroundColor.isFilled) {
    context.fillStyle = backgroundColor.color;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const dataUrl = canvas.toDataURL("image/png");
  if (!dataUrl.startsWith("data:image/png;base64,")) throw new Error("the canvas gave no PNG");
  return dataUrl;
}

// Summary: sizeOfPicture shall return the natural size of a picture of a data URL.
// @purity non-pure
async function sizeOfPicture(dataUrl) {
  const image = new Image();
  image.src = dataUrl;
  try {
    await image.decode();
  } catch {
    throw jobError("ImportUnsupported", "the browser cannot draw this picture");
  }
  return { width: image.naturalWidth, height: image.naturalHeight };
}

// Summary: pngOfSvg shall return `{dataURL, width, height}` of the PNG of an SVG data URL, in the size of FR-835.
// @purity non-pure
async function pngOfSvg(dataUrl) {
  const bytes = Uint8Array.from(atob(dataUrl.split(",")[1] || ""), (char) => char.charCodeAt(0));
  const text = new TextDecoder().decode(bytes);
  const found = svgSizeOf(text, window.innerWidth);
  if (!found.isSizeFound) throw jobError("ImportUnsupported", "the SVG has a width or a height of zero or less, or no root");
  const sized = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgWithSize(text, found.size))}`;
  try {
    return { dataURL: await svgToPng(sized, found.size.width, found.size.height, { isFilled: false }), ...found.size };
  } catch (error) {
    throw jobError("ImportUnsupported", `the browser cannot draw this SVG (${error && error.message})`);
  }
}

// @purity pure
function isPersonText(element) {
  const kind = element.customData && element.customData.grwbKind;
  return element.type === "text" && !element.isDeleted && kind !== ANSWER_MARK && kind !== CLAUDE_MARK;
}

// Summary: placedInFreeSpace shall return `{elements, shift}`: the new Elements of a drawing moved down below the texts of Persons, and
// `{isShifted: true, drawingStartPoint}` for a moved drawing or `{isShifted: false}`.
// Spec: FR-1135, FR-1136, IMPS-695
// Why: Only a drawing with a point that the Agent asked moves; the Server chose the place of any other drawing in free space.
// @purity pure
function placedInFreeSpace(job, fresh, scene) {
  if (!job.requestedPoint || fresh.length === 0) return { elements: fresh, shift: { isShifted: false } };
  const freshIds = new Set(fresh.map((element) => element.id));
  const obstacles = [...scene.values()].filter((element) => isPersonText(element) && !freshIds.has(element.id)).map(boxOf);
  const [minX, minY, maxX, maxY] = getCommonBounds(fresh);
  const shiftY = freeSpaceShiftOf({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, obstacles);
  if (shiftY <= 0) return { elements: fresh, shift: { isShifted: false } };
  return {
    elements: fresh.map((element) => ({ ...element, y: element.y + shiftY })),
    shift: { isShifted: true, drawingStartPoint: { x: job.x, y: job.y + shiftY } },
  };
}

// @purity pure
function shiftReplyOf(shift) {
  return shift.isShifted ? { isShiftedToFreeSpace: true, drawingStartPoint: shift.drawingStartPoint } : {};
}

// Summary: createJobRunners shall return the runner of each kind of Job, which works through the ports of the Page.
// Why: `ports` holds the scene and the bookkeeping of app.js: `getApi`, `putInScene`, `putAnswer`, `addFiles`, `showNew`,
// `randomId`, `randomNonce`, and `noteFailure`.
// @purity non-pure
export function createJobRunners(ports) {
  let mermaidModule = null;

  // Spec: FR-399, FR-426, IMPS-35, IMPS-36, IMPS-37
  // @purity non-pure
  async function writeAnswer(job) {
    await loadFonts([{ text: job.text, fontSize: ANSWER_FONT_SIZE }], ports.noteFailure);
    const made = measureAnswer(job.text, job.x, job.y, job.lineHeight);
    const element = ports.putAnswer(made);
    return { elements: [element] };
  }

  // Summary: drawPicture shall draw the area of a `screenshot` or `export` Job.
  // Spec: FR-403, FR-123, FR-275, FR-787, FR-826, FR-827, FR-994, FR-995, IMPS-356, IMPS-357, IMPS-406
  // @purity non-pure
  async function drawPicture(job) {
    const api = ports.getApi();
    const texts = elementsOfJob(job, api.getSceneElements()).filter((element) => element.type === "text");
    // Why: A text whose font is not loaded yet is drawn with nothing.
    await loadFonts(texts, ports.noteFailure);
    const elements = elementsOfJob(job, api.getSceneElements());
    if (elements.length === 0) throw new Error("the board has nothing to draw in this area");
    const options = { elements, files: api.getFiles(), ...exportOptionsOf(job, api.getAppState()) };
    // Why: The serializer of the browser writes valid XML; the HTML form of the same SVG can hold entities that no XML reader knows.
    // Spec: FR-1015, IMPS-704
    if (job.format === "svg") return { svg: new XMLSerializer().serializeToString(await exportToSvg({ ...options, skipInliningFonts: true })) };
    const blob = await exportToBlob({ ...options, mimeType: "image/png", getDimensions: (width, height) => pictureSizeOf(job, width, height) });
    return { png: await blobToBase64(blob) };
  }

  // Spec: FR-461, IMPS-95
  // @purity pure
  function toSkeleton(skeleton, origin, freeLineHeight) {
    const out = { ...skeleton, x: skeleton.x + origin.x, y: skeleton.y + origin.y, strokeColor: skeleton.strokeColor || CLAUDE_COLOR };
    if (skeleton.type === "text" && freeLineHeight > 0) out.lineHeight = freeLineHeight;
    if (skeleton.label) out.label = { ...skeleton.label, strokeColor: skeleton.label.strokeColor || out.strokeColor };
    return out;
  }

  // Summary: aboveTombstone shall return the Element with a version above the floor of a deleted Element of the same id.
  // Spec: FR-930, IMPS-99
  // @purity non-pure
  function aboveTombstone(element, floor) {
    if (floor === 0 || element.version > floor) return element;
    return { ...element, version: floor + 1, versionNonce: ports.randomNonce() };
  }

  // Spec: FR-460, FR-930, FR-119, FR-454, FR-1135, IMPS-695
  // @purity non-pure
  async function drawSkeletons(job) {
    const origin = { x: job.x, y: job.y };
    // Why: Skeletons without an id get one here, so the reply can list one id per Skeleton.
    const skeletons = job.elements.map((skeleton) => toSkeleton({ ...skeleton, id: skeleton.id || ports.randomId() }, origin, job.lineHeight));
    await loadFonts(skeletons.flatMap((skeleton) => (skeleton.type === "text" ? [skeleton] : skeleton.label ? [skeleton.label] : [])), ports.noteFailure);
    const scene = new Map(ports.getApi().getSceneElementsIncludingDeleted().map((element) => [element.id, element]));
    // Why: Copies of the Board shapes that arrows bind to: Excalidraw binds only inside its list (FR-460).
    const targets = (job.connectedItemIds || []).map((id) => scene.get(id)).filter(Boolean);
    const copies = targets.map((shape) => ({
      type: SHAPE_TYPES.includes(shape.type) ? shape.type : "rectangle",
      id: shape.id, x: shape.x, y: shape.y, width: shape.width, height: shape.height,
    }));
    const made = convertToExcalidrawElements([...copies, ...skeletons], { regenerateIds: false });
    const madeById = new Map(made.map((element) => [element.id, element]));
    const targetIds = new Set(targets.map((shape) => shape.id));
    const reused = job.reusedElementVersions || {};
    const placed = placedInFreeSpace(job, made.filter((element) => !targetIds.has(element.id)).map(sizeFromPoints), scene);
    const fresh = placed.elements.map(markedAsClaude)
      .map((element) => aboveTombstone(element, versionFloorOf(scene.get(element.id), reused[element.id])));
    const bound = targets.map((shape) => ({ ...shape, boundElements: mergedBoundElementsOf(shape, madeById.get(shape.id)) }));
    const written = ports.putInScene([...fresh, ...bound], { changedIds: new Set(targetIds) });
    ports.showNew("drawing", fresh);
    return { elements: written, ids: skeletons.map((skeleton) => skeleton.id), before: targets, ...shiftReplyOf(placed.shift) };
  }

  // Spec: FR-117, FR-484
  // @purity non-pure
  async function editElements(job) {
    const sceneBeforeFonts = new Map(ports.getApi().getSceneElementsIncludingDeleted().map((element) => [element.id, element]));
    await loadFonts(fontTextsOfEdit(sceneBeforeFonts, job.changes), ports.noteFailure);
    const scene = new Map(ports.getApi().getSceneElementsIncludingDeleted().map((element) => [element.id, element]));
    const planned = editPlanOf(scene, job.changes, TEXT_MEASURE);
    const before = [...planned.keys()].map((id) => scene.get(id));
    const written = ports.putInScene([...planned.values()], { changedIds: new Set(planned.keys()) });
    return { elements: written, before };
  }

  // Why: Loads @excalidraw/mermaid-to-excalidraw once, at the first mermaid Job (spec 3.6, NFR-009).
  // @purity non-pure
  function loadMermaid() {
    if (mermaidModule === null) {
      mermaidModule = import("@excalidraw/mermaid-to-excalidraw").catch((error) => {
        // @purity non-pure
        mermaidModule = null;
        throw error;
      });
    }
    return mermaidModule;
  }

  // Spec: FR-483
  // @purity non-pure
  async function mermaidPng(file, widthPx, heightPx) {
    try {
      return await svgToPng(file.dataURL, widthPx, heightPx, { isFilled: true, color: "#ffffff" });
    } catch (error) {
      throw jobError("MermaidUnsupported", `this Mermaid type gives a picture, and the browser could not make a PNG of it (${error && error.message})`);
    }
  }

  // Spec: FR-095, FR-116, FR-264, FR-475, FR-522, IMPS-106, IMPS-107, IMPS-108, FR-1135, FR-1141, FR-1142, IMPS-695, IMPS-697
  // @purity non-pure
  async function drawMermaid(job) {
    const look = mermaidLookOf(job);
    let lib;
    try {
      lib = await loadMermaid();
    } catch (error) {
      throw new Error(`cannot load Mermaid from esm.sh: ${error && error.message}`);
    }
    // Why: Mermaid measures with these fonts, so they must be there first (IMPS-107).
    await loadFonts([{ text: job.source, fontFamily: look.text.fontFamily, fontSize: ANSWER_FONT_SIZE }], ports.noteFailure);
    let parsed;
    try {
      parsed = await lib.parseMermaidToExcalidraw(job.source, mermaidOptionsOf(look.fontFamilyCss));
    } catch (error) {
      throw jobError("MermaidError", String((error && (error.message || error.str)) || error));
    }
    const skeletons = (parsed.elements || []).filter((skeleton) => !MERMAID_FRAME_TYPES.includes(skeleton.type))
      .map((skeleton) => boardSkeleton(skeleton, look));
    const files = [];
    for (const skeleton of skeletons) {
      if (skeleton.type !== "image") continue;
      const file = parsed.files && parsed.files[skeleton.fileId];
      if (!file) throw jobError("MermaidUnsupported", "the picture of the diagram is missing");
      const dataURL = file.mimeType === "image/png" ? file.dataURL : await mermaidPng(file, skeleton.width, skeleton.height);
      const id = await sha1Hex(dataURL);
      files.push({ id, mimeType: "image/png", dataURL, created: Date.now() });
      skeleton.fileId = id;
    }
    // Why: Measure once to learn the fonts, load them, then measure with them (as IMPS-34).
    const firstTry = convertToExcalidrawElements(skeletons, { regenerateIds: true });
    await loadFonts(firstTry.filter((element) => element.type === "text"), ports.noteFailure);
    const made = fittedLabelsOf(convertToExcalidrawElements(skeletons, { regenerateIds: true }), TEXT_MEASURE);
    if (made.length === 0) throw jobError("MermaidError", "the diagram has no elements");
    // Why: Move the drawing so that its top left corner is at the Origin (4.11.4).
    const [minX, minY] = getCommonBounds(made);
    const shiftX = job.x - minX;
    const shiftY = job.y - minY;
    const atOrigin = made.map((element) => markedAsClaude({
      ...element, ...look.shape, x: element.x + shiftX, y: element.y + shiftY, frameId: null, ...(element.type === "image" ? { status: "saved" } : {}),
    }));
    const placed = placedInFreeSpace(job, atOrigin, new Map(ports.getApi().getSceneElementsIncludingDeleted().map((element) => [element.id, element])));
    if (files.length > 0) ports.addFiles(files);
    const written = ports.putInScene(placed.elements, { changedIds: new Set() });
    ports.showNew("drawing", written);
    return { elements: written, files, before: [], ...shiftReplyOf(placed.shift) };
  }

  // Summary: importPicture shall place a PNG or an SVG file as one image Element; an SVG becomes a PNG first.
  // Spec: FR-278, FR-279, FR-832, FR-843, IMPS-391, IMPS-395, IMPS-396, IMPS-397, IMPS-398, IMPS-399, IMPS-400, IMPS-403
  // Why: The Server takes no SVG file (FR-083), because an SVG file can hold scripts and links.
  // @purity non-pure
  async function importPicture(job) {
    const picture = job.mimeType === "image/svg+xml" ? await pngOfSvg(job.dataUrl) : { dataURL: job.dataUrl, ...(await sizeOfPicture(job.dataUrl)) };
    const { dataURL, width, height } = picture;
    const file = { id: await sha1Hex(dataURL), mimeType: "image/png", dataURL, created: Date.now() };
    const [made] = convertToExcalidrawElements([{ type: "image", fileId: file.id, x: job.at.x, y: job.at.y, width, height }], { regenerateIds: true });
    const element = markedAsClaude({ ...made, width, height, status: "saved" });
    ports.addFiles([file]);
    const written = ports.putInScene([element], { changedIds: new Set() });
    ports.showNew("drawing", written);
    return { elements: written, files: [file], before: [] };
  }

  return Object.freeze({
    answer: writeAnswer,
    screenshot: drawPicture,
    export: drawPicture,
    draw: drawSkeletons,
    edit: editElements,
    mermaid: drawMermaid,
    import: importPicture,
  });
}

// Summary: markedAsClaude shall return the Element with no link and with the mark of an Item of Claude.
// @purity pure
export function markedAsClaude(element) {
  return { ...element, link: null, customData: { ...(element.customData || {}), grwbKind: CLAUDE_MARK } };
}
