"use strict";

// Summary: ControlClient (Adapter) calls the Control API of the Board Server on 127.0.0.1 and turns its errors into tool errors.
// Spec: FR-555, IMPS-188
// Why: The CLI (client.js) and the MCP Server (mcp.js) both use it.

const http = require("http");
const { WATCHER_NAME_RULE } = require("../../../debug-board-server/scripts/lib/board-id");
const { cut, listIds, quoted } = require("./brief");
const { safeWord } = require("./reply-word");
const { ToolError } = require("./tool-error");

const HOST = "127.0.0.1";
const DEFAULT_TIMEOUT_MS = 90000;
// Why: Two tries of a Mermaid Job with the default job time, plus 5 s (5.10.5 of the spec).
const OPERATION_TIMEOUT_MS = 65000;
const MESSAGE_MAX_CHARS = 200;
const IDS_MAX_CHARS = 120;

// Spec: IMPS-188, IMPS-174, IMPS-294, IMPS-295, IMPS-344
// Why: One `next:` line per error code; the texts of the new codes stand in chapter 10 of the architecture.
const NEXT = Object.freeze({
  NoServer: "call open_board to restart the board",
  // Spec: FR-140 (5.11.5)
  NetworkFailed: "try once more, then tell the user",
  NoCurrentBoard: "call open_board",
  UnknownBoard: "call create_board, or list_boards to find the id",
  BoardExists: "same topic: call open_board with that id (unarchive_board first if archived); other topic: add -2 to the id",
  BoardNotLoaded: "call open_board",
  BoardIsArchived: "call unarchive_board, then open_board",
  TooManyBoards: "ask the user which board to archive or delete",
  InvalidBoardId: "use 1 to 32 characters of a-z, 0-9 and -, with no - at the ends",
  // Spec: FR-1232, R-315
  CertMissing: "tell the user; open_board without isLanMode opens the board on this computer",
  PortInUse: "tell the user; open_board without isLanMode opens the board on this computer",
  ServerOutdated: "ask the user; after a permission in the chat, call close_board, then open_board",
  ServerStopping: "call the tool again",
  // Spec: FR-1249, FR-1253, IMPS-759
  // Why: A library that differs from the list after a good fetch means that the list of the plugin is old or broken, so the
  // user updates the plugin (R-336).
  PageLibrariesUnavailable: "tell the user the reason; the first start fetches the page libraries (about 44 MB) once, so it needs the internet; when the reason says that a library differs from vendor-manifest.json, ask the user to update the plugin; then call open_board again",
  RenameFailed: "nothing changed; try once more, or tell the user",
  FolderMoveFailed: "the data is whole; try once more, or tell the user",
  MigrationFailed: "the old data is unchanged; tell the user",
  UnsupportedDataVersion: "tell the user; this board comes from a newer version",
  NoPage: "call open_board so that a page is open; delete and undo work without a page",
  InvalidArguments: "fix that argument and call again",
  InvalidSource: "fix the source; for a type outside the six, draw the data with draw_table, or describe it with write_answer",
  InvalidElements: "fix that field of that item and call again",
  InvalidChanges: "fix that field of that change and call again",
  InvalidAt: "give at as {x, y} numbers",
  InvalidText: "give a text of 1 to 2000 characters",
  InvalidIds: "give one of ids, figure, and deletesAllItems=true",
  InvalidRegion: "give x, y and width and height above 0",
  InvalidPartNumber: "use a partNumber up to the last part",
  InvalidTitle: "give a title of 1 to 80 characters",
  InvalidLineHeight: "give lineHeight from 1.0 to 3.0",
  InvalidWatcherName: `give watcherName with ${WATCHER_NAME_RULE}`,
  InvalidFormat: "tell the user; the plugin and the server do not fit",
  InvalidQuery: "tell the user; the plugin and the server do not fit",
  FileUnreadable: "nothing changed; another program holds a file of the board: try once more, then tell the user",
  SaveFailed: "nothing is lost yet; tell the user (the disk may be full)",
  UnknownFigure: "call read_board with the field figure",
  PermissionNeeded: "ask the user in the Claude Code chat; call again with isDeletionPermitted=true only after a permission there",
  UndoConflict: "call take_screenshot, tell the user which items a person changed, and call again with overridesConflict=true only after a permission in the chat",
  UnknownItem: "call read_board to find the right ids, then try once more",
  DuplicateId: "use other ids (or another idPrefix)",
  ItemBusy: "a person is typing in that item; wait for the next Send, then try once more",
  NothingToUndo: "nothing of yours is left to take back; say so",
  MermaidError: "fix the Mermaid source from the message and try once more; if it fails again, describe it with write_answer",
  MermaidUnsupported: "draw it with draw_table or draw_skeletons, or say that this Mermaid type works only as a picture",
  SnapshotFailed: "nothing changed; tell the user (the disk may be full)",
  // Spec: FR-1289, IMPS-780
  JobTimeout: "no result arrived in time. Ask the user to bring the board tab to the front. Call read_status and check the board. Try once more only if the queue is empty and the result is missing. If it times out again, ask the user to reload the board page.",
  JobFailed: "try once more; if it fails again, ask the user to reload the board page",
  UnknownSend: "nothing was sent yet; wait for the next Send",
  UnknownRoute: "check the path and pass it as an absolute path",
  FileExists: "call again in a moment, or use another folder",
  UnsafeExport: "the page answered with an unsafe SVG; tell the user who is on the board, or use export_png",
  ImportUnsupported: "the browser cannot draw this SVG; use a PNG",
  LanSetupFailed: "tell the user what failed; the board can still run without isLanMode",
  UnknownTool: "use a tool from tools/list",
});
const NEXT_DEFAULT = "read the message; try once more, or tell the user";
const NEXT_WITH_CONTAINER = "move the item that container names; its label follows";

