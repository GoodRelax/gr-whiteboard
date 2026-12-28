"use strict";

// Summary: BoardApi (Adapter) serves the Page and carries the requests of the Pages to the session of their Board (5.2 of the spec).
// Spec: IMPS-251, IMPS-254, IMPS-271, IMPS-279, IMPS-334, IMPS-335, IMPS-421, IMPS-749, IMPS-760
// Why: The order of each request is Origin, Board ID, Token, body, then the session. No `await` lies between the
// lookup of the session and its use, so an unload or a rename never falls between them (11.2 of the architecture).

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");
const { AppError, faultCodeOf } = require("./app-error");
const { isBoardId } = require("./board-id");
const { createCaHttpServer } = require("./ca-http");
const { sendJson, readBody, parseJsonBody, sameSecret, refuse, listenOn, closeServer } = require("./http-server-transport");
const { matchBoard, splitTarget } = require("./route-table");

const PAGE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
// Spec: FR-869
// Why: The reply of an error that is no AppError names no inner detail; debug.log holds its code and the route.
const INTERNAL_PROBLEM_TEXT = "internal error; see debug.log";
const KEEP_ALIVE_MS = 20000;
const CLOSE_LIMIT_MS = 1000;
// Spec: FR-020
// Why: A stream keeps in memory what its Page has not read. The largest event is one POST of images (40 MB), so one such
// event and more always fits; an iPad on a slow LAN of 20 Mbit/s empties all of it in under 30 s, and a stroke is a few KB.
const MAX_WAITING_CHARS = 64 * 1024 * 1024;
// Why: A Page that reads takes its last events in this time; one that does not read would hold them for minutes.
const END_LIMIT_MS = 10000;
const LOCAL_ADDRESS = "127.0.0.1";
const EVERY_ADDRESS = "0.0.0.0";
// Spec: IMPS-271
const HOME_PATH = "/b/default/";
// Spec: IMPS-254
// Why: A name from a request never becomes a path; only these files are read, once, at the start (ADR-022).
const PAGE_MODULE_NAMES = Object.freeze([
  "board-api-client.mjs", "excalidraw-look.mjs", "board-path.mjs", "cert-lifetime.mjs", "change-sync.mjs",
  "claude-jobs.mjs", "connection-state.mjs", "edit-plan.mjs", "export-source.mjs", "element-author.mjs",
  "join-dialog.mjs", "mermaid-flowchart.mjs", "mermaid-look.mjs", "palette-presenter.mjs", "palette.mjs", "region-render.mjs", "scene-import.mjs", "scroll-hold.mjs",
  "paste-drop-intake.mjs", "scene-sync.mjs", "size-limits.mjs", "stream-connection.mjs", "svg-size.mjs", "text-measure.mjs",
  "toast-presenter.mjs", "ui-text.mjs", "view-guard.mjs", "view-scroller.mjs", "excalidraw-asset-path.mjs",
]);
const UI_TEXT_NAME = "ui-text.json";
// Spec: IMPS-749, IMPS-750
// Why: The copies of the libraries of the Page come from `pageLibraryFetcher` (page-library-fetcher.js, R-332), which knows the list.
const VENDOR_CONTENT_TYPES = Object.freeze({ ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2" });
// Why: The path of each copy holds the version of its package, so a browser may keep the file; an iPad on the LAN then loads the
// libraries once (about 7 MB at the first Page).
const VENDOR_CACHE_CONTROL = "public, max-age=31536000, immutable";

// Spec: IMPS-351, IMPS-352
const MAX_DEBUG_EVENTS = 50;
// Why: A hostile Page must not write text into the log, so a name counts only when it stands in these lists.
const PAGE_DEBUG_EVENTS = Object.freeze(["scroll", "keys", "send", "job", "vanished", "pageError"]);
const PAGE_ERROR_PLACES = Object.freeze([
  "texts", "theme", "sendElements", "sendFiles", "send", "autoSend", "jobResult", "visibility", "activity", "paste", "loadFonts", "stream",
]);
const ERROR_NAME_RULE = /^[A-Za-z]{1,40}$/;
const JOB_KINDS = Object.freeze(["answer", "draw", "mermaid", "edit", "screenshot", "export", "import"]);
const JOB_CODES = Object.freeze([
  "BoardNotLoaded", "ImportUnsupported", "JobFailed", "JobTimeout", "MermaidError", "MermaidUnsupported", "SnapshotFailed", "UnknownJob",
]);

// Spec: FR-863, NFR-014, FR-939, NFR-011, NFR-24, FR-1246
// Why: The Board Server serves every library of the Page itself (R-325), so the Page loads and calls nothing outside it.
// @purity pure
function contentSecurityPolicy(importMapHash) {
  return [
    "default-src 'self'",
    `script-src 'self' 'sha256-${importMapHash}'`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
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

// @purity pure
function browserModuleOf(commonJsSource, exportedName, dependencySource = "") {
  return `${dependencySource}const module = { exports: {} };\n{\n${commonJsSource}\n}\nexport const { ${exportedName} } = module.exports;\n`;
}

// Spec: IMPS-254
// @purity semi-pure-mutable
function loadPageModules(pageDir) {
  const pageModuleSources = PAGE_MODULE_NAMES.map((moduleName) =>
    [moduleName, readTextOrNull(path.join(pageDir, "lib", moduleName))]);
  const textWrapSource = fs.readFileSync(path.join(__dirname, "text-wrap.js"), "utf8");
  const appErrorSource = fs.readFileSync(path.join(__dirname, "app-error.js"), "utf8");
  const dispatcherSource = fs.readFileSync(path.join(__dirname, "event-dispatcher.js"), "utf8");
  const timerSource = fs.readFileSync(path.join(__dirname, "timer-state-machine.js"), "utf8");

  const dispatcherDependencies = `const appErrorModule = { exports: {} };\n{\nconst module = appErrorModule;\n${appErrorSource}\n}\n`
    + 'const require = (specifier) => ({ "./app-error": appErrorModule.exports })[specifier];\n';
  const timerDependencies = 'import * as eventDispatcherModule from "./event-dispatcher.mjs";\n'
    + 'const require = (specifier) => ({ "./event-dispatcher": eventDispatcherModule })[specifier];\n';

  const modules = new Map(pageModuleSources.filter(([, source]) => source !== null));
  modules.set("text-wrap.mjs", browserModuleOf(textWrapSource, "wrappedShapeLabel"));
  modules.set("event-dispatcher.mjs", browserModuleOf(dispatcherSource, "createEventDispatcher", dispatcherDependencies));
  modules.set("timer-state-machine.mjs", browserModuleOf(timerSource, "createTimer", timerDependencies));
  return modules;
}

// @purity semi-pure-mutable
function loadPageFiles(pageDir) {
  const html = fs.readFileSync(path.join(pageDir, "index.html"), "utf8");
  const script = fs.readFileSync(path.join(pageDir, "app.js"), "utf8");
  const modules = loadPageModules(pageDir);
  const uiText = readTextOrNull(path.join(pageDir, UI_TEXT_NAME));
  const hash = crypto.createHash("sha256").update(importMapOf(html)).digest("base64");
  return Object.freeze({ html, script, modules, uiText, csp: contentSecurityPolicy(hash) });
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

// Summary: pageDebugEvents shall return the events of a `debugEvents` list that the log may keep, at most 50, with known names and numbers only.
// Spec: IMPS-351, IMPS-352, IMPS-353
// @purity pure
function pageDebugEvents(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, MAX_DEBUG_EVENTS)
    .filter((entry) => entry !== null && typeof entry === "object" && PAGE_DEBUG_EVENTS.includes(entry.event))
    .map(
      // @purity pure
      (entry) => {
        const kept = { event: entry.event };
        if (JOB_KINDS.includes(entry.kind)) kept.kind = entry.kind;
        if (JOB_CODES.includes(entry.errorCode)) kept.errorCode = entry.errorCode;
        if (PAGE_ERROR_PLACES.includes(entry.where)) kept.where = entry.where;
        if (typeof entry.errorName === "string" && ERROR_NAME_RULE.test(entry.errorName)) kept.errorName = entry.errorName;
        for (const name of ["durationMs", "count"]) {
          if (Number.isFinite(entry[name])) kept[name] = entry[name];
        }
        // Spec: IMPS-350, IMPS-546
        for (const name of ["isScrollDeferred", "isScrolled"]) {
          if (typeof entry[name] === "boolean") kept[name] = entry[name];
        }
        return kept;
      },
    );
}

// Why: The replies of the POST routes, by route name. Each one runs with no `await`.
const POST_HANDLERS = Object.freeze({
  activity: () => ({}),
  // Why: `refusedElements` stands only in a reply that has something in it, so the Page can tell the Person.
  // @purity non-pure
  elements(session, pageId, body) {
    const { changedElementCount, refusedElements } = session.receiveElements(pageId, body.elements, body.editingId, body.isPasted === true);
    return refusedElements.length > 0 ? { changedElementCount, refusedElements } : { changedElementCount };
  },
  files: (session, pageId, body) => session.receiveFiles(pageId, body.files),
  send: (session, pageId) => session.send(pageId),
  // @purity non-pure
  autoSend(session, pageId, body) {
    const isAutoSendOn = body.isAutoSendOn === true;
    session.setAutoSend(isAutoSendOn);
    return { isAutoSendOn };
  },
  // @purity non-pure
  visibility(session, pageId, body) {
    session.setVisible(pageId, body.isPageVisible === true);
    return {};
  },
  // @purity non-pure
  job(session, pageId, body) {
    session.finishJob(pageId, body);
    return {};
  },
});

// Summary: createBoardApi shall return { listen, listenLan, close }.
// Spec: FR-044, FR-046, FR-166, FR-1229, R-315
// Why: `redact(text)` hides every Token. The local port is http on 127.0.0.1 from the start; the ports of LAN mode open only when
// LAN mode starts (listenLan, called by the LanModeStateMachine, 4.4.14), beside the local port.
// @purity non-pure
function createBoardApi({ host, config, clock, pageDir, pageLibraryFetcher, redact, debugLog }) {
  const files = loadPageFiles(pageDir);
  // Why: The CA certificate of LAN mode, or null until LAN mode starts with a CA.
  let caDer = null;
  // Why: Every server of LAN mode that was made, so close() also closes a port whose bind ends after the stop began (4.4.14).
  const lanServers = [];

  // @purity non-pure
  function sendFile(res, type, body, csp = files.csp) {
    res.writeHead(200, {
      "content-type": `${type}; charset=utf-8`,
      "cache-control": "no-store",
      "content-security-policy": csp,
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    res.end(body);
  }

  // Summary: sendVendorFile shall send one checked copy of a library with its content type, the Content Security Policy, and a long
  // cache, or reply PageLibrariesUnavailable while the copies are not ready.
  // Spec: IMPS-750, IMPS-760
  // Why: Only a path of the list becomes a file path (`pageLibraryFetcher.checkedFilePathOf`), so no path from a URL reaches the disk (ADR-022).
  // @purity non-pure
  async function sendVendorFile(res, filePath) {
    const unready = pageLibraryFetcher.unreadyError();
    if (unready !== null) throw unready;
    const body = await fs.promises.readFile(filePath);
    res.writeHead(200, {
      "content-type": VENDOR_CONTENT_TYPES[path.extname(filePath)],
      "cache-control": VENDOR_CACHE_CONTROL,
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
    if (!caDer) throw new AppError("UnknownRoute", 404, "no CA certificate (LAN mode only)");
    res.writeHead(200, {
      "content-type": "application/x-x509-ca-cert",
      "content-disposition": "attachment; filename=\"gr-whiteboard-ca.crt\"",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(caDer);
  }

  // Summary: boardOf shall return the current ID of the Board that the Token opens, and throw the same InvalidToken in every other case.
  // Spec: IMPS-279, IMPS-334, IMPS-335, IMPS-421, FR-858
  // @purity semi-pure-mutable
  function boardOf(boardId, given) {
    const found = host.resolve(boardId);
    const token = found ? host.tokenOf(found.id) : null;
    if (!sameSecret(given, token)) throw new AppError("InvalidToken", 403, "wrong or missing token");
    return found.id;
  }

  // Summary: sessionOf shall return the session of the Board, or throw BoardNotLoaded while the Server stops or the Board is not loaded.
  // Spec: FR-691, IMPS-291, IMPS-550, FR-434
  // Why: A Page that gets BoardNotLoaded keeps its changes and tries again, also when the Server itself stops.
  // @purity semi-pure-mutable
  function sessionOf(boardId, given) {
    const id = boardOf(boardId, given);
    if (host.isStoppingOrStopped) throw new AppError("BoardNotLoaded", 409, "the Server is stopping");
    return { id, session: host.sessionFor(id) };
  }

  // @purity pure
  function checkedPageId(pageId) {
    if (typeof pageId !== "string" || !PAGE_ID_PATTERN.test(pageId)) throw new AppError("InvalidPageId", 400, "page id is missing or wrong");
    return pageId;
  }

  // Summary: openStream shall hand one event stream to the session, which owns it until it ends.
  // Spec: IMPS-21, IMPS-200, IMPS-291, IMPS-597, IMPS-598
  // Why: The head goes out with the first event, so a refusal of the session still gets its own status.
  // @purity non-pure
  async function openStream(res, route, query) {
    const given = query.get("boardToken");
    boardOf(route.boardId, given);
    const pageId = checkedPageId(query.get("pageId"));
    const { session } = sessionOf(route.boardId, given);
    if (route.isTouch) session.touch();
    let isOpen = true;
    let keepAlive = null;
    let endLimit = null;
    // Why: Only the first event holds the whole Board, so what waits after it does not count for the limit; else a Page with
    // a large Board and a slow network would be closed again and again.
    let firstWaiting = null;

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
      if (firstWaiting === null) firstWaiting = res.writableLength;
      else if (res.writableLength > firstWaiting + MAX_WAITING_CHARS) cut();
    };
    // Summary: cut shall drop the stream with all data that waits; the Page connects again and gets the whole Board.
    // @purity non-pure
    const cut = () => {
      isOpen = false;
      res.destroy();
    };
    // @purity non-pure
    const close = () => {
      if (!isOpen) return;
      isOpen = false;
      if (keepAlive !== null) clock.clearInterval(keepAlive);
      writeHead();
      res.end();
      endLimit = clock.setTimeout(() => res.destroy(), END_LIMIT_MS);
    };

    // Why: A stream that ended inside addPage still needs its limit cleared, so this listener comes first.
    res.on("close", () => clock.clearTimeout(endLimit));
    const opening = session.addPage(pageId, send, query.get("isPageVisible") !== "0", close);
    const page = opening instanceof Promise ? await opening : opening;
    if (!isOpen) return;
    writeHead();
    // Why: A real event, not a comment, so the Page can see that the stream is alive (IMPS-25).
    keepAlive = clock.setInterval(() => send("heartbeatSent", {}), KEEP_ALIVE_MS);
    res.on(
      "close",
      // @purity non-pure
      () => {
        isOpen = false;
        clock.clearInterval(keepAlive);
        page.remove();
      },
    );
  }

  // Spec: IMPS-423, FR-997
  // @purity non-pure
  async function readPost(req, route) {
    if (!String(req.headers["content-type"] || "").startsWith("application/json")) {
      throw new AppError("InvalidContentType", 415, "content-type must be application/json");
    }
    return parseJsonBody(await readBody(req, route.maxBodyBytes), false);
  }

  // Why: The Token is checked before the body, so a stranger sends no large body, and once more after it,
  // because the Board may have got another ID, or have gone, while the body came in.
  // @purity non-pure
  async function servePost(req, res, route) {
    const given = req.headers["x-board-token"];
    boardOf(route.boardId, given);
    const body = await readPost(req, route);
    const { id, session } = sessionOf(route.boardId, given);
    const pageId = checkedPageId(body.pageId);
    if (route.isTouch) session.touch();
    for (const entry of pageDebugEvents(body.debugEvents)) debugLog.write({ ...entry, component: "page", board: id });
    sendJson(res, 200, POST_HANDLERS[route.name](session, pageId, body));
  }

  // Summary: sendPage shall send the Page, or reply PageLibrariesUnavailable while the copies of the libraries are not ready.
  // Spec: FR-200, IMPS-760
  // @purity non-pure
  function sendPage(res) {
    const unready = pageLibraryFetcher.unreadyError();
    if (unready !== null) throw unready;
    sendFile(res, "text/html", files.html);
  }

  // Spec: FR-693
  // @purity non-pure
  async function serveBoardRoute(req, res, route, query) {
    if (!isBoardId(route.boardId)) throw new AppError("InvalidBoardId", 400, "the Board ID breaks the rule of Board IDs");
    if (route.name === "page") sendPage(res);
    else if (route.name === "stream") await openStream(res, route, query);
    else await servePost(req, res, route);
  }

  // Spec: FR-990, IMPS-62
  // @purity non-pure
  async function serveRequest(req, res) {
    const { path: urlPath, query } = splitTarget(req.url);
    if (!isSameOrigin(req)) throw new AppError("InvalidOrigin", 403, "request from another site");
    const route = matchBoard(req.method, urlPath);
    if (route && route.boardId !== null) {
      await serveBoardRoute(req, res, route, query);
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
          sendFile(res, "text/javascript", files.modules.get(route.rest), files.csp);
          return;
        }
        // Spec: FR-174, IMPS-374
        if (route.rest === UI_TEXT_NAME && files.uiText !== null) {
          sendFile(res, "application/json", files.uiText);
          return;
        }
        break;
      // Spec: IMPS-749
      case "vendorFile":
        if (pageLibraryFetcher.checkedFilePathOf(route.rest) !== null && VENDOR_CONTENT_TYPES[path.extname(route.rest)] !== undefined) {
          await sendVendorFile(res, pageLibraryFetcher.checkedFilePathOf(route.rest));
          return;
        }
        break;
    }
    throw new AppError("UnknownRoute", 404, "no such path or method");
  }

  // Summary: knownErrorOf shall return an AppError as it is, and write any other error to debug.log and return 500 Internal.
  // Spec: FR-869
  // @purity non-pure
  function knownErrorOf(error, req) {
    if (error instanceof AppError) return error;
    const route = matchBoard(req.method, splitTarget(req.url).path);
    debugLog.write({ component: "BoardApi", event: "ErrorCaught", kind: route ? route.name : "request", errorCode: faultCodeOf(error) });
    return new AppError("Internal", 500, INTERNAL_PROBLEM_TEXT);
  }

  // @purity non-pure
  async function serveOrRefuse(req, res) {
    try {
      await serveRequest(req, res);
    } catch (error) {
      if (res.headersSent) res.end();
      else await refuse(req, res, knownErrorOf(error, req), { redact, clock });
    }
  }

  const server = http.createServer(serveOrRefuse);

  // Summary: closeLanServers shall close every server of LAN mode and forget it.
  // @purity non-pure
  function closeLanServers() {
    return Promise.all(lanServers.splice(0).map((each) => closeServer(each, clock, CLOSE_LIMIT_MS)));
  }

  // Summary: listenCaFile shall serve the CA file on `--ca-port` and resolve to `{caPort}` (the bound port), or to `{caPort: null, caProblemText}`.
  // Spec: IMPS-208, FR-578, FR-579
  // Why: A CA port that fails is no failure of LAN mode; the Join dialog then shows the CA link of FR-941.
  // @purity non-pure
  async function listenCaFile(der) {
    const caServer = createCaHttpServer(der);
    lanServers.push(caServer);
    try {
      return { caPort: await listenOn(caServer, config.caPort, EVERY_ADDRESS) };
    } catch (error) {
      lanServers.splice(lanServers.indexOf(caServer), 1);
      return { caPort: null, caProblemText: `cannot serve the CA file on port ${config.caPort}: ${error && error.message}` };
    }
  }

  return Object.freeze({
    // Summary: listen shall resolve to the port of the Board API with http on 127.0.0.1, also while LAN mode is on.
    // Spec: FR-044
    // @purity non-pure
    listen(port = config.port) {
      return listenOn(server, port, LOCAL_ADDRESS);
    },
    // Summary: listenLan shall bind `--lan-port` on all addresses with https and, with a CA, `--ca-port`, and resolve to `{lanPort, caPort,
    // caProblemText?}` with the bound ports; it shall reject with PortInUse when `--lan-port` cannot listen, with nothing left open.
    // Spec: FR-046, FR-166, FR-998, FR-1227, IMPS-733
    // Why: `tls` is { cert, key } and `der` the CA certificate or null; the CA file is served on the LAN port too (FR-941).
    // @purity non-pure
    async listenLan({ tls, caDer: der }) {
      let lanServer;
      try {
        lanServer = https.createServer({ cert: tls.cert, key: tls.key }, serveOrRefuse);
      } catch (error) {
        // Why: A key that does not fit the certificate, or a file that is no PEM, is a certificate that LAN mode cannot use (FR-998).
        throw new AppError("CertMissing", 409, `cannot use the certificate files of LAN mode (${faultCodeOf(error)}); run setup.js --prepares-lan-mode again`);
      }
      lanServers.push(lanServer);
      let lanPort;
      try {
        lanPort = await listenOn(lanServer, config.lanPort, EVERY_ADDRESS);
      } catch (error) {
        await closeLanServers();
        throw new AppError("PortInUse", 409, `cannot listen on --lan-port ${config.lanPort}: ${error && error.code ? error.code : "Error"}`);
      }
      caDer = der || null;
      return { lanPort, ...(caDer ? await listenCaFile(caDer) : { caPort: null }) };
    },
    // Summary: closeLan shall close the ports of LAN mode that a failed start left open.
    // Spec: FR-1227
    // @purity non-pure
    closeLan() {
      return closeLanServers();
    },
    // Summary: close shall close every bound port, the local one and those of LAN mode.
    // Spec: FR-006, FR-1229
    // Why: The sessions end their streams first (FR-006); a stream that is still open here is cut after the limit.
    // @purity non-pure
    close() {
      return Promise.all([closeServer(server, clock, CLOSE_LIMIT_MS), closeLanServers()]);
    },
  });
}

module.exports = {
  PAGE_DEBUG_EVENTS, PAGE_MODULE_NAMES, createBoardApi, contentSecurityPolicy, importMapOf, isSameOrigin, loadPageModules, pageDebugEvents,
};
