"use strict";

// Summary: FileTools (Adapter) holds the six tools that read and write files of the user.
// Spec: FR-272, IMPS-378, ADR-016
// Why: Every path that the Agent names stays in the MCP Server; the Board Server gets only the content.

const crypto = require("crypto");
const path = require("path");
const { exportFileName } = require("../../../debug-board-server/scripts/lib/excalidraw-file-codec");
const { cut, drawnLine, quoted } = require("../lib/brief");
const { OPERATION_TIMEOUT_MS } = require("../lib/control-client");
const { ToolError } = require("../lib/tool-error");
const { fileError, readUserFile, resolveUserFolder, writeNewFile } = require("../lib/file-rule");
const { FIELDS, inputOf } = require("../lib/json-schema");
const { exportSvgSafety, swapSvgImages } = require("../lib/svg-swap");

// Spec: FR-272
const LOAD_MAX_BYTES = 32 * 1024 * 1024;
// Spec: FR-274, R-333
const LOAD_TYPES = Object.freeze([".excalidraw", ".json"]);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_HEADER_BYTES = 24;
const KEPT_SHOWN = 10;

// Spec: FR-273, FR-275
// @purity pure
function fileNameAt(nowMs, extension) {
  return exportFileName(new Date(nowMs)).replace(/\.excalidraw$/, extension);
}

