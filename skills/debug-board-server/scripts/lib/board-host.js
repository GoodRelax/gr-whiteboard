"use strict";

// Summary: BoardHost (Use Case) holds the set of Boards: it loads, unloads, moves, and limits them, and tells when none is loaded.
// Spec: FR-200, FR-211, FR-237, FR-245, ADR-012, ADR-013
// Why: Every lifecycle step runs with no `await`, so two requests never interleave inside one. Each stored Board has its own
// BoardLifecycleStateMachine (4.4.5, board-lifecycle.js); a request waits in an in-between state only for the FolderMoveRetryTimer,
// so the lifecycle calls return a Promise of the reply.

const crypto = require("crypto");
const { version: PACKAGE_VERSION } = require("../../package.json");
const { AppError } = require("./app-error");
const { createAsideNotes, textWithBoard } = require("./aside-notes");
const { MAX_TOTAL_CHARS } = require("./board-files");
const { FOLDER_MOVE_GAP_MS, FOLDER_MOVE_TRIES } = require("./board-folder");
const { isBoardId } = require("./board-id");
const { AT_TRY_LIMIT, NEW_ID_FREE, NEW_ID_IN_USE, NO_NEW_ID, UNDER_TRY_LIMIT, createBoardLifecycle } = require("./board-lifecycle");
const { createBoardSession, createStoredView, linksOf } = require("./board-session");
const { lineHeightOf } = require("./request-rules");
const { faultCodeOf } = require("./debug-log");
const { createLanMode } = require("./lan-mode");
const { createSentLog } = require("./sent-log");
const { createTimer } = require("./timer-state-machine");

// Spec: FR-211
const MAX_LOADED_BOARDS = 8;
const MAX_STORED_BOARDS = 50;
// Spec: FR-686
// Why: The image text of two full Boards (400 MB), so eight Boards of 200 MB cannot fill the memory.
const MAX_IMAGE_CHARS = 2 * MAX_TOTAL_CHARS;
// Why: More than this in one reply is not read; the rest waits for the next open.
const MAX_NOTICES = 3;
// Spec: FR-869, IMPS-600
const INTERNAL_PROBLEM_TEXT = "internal error; see debug.log";
// Spec: IMPS-726
const CERT_DEPRECATED_TEXT = "From 2031 on, this certificate is deprecated: the CA of LAN mode (NIST IR 8547). LAN mode works until 2035-12-31; the board on this computer keeps working after that.";
// Spec: IMPS-206
// Why: The network of LAN mode while LAN mode is off: no LAN address serves, so every list of LAN links is empty.
const NO_LAN_NETWORK = Object.freeze({ addresses: Object.freeze([]), interfaces: Object.freeze([]), caPort: null, routeAddress: null });
// Why: The ports of LAN mode for a Host with no Board API (tests): LAN mode cannot start.
const NO_LAN_PORTS = Object.freeze({
  open: () => Promise.reject(new AppError("CertMissing", 409, "no certificate; run setup.js --lan first")),
  close: () => undefined,
});

// Summary: SERVER_STATE_MACHINE is the ServerStateMachine of 4.4.1, one cell per event and state.
// Why: A cell is the next state, "ignore", or "error". The final states Stopped and Failed take no event.
// Why: It stands here and not in server.js, because the Host raises most of its events (load, last unload, timer).
const SERVER_STATE_MACHINE = Object.freeze({
  StartFailed: Object.freeze({ Starting: "Failed", Waiting: "error", Serving: "error", Stopping: "error" }),
  ListenCompleted: Object.freeze({ Starting: "Waiting", Waiting: "error", Serving: "error", Stopping: "ignore" }),
  BoardLoaded: Object.freeze({ Starting: "error", Waiting: "Serving", Serving: "ignore", Stopping: "error" }),
  LastBoardUnloaded: Object.freeze({ Starting: "error", Waiting: "error", Serving: "Stopping", Stopping: "ignore" }),
  EmptyServerTimerExpired: Object.freeze({ Starting: "ignore", Waiting: "Stopping", Serving: "ignore", Stopping: "ignore" }),
  StopRequested: Object.freeze({ Starting: "Stopping", Waiting: "Stopping", Serving: "Stopping", Stopping: "ignore" }),
  Saved: Object.freeze({ Starting: "error", Waiting: "error", Serving: "error", Stopping: "Stopped" }),
  LifecycleRequested: Object.freeze({ Starting: "error", Waiting: "Waiting", Serving: "Serving", Stopping: "Stopping" }),
});

const SILENT_LOG = Object.freeze({ write: () => true });

// Spec: IMPS-20
// Why: A random versionNonce, as Excalidraw makes them.
// @purity non-pure
function randomNonce() {
  return crypto.randomInt(1, 2 ** 31 - 1);
}

// @purity non-pure
function randomElementId() {
  return crypto.randomBytes(15).toString("base64url");
}

// @purity pure
function noSuchBoard(id) {
  return new AppError("UnknownBoard", 404, `no board ${id}`);
}

// Summary: refusalOf shall return the error BoardIsArchived or BoardExists for a request on a Board in the wrong state.
// Spec: IMPS-295
// @purity pure
function refusalOf(code, entry) {
  const message = code === "BoardIsArchived" ? `board ${entry.id} is archived` : `board ${entry.id} is not archived`;
  return new AppError(code, 409, message, { id: entry.id, title: entry.title });
}

// Summary: unloadOrderOf shall return the sessions in the order in which a new Board may push them out.
// Spec: FR-686
// Why: First the Boards with no connected Page, then the rest, and in each part the oldest touch first.
// @purity semi-pure-mutable
function unloadOrderOf(sessions) {
  return [...sessions].sort((a, b) => Number(a.openPageCount() > 0) - Number(b.openPageCount() > 0) || a.lastTouchMs() - b.lastTouchMs());
}

