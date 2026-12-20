"use strict";

// Summary: ControlApi (Adapter) is the local API for the MCP Server, client.js, and board.js (5.3 of the spec).
// Spec: IMPS-424, IMPS-252, IMPS-253, IMPS-279, IMPS-340, IMPS-342, IMPS-435, IMPS-425
// Why: It listens on 127.0.0.1 only, also in LAN mode, so only this computer can post Answers (R-004).

const http = require("http");
const { AppError } = require("./app-error");
const { isBoardId, isWatcherName } = require("./board-id");
const { SCHEMA_VERSION } = require("./event-sink");
const { sendJson, readBody, parseJsonBody, refuse, listenOn, closeServer } = require("./http-util");
const { isUnderBoards, matchControl, splitTarget } = require("./route-table");

const HOST = "127.0.0.1";
// Spec: IMPS-342
const CONTROL_API_VERSION = 2;
// Why: `say` waits this long for the Leader; after that it answers 202 and the Answer stays queued.
const SAY_WAIT_MS = 8000;
const CLOSE_LIMIT_MS = 2000;
const MAX_TITLE_CHARS = 80;
const MAX_ANSWERED_ID_CHARS = 64;
const MAX_SESSION_KEY_CHARS = 64;
// Spec: FR-919
const LINE_HEIGHT_MIN = 1;
const LINE_HEIGHT_MAX = 3;
// Why: The PNG of a Screenshot may shrink (FR-123); the PNG of an export may grow (FR-275).
const SHOT_SCALE = Object.freeze({ isInRange: (scale) => scale > 0 && scale <= 1, rule: "greater than 0 and at most 1" });
const EXPORT_SCALE = Object.freeze({ isInRange: (scale) => scale >= 1 && scale <= 4, rule: "from 1 to 4" });

// @purity pure
function isPoint(value) {
  return Boolean(value) && Number.isFinite(value.x) && Number.isFinite(value.y);
}

// Summary: pointOf shall return `at` as { x, y }, null when the body has none, and throw InvalidAt for any other value.
// Spec: IMPS-31
// @purity pure
function pointOf(at) {
  if (at === undefined) return null;
  if (!isPoint(at)) throw new AppError("InvalidAt", 400, "at must be {\"x\": number, \"y\": number}");
  return { x: at.x, y: at.y };
}

// Spec: IMPS-31
// @purity pure
function validateAnswer(request, maxTextChars) {
  const text = request && request.text;
  if (typeof text !== "string" || text.trim() === "" || text.length > maxTextChars) {
    return new AppError("InvalidText", 400, `text must be 1 to ${maxTextChars} characters and not blank`);
  }
  if (request.at !== undefined && !isPoint(request.at)) {
    return new AppError("InvalidAt", 400, "at must be {\"x\": number, \"y\": number}");
  }
  return null;
}

// Why: Browsers send an Origin header; local tools do not. A web page must not use this API,
// and a Host other than ours means DNS rebinding.
// Spec: IMPS-425
// @purity pure
function isLocalTool(req, port) {
  if (req.headers.origin !== undefined) return false;
  const host = String(req.headers.host || "");
  return host === `${HOST}:${port}` || host === `localhost:${port}`;
}

// Spec: IMPS-172
// @purity pure
function scaleOf(value, range) {
  const scale = value === undefined ? 1 : value;
  if (typeof scale !== "number" || !range.isInRange(scale)) {
    throw new AppError("InvalidScale", 400, `scale must be a number ${range.rule}`);
  }
  return scale;
}

// Spec: FR-919
// @purity pure
function lineHeightOf(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !(value >= LINE_HEIGHT_MIN && value <= LINE_HEIGHT_MAX)) {
    throw new AppError("InvalidLineHeight", 400, `lineHeight must be a number from ${LINE_HEIGHT_MIN} to ${LINE_HEIGHT_MAX}`);
  }
  return value;
}

// @purity pure
function checkedBoardId(id) {
  if (!isBoardId(id)) {
    throw new AppError("InvalidBoardId", 400, "a Board ID has 1 to 32 characters from a-z, 0-9, and -, with no - at an end, and is no device name of Windows");
  }
  return id;
}

