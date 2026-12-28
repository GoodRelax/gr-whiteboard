"use strict";

// Summary: ControlApi (Adapter) is the local API for the MCP Server, client.js, and board.js (5.3 of the spec).
// Spec: IMPS-424, IMPS-252, IMPS-253, IMPS-279, IMPS-340, IMPS-342, IMPS-435, IMPS-425
// Why: It listens on 127.0.0.1 only, also in LAN mode, so only this computer can post Answers (R-004).

const http = require("http");
const { AppError, faultCodeOf } = require("./app-error");
const { isBoardId, watcherNameOf, WATCHER_NAME_RULE } = require("./board-id");
const { OUTPUT_FORMAT_VERSION } = require("./output-format-version");
const { sendJson, readBody, parseJsonBody, refuse, listenOn, closeServer } = require("./http-server-transport");
const { isPoint, lineHeightOf, pointOf } = require("./request-rules");
const { isUnderBoards, matchControl, splitTarget } = require("./route-table");

const HOST = "127.0.0.1";
// Spec: IMPS-342
const CONTROL_API_VERSION = 2;
// Why: An Answer waits this long for the Leader; after that the route replies 202 and the Answer stays queued.
const ANSWER_WAIT_MS = 8000;
const CLOSE_LIMIT_MS = 2000;
const MAX_TITLE_CHARS = 80;
const MAX_ANSWERED_ID_CHARS = 64;
// Spec: IMPS-719, FR-1206
const MAX_SESSION_KEY_CHARS = 64;
// Spec: FR-869
// Why: The reply of an error that is no AppError names no inner detail; debug.log holds its code and the route.
const INTERNAL_PROBLEM_TEXT = "internal error; see debug.log";
// Why: The PNG of a Screenshot may shrink (FR-123); the PNG of an export may grow (FR-275).
const SHOT_SCALE = Object.freeze({ isInRange: (scale) => scale > 0 && scale <= 1, rule: "greater than 0 and at most 1" });
const EXPORT_SCALE = Object.freeze({ isInRange: (scale) => scale >= 1 && scale <= 4, rule: "from 1 to 4" });

// Summary: assertAnswerRequest shall throw InvalidText or InvalidAt for a bad body of an Answer, and return nothing for a good one.
// Spec: IMPS-31
// @purity pure
function assertAnswerRequest(request, maxTextChars) {
  const text = request && request.text;
  if (typeof text !== "string" || text.trim() === "" || text.length > maxTextChars) {
    throw new AppError("InvalidText", 400, `text must be 1 to ${maxTextChars} characters and not blank`);
  }
  if (request.at !== undefined && !isPoint(request.at)) {
    throw new AppError("InvalidAt", 400, "at must be {\"x\": number, \"y\": number}");
  }
}

