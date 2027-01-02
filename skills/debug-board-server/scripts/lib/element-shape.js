"use strict";

// Summary: ElementShape (Entity) holds the shape that every Element from outside must have before it reaches a Board.
// Spec: IMPS-27, GL-1
// Why: A Page, a loaded file, and `board.json` are untrusted; the rest of the Server reads these fields with no more checks.

const MAX_ID_CHARS = 64;
// Why: Below this, `version + 1` is always exact, so each change of the Server wins the merge.
const MAX_VERSION = 1e12;
// Why: A Page stays far below the limit, so the Server always has room for its own changes. No hand comes near this number.
const MAX_PAGE_VERSION = 1e11;
// Why: An Item that is above it already, from an old file, may still change by a normal step.
const PAGE_VERSION_STEP = 1000;
const MAX_GEOMETRY = 1e9;
// Why: A long pen stroke has some thousand points.
const MAX_POINTS = 50000;
// Spec: FR-989, IMPS-383
// Why: The types that Excalidraw 0.18.1 keeps on a Board. `selection` is the marquee of one Page and never an Item.
const KNOWN_TYPES = Object.freeze([
  "rectangle", "ellipse", "diamond", "text", "arrow", "line", "freedraw", "image", "frame", "magicframe", "embeddable", "iframe",
]);
// Why: These two show another web site, and the Content Security Policy blocks that anyway. A Person may draw a frame.
const NEVER_FROM_PAGE = Object.freeze(["embeddable", "iframe"]);
const MARK_KEY = "grwbKind";

const GEOMETRY_FIELDS = Object.freeze(["x", "y", "width", "height", "angle"]);
const NUMBER_FIELDS = Object.freeze(["updated", "strokeWidth", "roughness", "opacity", "fontSize", "fontFamily", "lineHeight"]);
const TEXT_FIELDS = Object.freeze([
  "text", "originalText", "containerId", "frameId", "fileId", "link", "index", "strokeColor", "backgroundColor", "fillStyle", "strokeStyle",
  "textAlign", "verticalAlign", "startArrowhead", "endArrowhead",
]);

// @purity pure
function isAbsent(value) {
  return value === undefined || value === null;
}

// @purity pure
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// @purity pure
function isPoint(value) {
  return Array.isArray(value) && Math.abs(value[0]) <= MAX_GEOMETRY && Math.abs(value[1]) <= MAX_GEOMETRY
    && typeof value[0] === "number" && typeof value[1] === "number";
}

// @purity pure
function isBinding(value) {
  return isAbsent(value) || (isPlainObject(value) && typeof value.elementId === "string");
}

// Summary: elementFault shall return the name of the first field that breaks the shape of an Element, or null for a good Element.
// Spec: IMPS-27
// Why: A field that is missing or null is good, because the readers have a value for it.
// @purity pure
function elementFault(value) {
  if (!isPlainObject(value)) return "element";
  if (typeof value.id !== "string" || value.id.length === 0 || value.id.length > MAX_ID_CHARS) return "id";
  if (typeof value.type !== "string") return "type";
  if (!Number.isInteger(value.version) || value.version < 0 || value.version > MAX_VERSION) return "version";
  if (!Number.isFinite(value.versionNonce)) return "versionNonce";
  for (const field of GEOMETRY_FIELDS) {
    if (!isAbsent(value[field]) && !(typeof value[field] === "number" && Math.abs(value[field]) <= MAX_GEOMETRY)) return field;
  }
  for (const field of NUMBER_FIELDS) if (!isAbsent(value[field]) && !Number.isFinite(value[field])) return field;
  for (const field of TEXT_FIELDS) if (!isAbsent(value[field]) && typeof value[field] !== "string") return field;
  if (!isAbsent(value.isDeleted) && typeof value.isDeleted !== "boolean") return "isDeleted";
  if (!isAbsent(value.customData) && !isPlainObject(value.customData)) return "customData";
  if (!isAbsent(value.points) && !(Array.isArray(value.points) && value.points.length <= MAX_POINTS && value.points.every(isPoint))) return "points";
  if (!isBinding(value.startBinding)) return "startBinding";
  if (!isBinding(value.endBinding)) return "endBinding";
  if (!isAbsent(value.boundElements)
    && !(Array.isArray(value.boundElements) && value.boundElements.every((bound) => isPlainObject(bound) && typeof bound.id === "string"))) {
    return "boundElements";
  }
  if (!isAbsent(value.groupIds) && !(Array.isArray(value.groupIds) && value.groupIds.every((group) => typeof group === "string"))) return "groupIds";
  return null;
}