// Why: A title is one line of 1 to 80 characters (glossary, `boardTitle`); a character counts as one code point.
// @purity pure
function checkedTitle(title) {
  if (typeof title !== "string" || title.trim() === "" || [...title].length > MAX_TITLE_CHARS) {
    throw new AppError("InvalidTitle", 400, `title must be 1 to ${MAX_TITLE_CHARS} characters and not blank`);
  }
  return title;
}

// Why: The key only tells a re-armed Monitor from another session, so a missing or bad key counts as no session.
// @purity pure
function sessionKeyOf(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_SESSION_KEY_CHARS ? value : null;
}

// Why: A missing id falls back to the placement rule of 5.5 of the spec, and so does an id that no Item can have.
// @purity pure
function answeredIdOf(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ANSWERED_ID_CHARS ? value : null;
}

// Summary: countIn shall return the whole number of a query field, null when the query has no such field, and throw InvalidQuery for other text.
// @purity pure
function countIn(query, name) {
  const text = query.get(name);
  if (text === null) return null;
  if (!/^\d{1,15}$/.test(text)) throw new AppError("InvalidQuery", 400, `${name} must be a whole number`);
  return Number(text);
}

// @purity non-pure
function within(promise, ms, clock) {
  return new Promise((resolve, reject) => {
    // @purity non-pure
    const timer = clock.setTimeout(() => resolve({ timedOut: true }), ms);
    promise.then(
      (value) => {
        // @purity non-pure
        clock.clearTimeout(timer);
        resolve({ timedOut: false, value });
      },
      (error) => {
        // @purity non-pure
        clock.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

// Summary: createControlApi shall return { listen, close, endStreams }.
// Spec: IMPS-4, IMPS-435
// Why: `onStop()` runs after the reply of `POST /v1/stop`; `redact(text)` hides every Token.
// @purity non-pure
function createControlApi({ host, config, clock, redact, debugLog, onStop }) {
  let port = 0;
  // Why: The session ends its watch streams; this set is the last guard for one that it did not end (IMPS-439).
  const openStreams = new Set();

  // Spec: IMPS-435
  // @purity semi-pure-mutable
  function refuseWhileStopping() {
    if (host.isStopping) throw new AppError("ServerStopping", 503, "the Server is stopping");
  }

  // Why: A route that only reads works on an Unloaded Board too, from its files, and loads nothing (FR-245, FR-776).
  // @purity semi-pure-mutable
  function readerOf(found) {
    return found.isLoaded ? host.sessionFor(found.id) : host.storedView(found.id);
  }

  // Summary: openBoard shall load the Board for a session of the Agent.
  // Spec: IMPS-200, IMPS-63
  // @purity non-pure
  function openBoard({ found, body, route }) {
    const options = { sessionKey: sessionKeyOf(body.session), lineHeight: lineHeightOf(body.lineHeight) };
    const reply = host.open(found.id, options);
    if (route.isTouch) host.sessionFor(found.id).touch();
    return reply;
  }

  // Spec: IMPS-28, IMPS-29, IMPS-30, FR-254
  // @purity non-pure
  async function say({ session, body }) {
    const invalid = validateAnswer(body, config.maxTextChars);
    if (invalid) throw invalid;
    const queued = session.say({ text: body.text, at: pointOf(body.at), answeredId: answeredIdOf(body.answeredId) });
    const result = await within(queued.done, SAY_WAIT_MS, clock);
    if (!result.timedOut) return result.value;
    return { queued: true, jobId: queued.jobId, pageCount: session.status().pageCount };
  }

  // Spec: IMPS-337, IMPS-338
  // @purity semi-pure-mutable
  function readSends({ found, query }) {
    const atMs = countIn(query, "atMs");
    const since = countIn(query, "since") || 0;
    return readerOf(found).sends(atMs === null ? { since } : { atMs });
  }

  // Spec: FR-206
  // @purity non-pure
  function renameBoard({ found, body }) {
    const change = {};
    if (body.id !== undefined) change.id = checkedBoardId(body.id);
    if (body.title !== undefined) change.title = checkedTitle(body.title);
    return host.rename(found.id, change);
  }

  // Why: Routes of the Board as a whole; they work in any state of the Board, and the Host judges the state (7.2).
  const HOST_HANDLERS = Object.freeze({
    open: openBoard,
    link: ({ found }) => host.linkOf(found.id),
    close: ({ found }) => host.close(found.id, "request"),
    archive: ({ found }) => host.archive(found.id),
    restore: ({ found }) => host.restore(found.id),
    rename: renameBoard,
    remove: ({ found, body }) => host.remove(found.id, { confirm: body.confirm === true }),
    status: ({ found }) => ({ lan: config.lan, ...readerOf(found).status() }),
    sends: readSends,
    excalidraw: ({ found }) => ({ file: readerOf(found).excalidrawFile() }),
  });

  // Why: Routes of one Loaded Board. An Operation checks its own body in the session.
  const SESSION_HANDLERS = Object.freeze({
    items: ({ session }) => session.items(),
    say,
    // Spec: IMPS-59
    // @purity non-pure
    signal({ session, body }) {
      session.setSignal(String(body.state || ""));
      return { state: body.state };
    },
    draw: ({ session, body }) => session.draw(body),
    mermaid: ({ session, body }) => session.mermaid(body),
    edit: ({ session, body }) => session.edit(body),
    delete: ({ session, body }) => session.deleteItems(body),
    undo: ({ session, body }) => session.undo(body),
    shot: ({ session, body }) => session.shot({ focusId: body.focusId, region: body.region, scale: scaleOf(body.scale, SHOT_SCALE) }),
    export: ({ session, body }) => session.exportArea({
      format: body.format, region: body.region, figure: body.figure, exclude: body.exclude, scale: scaleOf(body.scale, EXPORT_SCALE),
    }),
    import: ({ session, body }) => session.importImage({
      mimeType: body.mimeType, dataUrl: body.dataUrl, at: pointOf(body.at), link: body.link,
    }),
    load: ({ session, body }) => session.load({ file: body.file, at: pointOf(body.at) }),
  });

  // Summary: openWatch shall hold one stream of Event lines for a Watcher.
  // Spec: IMPS-549, IMPS-299, FR-223
  // Why: The first line tells the name that the Server gave. It goes out before any line of the session.
  // @purity non-pure
  function openWatch(res, session, query) {
    const wanted = query.get("as");
    if (!isWatcherName(wanted)) throw new AppError("InvalidWatcherName", 400, "as must be 1 to 32 characters with no space and no >");
    let isOpen = true;
    let isEnding = false;
    // Why: The name comes back from the session, so a line that the session writes before that waits here.
    let early = [];
    // @purity non-pure
    const writeLine = (line) => {
      if (!isOpen) return;
      if (early !== null) early.push(line);
      else res.write(`${line}\n`);
    };
    // @purity non-pure
    const endStream = () => {
      isEnding = true;
      if (!isOpen || early !== null) return;
      isOpen = false;
      openStreams.delete(endStream);
      res.end();
    };
    const watcher = session.openWatch(wanted, sessionKeyOf(query.get("session")), writeLine, endStream);
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
    const started = { v: SCHEMA_VERSION, event: "WatchStarted", board: session.id, as: watcher.name, atMs: clock.now() };
    res.write(`${JSON.stringify(started)}\n`);
    const held = early;
    early = null;
    for (const line of held) writeLine(line);
    openStreams.add(endStream);
    res.on("close", () => {
      // @purity non-pure
      isOpen = false;
      openStreams.delete(endStream);
      watcher.close();
    });
    if (isEnding) endStream();
  }

  // Summary: boardFields shall return the fields that every reply of a Board has, with the ID of now, also after a rename.
  // Spec: IMPS-279, IMPS-340
  // Why: After a delete there is no Board to ask, so the reply keeps the values from before.
  // @purity semi-pure-mutable
  function boardFields(askedId, before) {
    const found = host.resolve(askedId);
    if (!found) return before;
    const fields = { board: found.id, sendCount: host.sendCountOf(found.id) };
    if (found.movedFrom) fields.movedFrom = found.movedFrom;
    return fields;
  }

  // @purity non-pure
  async function readRequestBody(req, route) {
    if (route.body === "none") return {};
    return parseJsonBody(await readBody(req, route.maxBodyBytes), route.body === "optional");
  }

  // Spec: IMPS-200, IMPS-348
  // @purity non-pure
  async function runBoardHandler(context) {
    const { route, found } = context;
    const hostHandler = HOST_HANDLERS[route.name];
    if (hostHandler) return hostHandler(context);
    const session = host.sessionFor(found.id);
    if (route.isTouch) session.touch();
    return SESSION_HANDLERS[route.name]({ ...context, session });
  }

  // Why: The body comes first, then the state of the Server and the Board, so no `await` lies between a check and its use.
  // @purity non-pure
  async function answerBoard(req, res, route, query) {
    const askedId = checkedBoardId(route.boardId);
    const body = await readRequestBody(req, route);
    refuseWhileStopping();
    const found = host.resolve(askedId);
    if (!found) throw new AppError("NoSuchBoard", 404, `no board ${askedId}`);
    const before = boardFields(askedId, {});
    try {
      if (route.name === "watch") {
        openWatch(res, host.sessionFor(found.id), query);
        return;
      }
      const reply = await runBoardHandler({ route, found, body, query });
      sendJson(res, reply.queued === true ? 202 : 200, { ...reply, ...boardFields(askedId, before) });
    } catch (error) {
      if (res.headersSent) throw error;
      await refuse(req, res, error, { redact, clock, extra: boardFields(askedId, before) });
    }
  }

  // Spec: IMPS-355
  // Why: The log filters the form of each field; `source` is ours, so a caller cannot write as the Page.
  // @purity non-pure
  function logToolCall(body) {
    const board = isBoardId(body.board) ? body.board : undefined;
    debugLog.write({ source: "mcp", tool: body.tool, code: body.code, durationMs: body.durationMs, count: body.count, board });
  }

  // @purity non-pure
  async function answer(req, res) {
    if (!isLocalTool(req, port)) throw new AppError("NotLocal", 403, "only local tools may use this API");
    const { path, query } = splitTarget(req.url);
    if (isUnderBoards(path)) refuseWhileStopping();
    const route = matchControl(req.method, path);
    if (!route) throw new AppError("NotFound", 404, "no such path or method");
    if (route.boardId !== null) {
      await answerBoard(req, res, route, query);
      return;
    }
    const body = await readRequestBody(req, route);
    switch (route.name) {
      case "serverStatus":
        sendJson(res, 200, { controlApiVersion: CONTROL_API_VERSION, ...host.status() });
        return;
      case "stop":
        sendJson(res, 202, {});
        clock.setTimeout(onStop, 0);
        return;
      case "debug":
        logToolCall(body);
        sendJson(res, 200, {});
        return;
      case "listBoards":
        sendJson(res, 200, { boards: host.list({ isArchivedToo: query.get("archived") === "1" }) });
        return;
      case "createBoard":
        refuseWhileStopping();
        sendJson(res, 201, host.create({ id: checkedBoardId(body.id), title: checkedTitle(body.title) }));
        return;
    }
    throw new AppError("NotFound", 404, "no such path or method");
  }

  const server = http.createServer(async (req, res) => {
    // @purity non-pure
    try {
      await answer(req, res);
    } catch (error) {
      if (res.headersSent) res.end();
      else await refuse(req, res, error, { redact, clock });
    }
  });

  return Object.freeze({
    // Summary: listen shall resolve to the port; it takes the Control port of the config.
    // Spec: IMPS-424
    // @purity non-pure
    async listen(wantedPort = config.controlPort) {
      port = await listenOn(server, wantedPort, HOST);
      return port;
    },
    // Spec: IMPS-439
    // @purity non-pure
    endStreams() {
      for (const endStream of [...openStreams]) endStream();
    },
    // @purity non-pure
    close() {
      return closeServer(server, clock, CLOSE_LIMIT_MS);
    },
  });
}

module.exports = { CONTROL_API_VERSION, createControlApi, validateAnswer, isLocalTool };