// Why: Browsers send an Origin header; local tools do not. A web page must not use this API,
// and a Host other than ours means DNS rebinding.
// Spec: IMPS-425, FR-864
// @purity pure
function isLocalTool(req, port) {
  // Why: A browser marks its requests with Origin or Sec-Fetch-Site; a local tool sends neither.
  if (req.headers.origin !== undefined || req.headers["sec-fetch-site"] !== undefined) return false;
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

// Summary: within shall resolve to { isTimedOut: false, value } when `promise` resolves in `timeoutMs`, else to { isTimedOut: true }.
// @purity non-pure
function within(promise, timeoutMs, clock) {
  return new Promise(
    // @purity non-pure
    (resolve, reject) => {
      const timer = clock.setTimeout(() => resolve({ isTimedOut: true }), timeoutMs);
      promise.then(
        // @purity non-pure
        (value) => {
          clock.clearTimeout(timer);
          resolve({ isTimedOut: false, value });
        },
        // @purity non-pure
        (error) => {
          clock.clearTimeout(timer);
          reject(error);
        },
      );
    },
  );
}

// Summary: createControlApi shall return { listen, close, endStreams }.
// Spec: IMPS-4, IMPS-435
// Why: `onStop()` runs after the reply of `POST /v1/stop`; `redact(text)` hides every Token.
// @purity non-pure
function createControlApi({ host, config, clock, pageLibraryFetcher, redact, debugLog, onStop }) {
  let port = 0;
  // Why: The session ends its watch streams; this set is the last guard for one that it did not end (IMPS-439).
  const openStreams = new Set();

  // Spec: IMPS-435
  // @purity semi-pure-mutable
  function refuseWhileStopping() {
    if (host.isStoppingOrStopped) throw new AppError("ServerStopping", 503, "the Server is stopping");
  }

  // Why: A route that only reads works on an Unloaded Board too, from its files, and loads nothing (FR-245, FR-776).
  // @purity semi-pure-mutable
  function readerOf(found) {
    return found.isLoaded ? host.sessionFor(found.id) : host.readUnloadedBoard(found.id);
  }

  // Summary: openBoard shall load the Board for a session of the Agent, once the libraries of the Page are ready.
  // Spec: IMPS-200, IMPS-63, IMPS-759
  // Why: `host.open` gives a Promise (ADR-013); the touch follows the load, with the ID of the reply. The wait for the libraries
  // comes before the load, so a refused open loads nothing; the link of the reply then opens a whole Page.
  // @purity non-pure
  async function openBoard({ found, body, route }) {
    const options = { sessionKey: sessionKeyOf(body.session), lineHeight: lineHeightOf(body.lineHeight) };
    await pageLibraryFetcher.whenReady();
    const reply = await host.open(found.id, options);
    if (route.isTouch) host.sessionFor(reply.id).touch();
    return reply;
  }

  // Spec: IMPS-28, IMPS-29, IMPS-30, FR-254
  // @purity non-pure
  async function postAnswer({ session, body }) {
    assertAnswerRequest(body, config.maxTextChars);
    const queued = session.writeAnswer({ text: body.text, at: pointOf(body.at), answeredId: answeredIdOf(body.answeredId) });
    const result = await within(queued.done, ANSWER_WAIT_MS, clock);
    if (!result.isTimedOut) return result.value;
    return { isQueued: true, jobId: queued.jobId, openPageCount: session.status().openPageCount };
  }

  // Summary: postActivity shall give the activity of one session to the BoardSignalStateMachine and reply the Signal after it.
  // Spec: FR-417, FR-418, ADR-54, FR-1206, IMPS-719
  // Why: The session refuses an activity other than `reading`, `working`, and `waiting` with InvalidActivity (FR-417).
  // @purity non-pure
  function postActivity({ session, body }) {
    const sessionKey = sessionKeyOf(body.session);
    if (sessionKey === null) throw new AppError("InvalidSession", 400, `session must be 1 to ${MAX_SESSION_KEY_CHARS} characters`);
    return session.postActivity(sessionKey, body.activity);
  }

  // Spec: IMPS-337, IMPS-338
  // @purity semi-pure-mutable
  function readSends({ found, query }) {
    const sentAtMs = countIn(query, "sentAtMs");
    const since = countIn(query, "since") || 0;
    return readerOf(found).sends(sentAtMs === null ? { since } : { sentAtMs });
  }

  // Summary: markSendsShown shall note the complete Sends, the told loss, and the session of a read.
  // Spec: FR-1102, FR-1125, FR-236, IMPS-658
  // Why: `GET .../sends` also serves the watch of client.js, which shows no text of a Send, so the read tells it by itself.
  // @purity non-pure
  function markSendsShown({ found, body }) {
    const { seqs, expiredSendCount = 0 } = body;
    const isCount = (value) => Number.isInteger(value) && value >= 0;
    if (!Array.isArray(seqs) || !seqs.every(isCount) || !isCount(expiredSendCount)) {
      throw new AppError("InvalidQuery", 400, "give seqs as a list of whole numbers, and expiredSendCount as a whole number");
    }
    const sessionKey = body.session === undefined ? undefined : sessionKeyOf(body.session);
    if (sessionKey === null) throw new AppError("InvalidSession", 400, `session must be 1 to ${MAX_SESSION_KEY_CHARS} characters`);
    readerOf(found).markSendsShown({ seqs, expiredSendCount, ...(sessionKey === undefined ? {} : { sessionKey }) });
    return {};
  }

  // Spec: FR-206
  // @purity non-pure
  function renameBoard({ found, body }) {
    const change = {};
    if (body.newBoardId !== undefined) change.id = checkedBoardId(body.newBoardId);
    if (body.title !== undefined) change.title = checkedTitle(body.title);
    return host.rename(found.id, change);
  }

  // Why: Routes of the Board as a whole; they work in any state of the Board, and the Host judges the state (7.2).
  const HOST_ROUTE_ACTIONS = Object.freeze({
    open: openBoard,
    url: ({ found }) => host.linkOf(found.id),
    close: ({ found }) => host.close(found.id, "request"),
    archive: ({ found }) => host.archive(found.id),
    unarchive: ({ found }) => host.restore(found.id),
    rename: renameBoard,
    remove: ({ found, body }) => host.remove(found.id, { isDeletionPermitted: body.isDeletionPermitted === true }),
    status: ({ found }) => readerOf(found).status(),
    sends: readSends,
    sendsShown: markSendsShown,
    excalidraw: ({ found }) => ({ scene: readerOf(found).excalidrawFile() }),
  });

  // Why: Routes of one Loaded Board. An Operation checks its own body in the session.
  const SESSION_HANDLERS = Object.freeze({
    board: ({ session }) => session.items(),
    answer: postAnswer,
    activity: postActivity,
    draw: ({ session, body }) => session.draw(body),
    mermaid: ({ session, body }) => session.drawMermaid(body),
    edit: ({ session, body }) => session.edit(body),
    arrange: ({ session, body }) => session.arrange(body),
    scroll: ({ session, body }) => session.scrollView(body),
    deleteItems: ({ session, body }) => session.deleteItems(body),
    undo: ({ session, body }) => session.undo(body),
    screenshot: ({ session, body }) => session.takeScreenshot({ focusId: body.focusId, region: body.region, scale: scaleOf(body.scale, SHOT_SCALE) }),
    export: ({ session, body }) => session.exportArea({
      format: body.format, region: body.region, figure: body.figure, excludedIds: body.excludedIds, scale: scaleOf(body.scale, EXPORT_SCALE),
    }),
    importImage: ({ session, body }) => session.importImage({
      mimeType: body.mimeType, dataUrl: body.dataUrl, at: pointOf(body.at), originalSvgFile: body.originalSvgFile,
    }),
    loadExcalidraw: ({ session, body }) => session.loadExcalidraw({ scene: body.scene, at: pointOf(body.at) }),
  });

  // Summary: openWatch shall hold one stream of Event lines for a Watcher.
  // Spec: IMPS-549, IMPS-299, FR-223
  // Why: The first line tells the name that the Server gave. It goes out before any line of the session.
  // @purity non-pure
  async function openWatch(res, session, query) {
    const wanted = watcherNameOf(query.get("watcherName"));
    if (wanted === null) throw new AppError("InvalidWatcherName", 400, `watcherName must be ${WATCHER_NAME_RULE}`);
    let isOpen = true;
    let isEnding = false;
    // Why: The name comes back from the session, so a line that the session writes before that waits here.
    const earlyLines = [];
    let isStreamStarted = false;
    // @purity non-pure
    const writeLine = (line) => {
      if (!isOpen) return;
      if (!isStreamStarted) earlyLines.push(line);
      else res.write(`${line}\n`);
    };
    // @purity non-pure
    const endStream = () => {
      isEnding = true;
      if (!isOpen || !isStreamStarted) return;
      isOpen = false;
      openStreams.delete(endStream);
      res.end();
    };
    const opening = session.openWatch(wanted, sessionKeyOf(query.get("session")), writeLine, endStream);
    const watcher = opening instanceof Promise ? await opening : opening;
    res.writeHead(200, { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" });
    const started = { formatVersion: OUTPUT_FORMAT_VERSION, event: "WatchStarted", board: session.id, watcherName: watcher.name, atMs: clock.now() };
    res.write(`${JSON.stringify(started)}\n`);
    isStreamStarted = true;
    for (const line of earlyLines.splice(0, earlyLines.length)) writeLine(line);
    openStreams.add(endStream);
    res.on(
      "close",
      // @purity non-pure
      () => {
        isOpen = false;
        openStreams.delete(endStream);
        watcher.close();
      },
    );
    if (isEnding) endStream();
  }

  // Summary: boardFields shall return the fields that every reply of a Board has, with the ID of now, also after a rename.
  // Spec: IMPS-279, IMPS-340, IMPS-656
  // Why: After a delete there is no Board to ask, so the reply keeps the values from before.
  // @purity semi-pure-mutable
  function boardFields(askedId, before) {
    const found = host.resolve(askedId);
    if (!found) return before;
    const fields = { board: found.id, ...host.sendStateOf(found.id) };
    if (found.oldBoardId) fields.oldBoardId = found.oldBoardId;
    return fields;
  }

  // @purity non-pure
  async function readRequestBody(req, route) {
    if (route.body === "none") return {};
    return parseJsonBody(await readBody(req, route.maxBodyBytes), route.body === "optional");
  }

  // Spec: IMPS-200, IMPS-348
  // @purity non-pure
  async function runBoardRoute(context) {
    const { route, found } = context;
    const hostRouteAction = HOST_ROUTE_ACTIONS[route.name];
    if (hostRouteAction) return hostRouteAction(context);
    const session = host.sessionFor(found.id);
    if (route.isTouch) session.touch();
    return SESSION_HANDLERS[route.name]({ ...context, session });
  }

  // Summary: knownErrorOf shall return an AppError as it is, and write any other error to debug.log and return 500 Internal.
  // Spec: FR-869
  // @purity non-pure
  function knownErrorOf(error, routeName) {
    if (error instanceof AppError) return error;
    debugLog.write({ component: "ControlApi", event: "ErrorCaught", kind: routeName, errorCode: faultCodeOf(error) });
    return new AppError("Internal", 500, INTERNAL_PROBLEM_TEXT);
  }

  // Why: The body comes first, then the state of the Server and the Board, so no `await` lies between a check and its use.
  // @purity non-pure
  async function serveBoardRequest(req, res, route, query) {
    const askedId = checkedBoardId(route.boardId);
    const body = await readRequestBody(req, route);
    refuseWhileStopping();
    const found = host.resolve(askedId);
    if (!found) throw new AppError("UnknownBoard", 404, `no board ${askedId}`);
    const before = boardFields(askedId, {});
    try {
      if (route.name === "watch") {
        await openWatch(res, host.sessionFor(found.id), query);
        return;
      }
      const reply = await runBoardRoute({ route, found, body, query });
      sendJson(res, reply.isQueued === true ? 202 : 200, { ...reply, ...boardFields(askedId, before) });
    } catch (error) {
      if (res.headersSent) throw error;
      await refuse(req, res, knownErrorOf(error, route.name), { redact, clock, extra: boardFields(askedId, before) });
    }
  }

  // Spec: IMPS-355
  // Why: The log filters the form of each field; `component` is ours, so a caller cannot write as the Page.
  // @purity non-pure
  function logToolCall(body) {
    const board = isBoardId(body.board) ? body.board : undefined;
    debugLog.write({
      component: "mcp", tool: body.tool, errorCode: body.errorCode, durationMs: body.durationMs, toolItemCount: body.toolItemCount, board,
    });
  }

  // Spec: FR-990, IMPS-62
  // @purity non-pure
  async function serveRequest(req, res) {
    if (!isLocalTool(req, port)) throw new AppError("NotLocal", 403, "only local tools may use this API");
    const { path, query } = splitTarget(req.url);
    if (isUnderBoards(path)) refuseWhileStopping();
    const route = matchControl(req.method, path);
    if (!route) throw new AppError("UnknownRoute", 404, "no such path or method");
    if (route.boardId !== null) {
      await serveBoardRequest(req, res, route, query);
      return;
    }
    const body = await readRequestBody(req, route);
    switch (route.name) {
      case "serverStatus":
        sendJson(res, 200, { controlApiVersion: CONTROL_API_VERSION, ...host.status() });
        return;
      // Spec: FR-1222, FR-1226, FR-1227, IMPS-553, IMPS-729, IMPS-732, IMPS-733
      // Why: The reply waits for the LanModeStateMachine; the Host rejects with CertMissing, PortInUse, or ServerStopping.
      case "startLanMode":
        sendJson(res, 200, await host.startLanMode());
        return;
      case "stop":
        sendJson(res, 202, {});
        clock.setTimeout(onStop, 0);
        return;
      case "debugLog":
        logToolCall(body);
        sendJson(res, 200, {});
        return;
      case "listBoards":
        sendJson(res, 200, { boards: host.list({ includesArchived: query.get("includesArchived") === "1" }) });
        return;
      case "createBoard":
        refuseWhileStopping();
        sendJson(res, 201, await host.create({ id: checkedBoardId(body.id), title: checkedTitle(body.title) }));
        return;
    }
    throw new AppError("UnknownRoute", 404, "no such path or method");
  }

  // @purity non-pure
  async function serveOrRefuse(req, res) {
    try {
      await serveRequest(req, res);
    } catch (error) {
      if (res.headersSent) res.end();
      else await refuse(req, res, knownErrorOf(error, "request"), { redact, clock });
    }
  }

  const server = http.createServer(serveOrRefuse);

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

module.exports = { CONTROL_API_VERSION, createControlApi, assertAnswerRequest, isLocalTool };
