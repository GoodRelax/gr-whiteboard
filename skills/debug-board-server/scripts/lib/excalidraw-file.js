"use strict";

// Summary: ExcalidrawFile (Entity) turns the Board into an `.excalidraw` file, the format that excalidraw.com opens, and plans the load of such a file onto the Board.

const { AppError } = require("./app-error");
const { CLAUDE_MARK, FIGURE_KEY, MERMAID_KEY } = require("./board-store");
const { cleanElements } = require("./element-shape");
const { parsedImageFile } = require("./board-files");
const { NEVER_IN_RESULT, boxOf } = require("./board-ops");
const { lineIdParts, freeTablePrefix } = require("./table-grid");

const SOURCE = "https://github.com/GoodRelax/gr-whiteboard";
const FILE_TYPE = "excalidraw";
const FILE_VERSION = 2;
const INDEX_DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const FIRST_INDEX = "a0";
const LAYER_INDEX = /^[A-Za-z][0-9A-Za-z]+$/;
const LOWER_A = 97;
const UPPER_Z = 90;
// Spec: FR-817
// Why: The id ends that belong to a table of lines: its lines, its cells, its head, and its title.
const TABLE_PART = /^(h\d+|v\d+|r\d+c\d+|head|title)$/;

// Spec: FR-161, IMPS-380
// Why: `elements` is the Map id -> Element and `files` the Map id -> file (`{id, mimeType, dataURL,
// created}`). Only Elements that are not deleted, and only the files that they show.
// @purity pure
function toExcalidrawFile(elements, files) {
  const kept = [...elements.values()].filter((element) => !element.isDeleted);
  const used = new Set(kept.filter((element) => element.type === "image" && element.fileId).map((element) => element.fileId));
  const fileList = {};
  for (const id of used) {
    const file = files.get(id);
    if (file) fileList[id] = { id: file.id, mimeType: file.mimeType, dataURL: file.dataURL, created: file.created };
  }
  return {
    type: FILE_TYPE,
    version: FILE_VERSION,
    source: SOURCE,
    elements: kept,
    appState: { viewBackgroundColor: "#ffffff", gridSize: null },
    files: fileList,
  };
}