// Spec: FR-827, IMPS-389
// @purity pure
function isPng(bytes) {
  return bytes.length >= PNG_HEADER_BYTES && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

// Spec: IMPS-393, IMPS-409
// @purity pure
function sha256Of(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

// @purity semi-pure-mutable
function resolveExportFolder(args) {
  return resolveUserFolder(args.folder);
}

// Spec: FR-273, FR-812
// @purity non-pure
async function saveExcalidraw(args, context, folder) {
  const { json } = await context.calls.call(args, "GET", "/excalidraw");
  if (!json.scene) throw new ToolError("JobFailed", "the server sent no file");
  const data = typeof json.scene === "string" ? json.scene : JSON.stringify(json.scene);
  return { text: `ok save path=${quoted(writeNewFile(folder, fileNameAt(context.clock.now(), ".excalidraw"), data))}` };
}

// Spec: FR-272, FR-274, FR-821, FR-822
// Why: The Server checks the type and the version of the file; only the JSON form is checked here. A `.json` file passes the
// file rule too, because an unload copy of FR-161 holds the Excalidraw content under that extension (R-333); the check of
// the Server refuses a `.json` file of another content (FR-822).
// @purity non-pure
async function loadExcalidraw(args, context, read) {
  let scene;
  try {
    scene = JSON.parse(read.data);
  } catch (error) {
    throw fileError("InvalidSource", "file", args.file, "the file is no JSON", "use a .excalidraw or .json file that Excalidraw saved");
  }
  const body = { scene };
  if (args.at) body.at = args.at;
  const { json } = await context.calls.call(args, "POST", "/excalidraw", body, OPERATION_TIMEOUT_MS);
  return { text: drawnLine("load", json, { hasIds: false, droppedCount: json.droppedCount }), count: json.elementCount };
}

// Spec: FR-275
// Why: The Server turns `region`, `figure`, and `excludedIds` into one area (4.5 of the architecture).
// @purity pure
function exportBody(format, args) {
  const body = { format };
  for (const field of ["region", "figure", "excludedIds", "scale"]) if (args[field] !== undefined) body[field] = args[field];
  return body;
}

// Spec: FR-275, FR-823, FR-824, FR-827
// @purity non-pure
async function exportPng(args, context, folder) {
  const { json } = await context.calls.call(args, "POST", "/export", exportBody("png", args), OPERATION_TIMEOUT_MS);
  const bytes = Buffer.from(String(json.png || ""), "base64");
  if (!isPng(bytes)) throw new ToolError("JobFailed", "the page sent no PNG");
  const full = writeNewFile(folder, fileNameAt(context.clock.now(), ".png"), bytes);
  return { text: `ok export path=${quoted(full)} sizePx=${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}` };
}

// Summary: originalOf shall return { fileId, base64 } of a linked SVG that is still the same file, or { fileId, why }.
// Spec: IMPS-408, IMPS-409, FR-285
// Why: The file is checked again by type, size, and SHA-256, so a swapped file never enters.
// @purity semi-pure-mutable
function originalOf(link) {
  let data;
  try {
    ({ data } = readUserFile(link.path, { types: [".svg"] }));
  } catch (error) {
    return { fileId: link.fileId, why: error.code === "UnknownRoute" ? "missing" : "changed" };
  }
  if (data.length !== link.sizeBytes || sha256Of(data) !== link.sha256) return { fileId: link.fileId, why: "changed" };
  return { fileId: link.fileId, base64: data.toString("base64") };
}

// Spec: FR-852
// Why: The name of the file without its folder is enough to tell the picture.
// @purity pure
function keptLine(links, kept) {
  const names = new Map(links.map((link) => [link.fileId, path.basename(String(link.path))]));
  const shown = kept.slice(0, KEPT_SHOWN).map(({ fileId, why }) => `${quoted(cut(names.get(fileId), 60))} ${why}`);
  return `kept as PNG: ${shown.join(", ")}${kept.length > KEPT_SHOWN ? ` +${kept.length - KEPT_SHOWN}` : ""}`;
}

// Spec: FR-275, FR-285, FR-823, FR-824, FR-826, FR-851, FR-852, IMPS-407, IMPS-410, IMPS-429, IMPS-430, IMPS-433, IMPS-434
// @purity non-pure
async function exportSvg(args, context, folder) {
  const { json } = await context.calls.call(args, "POST", "/export", exportBody("svg", args), OPERATION_TIMEOUT_MS);
  const safety = exportSvgSafety(json.svg);
  if (!safety.isSafe) throw new ToolError("UnsafeExport", `reason=${quoted(cut(safety.reason, 80))}`);
  const links = Array.isArray(json.originalSvgFiles) ? json.originalSvgFiles : [];
  const originals = links.map(originalOf);
  const { svg, swapped } = swapSvgImages(json.svg, originals.filter((original) => original.base64 !== undefined));
  const full = writeNewFile(folder, fileNameAt(context.clock.now(), ".svg"), svg);
  const kept = originals.filter(({ fileId }) => !swapped.includes(fileId)).map(({ fileId, why }) => ({ fileId, why: why || "not in the export" }));
  const line = `ok export path=${quoted(full)} svgOriginalCount=${swapped.length} pngKeptCount=${kept.length}`;
  return { text: kept.length > 0 ? `${line}\n${keptLine(links, kept)}` : line };
}

// Spec: IMPS-390, IMPS-394
// @purity non-pure
async function importPicture(args, context, body) {
  const sent = args.at ? { ...body, at: args.at } : body;
  const { json } = await context.calls.call(args, "POST", "/import-image", sent, OPERATION_TIMEOUT_MS);
  return { text: drawnLine("import", json, { hasIds: false, hasCount: false }), count: 1 };
}

// Spec: IMPS-389, IMPS-390
// @purity non-pure
async function importPng(args, context, { data }) {
  if (!isPng(data)) throw fileError("InvalidSource", "file", args.file, "the file is no PNG", "use a PNG file");
  return importPicture(args, context, { mimeType: "image/png", dataUrl: `data:image/png;base64,${data.toString("base64")}` });
}

// Spec: IMPS-392, IMPS-393, IMPS-394
// @purity non-pure
async function importSvg(args, context, read) {
  return importPicture(args, context, {
    mimeType: "image/svg+xml",
    dataUrl: `data:image/svg+xml;base64,${read.data.toString("base64")}`,
    originalSvgFile: { path: read.path, sha256: sha256Of(read.data), sizeBytes: read.data.length },
  });
}

const EXPORT_FIELDS = Object.freeze({ folder: FIELDS.text, region: FIELDS.region, figure: FIELDS.text, excludedIds: FIELDS.ids });

const TOOLS = Object.freeze([
  {
    name: "save_excalidraw",
    description: "Write the board as a new .excalidraw file into a folder.",
    inputSchema: inputOf({ folder: FIELDS.text, board: FIELDS.board }, ["folder"]),
    prepare: resolveExportFolder,
    run: saveExcalidraw,
  },
  {
    name: "load_excalidraw",
    description: "Add the items of an Excalidraw file (.excalidraw, or .json such as an unload copy) to the board. One undo takes them back.",
    inputSchema: inputOf({ file: FIELDS.text, at: FIELDS.at, board: FIELDS.board }, ["file"]),
    prepare: (args) => readUserFile(args.file, { types: LOAD_TYPES, maxBytes: LOAD_MAX_BYTES, encoding: "utf8" }),
    run: loadExcalidraw,
  },
  {
    name: "export_png",
    description: "Write the board, a region, or a figure as a new PNG file. No picture in the chat.",
    inputSchema: inputOf({ ...EXPORT_FIELDS, scale: { type: "number", minimum: 1, maximum: 4, default: 1 }, board: FIELDS.board }, ["folder"]),
    prepare: resolveExportFolder,
    run: exportPng,
  },
  {
    name: "export_svg",
    description: "Write the board, a region, or a figure as a new SVG file. No picture in the chat.",
    inputSchema: inputOf({ ...EXPORT_FIELDS, board: FIELDS.board }, ["folder"]),
    prepare: resolveExportFolder,
    run: exportSvg,
  },
  {
    name: "import_png",
    description: "Place a PNG file as one image.",
    inputSchema: inputOf({ file: FIELDS.text, at: FIELDS.at, board: FIELDS.board }, ["file"]),
    prepare: (args) => readUserFile(args.file, { types: [".png"] }),
    run: importPng,
  },
  {
    name: "import_svg",
    description: "Place an SVG file as one PNG image; export_svg writes the original again.",
    inputSchema: inputOf({ file: FIELDS.text, at: FIELDS.at, board: FIELDS.board }, ["file"]),
    prepare: (args) => readUserFile(args.file, { types: [".svg"] }),
    run: importSvg,
  },
]);

module.exports = { TOOLS };
