"use strict";

// Summary: FileTools (Adapter) holds the six tools that read and write files of the user.
// Spec: FR-272, FR-273, FR-274, FR-275, FR-276, FR-278, FR-283, FR-285, FR-297, FR-811, ADR-016
// Why: Every path that the Agent names stays in the MCP Server; the Board Server gets only the content.

const crypto = require("crypto");
const path = require("path");
const { exportFileName } = require("../../../debug-board-server/scripts/lib/excalidraw-file");
const { cut, drawnLine, quoted } = require("../lib/brief");
const { OPERATION_TIMEOUT_MS, ToolError } = require("../lib/control-client");
const { fileError, readUserFile, resolveUserFolder, writeNewFile } = require("../lib/file-rule");
const { FIELDS, inputOf } = require("../lib/json-schema");
const { checkExportSvg, swapSvgImages } = require("../lib/svg-swap");

// Spec: FR-272
const LOAD_MAX_BYTES = 32 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_HEADER_BYTES = 24;
const KEPT_SHOWN = 10;

// Spec: FR-273, FR-275
// @purity pure
function fileNameAt(nowMs, extension) {
  return exportFileName(new Date(nowMs)).replace(/\.excalidraw$/, extension);
}

// @purity pure
function isPng(bytes) {
  return bytes.length >= PNG_HEADER_BYTES && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

// @purity pure
function sha256Of(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

// Spec: FR-273, FR-812, FR-814
// @purity non-pure
async function saveExcalidraw(args, context) {
  const folder = resolveUserFolder(args.folder);
  const { json } = await context.calls.call(args, "GET", "/excalidraw");
  if (!json.file) throw new ToolError("JobFailed", "the server sent no file");
  const data = typeof json.file === "string" ? json.file : JSON.stringify(json.file);
  return { text: `ok save path=${quoted(writeNewFile(folder, fileNameAt(context.clock.now(), ".excalidraw"), data))}` };
}

// Spec: FR-274, FR-821, FR-822
// Why: The Server checks the type and the version of the file; only the JSON form is checked here.
// @purity non-pure
async function loadExcalidraw(args, context) {
  const read = readUserFile(args.file, { types: [".excalidraw"], maxBytes: LOAD_MAX_BYTES, encoding: "utf8" });
  let file;
  try {
    file = JSON.parse(read.data);
  } catch (error) {
    throw fileError("InvalidSource", "file", args.file, "the file is no JSON", "use a .excalidraw file that Excalidraw saved");
  }
  const body = { file };
  if (args.at) body.at = args.at;
  const { json } = await context.calls.call(args, "POST", "/load", body, OPERATION_TIMEOUT_MS);
  return { text: drawnLine("load", json, { hasIds: false, dropped: json.dropped }), count: json.count };
}

// Why: The Server turns `region`, `figure`, and `exclude` into one area (4.5 of the architecture).
// @purity pure
function exportBody(format, args) {
  const body = { format };
  for (const field of ["region", "figure", "exclude", "scale"]) if (args[field] !== undefined) body[field] = args[field];
  return body;
}

// Spec: FR-275, FR-823, FR-824, FR-827
// @purity non-pure
async function exportPng(args, context) {
  const folder = resolveUserFolder(args.folder);
  const { json } = await context.calls.call(args, "POST", "/export", exportBody("png", args), OPERATION_TIMEOUT_MS);
  const bytes = Buffer.from(String(json.png || ""), "base64");
  if (!isPng(bytes)) throw new ToolError("JobFailed", "the page sent no PNG");
  const full = writeNewFile(folder, fileNameAt(context.clock.now(), ".png"), bytes);
  return { text: `ok export path=${quoted(full)} size=${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}` };
}

// Summary: originalOf shall return { fileId, base64 } of a linked SVG that is still the same file, or { fileId, why }.
// Spec: FR-847, FR-848, FR-285
// Why: The file is checked again by type, size, and SHA-256, so a swapped file never enters.
// @purity semi-pure-mutable
function originalOf(link) {
  let data;
  try {
    ({ data } = readUserFile(link.path, { types: [".svg"] }));
  } catch (error) {
    return { fileId: link.fileId, why: error.code === "NotFound" ? "missing" : "changed" };
  }
  if (data.length !== link.size || sha256Of(data) !== link.sha256) return { fileId: link.fileId, why: "changed" };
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

// Spec: FR-275, FR-283, FR-285, FR-297, FR-846, FR-849, FR-851, FR-852, FR-874, FR-875
// @purity non-pure
async function exportSvg(args, context) {
  const folder = resolveUserFolder(args.folder);
  const { json } = await context.calls.call(args, "POST", "/export", exportBody("svg", args), OPERATION_TIMEOUT_MS);
  const checked = checkExportSvg(json.svg);
  if (!checked.ok) throw new ToolError("UnsafeExport", `reason=${quoted(cut(checked.reason, 80))}`);
  const links = Array.isArray(json.links) ? json.links : [];
  const originals = links.map(originalOf);
  const { svg, swapped } = swapSvgImages(json.svg, originals.filter((original) => original.base64 !== undefined));
  const full = writeNewFile(folder, fileNameAt(context.clock.now(), ".svg"), svg);
  const kept = originals.filter(({ fileId }) => !swapped.includes(fileId)).map(({ fileId, why }) => ({ fileId, why: why || "not in the export" }));
  const line = `ok export path=${quoted(full)} svg_original=${swapped.length} png_kept=${kept.length}`;
  return { text: kept.length > 0 ? `${line}\n${keptLine(links, kept)}` : line };
}

// Spec: FR-831, FR-834
// @purity non-pure
async function importPicture(args, context, body) {
  const sent = args.at ? { ...body, at: args.at } : body;
  const { json } = await context.calls.call(args, "POST", "/import", sent, OPERATION_TIMEOUT_MS);
  return { text: drawnLine("import", json, { hasIds: false, hasCount: false }), count: 1 };
}

// Spec: FR-276
// @purity non-pure
async function importPng(args, context) {
  const { data } = readUserFile(args.file, { types: [".png"] });
  if (!isPng(data)) throw fileError("InvalidSource", "file", args.file, "the file is no PNG", "use a PNG file");
  return importPicture(args, context, { mimeType: "image/png", dataUrl: `data:image/png;base64,${data.toString("base64")}` });
}

// Spec: FR-278, FR-833, FR-834, FR-845
// @purity non-pure
async function importSvg(args, context) {
  const read = readUserFile(args.file, { types: [".svg"] });
  return importPicture(args, context, {
    mimeType: "image/svg+xml",
    dataUrl: `data:image/svg+xml;base64,${read.data.toString("base64")}`,
    link: { path: read.path, sha256: sha256Of(read.data), size: read.data.length },
  });
}

const EXPORT_FIELDS = Object.freeze({ folder: FIELDS.text, region: FIELDS.region, figure: FIELDS.text, exclude: FIELDS.ids });

const TOOLS = Object.freeze([
  {
    name: "save_excalidraw",
    description: "Write the board as a new .excalidraw file into a folder.",
    inputSchema: inputOf({ folder: FIELDS.text, board: FIELDS.board }, ["folder"]),
    run: saveExcalidraw,
  },
  {
    name: "load_excalidraw",
    description: "Add the items of a .excalidraw file to the board. One undo takes them back.",
    inputSchema: inputOf({ file: FIELDS.text, at: FIELDS.at, board: FIELDS.board }, ["file"]),
    run: loadExcalidraw,
  },
  {
    name: "export_png",
    description: "Write the board, a region, or a figure as a new PNG file. No picture in the chat.",
    inputSchema: inputOf({ ...EXPORT_FIELDS, scale: { type: "number", minimum: 1, maximum: 4 }, board: FIELDS.board }, ["folder"]),
    run: exportPng,
  },
  {
    name: "export_svg",
    description: "Write the board, a region, or a figure as a new SVG file. No picture in the chat.",
    inputSchema: inputOf({ ...EXPORT_FIELDS, board: FIELDS.board }, ["folder"]),
    run: exportSvg,
  },
  {
    name: "import_png",
    description: "Place a PNG file as one image.",
    inputSchema: inputOf({ file: FIELDS.text, at: FIELDS.at, board: FIELDS.board }, ["file"]),
    run: importPng,
  },
  {
    name: "import_svg",
    description: "Place an SVG file as one PNG image; export_svg writes the original again.",
    inputSchema: inputOf({ file: FIELDS.text, at: FIELDS.at, board: FIELDS.board }, ["file"]),
    run: importSvg,
  },
]);

module.exports = { TOOLS };