// Spec: FR-273
// Why: The file name for a save at `date` (local time): whiteboard-YYYYMMDD-HHMMSS.excalidraw.
// @purity pure
function exportFileName(date) {
  const two = (n) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`;
  const time = `${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
  return `whiteboard-${day}-${time}.excalidraw`;
}

// @purity pure
function invalidSource(message) {
  return new AppError("InvalidSource", 400, message);
}

// Spec: IMPS-381, IMPS-383, IMPS-384, IMPS-385, FR-083, FR-819, FR-989
// Why: Reads the text (or the parsed JSON) of an `.excalidraw` file. A file of another `type` or an unknown
// `version` is refused with InvalidSource. Deleted Elements are skipped; Elements of the types that a Job
// result may never add or that Excalidraw does not have, bad Elements, image Elements without a good file, and files that fail FR-083 are
// left out and counted in `droppedCount`; `leftOut` has the count of each kind, also of the cleared links.
// Returns `{elements, files, droppedCount, leftOut}`, with `files` as a list.
// @purity pure
function parseExcalidrawFile(json) {
  let data = json;
  if (typeof json === "string") {
    try {
      data = JSON.parse(json);
    } catch (error) {
      throw invalidSource("the file is not JSON");
    }
  }
  if (!data || typeof data !== "object" || data.type !== FILE_TYPE) throw invalidSource(`the file is not of type ${FILE_TYPE}`);
  if (data.version !== FILE_VERSION) throw invalidSource(`the file has version ${String(data.version)}; only ${FILE_VERSION} is known`);
  if (!Array.isArray(data.elements)) throw invalidSource("the file has no list of elements");
  let badFiles = 0;
  const files = new Map();
  const rawFiles = data.files && typeof data.files === "object" ? Object.values(data.files) : [];
  for (const raw of rawFiles) {
    const checked = parsedImageFile(raw);
    if (checked.file) files.set(checked.file.id, checked.file);
    else badFiles += 1;
  }
  const live = data.elements.filter((element) => !(element && element.isDeleted === true));
  const { elements, leftOut } = cleanElements(live, NEVER_IN_RESULT, (fileId) => files.has(fileId));
  const droppedCount = badFiles + live.length - elements.length;
  const used = new Set(elements.filter((element) => element.type === "image").map((element) => element.fileId));
  return Object.freeze({ elements, files: [...files.values()].filter((file) => used.has(file.id)), droppedCount, leftOut });
}

// Spec: FR-817
// Why: The prefixes of the tables of lines in a list of Elements: two horizontal and two vertical `line`
// Elements at least, as `tableGrids` asks.
// @purity pure
function tablePrefixesOf(elements) {
  const counts = new Map();
  for (const element of elements) {
    const parts = element.type === "line" ? lineIdParts(element.id) : null;
    if (!parts) continue;
    if (!counts.has(parts.prefix)) counts.set(parts.prefix, { h: 0, v: 0 });
    counts.get(parts.prefix)[parts.axis] += 1;
  }
  return [...counts].filter(([, count]) => count.h >= 2 && count.v >= 2).map(([prefix]) => prefix);
}

// Spec: IMPS-381, FR-817
// Why: The new id of every Element: the Elements of one table move together to one new free prefix, so
// they stay a table; every other Element gets a new id from `newId()`.
// @purity pure
function newIdsOf(elements, boardIds, newId) {
  const taken = [...boardIds];
  const prefixes = new Map();
  for (const prefix of tablePrefixesOf(elements)) {
    const fresh = freeTablePrefix(taken);
    prefixes.set(prefix, fresh);
    taken.push(`${fresh}-`);
  }
  const ids = new Map();
  for (const element of elements) {
    const prefix = [...prefixes.keys()].find((each) => element.id.startsWith(`${each}-`)
      && TABLE_PART.test(element.id.slice(each.length + 1)));
    ids.set(element.id, prefix ? `${prefixes.get(prefix)}-${element.id.slice(prefix.length + 1)}` : newId());
  }
  return ids;
}

// Summary: highestIndexOf shall return the highest good layer index of the Elements, deleted ones too, or null.
// Spec: FR-980, IMPS-382
// Why: The Excalidraw `index` is a text whose code order is the layer order. A bad one gets a new value on the Page, so it does not count.
// @purity pure
function highestIndexOf(elements) {
  let top = null;
  for (const element of elements) {
    if (typeof element.index === "string" && (top === null || element.index > top) && isLayerIndex(element.index)) top = element.index;
  }
  return top;
}

// Why: The first sign tells the length of the whole part: `a` to `z` 2 to 27 signs, `Z` down to `A` the same.
// @purity pure
function wholePartLength(index) {
  const code = index.charCodeAt(0);
  return code >= LOWER_A ? code - LOWER_A + 2 : UPPER_Z - code + 2;
}

// @purity pure
function isLayerIndex(index) {
  return LAYER_INDEX.test(index) && index.length >= wholePartLength(index) && !(index.length > wholePartLength(index) && index.endsWith("0"));
}

// Summary: indexAbove shall return the next layer index above `index`, or the first one for null.
// Spec: IMPS-382
// Why: It is the step of the fractional index that Excalidraw 0.18.1 uses, so the Page keeps the value: the whole part counts up by one.
// @purity pure
function indexAbove(index) {
  if (index === null) return FIRST_INDEX;
  const head = index[0];
  const digits = [...index.slice(1, wholePartLength(index))];
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const next = INDEX_DIGITS.indexOf(digits[i]) + 1;
    if (next < INDEX_DIGITS.length) {
      digits[i] = INDEX_DIGITS[next];
      return head + digits.join("");
    }
    digits[i] = INDEX_DIGITS[0];
  }
  if (head === "Z") return FIRST_INDEX;
  // Why: No longer whole part exists after `z`, so the value gets one more sign at its end.
  if (head === "z") return `${index}V`;
  const nextHead = String.fromCharCode(head.charCodeAt(0) + 1);
  if (nextHead > "a") digits.push(INDEX_DIGITS[0]);
  else digits.pop();
  return nextHead + digits.join("");
}

