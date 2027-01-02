// Summary: SceneImport (Entity) shall read a drawing that a Person pastes or drops, and clean it before it reaches the scene.
// Spec: FR-985, FR-986, FR-1008, FR-1010, FR-1011, FR-1012, FR-1013, FR-1014, IMPS-560, IMPS-561

import { countTextOf, megabytesTextOf, textOf } from "./ui-text.mjs";
import {
  MAX_DATA_URL_CHARS, MAX_POINTS, MAX_UTF8_BYTES_PER_CHARACTER, MAX_UTF8_BYTES_PER_UTF16_UNIT, PASTE_LIMITS,
} from "./size-limits.mjs";

export { PASTE_LIMITS };

const FIGURE_START = /^!\[[^\]]*\]\(\s*<?data:image\/svg\+xml;base64,/;
const JSON_TYPES = Object.freeze(["excalidraw/clipboard", "excalidraw"]);
const SCENE_MIME = "application/vnd.excalidraw+json";
const SVG_PAYLOAD = /<!-- payload-start -->\s*([\s\S]+?)\s*<!-- payload-end -->/;
const SVG_PAYLOAD_VERSION = /<!-- payload-version:(\d+) -->/;
const CHUNK_BYTES = 8192;
const SCENE_HEAD = /"type"\s*:\s*"excalidraw(?:\/clipboard)?"/;
const HEAD_CHARS = 4096;
const PNG_SIGNATURE = Object.freeze([137, 80, 78, 71, 13, 10, 26, 10]);

// Spec: FR-989, FR-1011
// Why: These lists and the shape are those of `element-shape.js` and `board-files.js` on the Server; a unit test compares both.
const KNOWN_TYPES = Object.freeze([
  "rectangle", "ellipse", "diamond", "text", "arrow", "line", "freedraw", "image", "frame", "magicframe", "embeddable", "iframe",
]);
export const REFUSED_IN_JSON = Object.freeze(["frame", "magicframe", "embeddable", "iframe"]);
// Spec: FR-1080
// Why: A drawing of a file keeps its frames, because a Person may draw one (FR-1045 refuses the other two).
export const REFUSED_IN_FILE = Object.freeze(["embeddable", "iframe"]);
const MARK_KEYS = Object.freeze(["grwbKind", "grwbFigure", "grwbMermaidKind"]);
const IMAGE_TYPES = Object.freeze(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const FILE_ID = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_ID_CHARS = 64;
const MAX_VERSION = 1e12;
const MAX_COORDINATE_PX = 1e9;
const GEOMETRY_FIELDS = Object.freeze(["x", "y", "width", "height", "angle"]);
const NUMBER_FIELDS = Object.freeze(["updated", "strokeWidth", "roughness", "opacity", "fontSize", "fontFamily", "lineHeight"]);
const TEXT_FIELDS = Object.freeze([
  "text", "originalText", "containerId", "frameId", "fileId", "link", "index", "strokeColor", "backgroundColor", "fillStyle", "strokeStyle",
  "textAlign", "verticalAlign", "startArrowhead", "endArrowhead",
]);

// Section: The kind of a pasted text

// @purity pure
function parsedJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// @purity pure
function isScene(data) {
  return data !== null && typeof data === "object" && JSON_TYPES.includes(data.type) && Array.isArray(data.elements);
}

// Summary: pasteKindOf shall return `{kind: "figure", svgText}`, `{kind: "json", scene}`, `{kind: "plain"}`, or `{kind: "refused", reason}`.
// Spec: FR-303, FR-795, FR-1008, FR-1010, FR-972, IMPS-560
// @purity pure
export function pasteKindOf(text) {
  const trimmed = text.trim();
  const figure = FIGURE_START.exec(trimmed.slice(0, HEAD_CHARS));
  if (figure && trimmed.endsWith(")")) {
    if (text.length > PASTE_LIMITS.figureChars) return { kind: "refused", reason: "figureChars" };
    const base64 = /^[A-Za-z0-9+/=]*/.exec(trimmed.slice(figure[0].length))[0];
    const svgText = utf8OfBase64(base64);
    return svgText === null ? { kind: "refused", reason: "malformed" } : { kind: "figure", svgText };
  }
  const scene = trimmed.startsWith("{") ? parsedJson(trimmed) : null;
  if (isScene(scene)) return { kind: "json", scene };
  return text.length > PASTE_LIMITS.plainChars ? { kind: "refused", reason: "plainChars" } : { kind: "plain" };
}

// Section: The scene inside a picture

// @purity pure
function bytesOfBase64(base64) {
  try {
    return Uint8Array.from(atob(base64.replace(/\s+/g, "")), (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

// @purity pure
function utf8OfBase64(base64) {
  const bytes = bytesOfBase64(base64);
  return bytes === null ? null : new TextDecoder().decode(bytes);
}

// Summary: byteTextOf shall return a text with one character for each byte.
// Why: The packed scene is such a text. A TextDecoder for "latin1" reads the bytes 128 to 159 as other characters.
// @purity pure
function byteTextOf(bytes) {
  const parts = [];
  for (let at = 0; at < bytes.length; at += CHUNK_BYTES) parts.push(String.fromCharCode(...bytes.subarray(at, at + CHUNK_BYTES)));
  return parts.join("");
}

// Summary: payloadOfSvg shall return `{kind: "payload", text}` with the packed scene in an SVG text, `{kind: "none"}` for a picture
// with no scene, or `{kind: "malformed"}` for a scene that cannot be read.
// Why: The first version of the payload holds UTF-8, and the later ones hold one character for each byte.
// @purity pure
function payloadOfSvg(svgText) {
  if (!svgText.includes(`payload-type:${SCENE_MIME}`)) return { kind: "none" };
  const found = SVG_PAYLOAD.exec(svgText);
  const bytes = found ? bytesOfBase64(found[1]) : null;
  if (bytes === null) return { kind: "malformed" };
  const version = SVG_PAYLOAD_VERSION.exec(svgText);
  return { kind: "payload", text: version === null || version[1] === "1" ? new TextDecoder().decode(bytes) : byteTextOf(bytes) };
}

// Summary: payloadOfPng shall return the packed scene in the text chunk of a PNG, or null for a picture with no scene.
// @purity pure
function payloadOfPng(bytes) {
  if (PNG_SIGNATURE.some((value, i) => bytes[i] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = PNG_SIGNATURE.length;
  while (at + 8 <= bytes.length) {
    const length = view.getUint32(at);
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (byteTextOf(bytes.subarray(at + 4, at + 8)) === "tEXt") {
      const end = body.indexOf(0);
      if (end > 0 && byteTextOf(body.subarray(0, end)) === SCENE_MIME) return byteTextOf(body.subarray(end + 1));
    }
    at += length + 12;
  }
  return null;
}

// Summary: inflatedText shall return the text of packed bytes, or null as soon as it is above the limit.
// Spec: IMPS-367
// Why: A small file can inflate to many GB, so the size is counted on the way and not at the end.
// @purity non-pure
async function inflatedText(bytes, maxBytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const decoder = new TextDecoder();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(decoder.decode(value, { stream: true }));
  }
  return parts.join("") + decoder.decode();
}

// Summary: sceneOfPayload shall return `{kind: "scene", scene}` or `{kind: "refused", reason}` of a packed scene.
// Spec: FR-796, FR-988, IMPS-367
// Why: Excalidraw packs a scene as JSON `{encoding: "bstring", compressed, encoded}`; an old file holds the scene as it is.
// @purity non-pure
async function sceneOfPayload(payload, maxBytes) {
  let data = parsedJson(payload);
  if (data !== null && typeof data === "object" && typeof data.encoded === "string") {
    const bytes = Uint8Array.from(data.encoded, (char) => char.charCodeAt(0));
    let text = null;
    try {
      if (data.compressed) text = await inflatedText(bytes, maxBytes);
      else if (bytes.length <= maxBytes) text = new TextDecoder().decode(bytes);
    } catch {
      return { kind: "refused", reason: "malformed" };
    }
    if (text === null) return { kind: "refused", reason: "sceneBytes" };
    data = parsedJson(text);
  }
  return isScene(data) ? { kind: "scene", scene: data } : { kind: "refused", reason: "malformed" };
}

// Summary: sceneOfSvg shall return the scene of an SVG text, `{kind: "none"}` for a picture with no scene, or a refusal.
// Spec: FR-796, FR-973
// @purity non-pure
export async function sceneOfSvg(svgText, maxBytes = PASTE_LIMITS.sceneBytes) {
  const payload = payloadOfSvg(svgText);
  if (payload.kind === "none") return { kind: "none" };
  return payload.kind === "malformed" ? { kind: "refused", reason: "malformed" } : sceneOfPayload(payload.text, maxBytes);
}

// Why: Windows gives no type for a name that it does not know, and Excalidraw then goes by the end of the name.
// @purity pure
function typeOfFile(file) {
  if (file.type) return file.type;
  if (/\.png$/i.test(file.name)) return "image/png";
  return /\.svg$/i.test(file.name) ? "image/svg+xml" : "";
}

// Summary: isPossibleSceneFile shall be true for a file that the Page has to read before Excalidraw gets the drop.
// Spec: FR-295, FR-791, FR-971
// Why: Excalidraw replaces the whole Board with a file that holds a scene. It also tries every file of a type that it does not know.
// @purity pure
export function isPossibleSceneFile(file) {
  if (/\.excalidrawlib$/i.test(file.name) || file.type === "application/vnd.excalidrawlib+json") return false;
  const type = typeOfFile(file);
  return type === "image/png" || type === "image/svg+xml" || !type.startsWith("image/");
}

// Summary: sceneOfFile shall return the scene of a dropped file, `{kind: "none"}` for a file with no scene, or a refusal.
// Spec: FR-791, FR-987, FR-988, IMPS-361
// @purity non-pure
export async function sceneOfFile(file, limits = PASTE_LIMITS) {
  if (typeOfFile(file) === "image/png") {
    const payload = payloadOfPng(new Uint8Array(await file.arrayBuffer()));
    if (payload === null) return { kind: "none" };
    return payload.length > limits.figureChars ? { kind: "refused", reason: "figureChars" } : sceneOfPayload(payload, limits.sceneBytes);
  }
  const isTooLarge = file.size > limits.figureChars * MAX_UTF8_BYTES_PER_CHARACTER;
  const text = await (isTooLarge ? file.slice(0, HEAD_CHARS) : file).text();
  const isSvg = typeOfFile(file) === "image/svg+xml";
  const hasScene = isSvg ? text.includes(`payload-type:${SCENE_MIME}`) : SCENE_HEAD.test(text.slice(0, HEAD_CHARS));
  if (hasScene && (isTooLarge || text.length > limits.figureChars)) return { kind: "refused", reason: "figureChars" };
  if (isSvg) return sceneOfSvg(text, limits.sceneBytes);
  const data = parsedJson(text);
  return isScene(data) ? { kind: "scene", scene: data } : { kind: "none" };
}

// Section: The check of the parts

// @purity pure
function isAbsent(value) {
  return value === undefined || value === null;
}

// @purity pure
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// @purity pure
function isCoordinate(value) {
  return typeof value === "number" && Math.abs(value) <= MAX_COORDINATE_PX;
}

// @purity pure
function isBinding(value) {
  return isAbsent(value) || (isPlainObject(value) && typeof value.elementId === "string");
}

// Summary: isElementShapeAccepted shall be true for an Element that the Server takes by its shape.
// Spec: IMPS-27
// @purity pure
function isElementShapeAccepted(value) {
  if (!isPlainObject(value) || typeof value.type !== "string") return false;
  if (typeof value.id !== "string" || value.id.length === 0 || value.id.length > MAX_ID_CHARS) return false;
  if (!Number.isInteger(value.version) || value.version < 0 || value.version > MAX_VERSION || !Number.isFinite(value.versionNonce)) return false;
  if (GEOMETRY_FIELDS.some((field) => !isAbsent(value[field]) && !isCoordinate(value[field]))) return false;
  if (NUMBER_FIELDS.some((field) => !isAbsent(value[field]) && !Number.isFinite(value[field]))) return false;
  if (TEXT_FIELDS.some((field) => !isAbsent(value[field]) && typeof value[field] !== "string")) return false;
  if (!isAbsent(value.isDeleted) && typeof value.isDeleted !== "boolean") return false;
  if (!isAbsent(value.customData) && !isPlainObject(value.customData)) return false;
  const { points, boundElements, groupIds } = value;
  if (!isAbsent(points) && !(Array.isArray(points) && points.length <= MAX_POINTS
    && points.every((point) => Array.isArray(point) && isCoordinate(point[0]) && isCoordinate(point[1])))) return false;
  if (!isBinding(value.startBinding) || !isBinding(value.endBinding)) return false;
  if (!isAbsent(boundElements)
    && !(Array.isArray(boundElements) && boundElements.every((bound) => isPlainObject(bound) && typeof bound.id === "string"))) return false;
  return isAbsent(groupIds) || (Array.isArray(groupIds) && groupIds.every((group) => typeof group === "string"));
}

// Summary: acceptedFilesOf shall return the image files that the Server takes, by their id.
// Spec: FR-083, FR-986
// Why: A file with no time of creation goes without one, so no made-up time stands for "not known".
// @purity pure
function acceptedFilesOf(files) {
  const accepted = {};
  for (const file of isPlainObject(files) ? Object.values(files) : []) {
    if (!isPlainObject(file) || typeof file.id !== "string" || !FILE_ID.test(file.id) || !IMAGE_TYPES.includes(file.mimeType)) continue;
    if (typeof file.dataURL !== "string" || !file.dataURL.startsWith(`data:${file.mimeType};base64,`) || file.dataURL.length > MAX_DATA_URL_CHARS) continue;
    accepted[file.id] = { id: file.id, mimeType: file.mimeType, dataURL: file.dataURL, ...(Number.isFinite(file.created) ? { created: file.created } : {}) };
  }
  return accepted;
}

// Summary: withoutBoardMarks shall return the Element with no mark and no figure id of a Board.
// Spec: FR-985, IMPS-369
// @purity pure
export function withoutBoardMarks(element) {
  if (!isPlainObject(element.customData) || !MARK_KEYS.some((key) => key in element.customData)) return element;
  const customData = { ...element.customData };
  for (const key of MARK_KEYS) delete customData[key];
  return { ...element, customData };
}

// Spec: FR-1122, IMPS-688
// Why: Excalidraw gives the pasted Elements new ids, so a mark in `customData` tells them; the Page takes the mark off before it sends.
const PASTE_MARK = "grwbPasteMark";

// Summary: withPasteMark shall return the Element with the mark of a pasted figure.
// Spec: FR-1122, IMPS-688
// @purity pure
export function withPasteMark(element) {
  return { ...element, customData: { ...(element.customData || {}), [PASTE_MARK]: true } };
}

// Spec: FR-1122, IMPS-688
// @purity pure
export function hasPasteMark(element) {
  return isPlainObject(element.customData) && Object.hasOwn(element.customData, PASTE_MARK);
}

// Summary: withoutPasteMark shall return the Element without the mark of a pasted figure; an Element with no mark comes back as it is.
// Spec: FR-1122, IMPS-688
// @purity pure
export function withoutPasteMark(element) {
  if (!hasPasteMark(element)) return element;
  const customData = { ...element.customData };
  delete customData[PASTE_MARK];
  return { ...element, customData };
}

// Summary: cutLinks shall return the Element with no reference to an Element that did not come along.
// Why: A copy of a label without its box would else point to an Element that this Board does not have.
// @purity pure
function cutLinks(element, ids) {
  const keepBinding = (binding) => (binding && ids.has(binding.elementId) ? binding : null);
  return {
    ...element,
    containerId: ids.has(element.containerId) ? element.containerId : null,
    frameId: ids.has(element.frameId) ? element.frameId : null,
    boundElements: Array.isArray(element.boundElements) ? element.boundElements.filter((bound) => ids.has(bound.id)) : null,
    ...(element.type === "arrow" || element.type === "line"
      ? { startBinding: keepBinding(element.startBinding), endBinding: keepBinding(element.endBinding) } : {}),
  };
}

// Summary: cleanScene shall return `{elements, files, leftOut}`: the parts that may reach the Board, and what it left out.
// Spec: FR-985, FR-986, FR-989, FR-1011, FR-1012, FR-1013, IMPS-561, FR-1080, FR-1081
// Why: `leftOut` is `{droppedCountByType, droppedCountByReason, clearedLinkCount}`: the dropped Elements of a refused type, the dropped
// Elements by reason (`unknownType`, `imageWithoutFile`, `malformed`), and the kept Elements whose link went.
// Why: A drawing written by hand may have no id and no version; Excalidraw fills them in, so they are no fault here.
// @purity pure
export function cleanScene(scene, refusedTypes) {
  const files = acceptedFilesOf(scene.files);
  const droppedCountByType = {};
  const droppedCountByReason = {};
  let clearedLinkCount = 0;
  const kept = [];
  const countUp = (counts, key) => {
    // @purity non-pure
    counts[key] = (counts[key] || 0) + 1;
  };
  scene.elements.forEach((raw, i) => {
    // @purity non-pure
    if (isPlainObject(raw) && raw.isDeleted === true) return;
    const element = isPlainObject(raw) ? { ...raw, id: raw.id ?? `pasted-${i}`, version: raw.version ?? 1, versionNonce: raw.versionNonce ?? 0 } : raw;
    if (!isElementShapeAccepted(element)) countUp(droppedCountByReason, "malformed");
    else if (!KNOWN_TYPES.includes(element.type)) countUp(droppedCountByReason, "unknownType");
    else if (refusedTypes.includes(element.type)) countUp(droppedCountByType, element.type);
    else if (element.type === "image" && !files[element.fileId]) countUp(droppedCountByReason, "imageWithoutFile");
    else {
      if (!isAbsent(element.link)) clearedLinkCount += 1;
      kept.push({ ...withoutBoardMarks(element), link: null });
    }
  });
  const ids = new Set(kept.map((element) => element.id));
  const used = new Set(kept.filter((element) => element.type === "image").map((element) => element.fileId));
  return {
    elements: kept.map((element) => cutLinks(element, ids)),
    files: Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id))),
    leftOut: { droppedCountByType, droppedCountByReason, clearedLinkCount },
  };
}

// Summary: isAboveBodyLimit shall be true when the Elements do not fit into one request to the Server.
// Spec: FR-1014
// @purity pure
export function isAboveBodyLimit(elements, maxBytes = PASTE_LIMITS.elementBytes) {
  const json = JSON.stringify(elements);
  return json.length > maxBytes || (json.length * MAX_UTF8_BYTES_PER_UTF16_UNIT > maxBytes && new TextEncoder().encode(json).length > maxBytes);
}

// Section: The words for the Person

// Why: The order is the one of the toast; each kind has its text for one and for more.
const LEFT_OUT_TEXT_IDS = Object.freeze([
  ["embeddable", "TXT-78", "TXT-79"], ["iframe", "TXT-80", "TXT-81"], ["frame", "TXT-82", "TXT-83"], ["magicframe", "TXT-84", "TXT-85"],
]);
const DROPPED_REASON_TEXT_IDS = Object.freeze([
  ["unknownType", "TXT-86", "TXT-87"], ["imageWithoutFile", "TXT-88", "TXT-89"], ["malformed", "TXT-90", "TXT-91"],
]);
const REFUSAL_TEXTS = Object.freeze({
  plainChars: ["TXT-92", countTextOf(PASTE_LIMITS.plainChars)],
  figureChars: ["TXT-93", countTextOf(PASTE_LIMITS.figureChars)],
  sceneBytes: ["TXT-94", megabytesTextOf(PASTE_LIMITS.sceneBytes)],
  elementBytes: ["TXT-95", megabytesTextOf(PASTE_LIMITS.elementBytes)],
  malformed: ["TXT-96", ""],
  noScene: ["TXT-97", ""],
  editorOpen: ["TXT-98", ""],
});

// Spec: FR-795, FR-796, FR-798, FR-973, FR-1009, FR-1014
// @purity pure
export function refusalText(texts, reason) {
  const [id, limit] = REFUSAL_TEXTS[reason];
  return textOf(texts, id, { limit });
}

// @purity pure
function countPartsOf(texts, counts, table) {
  return table.filter(([key]) => counts[key] > 0).map(([key, oneId, moreId]) => textOf(texts, counts[key] === 1 ? oneId : moreId, { count: counts[key] }));
}

// Summary: leftOutText shall return `{isLeftOut: true, text}` with the sentence that names the kinds and the numbers of the parts left out,
// or `{isLeftOut: false}` when nothing was left out.
// Spec: FR-1013, FR-1082
// @purity pure
export function leftOutText(texts, { droppedCountByType, droppedCountByReason, clearedLinkCount }, addedCount) {
  const parts = [
    ...countPartsOf(texts, { link: clearedLinkCount }, [["link", "TXT-76", "TXT-77"]]),
    ...countPartsOf(texts, droppedCountByType, LEFT_OUT_TEXT_IDS),
    ...countPartsOf(texts, droppedCountByReason, DROPPED_REASON_TEXT_IDS),
  ];
  if (parts.length === 0) return { isLeftOut: false };
  const joined = new Intl.ListFormat("en", { type: "conjunction" }).format(parts);
  return { isLeftOut: true, text: textOf(texts, addedCount > 0 ? "TXT-99" : "TXT-100", { parts: joined }) };
}
