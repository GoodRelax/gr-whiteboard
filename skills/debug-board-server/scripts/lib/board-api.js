"use strict";

// Summary: BoardApi (Adapter) serves the Page and carries the requests of the Pages to the session of their Board (5.2 of the spec).
// Spec: IMPS-251, IMPS-254, IMPS-271, IMPS-279, IMPS-334, IMPS-335, IMPS-421
// Why: The order of each request is Origin, Board ID, Token, body, then the session. No `await` lies between the
// lookup of the session and its use, so an unload or a rename never falls between them (11.2 of the architecture).

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");
const { AppError } = require("./app-error");
const { isBoardId } = require("./board-id");
const { sendJson, readBody, parseJsonBody, sameSecret, refuse, listenOn, closeServer } = require("./http-util");
const { matchBoard, splitTarget } = require("./route-table");

const PAGE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const KEEP_ALIVE_MS = 20000;
const CLOSE_LIMIT_MS = 1000;
const PAGE_ORIGIN = "https://esm.sh";
const LOCAL_ADDRESS = "127.0.0.1";
const EVERY_ADDRESS = "0.0.0.0";
// Spec: IMPS-271
const HOME_PATH = "/b/default/";
// Spec: IMPS-254
// Why: A name from a request never becomes a path; only these files are read, once, at the start (ADR-022).
const PAGE_MODULE_NAMES = Object.freeze([
  "status-mark.mjs", "view-guard.mjs", "board-path.mjs", "region-render.mjs",
  "connection-state.mjs", "scene-import.mjs", "svg-size.mjs", "export-source.mjs",
]);

// Spec: IMPS-351, IMPS-352
const MAX_DEBUG_EVENTS = 50;
// Why: A hostile Page must not write text into the log, so a name counts only when it stands in these lists.
const PAGE_DEBUG_EVENTS = Object.freeze(["scroll", "keys", "send", "job", "vanished"]);
const JOB_KINDS = Object.freeze(["answer", "draw", "mermaid", "edit", "shot", "export", "import"]);
const JOB_CODES = Object.freeze([
  "BoardStopped", "ImportUnsupported", "JobFailed", "JobTimeout", "MermaidError", "MermaidUnsupported", "SnapshotFailed", "UnknownJob",
]);

