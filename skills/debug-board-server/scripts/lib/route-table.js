"use strict";

// Summary: RouteTable (Adapter) names every route of the Board API and the Control API, with its body limit and its touch rule.
// Spec: IMPS-200, IMPS-251, IMPS-252, IMPS-253, IMPS-254, IMPS-271, IMPS-428
// Why: A path keeps the ID as the client wrote it (no percent-decoding, no `..` folding), so `isBoardId` judges the real text.

const KB = 1024;
const MB = 1024 * KB;
const CONTROL_BODY_BYTES = MB;
// Spec: IMPS-428
const IMPORT_BODY_BYTES = 4 * MB;
const LOAD_BODY_BYTES = 40 * MB;
// Why: The limits of the Board API stand in 5.2 of the spec; each image file is checked again in board-files.js.
const ELEMENTS_BODY_BYTES = 8 * MB;
const JOB_BODY_BYTES = 32 * MB;
const FILES_BODY_BYTES = 40 * MB;

const CONTROL_BOARDS = "/v1/boards";
const CONTROL_BOARD_PATTERN = /^\/v1\/boards\/([^/]*)(\/.*)?$/s;
const BOARD_PATTERN = /^\/b\/([^/]*)(\/.*)$/s;
const PAGE_MODULE_PATTERN = /^\/page\/(.*)$/s;
// Spec: IMPS-749
const VENDOR_FILE_PATTERN = /^\/vendor\/(.*)$/s;

// Why: `body` is "none", "optional" (an empty body counts as {}), or "required" (a JSON object).
// @purity pure
function routeRow(name, method, path, options = {}) {
  return Object.freeze({
    name, method, path,
    body: options.body || "none",
    maxBodyBytes: options.body ? options.maxBodyBytes || CONTROL_BODY_BYTES : 0,
    isTouch: options.isTouch === true,
  });
}

const CONTROL_ROOT_ROUTES = Object.freeze([
  routeRow("serverStatus", "GET", "/v1/status"),
  routeRow("stop", "POST", "/v1/stop"),
  // Spec: FR-1222, R-315
  routeRow("startLanMode", "POST", "/v1/start-lan-mode", { body: "optional" }),
  routeRow("debugLog", "POST", "/v1/debug-log", { body: "required" }),
  routeRow("listBoards", "GET", CONTROL_BOARDS),
  routeRow("createBoard", "POST", CONTROL_BOARDS, { body: "required" }),
]);

// Spec: IMPS-200
// Why: Only a request that changes the Board is a touch; reads, `activity`, and the watch stream are none.
const CONTROL_BOARD_ROUTES = Object.freeze([
  routeRow("remove", "DELETE", "", { body: "optional" }),
  routeRow("open", "POST", "/open", { body: "optional", isTouch: true }),
  routeRow("url", "GET", "/url"),
  routeRow("close", "POST", "/close", { body: "optional" }),
  routeRow("archive", "POST", "/archive", { body: "optional" }),
  routeRow("unarchive", "POST", "/unarchive", { body: "optional" }),
  routeRow("rename", "POST", "/rename", { body: "required" }),
  routeRow("status", "GET", "/status"),
  routeRow("watch", "GET", "/watch"),
  routeRow("board", "GET", "/board"),
  routeRow("sends", "GET", "/sends"),
  routeRow("sendsShown", "POST", "/sends/shown", { body: "required" }),
  routeRow("excalidraw", "GET", "/excalidraw"),
  routeRow("answer", "POST", "/answer", { body: "required", isTouch: true }),
  routeRow("activity", "POST", "/activity", { body: "required" }),
  routeRow("draw", "POST", "/draw", { body: "required", isTouch: true }),
  routeRow("mermaid", "POST", "/mermaid", { body: "required", isTouch: true }),
  routeRow("edit", "POST", "/edit", { body: "required", isTouch: true }),
  routeRow("arrange", "POST", "/arrange", { body: "required", isTouch: true }),
  routeRow("scroll", "POST", "/scroll", { body: "required" }),
  routeRow("deleteItems", "POST", "/delete-items", { body: "required", isTouch: true }),
  routeRow("undo", "POST", "/undo", { body: "optional", isTouch: true }),
  routeRow("screenshot", "POST", "/screenshot", { body: "optional" }),
  routeRow("export", "POST", "/export", { body: "required" }),
  routeRow("importImage", "POST", "/import-image", { body: "required", maxBodyBytes: IMPORT_BODY_BYTES, isTouch: true }),
  routeRow("loadExcalidraw", "POST", "/excalidraw", { body: "required", maxBodyBytes: LOAD_BODY_BYTES, isTouch: true }),
]);