// @purity pure
function rebound(binding, ids) {
  if (!binding || typeof binding.elementId !== "string") return null;
  return ids.has(binding.elementId) ? { ...binding, elementId: ids.get(binding.elementId) } : null;
}

// Spec: IMPS-381, IMPS-230, FR-818
// Why: The mark of a loaded Element: a Claude Item of the figure of the load, with no Mermaid kind (the
// Server stamps a kind only at a `mermaid` Job) and no link.
// @purity pure
function loadedCustomData(element, figureId) {
  const customData = { ...(element.customData || {}), grwbKind: CLAUDE_MARK };
  delete customData[MERMAID_KEY];
  delete customData[FIGURE_KEY];
  if (figureId) customData[FIGURE_KEY] = figureId;
  return customData;
}

// Spec: IMPS-381, IMPS-382, FR-980, FR-816, FR-817, FR-818, FR-819, IMPS-531
// Why: Plans the Elements that a load adds as one Server-side Operation. `parsed` is from
// parseExcalidrawFile; `at` is the Drawing Start Point (the caller resolves a missing `at` by 5.10.4); `stamp` is
// `{nowMs, nonce, newId, figureId, boardIds, topIndex}`, where `newId()` gives a fresh Element id, `boardIds` holds
// every id on the Board, deleted ones too, and `topIndex` is the highest layer index on the Board or null. The drawing moves so that its top left corner is at `at`; the
// links between the Elements stay (`containerId`, `boundElements`, bindings, `groupIds`), and links to
// Elements outside the file are cut. Returns `{elements, files, ids, box, droppedCount}`.
// @purity pure
function planLoad(parsed, at, stamp) {
  const source = parsed.elements;
  const ids = newIdsOf(source, stamp.boardIds || [], stamp.newId);
  const groups = new Map();
  const groupOf = (group) => {
    // @purity pure
    if (!groups.has(group)) groups.set(group, stamp.newId());
    return groups.get(group);
  };
  const box = boxOf(source);
  const dx = Math.round(at.x) - box.x;
  const dy = Math.round(at.y) - box.y;
  let index = stamp.topIndex || null;
  const nextIndex = () => {
    // @purity pure
    index = indexAbove(index);
    return index;
  };
  const elements = source.map((element) => ({
    ...element,
    id: ids.get(element.id),
    x: (Number(element.x) || 0) + dx,
    y: (Number(element.y) || 0) + dy,
    version: 1,
    versionNonce: stamp.nonce(),
    updated: stamp.nowMs,
    index: nextIndex(),
    isDeleted: false,
    link: null,
    frameId: null,
    customData: loadedCustomData(element, stamp.figureId),
    containerId: element.containerId && ids.has(element.containerId) ? ids.get(element.containerId) : null,
    boundElements: Array.isArray(element.boundElements)
      ? element.boundElements.filter((bound) => bound && ids.has(bound.id)).map((bound) => ({ ...bound, id: ids.get(bound.id) }))
      : null,
    startBinding: rebound(element.startBinding, ids),
    endBinding: rebound(element.endBinding, ids),
    groupIds: Array.isArray(element.groupIds) ? element.groupIds.map(groupOf) : [],
  }));
  return Object.freeze({
    elements,
    files: parsed.files,
    ids: elements.map((element) => element.id),
    box: boxOf(elements),
    droppedCount: parsed.droppedCount,
  });
}

module.exports = { toExcalidrawFile, exportFileName, highestIndexOf, parseExcalidrawFile, planLoad };