// Spec: FR-863, NFR-014, FR-939
// Why: The page loads React and Excalidraw from esm.sh (R-005). Nothing else may be loaded or called.
// @purity pure
function contentSecurityPolicy(importMapHash) {
  return [
    "default-src 'self'",
    `script-src 'self' ${PAGE_ORIGIN} 'sha256-${importMapHash}'`,
    `style-src 'self' 'unsafe-inline' ${PAGE_ORIGIN}`,
    `font-src 'self' data: ${PAGE_ORIGIN}`,
    "img-src 'self' data: blob:",
    `connect-src 'self' ${PAGE_ORIGIN}`,
    `worker-src 'self' blob: ${PAGE_ORIGIN}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

// @purity pure
function importMapOf(html) {
  const match = /<script type="importmap">([\s\S]*?)<\/script>/.exec(html);
  return match ? match[1] : "";
}

// @purity semi-pure-mutable
function readTextOrNull(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// @purity semi-pure-mutable
function loadPageFiles(pageDir) {
  const html = fs.readFileSync(path.join(pageDir, "index.html"), "utf8");
  const script = fs.readFileSync(path.join(pageDir, "app.js"), "utf8");
  const hash = crypto.createHash("sha256").update(importMapOf(html)).digest("base64");
  const modules = new Map();
  for (const name of PAGE_MODULE_NAMES) {
    const text = readTextOrNull(path.join(pageDir, "lib", name));
    if (text !== null) modules.set(name, text);
  }
  return Object.freeze({ html, script, modules, csp: contentSecurityPolicy(hash) });
}

// Spec: IMPS-422
// Why: A request from another web site has another Origin. Pages of this Server send their own.
// @purity pure
function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch (error) {
    return false;
  }
}

// @purity pure
function isCountOrFlag(value) {
  return typeof value === "boolean" || Number.isFinite(value);
}

// Summary: pageDebugEvents shall return the events of a `debug` list that the log may keep, at most 50, with known names and numbers only.
// Spec: IMPS-351, IMPS-352, IMPS-353
// @purity pure
function pageDebugEvents(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_DEBUG_EVENTS)
    .filter((entry) => entry !== null && typeof entry === "object" && PAGE_DEBUG_EVENTS.includes(entry.event))
    .map((entry) => {
      // @purity pure
      const kept = { event: entry.event };
      if (JOB_KINDS.includes(entry.kind)) kept.kind = entry.kind;
      if (JOB_CODES.includes(entry.code)) kept.code = entry.code;
      for (const name of ["durationMs", "count"]) {
        if (Number.isFinite(entry[name])) kept[name] = entry[name];
      }
      for (const name of ["held", "moved"]) {
        if (isCountOrFlag(entry[name])) kept[name] = entry[name];
      }
      return kept;
    });
}

// Why: The replies of the POST routes, by route name. Each one runs with no `await`.
const POST_HANDLERS = Object.freeze({
  activity: () => ({}),
  elements: (session, pageId, body) => ({ changed: session.receiveElements(pageId, body.elements, body.editingId) }),
  files: (session, pageId, body) => session.receiveFiles(pageId, body.files),
  send: (session, pageId) => session.send(pageId),
  // @purity non-pure
  autoSend(session, pageId, body) {
    const isOn = body.on === true;
    session.setAutoSend(isOn);
    return { autoSend: isOn };
  },
  // @purity non-pure
  visibility(session, pageId, body) {
    session.setVisible(pageId, body.visible === true);
    return {};
  },
  // @purity non-pure
  job(session, pageId, body) {
    session.finishJob(pageId, body);
    return {};
  },
});

// Summary: createBoardApi shall return { listen, close }.
// Spec: FR-044, FR-046
// Why: `tls` is { cert, key } or null; `caDer` is the CA certificate or null; `redact(text)` hides every Token.
// @purity non-pure
function createBoardApi({ host, config, clock, tls = null, caDer = null, pageDir, redact, debugLog }) {
  const files = loadPageFiles(pageDir);

  // @purity non-pure
  function sendFile(res, type, body) {
    res.writeHead(200, {
      "content-type": `${type}; charset=utf-8`,
      "cache-control": "no-store",
      "content-security-policy": files.csp,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    res.end(body);
  }

  // Spec: IMPS-196, IMPS-197
  // Why: The CA certificate is public (no key), so it needs no Token; it exists only in LAN mode.
  // @purity non-pure
  function sendCaFile(res) {
    if (!caDer) throw new AppError("NotFound", 404, "no CA certificate (LAN mode only)");
    res.writeHead(200, {
      "content-type": "application/x-x509-ca-cert",
      "content-disposition": "attachment; filename=\"gr-whiteboard-ca.crt\"",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(caDer);
  }

  // Summary: boardOf shall return the current ID of the Board that the Token opens, and throw the same BadToken in every other case.
  // Spec: IMPS-279, IMPS-334, IMPS-335, IMPS-421, FR-858
  // @purity semi-pure-mutable
  function boardOf(boardId, given) {
    const found = host.resolve(boardId);
    const token = found ? host.tokenOf(found.id) : null;
    if (!sameSecret(given, token)) throw new AppError("BadToken", 403, "wrong or missing token");
    return found.id;
  }

  // Summary: sessionOf shall return the session of the Board, or throw BoardStopped while the Server stops or the Board is not loaded.
  // Spec: FR-691, IMPS-291, IMPS-550
  // Why: A Page that gets BoardStopped keeps its changes and tries again, also when the Server itself stops.
  // @purity semi-pure-mutable
  function sessionOf(boardId, given) {
    const id = boardOf(boardId, given);
    if (host.isStopping) throw new AppError("BoardStopped", 409, "the Server is stopping");
    return { id, session: host.sessionFor(id) };
  }

  // @purity pure
  function checkedPageId(pageId) {
    if (typeof pageId !== "string" || !PAGE_ID_PATTERN.test(pageId)) throw new AppError("BadPageId", 400, "page id is missing or wrong");
    return pageId;
  }

  // Summary: openStream shall hand one event stream to the session, which owns it until it ends.
  // Spec: IMPS-21, IMPS-200, IMPS-291
  // Why: The head goes out with the first event, so a refusal of the session still gets its own status.
  // @purity non-pure
  function openStream(res, route, query) {
    const given = query.get("t");
    boardOf(route.boardId, given);
    const pageId = checkedPageId(query.get("page"));
    const { session } = sessionOf(route.boardId, given);
    if (route.isTouch) session.touch();
    let isOpen = true;
    let keepAlive = null;

    // @purity non-pure
    const writeHead = () => {
      if (res.headersSent) return;
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
        connection: "keep-alive",
      });
      res.write("retry: 2000\n\n");
    };
    // @purity non-pure
    const send = (type, data) => {
      if (!isOpen) return;
      writeHead();
      res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // @purity non-pure
    const close = () => {
      if (!isOpen) return;
      isOpen = false;
      if (keepAlive !== null) clock.clearInterval(keepAlive);
      writeHead();
      res.end();
    };

    const page = session.addPage(pageId, send, query.get("visible") !== "0", close);
    if (!isOpen) return;
    writeHead();
    // Why: A real event, not a comment, so the Page can see that the stream is alive (IMPS-25).
    keepAlive = clock.setInterval(() => send("ping", {}), KEEP_ALIVE_MS);
    res.on("close", () => {
      // @purity non-pure
      isOpen = false;
      clock.clearInterval(keepAlive);
      page.remove();
    });
  }

  // Spec: IMPS-423
  // @purity non-pure
  async function readPost(req, route) {
    if (!String(req.headers["content-type"] || "").startsWith("application/json")) {
      throw new AppError("BadContentType", 415, "content-type must be application/json");
    }
    return parseJsonBody(await readBody(req, route.maxBodyBytes), false);
  }

  // Why: The Token is checked before the body, so a stranger sends no large body, and once more after it,
  // because the Board may have got another ID, or have gone, while the body came in.
  // @purity non-pure
  async function answerPost(req, res, route) {
    const given = req.headers["x-board-token"];
    boardOf(route.boardId, given);
    const body = await readPost(req, route);
    const { id, session } = sessionOf(route.boardId, given);
    const pageId = checkedPageId(body.page);
    if (route.isTouch) session.touch();
    for (const entry of pageDebugEvents(body.debug)) debugLog.write({ ...entry, source: "page", board: id });
    sendJson(res, 200, POST_HANDLERS[route.name](session, pageId, body));
  }

  // @purity non-pure
  async function answerBoardRoute(req, res, route, query) {
    if (!isBoardId(route.boardId)) throw new AppError("InvalidBoardId", 400, "the Board ID breaks the rule of Board IDs");
    if (route.name === "page") sendFile(res, "text/html", files.html);
    else if (route.name === "stream") openStream(res, route, query);
    else await answerPost(req, res, route);
  }

  // @purity non-pure
  async function answer(req, res) {
    const { path: urlPath, query } = splitTarget(req.url);
    if (!isSameOrigin(req)) throw new AppError("BadOrigin", 403, "request from another site");
    const route = matchBoard(req.method, urlPath);
    if (route && route.boardId !== null) {
      await answerBoardRoute(req, res, route, query);
      return;
    }
    switch (route && route.name) {
      case "home":
        res.writeHead(302, { location: HOME_PATH, "cache-control": "no-store" });
        res.end();
        return;
      case "script":
        sendFile(res, "text/javascript", files.script);
        return;
      case "icon":
        res.writeHead(204);
        res.end();
        return;
      case "caFile":
        sendCaFile(res);
        return;
      case "module":
        if (files.modules.has(route.rest)) {
          sendFile(res, "text/javascript", files.modules.get(route.rest));
          return;
        }
    }
    throw new AppError("NotFound", 404, "no such path or method");
  }

  // @purity non-pure
  async function handle(req, res) {
    try {
      await answer(req, res);
    } catch (error) {
      if (res.headersSent) res.end();
      else await refuse(req, res, error, { redact, clock });
    }
  }

  const server = tls ? https.createServer({ cert: tls.cert, key: tls.key }, handle) : http.createServer(handle);

  return Object.freeze({
    // Summary: listen shall resolve to the port; it takes the port of the config, on all addresses only in LAN mode.
    // Spec: FR-044, FR-046
    // @purity non-pure
    listen(port = config.port) {
      return listenOn(server, port, config.lan ? EVERY_ADDRESS : LOCAL_ADDRESS);
    },
    // Why: The sessions end their streams first (FR-006); a stream that is still open here is cut after the limit.
    // @purity non-pure
    close() {
      return closeServer(server, clock, CLOSE_LIMIT_MS);
    },
  });
}

module.exports = {
  PAGE_DEBUG_EVENTS, PAGE_MODULE_NAMES, createBoardApi, contentSecurityPolicy, importMapOf, isSameOrigin, pageDebugEvents,
};