// Spec: IMPS-27
// @purity pure
function isElement(value) {
  return elementFault(value) === null;
}

// @purity pure
function isKnownType(type) {
  return KNOWN_TYPES.includes(type);
}

// Summary: cleanElements shall return the Elements of a file or a paste that may go onto a Board, and the count of each kind of part that it left out.
// Spec: FR-989, FR-819, FR-1011, FR-1012, FR-1013, IMPS-383
// Why: `leftOut` has the key of a refused type, `unknown`, `image` (no good file), `bad` (a wrong shape), and `link` (cleared, the Element stays).
// Why: `hasFile(fileId)` tells whether the image file of an Element was taken.
// @purity pure
function cleanElements(list, refusedTypes, hasFile) {
  const elements = [];
  const leftOut = {};
  const count = (kind) => {
    // @purity non-pure
    leftOut[kind] = (leftOut[kind] || 0) + 1;
  };
  for (const element of list) {
    if (!isElement(element)) count("bad");
    else if (!isKnownType(element.type)) count("unknown");
    else if (refusedTypes.includes(element.type)) count(element.type);
    else if (element.type === "image" && !hasFile(element.fileId)) count("image");
    else if (isAbsent(element.link)) elements.push(element);
    else {
      count("link");
      elements.push({ ...element, link: null });
    }
  }
  return { elements, leftOut };
}

// Summary: withMarkOf shall return the Element with the mark that `held` has, or with no mark.
// Spec: FR-075, FR-1012, FR-1047
// Why: Only a Job makes an Answer or a Claude Item. A copy of one is the work of a Person, so it has to go out with Send.
// @purity pure
function withMarkOf(element, held) {
  const wanted = held && held.customData ? held.customData[MARK_KEY] : undefined;
  if ((element.customData ? element.customData[MARK_KEY] : undefined) === wanted) return element;
  const customData = { ...(element.customData || {}) };
  if (wanted === undefined) delete customData[MARK_KEY];
  else customData[MARK_KEY] = wanted;
  return { ...element, customData };
}

// Spec: IMPS-629
// @purity pure
function isPageVersion(element, held) {
  return element.version <= MAX_PAGE_VERSION || Boolean(held && element.version - held.version <= PAGE_VERSION_STEP);
}

// Summary: elementsFromPage shall return `{elements, refused}`: what a Page may change on the Board `board`, and `{id, reason}` for each Element that it may not.
// Spec: IMPS-27, FR-1011, FR-1012, FR-075, GL-1, FR-1045, FR-1046, FR-1047, FR-1048, FR-1049, IMPS-629
// Why: An id that the Server sees for the first time is a paste, a copy, or a new Item. It loses the link and the mark.
// Why: An Element that the Board holds keeps its type, so no Page turns a box into another kind of Item.
// @purity pure
function elementsFromPage(list, board, maxElements = Infinity) {
  const elements = [];
  const refused = [];
  let newCount = 0;
  for (const element of list) {
    const fault = elementFault(element);
    const held = fault === null ? board.get(element.id) : undefined;
    let reason = fault;
    if (reason === null && !isPageVersion(element, held)) reason = "version";
    if (reason === null && held && held.type !== element.type) reason = "type";
    if (reason === null && !held && (!isKnownType(element.type) || NEVER_FROM_PAGE.includes(element.type))) reason = "type";
    if (reason === null && !held && board.size + newCount >= maxElements) reason = "boardFull";
    if (reason !== null) {
      refused.push({ id: element && typeof element.id === "string" ? element.id.slice(0, MAX_ID_CHARS) : null, reason });
      continue;
    }
    if (!held) newCount += 1;
    const marked = withMarkOf(element, held);
    elements.push(held || isAbsent(marked.link) ? marked : { ...marked, link: null });
  }
  return { elements, refused };
}

module.exports = { KNOWN_TYPES, MAX_POINTS, cleanElements, elementFault, elementsFromPage, isElement, isKnownType };