// Spec: FR-867, FR-990
const PAGE_ROOT_ROUTES = Object.freeze([
  routeRow("home", "GET", "/"),
  routeRow("home", "GET", "/index.html"),
  routeRow("script", "GET", "/app.js"),
  routeRow("icon", "GET", "/favicon.ico"),
  routeRow("caFile", "GET", "/ca.crt"),
]);

// Spec: IMPS-200, FR-867, FR-990, FR-997
const PAGE_BOARD_ROUTES = Object.freeze([
  routeRow("page", "GET", "/"),
  routeRow("stream", "GET", "/api/stream", { isTouch: true }),
  routeRow("activity", "POST", "/api/activity", { body: "required", maxBodyBytes: ELEMENTS_BODY_BYTES, isTouch: true }),
  routeRow("elements", "POST", "/api/elements", { body: "required", maxBodyBytes: ELEMENTS_BODY_BYTES, isTouch: true }),
  routeRow("send", "POST", "/api/send", { body: "required", maxBodyBytes: ELEMENTS_BODY_BYTES, isTouch: true }),
  routeRow("autoSend", "POST", "/api/auto-send", { body: "required", maxBodyBytes: ELEMENTS_BODY_BYTES, isTouch: true }),
  routeRow("files", "POST", "/api/files", { body: "required", maxBodyBytes: FILES_BODY_BYTES, isTouch: true }),
  routeRow("visibility", "POST", "/api/visibility", { body: "required", maxBodyBytes: ELEMENTS_BODY_BYTES }),
  routeRow("job", "POST", "/api/job", { body: "required", maxBodyBytes: JOB_BODY_BYTES }),
]);

// @purity pure
function matched(row, boardId, rest) {
  return Object.freeze({
    name: row.name, boardId, rest, maxBodyBytes: row.maxBodyBytes, isTouch: row.isTouch, body: row.body,
  });
}

// @purity pure
function findRoute(rows, method, path) {
  return rows.find((row) => row.method === method && row.path === path) || null;
}

// @purity pure
function matchIn(rootRows, boardRows, boardPattern, method, path) {
  const root = findRoute(rootRows, method, path);
  if (root) return matched(root, null, "");
  const parts = boardPattern.exec(path);
  if (!parts) return null;
  const rest = parts[2] || "";
  const row = findRoute(boardRows, method, rest);
  return row ? matched(row, parts[1], rest) : null;
}

// Summary: matchControl shall return the route { name, boardId, rest, maxBodyBytes, isTouch, body } of a Control API request, or null.
// Spec: IMPS-252, IMPS-253
// Why: `path` is the part of the request target before "?". `boardId` is the text of the client, not checked yet.
// @purity pure
function matchControl(method, path) {
  return matchIn(CONTROL_ROOT_ROUTES, CONTROL_BOARD_ROUTES, CONTROL_BOARD_PATTERN, method, path);
}

// Summary: matchBoard shall return the route of a Board API request in the form of matchControl, or null.
// Spec: IMPS-251, IMPS-254, IMPS-271, IMPS-749
// Why: For a Page module, `rest` is the file name, and for a copy of a library, the path after `/vendor/`; the Board API serves
// each only from its own list.
// @purity pure
function matchBoard(method, path) {
  const module = method === "GET" ? PAGE_MODULE_PATTERN.exec(path) : null;
  if (module) return matched(routeRow("module", "GET", path), null, module[1]);
  const vendorFile = method === "GET" ? VENDOR_FILE_PATTERN.exec(path) : null;
  if (vendorFile) return matched(routeRow("vendorFile", "GET", path), null, vendorFile[1]);
  return matchIn(PAGE_ROOT_ROUTES, PAGE_BOARD_ROUTES, BOARD_PATTERN, method, path);
}

// Summary: isUnderBoards shall be true for `/v1/boards` and every path below it.
// Spec: IMPS-435
// @purity pure
function isUnderBoards(path) {
  return path === CONTROL_BOARDS || path.startsWith(`${CONTROL_BOARDS}/`);
}

// Summary: splitTarget shall return { path, query } of a request target, with the path as the client wrote it.
// Why: `new URL` would fold `/b/../v1` and read `//host/x` as a host, and it throws on some targets.
// @purity pure
function splitTarget(target) {
  const text = String(target || "");
  const mark = text.indexOf("?");
  if (mark < 0) return { path: text, query: new URLSearchParams() };
  return { path: text.slice(0, mark), query: new URLSearchParams(text.slice(mark + 1)) };
}

module.exports = {
  CONTROL_ROOT_ROUTES, CONTROL_BOARD_ROUTES, PAGE_ROOT_ROUTES, PAGE_BOARD_ROUTES,
  matchControl, matchBoard, isUnderBoards, splitTarget,
};
