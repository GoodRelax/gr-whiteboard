"use strict";

// Summary: ExcalidrawFileCodec (Adapter) reads and writes the `.excalidraw` file format, the format that excalidraw.com opens.
// Spec: FR-161, FR-273, FR-274, IMPS-380, IMPS-381
// Why: The format is an outer concern: the Use Cases get these functions as the port `excalidrawFormat` (board-server-ports.js),
// and the plan of a load is ExcalidrawFileLoadPlan (Entity). No Entity imports this file.

const { AppError } = require("./app-error");
const { cleanElements } = require("./element-shape");
const { parsedImageFile } = require("./board-files");
const { NEVER_IN_RESULT } = require("./operation-plans");

const SOURCE = "https://github.com/GoodRelax/gr-whiteboard";
const FILE_TYPE = "excalidraw";
const FILE_VERSION = 2;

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

module.exports = { toExcalidrawFile, exportFileName, parseExcalidrawFile };