// Summary: nextOf shall return the text of the `next:` line of an error.
// Spec: IMPS-188
// @purity pure
function nextOf(error) {
  if (error.next) return error.next;
  if (error.code === "InvalidChanges" && error.reply && error.reply.container) return NEXT_WITH_CONTAINER;
  return NEXT[error.code] || NEXT_DEFAULT;
}

// Summary: errorDetail shall return the key fields of a Control API error (5.7) on one line.
// Spec: IMPS-188, FR-143, FR-680, FR-690
// @purity pure
function errorDetail(json, includesProblemText = true) {
  const parts = [];
  if (json.id !== undefined && json.id !== null) parts.push(`id=${safeWord(json.id)}`);
  if (json.title) parts.push(`title=${quoted(cut(json.title, 80))}`);
  if (json.isArchived === true) parts.push("isArchived=true");
  if (json.storedCount !== undefined) parts.push(`storedCount=${Number(json.storedCount)}`);
  if (json.index !== undefined && json.index !== null) parts.push(`index=${json.index}`);
  if (json.field) parts.push(`field=${safeWord(json.field)}`);
  if (json.container) parts.push(`container=${safeWord(json.container)}`);
  if (json.figure) parts.push(`figure=${safeWord(json.figure)}`);
  if (Array.isArray(json.ids)) parts.push(`ids=${listIds(json.ids, IDS_MAX_CHARS)}`);
  if (json.itemsToDeleteCount !== undefined) parts.push(`itemsToDeleteCount=${json.itemsToDeleteCount}`);
  if (json.problemText && includesProblemText) parts.push(`problemText=${quoted(cut(json.problemText, MESSAGE_MAX_CHARS))}`);
  return parts.join(" ");
}

// Summary: request shall resolve to { status, text }, and reject with the network error (for example ECONNREFUSED: no Server).
// @purity non-pure
function request(port, method, urlPath, body, timeoutMs = DEFAULT_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    // @purity non-pure
    const data = body === undefined ? "" : JSON.stringify(body);
    const req = http.request({
      host: HOST, port, method, path: urlPath,
      headers: { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(data) },
    }, (res) => {
      // @purity non-pure
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.setTimeout(timeoutMs, () => {
      // @purity non-pure
      const error = new Error(`no reply within ${timeoutMs} ms`);
      error.code = "Timeout";
      req.destroy(error);
    });
    req.end(data);
  });
}