// Summary: createBoardHost shall return the one Host of the Server.
// Spec: FR-200, IMPS-332, IMPS-333, FR-1222
// Why: `lanPorts` is `{open, close}` of the Board API for LAN mode: `open()` reads the certificate files and binds `--lan-port` and
// `--ca-port`, and resolves to `{caPort, addresses, interfaces, routeAddress, isDeprecated}` or rejects with an AppError `CertMissing`
// or `PortInUse`; `close()` closes what `open()` bound. The Host owns the LanModeStateMachine (4.4.14, lan-mode.js).
// Why: `onEmpty(reason)` tells server.js to stop, with "lastBoard" or "noBoard"; it runs at the end of a lifecycle step.
// Why: `keptFolder` names a folder with older work that no Board shows; the reply of the first open names it, then `onKeptFolderTold()` runs.
// Why: `startNotices` are sentences for the user about the data folder; the reply of the first open carries them too.
// Why: `onNoticesLeft(texts)` gets every sentence that no reply held yet, as soon as a new one comes and at the stop, so a Server that
// ends in any way loses none. `onKeptFolderTold(texts)` runs after a reply told something; `texts` are the sentences that are still left.
// Why: Only tests give `nonce`, `newId`, and `maxImageChars`, or leave out `debugLog`.
// @purity non-pure
function createBoardHost({
  catalog, config, events, clock, onEmpty, debugLog = SILENT_LOG, keptFolder = null, onKeptFolderTold = () => undefined, startNotices = [],
  onNoticesLeft = () => undefined, lanPorts = NO_LAN_PORTS,
  nonce = randomNonce, newId = randomElementId, maxImageChars = MAX_IMAGE_CHARS,
}) {
  // Why: Map id -> BoardSession of the Loaded Boards; a rename moves the session to its new key.
  const sessions = new Map();
  // Why: Map id -> the lifecycle of a stored Board (its BoardLifecycleStateMachine); a rename moves it to its new key.
  const lifecycles = new Map();
  // Why: The replies of the requests; they go out after the whole step (runStep).
  const outbox = [];
  let stepDepth = 0;
  let currentServerState = "Starting";
  let untoldFolder = keptFolder;
  const asideNotes = createAsideNotes(() => onNoticesLeft(leftTexts()));
  let startTexts = [...startNotices];
  const untoldTexts = [];
  // Why: The notice of IMPS-726 stays out of `untoldTexts`, so it never reaches `untoldNotices` of the data folder; the next start of
  // LAN mode makes it again.
  const lanTexts = [];

  // Section: the state machine of LAN mode

  // Summary: lanNetwork shall return `{isLanMode, lanPort, addresses, interfaces, caPort, routeAddress}` for the links of the Boards.
  // Spec: FR-044, FR-046, IMPS-206
  // @purity semi-pure-mutable
  function lanNetwork() {
    const listened = lanMode.listened();
    return { isLanMode: listened !== null, lanPort: config.lanPort, ...(listened || NO_LAN_NETWORK) };
  }

  // Spec: FR-1238, IMPS-742
  // Why: The ServerCertEndTimer is a TimerStateMachine of its own (4.4.12); it only raises ServerCertEndTimerExpired to the
  // LanModeStateMachine. Each start gives the time to the end of the server certificate of that start.
  const serverCertEndTimer = createTimer({
    clock,
    durationMs: 0,
    // @purity non-pure
    onExpired: () => lanMode.dispatch({ trigger: "ServerCertEndTimerExpired" }),
  });

  const lanMode = createLanMode({
    openLanPorts: () => lanPorts.open(),
    closeLanPorts: () => lanPorts.close(),
    // Spec: IMPS-732
    // @purity pure
    replyOf: (listened) => ({
      isLanMode: true, lanPort: config.lanPort, ...(listened.caPort ? { caPort: listened.caPort } : {}), lanAddressCount: listened.addresses.length,
    }),
    // Spec: FR-1225
    // @purity non-pure
    sendLanModeStarted(listened) {
      const caPort = listened.caPort ? { caPort: listened.caPort } : {};
      events.emit({ event: "LanModeStarted", lanPort: config.lanPort, ...caPort, lanAddressCount: listened.addresses.length });
    },
    // Spec: FR-1223, FR-1224, FR-1239, IMPS-731
    // Why: No Board unloads and no stream closes; each Page only gets the new state of LAN mode and its new links.
    // @purity non-pure
    sendLanModeChanged() {
      for (const session of sessions.values()) session.sendLanMode();
    },
    // Spec: FR-1219, IMPS-726
    // @purity non-pure
    addDeprecationNotice(listened) {
      if (listened.isDeprecated && ![...startTexts, ...lanTexts, ...untoldTexts].includes(CERT_DEPRECATED_TEXT)) lanTexts.push(CERT_DEPRECATED_TEXT);
    },
    // Spec: FR-1228, IMPS-553, IMPS-733, IMPS-737
    // @purity non-pure
    sendLanModeFailed(error) {
      if (error instanceof AppError) {
        events.emit({ event: "LanModeFailed", reason: error.code, problemText: String(error.message) });
        return;
      }
      // Why: Any other error is a fault of the code: the reason is `Internal`, as the reply 500 says, so nobody runs the setup again for
      // a fault that the setup cannot mend (one meaning per value, review N No 10). debug.log holds its code, and the Event names no
      // inner detail (FR-869).
      debugLog.write({ component: "LanModeStateMachine", event: "ErrorCaught", errorCode: faultCodeOf(error) });
      events.emit({ event: "LanModeFailed", reason: "Internal", problemText: INTERNAL_PROBLEM_TEXT });
    },
    // Spec: FR-1238, IMPS-742
    // Why: A certificate that has ended already gives 0 ms, so LAN mode ends at the next turn.
    // @purity non-pure
    startServerCertEndTimer: (listened) => serverCertEndTimer.start(Math.max(0, listened.certEndMs - clock.now())),
    // @purity non-pure
    clearServerCertEndTimer: () => serverCertEndTimer.clear(),
    // Spec: FR-1240
    // @purity non-pure
    sendServerCertEnded: () => events.emit({ event: "ServerCertEnded" }),
    // @purity non-pure
    onStateError: (eventName, stateName) => debugLog.write({ component: "LanModeStateMachine", event: eventName, errorCode: `UnexpectedIn${stateName}` }),
    // @purity non-pure
    onEffectError: (effectName, error) => debugLog.write({ component: "LanModeStateMachine", event: effectName, errorCode: faultCodeOf(error) }),
  });

  // Section: the state machine of the Server

  // Spec: FR-237, FR-752
  // Why: The EmptyServerTimer is a TimerStateMachine of its own (4.4.12); it only raises EmptyServerTimerExpired to the ServerStateMachine.
  const emptyServerTimer = createTimer({
    clock,
    durationMs: config.emptyStopMs,
    // @purity non-pure
    onExpired() {
      if (dispatch("EmptyServerTimerExpired") === "Stopping") onEmpty("noBoard");
    },
  });

  // Summary: dispatch shall move the Server by one cell of the table and return the cell.
  // Why: "error" cannot happen by design; it goes to debug.log, and the Server stays in its state (4.4 of the spec).
  // Why: Each transition into Stopping raises ServerStopStarted to each BoardLifecycleStateMachine (4.4.1).
  // @purity non-pure
  function dispatch(eventName) {
    const row = SERVER_STATE_MACHINE[eventName];
    const sourceState = currentServerState;
    const cell = sourceState in row ? row[sourceState] : "ignore";
    if (cell === "error") {
      debugLog.write({ component: "ServerStateMachine", event: eventName, errorCode: `UnexpectedIn${sourceState}` });
    } else if (cell !== "ignore") {
      currentServerState = cell;
      if (cell !== "Waiting") emptyServerTimer.clear();
      if (cell === "Stopping" && sourceState !== "Stopping") raiseServerStopStarted();
      // Spec: FR-1229
      // Why: At a stop, the ports of LAN mode close with the other ports at the end of Stopping (the end of the certificate is FR-1238).
      if (cell === "Stopping" && sourceState !== "Stopping") lanMode.dispatch({ trigger: "ServerStopStarted" });
    }
    return cell;
  }

  // Summary: raiseServerStopStarted shall give ServerStopStarted to the BoardLifecycleStateMachine of each stored Board.
  // Spec: FR-298, IMPS-435
  // Why: A Board that waits for the FolderMoveRetryTimer goes back to its stable state; a stable Board ignores the event (4.4.5).
  // @purity non-pure
  function raiseServerStopStarted() {
    runStep(() => {
      // @purity non-pure
      for (const lifecycle of [...lifecycles.values()]) lifecycle.machine.dispatch({ trigger: "ServerStopStarted" });
    });
  }

  // Spec: IMPS-435, IMPS-436
  // @purity semi-pure-mutable
  function isServerStoppingOrStopped() {
    return currentServerState === "Stopping" || currentServerState === "Stopped";
  }

  // Summary: admit shall let a lifecycle request in, or refuse it while the Server stops.
  // Spec: IMPS-435
  // @purity non-pure
  function admit() {
    if (isServerStoppingOrStopped()) throw new AppError("ServerStopping", 503, "the Server is stopping; try again");
    if (dispatch("LifecycleRequested") === "error") throw new AppError("Internal", 500, "the Server has not started yet");
  }

  // Summary: settle shall raise LastBoardUnloaded when the step took the last Loaded Board away.
  // Spec: FR-572
  // Why: It runs at the end of the whole step, and only when no Board stands in an in-between state, so the folder of an archived
  // or deleted Board has moved before the stop (step 8 of the order of an unload, 4.5).
  // @purity non-pure
  function settle() {
    if (sessions.size > 0 || currentServerState !== "Serving") return;
    if ([...lifecycles.values()].some((lifecycle) => lifecycle.machine.isInBetween())) return;
    if (dispatch("LastBoardUnloaded") === "Stopping") onEmpty("lastBoard");
  }

  // Summary: leftTexts shall return the sentences for the user that no reply held yet, but the ones that the data folder keeps itself.
  // Spec: FR-1100
  // @purity semi-pure-mutable
  function leftTexts() {
    return [...asideNotes.allTexts(), ...untoldTexts];
  }

  // Summary: takeNews shall return `{keptFolder, notices}` with what the user has to hear at the open of this Board, each thing once.
  // Spec: FR-1035, FR-1064, FR-1071, FR-1073, IMPS-586, IMPS-587, IMPS-631
  // Why: The notices of the opened Board come first, because they tell why Items are missing. What does not fit waits for the next open.
  // Why: A notice of IMPS-726 that does not fit goes back to `lanTexts`, never to `untoldTexts`, so no file keeps it (IMPS-726).
  // @purity non-pure
  function takeNews(id) {
    const news = untoldFolder === null ? {} : { keptFolder: untoldFolder };
    const ownTexts = asideNotes.takeTexts(id);
    const lanNews = lanTexts.splice(0);
    const formerTexts = untoldTexts.splice(0);
    const notices = [...ownTexts, ...startTexts, ...lanNews, ...formerTexts].slice(0, MAX_NOTICES);
    // Why: The other texts stand in the order start, LAN, former; the first `otherCount` of them went into the reply.
    const otherCount = Math.max(0, MAX_NOTICES - ownTexts.length);
    const lanToldCount = Math.max(0, otherCount - startTexts.length);
    const formerToldCount = Math.max(0, lanToldCount - lanNews.length);
    lanTexts.push(...lanNews.slice(lanToldCount));
    untoldTexts.push(...ownTexts.slice(MAX_NOTICES).map((text) => textWithBoard(id, text)), ...startTexts.slice(otherCount),
      ...formerTexts.slice(formerToldCount));
    untoldFolder = null;
    startTexts = [];
    if (news.keptFolder !== undefined || notices.length > 0) onKeptFolderTold(leftTexts());
    return notices.length > 0 ? { ...news, notices } : news;
  }

  // Section: looking up Boards

  // Spec: FR-855, FR-1070, FR-1095
  // @purity non-pure
  function tellCatalogWarnings() {
    const warnings = catalog.takeWarnings();
    for (const message of warnings) {
      events.emit({ event: "BoardFileSetAside", problemText: message });
      if (!startTexts.includes(message)) untoldTexts.push(message);
    }
    if (warnings.length > 0) onNoticesLeft(leftTexts());
  }

  // Spec: IMPS-279, FR-956, IMPS-281
  // Why: An old ID finds its Board too, so a caller that resolved the ID before an `await` still works.
  // @purity semi-pure-mutable
  function entryOf(id) {
    const found = catalog.resolve(id);
    if (!found) throw noSuchBoard(id);
    return found.entry;
  }

  // Summary: readableEntryOf shall return the entry of a Board, after it read an entry again that a program held before.
  // Spec: FR-041, FR-045
  // @purity non-pure
  function readableEntryOf(id) {
    const found = entryOf(id);
    if (!found.isUnreadable) return found;
    const entry = catalog.refresh(found.id);
    events.addSecret(entry.token);
    tellCatalogWarnings();
    return entry;
  }

  // @purity semi-pure-mutable
  function storedCount() {
    return catalog.list().filter((entry) => !entry.isArchived).length;
  }

  // Spec: FR-685, IMPS-290
  // @purity semi-pure-mutable
  function throwIfFull() {
    const count = storedCount();
    if (count >= MAX_STORED_BOARDS) {
      throw new AppError("TooManyBoards", 409, `${count} boards are stored; archive or delete one first`, { storedCount: count });
    }
  }

  // @purity semi-pure-mutable
  function linksOfEntry(entry) {
    return linksOf({ config, networkOf: lanNetwork, id: entry.id, token: entry.token });
  }

  // Section: the replies and the steps

  // Summary: replyTo shall keep the reply of a request; the replies go out after the whole step (flushReplies).
  // Why: `value` may be a function, read at the end of the step, so a close sees the stop that its own step started (FR-572).
  // Why: A request from inside the Board Server (an idle unload, an unload for room) has no `reply`, so its reply is dropped.
  // @purity non-pure
  function replyTo(request, value) {
    if (request && request.reply) outbox.push({ reply: request.reply, value, error: null });
  }

  // @purity non-pure
  function refuse(request, error) {
    if (request && request.reply) outbox.push({ reply: request.reply, value: null, error });
  }

  // @purity non-pure
  function flushReplies() {
    for (const { reply, value, error } of outbox.splice(0)) {
      if (error) reply.reject(error);
      else reply.resolve(typeof value === "function" ? value() : value);
    }
  }

  // Summary: runStep shall run one step from outside (a request, a timer), then check LastBoardUnloaded and give the replies.
  // Spec: FR-572
  // Why: A step may run another step inside (an unload for room runs in the load of another Board); only the outer one settles.
  // @purity non-pure
  function runStep(run) {
    stepDepth += 1;
    try {
      run();
    } finally {
      stepDepth -= 1;
      if (stepDepth === 0) {
        settle();
        flushReplies();
      }
    }
  }

  // Summary: requestOf shall run a lifecycle request of the Agent and return a Promise of its reply.
  // Spec: IMPS-435, ADR-013
  // Why: `prepare()` checks the request and returns `{entry, event}`, or `{value}` for a request that needs no cell; it and the
  // dispatch run before the call returns, so with no FolderMoveRetryTimer the reply is ready when the caller awaits it.
  // @purity non-pure
  function requestOf(prepare) {
    return new Promise((resolve, reject) => {
      runStep(() => {
        // @purity non-pure
        try {
          admit();
          const { entry, event, value } = prepare();
          if (event === undefined) resolve(value);
          else lifecycleOf(entry).machine.dispatch({ ...event, reply: { resolve, reject } });
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  // Section: the BoardLifecycleStateMachine of each stored Board

  // Summary: lifecycleOf shall return the lifecycle of a stored Board, and make it at the first request.
  // Spec: FR-200, FR-675
  // Why: A lifecycle holds the machine, its FolderMoveRetryTimer (a TimerStateMachine, 4.4.12), and the request that waits.
  // @purity non-pure
  function lifecycleOf(entry) {
    const known = lifecycles.get(entry.id);
    if (known) return known;
    const lifecycle = { id: entry.id, current: null, tries: 0, move: null, redirectsBefore: null, loading: null, unloadDetail: null };
    lifecycle.timer = createTimer({
      clock,
      durationMs: FOLDER_MOVE_GAP_MS,
      onExpired: () => runStep(() => lifecycle.machine.dispatch({ trigger: "FolderMoveRetryTimerExpired" })),
    });
    lifecycle.machine = createBoardLifecycle({
      initialState: entry.isArchived ? "Archived" : sessions.has(entry.id) ? "Loaded" : "Unloaded",
      guards: guardsOf(lifecycle),
      effects: Object.fromEntries(Object.entries(LIFECYCLE_EFFECTS).map(([name, run]) => [name, (event) => run(lifecycle, event)])),
      // Spec: FR-1054, IMPS-601
      onStateError: (trigger, stateName) => debugLog.write({
        component: "BoardLifecycleStateMachine", board: lifecycle.id, event: trigger, errorCode: `UnexpectedIn${stateName}`,
      }),
      onEffectError: (error, event) => failStep(lifecycle, error, event),
    });
    lifecycles.set(entry.id, lifecycle);
    return lifecycle;
  }

  // Summary: guardsOf shall return the guards of 4.4.5 for one lifecycle; each reads the request or the state, never a result.
  // Why: A `newBoardId` equal to the ID of the Board counts as no new ID, so the three guards of a rename never overlap (4.4.5).
  // @purity pure
  function guardsOf(lifecycle) {
    const hasNewId = (event) => typeof event.newBoardId === "string" && event.newBoardId !== lifecycle.id;
    const isFree = (event) => catalog.clashOf(event.newBoardId, lifecycle.id) === null;
    const hasRoom = () => storedCount() < MAX_STORED_BOARDS;
    return Object.freeze({
      "isDeletionPermitted": (event) => event.isDeletionPermitted === true,
      "no isDeletionPermitted": (event) => event.isDeletionPermitted !== true,
      [NEW_ID_FREE]: (event) => hasNewId(event) && isFree(event),
      [NEW_ID_IN_USE]: (event) => hasNewId(event) && !isFree(event),
      [NO_NEW_ID]: (event) => !hasNewId(event),
      "stored Boards < `maxStoredBoardCount`": hasRoom,
      "stored Boards >= `maxStoredBoardCount`": () => !hasRoom(),
      [UNDER_TRY_LIMIT]: () => lifecycle.tries < FOLDER_MOVE_TRIES,
      [AT_TRY_LIMIT]: () => lifecycle.tries >= FOLDER_MOVE_TRIES,
    });
  }

  // Summary: failStep shall answer the request of a step whose effect threw, and clear what the step left (the fault of a step, 4.4.5).
  // Spec: FR-869, FR-1053, IMPS-600
  // Why: The machine stands in its stable state again (board-lifecycle.js). An error with no code of 5.7 writes the line of IMPS-600
  // and goes to the request as Internal, so the Control API writes no second line.
  // @purity non-pure
  function failStep(lifecycle, error, event) {
    const isKnown = error instanceof AppError;
    if (!isKnown) {
      debugLog.write({ component: "BoardLifecycleStateMachine", board: lifecycle.id, event: "ErrorCaught", errorCode: faultCodeOf(error) });
    }
    const replyError = isKnown ? error : new AppError("Internal", 500, INTERNAL_PROBLEM_TEXT);
    lifecycle.timer.clear();
    if (lifecycle.redirectsBefore !== null) catalog.restoreRedirects(lifecycle.redirectsBefore);
    for (const request of new Set([event, lifecycle.current])) refuse(request, replyError);
    Object.assign(lifecycle, { current: null, move: null, redirectsBefore: null, loading: null, unloadDetail: null });
  }

  // Summary: finishRequest shall reply to the request that the in-between state served, and forget it.
  // @purity non-pure
  function finishRequest(lifecycle, value) {
    replyTo(lifecycle.current, value);
    lifecycle.current = null;
  }

  // @purity non-pure
  function refuseRequest(lifecycle, error) {
    refuse(lifecycle.current, error);
    lifecycle.current = null;
  }

  // Summary: startFolderMove shall keep the request and make the first try of a folder move.
  // Spec: FR-675, FR-1003, ADR-013
  // @purity non-pure
  function startFolderMove(lifecycle, request, move) {
    Object.assign(lifecycle, { current: request, tries: 0, move });
    tryFolderMove(lifecycle);
  }

  // Summary: tryFolderMove shall try the folder move once and raise FolderMoved or FolderMoveFailed.
  // Spec: FR-675, FR-676, FR-1003, FR-1004
  // @purity non-pure
  function tryFolderMove(lifecycle) {
    lifecycle.tries += 1;
    try {
      lifecycle.move();
    } catch (error) {
      if (error.code !== "FolderMoveFailed") throw error;
      lifecycle.machine.raise({ trigger: "FolderMoveFailed", error });
      return;
    }
    lifecycle.machine.raise({ trigger: "FolderMoved" });
  }

  // Summary: beginUnloadOf shall run the steps 1 to 4 of the order of an unload (4.5) and raise SaveSucceeded or SaveFailed.
  // Spec: FR-570, ADR-013
  // Why: `isSavedForRoom` tells that the read of another Board saved this Board in the same step (victimsFor).
  // @purity non-pure
  function beginUnloadOf(lifecycle, reason, isSavedForRoom = false) {
    const { detail, isSaved } = sessions.get(lifecycle.id).beginUnload(reason, { isSavedForRoom });
    lifecycle.unloadDetail = detail;
    lifecycle.machine.raise({ trigger: isSaved ? "SaveSucceeded" : "SaveFailed" });
  }

  // Summary: startRename shall add the Board ID Redirect and make the first try of the folder move of a rename.
  // Spec: IMPS-273, IMPS-274, FR-667
  // @purity non-pure
  function startRename(lifecycle, request) {
    lifecycle.redirectsBefore = catalog.addRenameRedirect(lifecycle.id, request.newBoardId);
    startFolderMove(lifecycle, request, () => catalog.moveRenamedFolder(lifecycle.id, request.newBoardId));
  }

  // Summary: stopWaitingRequests shall clear the FolderMoveRetryTimer and refuse the request and each deferred request with
  // ServerStopping; the folder stays where it is.
  // Spec: FR-298, IMPS-435, FR-1003
  // @purity non-pure
  function stopWaitingRequests(lifecycle) {
    lifecycle.timer.clear();
    const waiting = [lifecycle.current, ...lifecycle.machine.takeDeferred(() => true)];
    Object.assign(lifecycle, { current: null, move: null });
    const error = new AppError("ServerStopping", 503, "the Server is stopping; try again");
    for (const request of waiting) refuse(request, error);
  }

  // Summary: takeNewId shall move the lifecycle, the notes, and `meta.json` to the new ID after the folder moved.
  // Spec: IMPS-274, FR-668
  // @purity non-pure
  function takeNewId(lifecycle) {
    const oldBoardId = lifecycle.id;
    const { newBoardId } = lifecycle.current;
    catalog.writeRenamedMeta(newBoardId);
    lifecycles.delete(oldBoardId);
    lifecycles.set(newBoardId, lifecycle);
    lifecycle.id = newBoardId;
    lifecycle.redirectsBefore = null;
    asideNotes.move(oldBoardId, newBoardId);
    tellCatalogWarnings();
    return oldBoardId;
  }

  // Summary: renamedReplyOf shall set the new title of a rename, when the request has one, and return the reply `{id, title}`.
  // Why: A Loaded Board also sends `titleChanged` to its Pages (the effect of `no new ID` in Loaded, 4.4.5).
  // Spec: FR-202, IMPS-643
  // @purity non-pure
  function renamedReplyOf(id, title) {
    let entry = catalog.get(id);
    if (typeof title === "string" && title !== "") {
      const oldTitle = entry.title;
      entry = updateMeta(id, { title });
      const session = sessions.get(id);
      if (session && entry.title !== oldTitle) session.sendTitle(entry.title);
    }
    return { id: entry.id, title: entry.title };
  }

  // Summary: openReplyOf shall touch a Loaded Board, set the line height of the request, and return the reply of `open`.
  // Spec: IMPS-63, FR-425, FR-695, FR-707
  // @purity non-pure
  function openReplyOf(id, request, isLoadedBeforeOpen) {
    const session = sessions.get(id);
    const entry = catalog.get(id);
    session.touch();
    if (typeof request.lineHeight === "number") {
      updateMeta(id, { lineHeight: request.lineHeight });
      session.sendLineHeight(request.lineHeight);
    }
    return {
      id, title: entry.title, openPageCount: session.openPageCount(), watchers: session.watchers(),
      watcherName: session.nameOfSession(request.sessionKey), isLoadedBeforeOpen, lineHeight: session.lineHeight(), ...linksOfEntry(entry),
      ...takeNews(id),
    };
  }

  // Summary: LIFECYCLE_EFFECTS are the effects of the BoardLifecycleStateMachine (4.4.5), by the names of board-lifecycle.js.
  // Why: Each runs at once and never waits; a read, a save, or a folder move raises its result into the queue of the Board.
  const LIFECYCLE_EFFECTS = Object.freeze({
    // Spec: FR-212, IMPS-346, FR-1037, IMPS-588, FR-686, FR-687, FR-689, IMPS-289
    // Why: The files are read and the room is made ready first, so a Board that cannot be read pushes no other Board out.
    // @purity non-pure
    readBoardFiles(lifecycle, request) {
      lifecycle.current = request;
      const entry = catalog.get(lifecycle.id);
      let session;
      try {
        if (entry.isUnsupported) throw new AppError("UnsupportedDataVersion", 500, `board ${entry.id} comes from a newer version`);
        if (entry.isUnreadable) throw new AppError("FileUnreadable", 500, `the files of board ${entry.id} cannot be read now; nothing changed`);
        session = createBoardSession({
          id: entry.id, catalog, config, events, clock, nonce, newId, networkOf: lanNetwork, onIdle: unloadIdle, imageRoomChars, debugLog, asideNotes,
        });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        lifecycle.machine.raise({ trigger: "BoardFilesUnreadable", error });
        return;
      }
      const victims = victimsFor(session);
      if (victims === null) {
        lifecycle.machine.raise({ trigger: "UnloadForRoomFailed" });
        return;
      }
      lifecycle.loading = { session, victims };
      lifecycle.machine.raise({ trigger: "BoardFilesRead" });
    },
    // Spec: FR-211, FR-686, IMPS-63
    // Why: victimsFor saved each chosen Board in this step, and nothing ran since, so the unload saves it no second time: a second
    // save that failed would keep the Board Loaded, one above `maxLoadedBoardCount` (FR-211).
    // @purity non-pure
    startLoadedBoard(lifecycle) {
      const { session, victims } = lifecycle.loading;
      lifecycle.loading = null;
      for (const victim of victims) {
        lifecycleOf(catalog.get(victim.id)).machine.dispatch({ trigger: "UnloadRequested", reason: "lru", isSavedForRoom: true });
      }
      sessions.set(lifecycle.id, session);
      session.start();
      events.emit({ event: "BoardLoaded", title: catalog.get(lifecycle.id).title }, lifecycle.id);
      dispatch("BoardLoaded");
      const request = lifecycle.current;
      finishRequest(lifecycle, openReplyOf(lifecycle.id, request, false));
    },
    // Spec: FR-1037, IMPS-588
    replyUnreadable: (lifecycle, result) => refuseRequest(lifecycle, result.error),
    // Spec: FR-688, FR-689, IMPS-289
    replyNoRoom: (lifecycle) => refuseRequest(lifecycle, new AppError("SaveFailed", 500, "no loaded board could be saved and unloaded to make room")),
    replyNotLoaded: (lifecycle, request) => replyTo(request, { isLoadedBeforeClose: false, isServerStopping: false }),
    // Spec: IMPS-63, FR-425
    touchAndReplyOpen: (lifecycle, request) => replyTo(request, openReplyOf(lifecycle.id, request, true)),
    // Spec: IMPS-295
    replyBoardIsArchived: (lifecycle, request) => refuse(request, refusalOf("BoardIsArchived", catalog.get(lifecycle.id))),
    replyBoardExists: (lifecycle, request) => refuse(request, refusalOf("BoardExists", catalog.get(lifecycle.id))),
    replyUnknownBoard: (lifecycle, request) => refuse(request, noSuchBoard(lifecycle.id)),
    // Spec: FR-713
    replyPermissionNeeded: (lifecycle, request) => refuse(request, new AppError(
      "PermissionNeeded", 409, "a deleted board cannot come back; ask the user, then repeat with isDeletionPermitted",
    )),
    // Spec: FR-208, FR-681
    // @purity non-pure
    replyIdInUse(lifecycle, request) {
      refuse(request, new AppError("BoardExists", 409, `the id ${request.newBoardId} is in use`, catalog.clashOf(request.newBoardId, lifecycle.id)));
    },
    // Spec: FR-685, IMPS-290
    // @purity non-pure
    replyTooManyBoards(lifecycle, request) {
      const count = storedCount();
      refuse(request, new AppError("TooManyBoards", 409, `${count} boards are stored; archive or delete one first`, { storedCount: count }));
    },
    // Spec: FR-571, FR-570, FR-211
    // @purity non-pure
    saveForUnload(lifecycle, request) {
      lifecycle.current = request;
      beginUnloadOf(lifecycle, request.reason, request.isSavedForRoom === true);
    },
    // Spec: FR-710, FR-712, FR-570
    // Why: The request waits in Unloading and comes back first in Unloaded, where it moves the folder (4.4.5).
    // @purity non-pure
    saveForUnloadAndDefer(lifecycle, request) {
      lifecycle.machine.defer({ ...request, isDeferredByUnload: true });
      beginUnloadOf(lifecycle, request.trigger === "ArchiveRequested" ? "archived" : "deleted");
    },
    // Spec: FR-571, FR-572, IMPS-304, IMPS-324
    // @purity non-pure
    finishUnload(lifecycle) {
      sessions.get(lifecycle.id).finishUnload(lifecycle.unloadDetail);
      sessions.delete(lifecycle.id);
      lifecycle.unloadDetail = null;
      finishRequest(lifecycle, () => ({ isLoadedBeforeClose: true, isServerStopping: isServerStoppingOrStopped() }));
    },
    // Spec: FR-571, FR-688
    // Why: The request that the unload deferred gets SaveFailed and goes; any other deferred request runs in Loaded.
    // @purity non-pure
    resumeAfterSaveFailed(lifecycle) {
      sessions.get(lifecycle.id).resumeAfterSaveFailed();
      lifecycle.unloadDetail = null;
      const error = new AppError("SaveFailed", 500, `board ${lifecycle.id} could not be saved; it stays loaded`);
      for (const request of lifecycle.machine.takeDeferred((event) => event.isDeferredByUnload === true)) refuse(request, error);
      refuseRequest(lifecycle, error);
    },
    // Spec: FR-711
    moveIntoArchive: (lifecycle, request) => startFolderMove(lifecycle, request, () => catalog.archive(lifecycle.id)),
    // Spec: FR-216
    moveOutOfArchive: (lifecycle, request) => startFolderMove(lifecycle, request, () => catalog.restore(lifecycle.id)),
    // Spec: IMPS-296
    moveIntoDeleting: (lifecycle, request) => startFolderMove(lifecycle, request, () => catalog.moveIntoDeleting(lifecycle.id)),
    // Spec: FR-675, FR-1003
    startFolderMoveRetryTimer: (lifecycle) => lifecycle.timer.start(),
    moveFolderAgain: (lifecycle) => tryFolderMove(lifecycle),
    // Spec: FR-298, IMPS-435
    stopFolderMove: (lifecycle) => stopWaitingRequests(lifecycle),
    // Spec: FR-298, IMPS-435, FR-675, IMPS-277, FR-1053, IMPS-600
    // Why: The Board ID Redirect goes back before the replies. A redirect that cannot be written goes to debug.log and must not stop
    // the stop; it lives 30 days and leads to the old folder name.
    // @purity non-pure
    stopRename(lifecycle) {
      try {
        if (lifecycle.redirectsBefore !== null) catalog.restoreRedirects(lifecycle.redirectsBefore);
      } catch (writeError) {
        debugLog.write({ component: "BoardLifecycleStateMachine", board: lifecycle.id, event: "ErrorCaught", errorCode: faultCodeOf(writeError) });
      }
      lifecycle.redirectsBefore = null;
      stopWaitingRequests(lifecycle);
    },
    // Spec: FR-711
    // @purity non-pure
    replyArchived(lifecycle) {
      events.emit({ event: "BoardArchived" }, lifecycle.id);
      finishRequest(lifecycle, {});
    },
    replyRestored: (lifecycle) => finishRequest(lifecycle, {}),
    // Spec: FR-1003, FR-1004, IMPS-556
    // @purity non-pure
    replyFolderMoveFailed(lifecycle, result) {
      refuseRequest(lifecycle, new AppError(
        "FolderMoveFailed", 500, `the board folder could not be moved in ${lifecycle.tries} tries (${result.error.message}); nothing changed`,
        { tries: lifecycle.tries },
      ));
    },
    // Spec: FR-712, IMPS-668
    // Why: The delete from the archive drops the Board ID Redirects too, as FR-712 asks (the cell of 4.4.5 names only the folder).
    // Why: Removed is final, so a request that waited in Deleting finds no Board (UnknownBoard).
    // @purity non-pure
    removeFolder(lifecycle) {
      catalog.dropRemoved(lifecycle.id);
      lifecycles.delete(lifecycle.id);
      for (const request of lifecycle.machine.takeDeferred(() => true)) refuse(request, noSuchBoard(lifecycle.id));
      asideNotes.forget(lifecycle.id);
      events.emit({ event: "BoardDeleted" }, lifecycle.id);
      tellCatalogWarnings();
      finishRequest(lifecycle, {});
    },
    // Spec: IMPS-273, IMPS-274, FR-673
    addRedirectAndMoveFolder: (lifecycle, request) => startRename(lifecycle, request),
    // Spec: FR-202, IMPS-643
    writeTitleAndReply: (lifecycle, request) => replyTo(request, renamedReplyOf(lifecycle.id, request.title)),
    // Spec: IMPS-272, FR-206
    // @purity non-pure
    saveAddRedirectAndMoveFolder(lifecycle, request) {
      lifecycle.current = request;
      if (!sessions.get(lifecycle.id).saveAll()) {
        lifecycle.machine.raise({ trigger: "SaveFailed" });
        return;
      }
      startRename(lifecycle, request);
    },
    // Spec: IMPS-274, FR-668, FR-673
    // @purity non-pure
    finishRenameUnloaded(lifecycle) {
      const { title } = lifecycle.current;
      takeNewId(lifecycle);
      finishRequest(lifecycle, renamedReplyOf(lifecycle.id, title));
    },
    // Spec: IMPS-275, IMPS-276, FR-670, FR-955
    // @purity non-pure
    finishRenameLoaded(lifecycle) {
      const { title } = lifecycle.current;
      const oldBoardId = takeNewId(lifecycle);
      const session = sessions.get(oldBoardId);
      sessions.delete(oldBoardId);
      sessions.set(lifecycle.id, session);
      session.relocate(lifecycle.id);
      finishRequest(lifecycle, renamedReplyOf(lifecycle.id, title));
    },
    // Spec: IMPS-277, IMPS-278, FR-675, FR-676
    // @purity non-pure
    dropRedirectAndReplyRenameFailed(lifecycle) {
      catalog.restoreRedirects(lifecycle.redirectsBefore);
      lifecycle.redirectsBefore = null;
      refuseRequest(lifecycle, new AppError("RenameFailed", 500, "the board folder could not be renamed; nothing changed", { tries: lifecycle.tries }));
    },
    // Spec: FR-206, FR-688
    // @purity non-pure
    dropRedirectAndReplySaveFailed(lifecycle) {
      if (lifecycle.redirectsBefore !== null) catalog.restoreRedirects(lifecycle.redirectsBefore);
      lifecycle.redirectsBefore = null;
      refuseRequest(lifecycle, new AppError("SaveFailed", 500, "the board could not be saved; nothing changed"));
    },
  });

  // Section: loading and unloading

  // Summary: victimsFor shall return the Loaded Boards that a new Board pushes out, each saved already, or null when no choice
  // makes room (UnloadForRoomFailed, 4.4.5).
  // Spec: FR-211, FR-686, FR-687, IMPS-289, FR-689
  // Why: Each chosen Board is saved before the first one is unloaded, so a Board that cannot be saved changes nothing.
  // Why: One Board above the image limit still loads when it is the only one. A Board in an in-between state is no candidate.
  // @purity non-pure
  function victimsFor(session) {
    const chosen = [];
    let count = sessions.size + 1;
    let imageChars = [...sessions.values()].reduce((sum, each) => sum + each.imageChars(), session.imageChars());
    const isFitting = () => count <= MAX_LOADED_BOARDS && (imageChars <= maxImageChars || count === 1);
    const candidates = [...sessions.values()].filter((each) => lifecycles.get(each.id).machine.state() === "Loaded");
    for (const candidate of unloadOrderOf(candidates)) {
      if (isFitting()) break;
      if (!candidate.saveAll()) continue;
      chosen.push(candidate);
      count -= 1;
      imageChars -= candidate.imageChars();
    }
    return isFitting() ? chosen : null;
  }

  // Spec: IMPS-200, FR-161, FR-571
  // Why: A save that fails was told with SaveFailed already, and the new IdleTimer tries again later.
  // @purity non-pure
  function unloadIdle(session) {
    runStep(() => {
      // @purity non-pure
      const entry = catalog.get(session.id);
      if (entry) lifecycleOf(entry).machine.dispatch({ trigger: "UnloadRequested", reason: "idle" });
    });
  }

  // Summary: imageRoomChars shall return how many characters of image text the Loaded Boards may still get.
  // Spec: FR-686
  // @purity semi-pure-mutable
  function imageRoomChars() {
    return maxImageChars - [...sessions.values()].reduce((sum, session) => sum + session.imageChars(), 0);
  }

  // Summary: updateMeta shall change `meta.json`, and turn a failed write into SaveFailed.
  // Spec: IMPS-333
  // @purity non-pure
  function updateMeta(id, patch) {
    try {
      return catalog.update(id, patch);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("SaveFailed", 500, `meta.json of board ${id} could not be written`);
    }
  }

  for (const entry of catalog.list()) events.addSecret(entry.token);
  tellCatalogWarnings();

  return Object.freeze({
    // Summary: start shall tell the Host that both ports listen; from then on the EmptyServerTimer runs.
    // Spec: FR-237
    // Why: server.js calls it; no route does.
    // @purity non-pure
    start() {
      if (dispatch("ListenCompleted") === "Waiting") emptyServerTimer.start();
    },
    // Spec: IMPS-279
    // @purity semi-pure-mutable
    resolve(id) {
      const found = catalog.resolve(id);
      if (!found) return null;
      const { entry, oldBoardId } = found;
      return { id: entry.id, oldBoardId, isLoaded: sessions.has(entry.id), isArchived: entry.isArchived };
    },
    // Summary: create shall make the folder of a new Board; it loads nothing.
    // Spec: IMPS-255, FR-208, IMPS-283, FR-649, FR-685, IMPS-290
    // @purity non-pure
    create({ id, title }) {
      admit();
      if (!isBoardId(id)) throw new AppError("InvalidBoardId", 400, "the id breaks the rule of Board IDs");
      throwIfFull();
      const entry = catalog.add({ id, title });
      events.addSecret(entry.token);
      return { id: entry.id, title: entry.title };
    },
    // Summary: open shall load a Board, or touch a Loaded one, and give a Promise of what the opener needs.
    // Spec: IMPS-63, FR-425, FR-695, IMPS-295, FR-707
    // @purity non-pure
    open(id, { sessionKey = null, lineHeight } = {}) {
      return requestOf(() => {
        // @purity non-pure
        const entry = readableEntryOf(id);
        lineHeightOf(lineHeight);
        return { entry, event: { trigger: "LoadRequested", sessionKey, lineHeight } };
      });
    },
    // Spec: FR-571, FR-572
    // @purity non-pure
    close(id, reason = "request") {
      return requestOf(() => ({ entry: entryOf(id), event: { trigger: "UnloadRequested", reason } }));
    },
    // Summary: rename shall give a Board a new ID, a new title, or both; the ID goes first, so a clash changes nothing.
    // Spec: IMPS-272, IMPS-273, IMPS-274, FR-668, IMPS-275, IMPS-276, FR-673, FR-681, FR-202, IMPS-643, FR-955
    // Why: A change of the title alone takes the cell `no new ID` of 4.4.5 too, so it waits while the folder of the Board moves.
    // @purity non-pure
    rename(id, { id: nextId, title } = {}) {
      return requestOf(() => {
        // @purity non-pure
        const entry = entryOf(id);
        const isNewId = nextId !== undefined && nextId !== null && nextId !== entry.id;
        if (isNewId && !isBoardId(nextId)) throw new AppError("InvalidBoardId", 400, "the new id breaks the rule of Board IDs");
        return { entry, event: { trigger: "RenameRequested", newBoardId: isNewId ? nextId : null, title } };
      });
    },
    // Spec: FR-710, FR-711
    // @purity non-pure
    archive(id) {
      return requestOf(() => ({ entry: entryOf(id), event: { trigger: "ArchiveRequested" } }));
    },
    // Spec: FR-216, IMPS-290
    // @purity non-pure
    restore(id) {
      return requestOf(() => ({ entry: entryOf(id), event: { trigger: "RestoreRequested" } }));
    },
    // Spec: IMPS-296, FR-713
    // Why: A Loaded Board saves before the move, so a folder that cannot move keeps a whole Board.
    // @purity non-pure
    remove(id, { isDeletionPermitted } = {}) {
      return requestOf(() => ({ entry: entryOf(id), event: { trigger: "DeleteRequested", isDeletionPermitted } }));
    },
    // Summary: lifecycleStateOf shall return `currentBoardLifecycleState` of a Board (4.4.5), or null for an unknown ID.
    // Spec: FR-200
    // @purity semi-pure-mutable
    lifecycleStateOf(id) {
      const found = catalog.resolve(id);
      if (!found) return null;
      const lifecycle = lifecycles.get(found.entry.id);
      if (lifecycle) return lifecycle.machine.state();
      return found.entry.isArchived ? "Archived" : sessions.has(found.entry.id) ? "Loaded" : "Unloaded";
    },
    // Summary: list shall return one row per stored Board, and also the archived ones when asked.
    // Spec: FR-215, FR-726
    // Why: The fields are picked one by one, because a catalog entry holds the Token.
    // @purity semi-pure-mutable
    list({ includesArchived = false } = {}) {
      return catalog.list().filter((entry) => includesArchived || !entry.isArchived).map((entry) => {
        // @purity semi-pure-mutable
        const session = sessions.get(entry.id);
        return {
          id: entry.id,
          title: entry.title,
          isLoaded: Boolean(session),
          isArchived: entry.isArchived,
          openPageCount: session ? session.openPageCount() : 0,
          watchers: session ? session.watchers() : { count: 0, names: [] },
          lastUsedMs: session ? session.lastTouchMs() : entry.lastUsedMs,
        };
      });
    },
    // Spec: IMPS-291, IMPS-348, FR-434, IMPS-71
    // @purity semi-pure-mutable
    sessionFor(id) {
      const entry = entryOf(id);
      const session = sessions.get(entry.id);
      if (!session) throw new AppError("BoardNotLoaded", 409, `board ${entry.id} is not loaded; open it first`);
      return session;
    },
    // Spec: FR-245, FR-774, FR-775, FR-776
    // @purity semi-pure-mutable
    storedView(id) {
      return createStoredView({ id: entryOf(id).id, catalog, config, events, clock, networkOf: lanNetwork, asideNotes });
    },
    // Spec: IMPS-440
    // @purity semi-pure-mutable
    linkOf(id) {
      return linksOfEntry(entryOf(id));
    },
    // Spec: IMPS-332, IMPS-334
    // @purity semi-pure-mutable
    tokenOf(id) {
      const found = catalog.resolve(id);
      return found ? found.entry.token : null;
    },
    // Summary: sendStateOf shall return `{sendCount, unreadStartPoint}` of a Board, also of an Unloaded one (sent-log.js, `state`).
    // Spec: IMPS-340, IMPS-603, IMPS-604, FR-727, IMPS-656
    // Why: Every reply carries the count, so a Send file of a newer version gives 0 here and no error.
    // @purity non-pure
    sendStateOf(id) {
      const entry = entryOf(id);
      const session = sessions.get(entry.id);
      if (session) return session.sendState();
      try {
        return createSentLog(() => catalog.pathsOf(entry.id), clock.now).sendLogSummary();
      } catch (error) {
        if (error.code === "UnsupportedDataVersion") return { sendCount: 0 };
        // Why: A locked file tells no count, and an error here would hide the real answer of the request.
        if (error.code === "FileUnreadable") return { sendCount: null };
        throw error;
      }
    },
    // Spec: IMPS-342, IMPS-436, IMPS-533, FR-876
    // Why: A Server that can still answer has not ended, so after the save of `Stopped` it still says that it is stopping.
    // @purity semi-pure-mutable
    status() {
      return {
        state: isServerStoppingOrStopped() ? "Stopping" : currentServerState,
        version: PACKAGE_VERSION,
        isLanMode: lanNetwork().isLanMode,
        ...(lanNetwork().isLanMode ? { lanPort: config.lanPort } : {}),
        port: config.port,
        controlPort: config.controlPort,
        loadedCount: sessions.size,
        storedCount: storedCount(),
        dataRoot: config.dataRoot,
        logPath: config.logPath,
        screenshotDir: config.screenshotDir,
      };
    },
    // Summary: startLanMode shall give one LanModeRequested to the LanModeStateMachine and return a Promise of the reply of IMPS-732.
    // Spec: FR-1222, FR-1226, FR-1227, IMPS-732, IMPS-733
    // Why: It rejects with `CertMissing` or `PortInUse` (409), or `ServerStopping` (503); the local port serves on in every case.
    // @purity non-pure
    startLanMode() {
      return lanMode.request();
    },
    // Spec: FR-1222
    // @purity semi-pure-mutable
    lanModeState: () => lanMode.state(),
    // Spec: IMPS-435
    // @purity semi-pure-mutable
    get isStoppingOrStopped() {
      return isServerStoppingOrStopped();
    },
    // Summary: stopAll shall reject the Jobs, close the streams, save every Board, send ServerStopped, and end the watch streams, in this order.
    // Spec: FR-006, IMPS-5, IMPS-6, IMPS-7, IMPS-8, IMPS-9, FR-573, FR-1100, FR-298
    // Why: It is synchronous and runs once; server.js then closes the ports.
    // @purity non-pure
    stopAll(reason) {
      if (currentServerState === "Stopped") return;
      dispatch("StopRequested");
      const ending = [...sessions.values()];
      for (const session of ending) {
        try {
          session.closeForStop();
        } catch (error) {
          // Why: One Board that fails must not take the save of the others away.
          events.emit({ event: "SaveFailed", problemText: `the stop of the board failed: ${String(error && error.message)}` }, session.id);
        }
      }
      dispatch("Saved");
      if (leftTexts().length > 0) onNoticesLeft(leftTexts());
      const line = events.emit({ event: "ServerStopped", reason });
      for (const session of ending) session.endWatch(line);
      sessions.clear();
    },
  });
}

module.exports = {
  MAX_IMAGE_CHARS, MAX_LOADED_BOARDS, MAX_STORED_BOARDS, SERVER_STATE_MACHINE,
  createBoardHost, unloadOrderOf,
};