// Summary: requestJson shall do a request and resolve to { status, json }; `json` is null when the reply is not JSON.
// @purity non-pure
async function requestJson(port, method, urlPath, body, timeoutMs) {
  const reply = await request(port, method, urlPath, body, timeoutMs);
  let json = null;
  try {
    json = JSON.parse(reply.text);
  } catch (error) {
    json = null;
  }
  return { status: reply.status, json };
}

// Summary: openLineStream shall hold one GET stream and call `onLine` for each line; it returns `close`.
// Spec: IMPS-297
// Why: `onOpen` gets a 200; `onRefused` gets { status, text } of any other reply; `onEnd` runs once when the
// connection breaks, ends, or never opens. No timeout: a quiet Board sends nothing for hours.
// @purity non-pure
function openLineStream(port, urlPath, { onOpen, onLine, onRefused, onEnd }) {
  let isDone = false;
  // @purity non-pure
  const endOnce = () => {
    if (isDone) return;
    isDone = true;
    onEnd();
  };
  const req = http.request({ host: HOST, port, method: "GET", path: urlPath }, (res) => {
    // @purity non-pure
    let buffer = "";
    res.setEncoding("utf8");
    const isOpen = res.statusCode === 200;
    if (isOpen) onOpen();
    res.on("data", (chunk) => {
      // @purity non-pure
      buffer += chunk;
      if (!isOpen) return;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) if (line.trim() !== "" && !isDone) onLine(line.trim());
    });
    res.on("end", () => {
      // @purity non-pure
      if (isOpen) return endOnce();
      if (!isDone) {
        isDone = true;
        onRefused({ status: res.statusCode, text: buffer });
      }
      return undefined;
    });
    res.on("error", endOnce);
    res.on("close", endOnce);
  });
  req.on("error", endOnce);
  req.end();
  return () => {
    // @purity non-pure
    isDone = true;
    req.destroy();
  };
}

// Summary: isNoServer shall be true when nothing listens on the control port: the connection is refused.
// Spec: FR-140 (5.11.5)
// @purity pure
function isNoServer(error) {
  return Boolean(error && error.code === "ECONNREFUSED");
}

// Summary: isTimeout shall be true when the Control API took longer than the timeout.
// Why: The Server runs, but a Job did not end in time.
// @purity pure
function isTimeout(error) {
  return Boolean(error && error.code === "Timeout");
}

// Summary: networkError shall return NoServer when nothing listens on the port, JobTimeout when no reply came in time,
// and NetworkFailed with the code of the error for any other network error.
// Spec: IMPS-174, 5.11.5
// Why: A reset or a broken reply is no proof that the Board Server stopped, so it never sends the Agent to open_board (OMPV).
// @purity pure
function networkError(error) {
  if (isNoServer(error)) return new ToolError("NoServer", "the board is not running");
  if (isTimeout(error)) return new ToolError("JobTimeout", quoted(String(error.message)));
  const code = error && typeof error.code === "string" ? ` code=${error.code}` : "";
  return new ToolError("NetworkFailed", `${quoted(String(error && error.message))}${code}`);
}

// Summary: createControl shall return { call } for one control port.
// Spec: IMPS-188
// Why: `call` resolves to { status, json }, and throws a ToolError for a network error and for a status of 400 or above.
// @purity pure
function createControl(port) {
  return Object.freeze({
    // @purity non-pure
    async call(method, urlPath, body, timeoutMs) {
      let reply;
      try {
        reply = await requestJson(port, method, urlPath, body, timeoutMs);
      } catch (error) {
        throw networkError(error);
      }
      const json = reply.json || {};
      if (reply.status >= 400) throw new ToolError(json.errorCode || `Http${reply.status}`, errorDetail(json), undefined, json);
      return { status: reply.status, json };
    },
  });
}

module.exports = {
  request, requestJson, openLineStream, isNoServer, isTimeout, networkError, errorDetail, createControl, NEXT, nextOf,
  DEFAULT_TIMEOUT_MS, OPERATION_TIMEOUT_MS,
};
