"use strict";

// Summary: BoardHost (Use Case) holds the set of Boards: it loads, unloads, moves, and limits them, and tells when none is loaded.
// Spec: FR-200, FR-211, FR-237, FR-245, ADR-012, ADR-013
// Why: Every lifecycle step runs with no `await`, so two requests never interleave inside one.

const crypto = require("crypto");
const { version: PACKAGE_VERSION } = require("../../package.json");
const { AppError } = require("./app-error");
const { MAX_TOTAL_CHARS } = require("./board-files");
const { isBoardId } = require("./board-id");
const { createBoardSession, createStoredView, linksOf } = require("./board-session");
const { createSentLog } = require("./sent-log");

// Spec: IMPS-342
const CONTROL_API_VERSION = 2;
// Spec: FR-211
const MAX_LOADED_BOARDS = 8;
const MAX_STORED_BOARDS = 50;
// Spec: FR-686
// Why: The image text of two full Boards (400 MB), so eight Boards of 200 MB cannot fill the memory.
const MAX_IMAGE_CHARS = 2 * MAX_TOTAL_CHARS;
// Spec: FR-919
const LINE_HEIGHT_MIN = 1;
const LINE_HEIGHT_MAX = 3;

// Summary: SERVER_STATE_TABLE is the ServerStateMachine of 4.4.1, one cell per event and state.
// Why: A cell is the next state, "ignore", or "error". The final states Stopped and Failed take no event.
// Why: It stands here and not in server.js, because the Host raises most of its events (load, last unload, timer).
const SERVER_STATE_TABLE = Object.freeze({
  StartFailed: Object.freeze({ Starting: "Failed", Waiting: "error", Serving: "error", Stopping: "error" }),
  ListenCompleted: Object.freeze({ Starting: "Waiting", Waiting: "error", Serving: "error", Stopping: "ignore" }),
  BoardLoaded: Object.freeze({ Starting: "error", Waiting: "Serving", Serving: "ignore", Stopping: "error" }),
  LastBoardUnloaded: Object.freeze({ Starting: "error", Waiting: "error", Serving: "Stopping", Stopping: "ignore" }),
  EmptyTimerExpired: Object.freeze({ Starting: "ignore", Waiting: "Stopping", Serving: "ignore", Stopping: "ignore" }),
  StopRequested: Object.freeze({ Starting: "Stopping", Waiting: "Stopping", Serving: "Stopping", Stopping: "ignore" }),
  Saved: Object.freeze({ Starting: "error", Waiting: "error", Serving: "error", Stopping: "Stopped" }),
  LifecycleRequested: Object.freeze({ Starting: "error", Waiting: "Waiting", Serving: "Serving", Stopping: "Stopping" }),
});

// Summary: BOARD_LIFECYCLE_TABLE is the part of the BoardLifecycleStateMachine of 4.4.5 that needs no guard.
// Why: A cell is "run" (the method runs the guards and the action), "ignore", or the code of the refusal.
const BOARD_LIFECYCLE_TABLE = Object.freeze({
  LoadRequested: Object.freeze({ Unloaded: "run", Loaded: "run", Archived: "BoardArchived" }),
  UnloadRequested: Object.freeze({ Unloaded: "ignore", Loaded: "run", Archived: "NoSuchBoard" }),
  ArchiveRequested: Object.freeze({ Unloaded: "run", Loaded: "run", Archived: "NoSuchBoard" }),
  RestoreRequested: Object.freeze({ Unloaded: "BoardExists", Loaded: "BoardExists", Archived: "run" }),
  DeleteRequested: Object.freeze({ Unloaded: "run", Loaded: "run", Archived: "run" }),
  RenameRequested: Object.freeze({ Unloaded: "run", Loaded: "run", Archived: "NoSuchBoard" }),
});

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
  return new AppError("NoSuchBoard", 404, `no board ${id}`);
}

// Summary: refusalOf shall return the error for a refusal code of the lifecycle table.
// Spec: IMPS-295
// @purity pure
function refusalOf(code, entry) {
  if (code === "NoSuchBoard") return noSuchBoard(entry.id);
  const message = code === "BoardArchived" ? `board ${entry.id} is archived` : `board ${entry.id} is not archived`;
  return new AppError(code, 409, message, { id: entry.id, title: entry.title });
}

// Spec: FR-919
// @purity pure
function checkLineHeight(lineHeight) {
  if (lineHeight === undefined || lineHeight === null) return;
  if (typeof lineHeight !== "number" || !(lineHeight >= LINE_HEIGHT_MIN && lineHeight <= LINE_HEIGHT_MAX)) {
    throw new AppError("InvalidLineHeight", 400, `lineHeight must be a number from ${LINE_HEIGHT_MIN} to ${LINE_HEIGHT_MAX}`);
  }
}

// Summary: unloadOrderOf shall return the sessions in the order in which a new Board may push them out.
// Spec: FR-686
// Why: First the Boards with no connected Page, then the rest, and in each part the oldest touch first.
// @purity semi-pure-mutable
function unloadOrderOf(sessions) {
  return [...sessions].sort((a, b) => Number(a.pageCount() > 0) - Number(b.pageCount() > 0) || a.lastTouchMs() - b.lastTouchMs());
}

// Summary: createBoardHost shall return the one Host of the Server.
// Spec: FR-200, IMPS-332, IMPS-333
// Why: `networkOf()` returns `{addresses, interfaces, caPort, routeAddress}`; it is a function, because the CA port is known only later.
// Why: `onEmpty(reason)` tells server.js to stop, with "lastBoard" or "noBoard"; it runs at the end of a lifecycle step.
// Why: Only tests give `nonce` and `newId`.
// @purity non-pure
function createBoardHost({ catalog, config, events, clock, networkOf, onEmpty, nonce = randomNonce, newId = randomElementId }) {
  // Why: Map id -> BoardSession of the Loaded Boards; a rename moves the session to its new key.
  const sessions = new Map();
  let currentServerState = "Starting";
  let emptyServerTimer = null;

  // Section: the state machine of the Server

  // @purity non-pure
  function stopEmptyTimer() {
    if (emptyServerTimer !== null) clock.clearTimeout(emptyServerTimer);
    emptyServerTimer = null;
  }

  // Summary: dispatch shall move the Server by one cell of the table and return the cell.
  // Why: "error" cannot happen by design; the Server says so and stays in its state (4.4 of the spec).
  // @purity non-pure
  function dispatch(eventName) {
    const row = SERVER_STATE_TABLE[eventName];
    const cell = currentServerState in row ? row[currentServerState] : "ignore";
    if (cell === "error") {
      events.emit({ event: "BoardWarning", message: `ServerStateMachine: ${eventName} cannot happen in ${currentServerState}` });
    } else if (cell !== "ignore") {
      currentServerState = cell;
      if (cell !== "Waiting") stopEmptyTimer();
    }
    return cell;
  }

  // Spec: FR-237, FR-752
  // @purity non-pure
  function startEmptyTimer() {
    emptyServerTimer = clock.setTimeout(() => {
      // @purity non-pure
      emptyServerTimer = null;
      if (dispatch("EmptyTimerExpired") === "Stopping") onEmpty("noBoard");
    }, config.emptyStopMs);
  }

  // Spec: IMPS-435, IMPS-436
  // @purity semi-pure-mutable
  function isServerStopping() {
    return currentServerState === "Stopping" || currentServerState === "Stopped";
  }

  // Summary: admit shall let a lifecycle request in, or refuse it while the Server stops.
  // Spec: IMPS-435
  // @purity non-pure
  function admit() {
    if (isServerStopping()) throw new AppError("ServerStopping", 503, "the Server is stopping; try again");
    if (dispatch("LifecycleRequested") === "error") throw new AppError("Internal", 500, "the Server has not started yet");
  }

  // Summary: settle shall raise LastBoardUnloaded when the step took the last Loaded Board away.
  // Spec: FR-572
  // Why: It runs at the end of the whole step, so the folder of an archived or deleted Board has moved before the stop.
  // @purity non-pure
  function settle() {
    if (sessions.size > 0 || currentServerState !== "Serving") return;
    if (dispatch("LastBoardUnloaded") === "Stopping") onEmpty("lastBoard");
  }

  // Section: looking up Boards

  // @purity non-pure
  function tellCatalogWarnings() {
    for (const message of catalog.takeWarnings()) events.emit({ event: "BoardWarning", message });
  }

  // Spec: IMPS-279, FR-956, IMPS-281
  // Why: An old ID finds its Board too, so a caller that resolved the ID before an `await` still works.
  // @purity semi-pure-mutable
  function entryOf(id) {
    const found = catalog.resolve(id);
    if (!found) throw noSuchBoard(id);
    return found.entry;
  }

  // Summary: cellOf shall return "run" or "ignore" for a lifecycle event of a Board, and throw the refusal of any other cell.
  // @purity semi-pure-mutable
  function cellOf(eventName, entry) {
    const stateName = entry.archived ? "Archived" : sessions.has(entry.id) ? "Loaded" : "Unloaded";
    const cell = BOARD_LIFECYCLE_TABLE[eventName][stateName];
    if (cell !== "run" && cell !== "ignore") throw refusalOf(cell, entry);
    return cell;
  }

  // @purity semi-pure-mutable
  function storedCount() {
    return catalog.list().filter((entry) => !entry.archived).length;
  }

  // Spec: FR-685, IMPS-290
  // @purity semi-pure-mutable
  function throwIfFull() {
    const stored = storedCount();
    if (stored >= MAX_STORED_BOARDS) {
      throw new AppError("TooManyBoards", 409, `${stored} boards are stored; archive or delete one first`, { stored });
    }
  }

  // @purity semi-pure-mutable
  function linksOfEntry(entry) {
    return linksOf({ config, networkOf, id: entry.id, token: entry.token });
  }

  // Section: loading and unloading

  // Summary: makeRoomFor shall unload Boards until the new one fits the limits, or throw SaveFailed and unload none.
  // Spec: FR-211, FR-686, FR-687, IMPS-289, FR-689
  // Why: Each chosen Board is saved before the first one is unloaded, so a Board that cannot be saved changes nothing.
  // Why: One Board above the image limit still loads when it is the only one.
  // @purity non-pure
  function makeRoomFor(session) {
    const chosen = [];
    let count = sessions.size + 1;
    let imageChars = [...sessions.values()].reduce((sum, each) => sum + each.imageChars(), session.imageChars());
    const isFitting = () => count <= MAX_LOADED_BOARDS && (imageChars <= MAX_IMAGE_CHARS || count === 1);
    for (const candidate of unloadOrderOf(sessions.values())) {
      if (isFitting()) break;
      if (!candidate.saveAll()) continue;
      chosen.push(candidate);
      count -= 1;
      imageChars -= candidate.imageChars();
    }
    if (!isFitting()) throw new AppError("SaveFailed", 500, "no loaded board could be saved and unloaded to make room");
    for (const candidate of chosen) unloadSession(candidate, "lru");
  }

  // Summary: unloadSession shall unload one Board and take it off the set, or throw SaveFailed and keep it loaded.
  // Spec: FR-571
  // @purity non-pure
  function unloadSession(session, reason, options) {
    if (!session.unload(reason, options)) throw new AppError("SaveFailed", 500, `board ${session.id} could not be saved; it stays loaded`);
    sessions.delete(session.id);
  }

  // Spec: IMPS-200, FR-161
  // Why: A save that fails was told with SaveFailed already, and the new IdleTimer tries again later.
  // @purity non-pure
  function unloadIdle(session) {
    try {
      unloadSession(session, "idle");
    } catch (error) {
      if (error.code !== "SaveFailed") throw error;
    }
    settle();
  }

  // Summary: loadSession shall read the files of a Board, make room, and start its session.
  // Spec: FR-212, IMPS-346
  // Why: The files are read first, so a Board that cannot be read pushes no other Board out.
  // @purity non-pure
  function loadSession(entry) {
    if (entry.isUnsupported) throw new AppError("UnsupportedDataVersion", 500, `board ${entry.id} comes from a newer version`);
    const session = createBoardSession({ id: entry.id, catalog, config, events, clock, nonce, newId, networkOf, onIdle: unloadIdle });
    makeRoomFor(session);
    sessions.set(entry.id, session);
    session.start();
    events.emit({ event: "BoardLoaded", title: entry.title }, entry.id);
    dispatch("BoardLoaded");
    return session;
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
      if (dispatch("ListenCompleted") === "Waiting") startEmptyTimer();
    },
    // Spec: IMPS-279
    // @purity semi-pure-mutable
    resolve(id) {
      const found = catalog.resolve(id);
      if (!found) return null;
      const { entry, movedFrom } = found;
      return { id: entry.id, movedFrom, isLoaded: sessions.has(entry.id), isArchived: entry.archived };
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
    // Summary: open shall load a Board, or touch a Loaded one, and tell what the opener needs.
    // Spec: IMPS-63, FR-425, FR-695, IMPS-295, FR-707
    // @purity non-pure
    open(id, { sessionKey = null, lineHeight } = {}) {
      admit();
      const entry = entryOf(id);
      cellOf("LoadRequested", entry);
      checkLineHeight(lineHeight);
      const wasLoaded = sessions.has(entry.id);
      const session = wasLoaded ? sessions.get(entry.id) : loadSession(entry);
      session.touch();
      if (typeof lineHeight === "number") {
        updateMeta(entry.id, { lineHeight });
        session.sendLineHeight(lineHeight);
      }
      return {
        id: entry.id, title: entry.title, pageCount: session.pageCount(), watchers: session.watchers(),
        watcherOfSession: session.nameOfSession(sessionKey), wasLoaded, lineHeight: session.lineHeight(), ...linksOfEntry(entry),
      };
    },
    // Spec: FR-571, FR-572
    // @purity non-pure
    close(id, reason = "request") {
      admit();
      const entry = entryOf(id);
      if (cellOf("UnloadRequested", entry) === "ignore") return { wasLoaded: false, serverStopping: false };
      unloadSession(sessions.get(entry.id), reason);
      settle();
      return { wasLoaded: true, serverStopping: isServerStopping() };
    },
    // Summary: rename shall give a Board a new ID, a new title, or both; the ID goes first, so a clash changes nothing.
    // Spec: IMPS-272, IMPS-273, IMPS-274, FR-668, IMPS-275, IMPS-276, FR-673, FR-681
    // @purity non-pure
    rename(id, { id: nextId, title } = {}) {
      admit();
      const entry = entryOf(id);
      cellOf("RenameRequested", entry);
      let renamed = entry;
      if (nextId !== undefined && nextId !== null && nextId !== entry.id) {
        if (!isBoardId(nextId)) throw new AppError("InvalidBoardId", 400, "the new id breaks the rule of Board IDs");
        const session = sessions.get(entry.id);
        if (session && !session.saveAll()) throw new AppError("SaveFailed", 500, "the board could not be saved; nothing changed");
        renamed = catalog.rename(entry.id, nextId);
        if (session) {
          sessions.delete(entry.id);
          sessions.set(nextId, session);
          session.relocate(nextId);
        }
      }
      if (typeof title === "string" && title !== "") renamed = updateMeta(renamed.id, { title });
      return { id: renamed.id, title: renamed.title };
    },
    // Spec: FR-710, FR-711
    // @purity non-pure
    archive(id) {
      admit();
      const entry = entryOf(id);
      cellOf("ArchiveRequested", entry);
      const session = sessions.get(entry.id);
      if (session) unloadSession(session, "archived");
      try {
        catalog.archive(entry.id);
        events.emit({ event: "BoardArchived" }, entry.id);
      } finally {
        settle();
      }
      return {};
    },
    // Spec: FR-216, IMPS-290
    // @purity non-pure
    restore(id) {
      admit();
      const entry = entryOf(id);
      cellOf("RestoreRequested", entry);
      throwIfFull();
      catalog.restore(entry.id);
      return {};
    },
    // Spec: IMPS-296, FR-713
    // Why: The session saves before the move, so a folder that cannot move keeps a whole Board.
    // @purity non-pure
    remove(id, { confirm } = {}) {
      admit();
      const entry = entryOf(id);
      cellOf("DeleteRequested", entry);
      if (confirm !== true) throw new AppError("ConfirmNeeded", 409, "a deleted board cannot come back; ask the user, then repeat with confirm");
      const session = sessions.get(entry.id);
      if (session) unloadSession(session, "deleted", { isSaveNeeded: false });
      try {
        catalog.remove(entry.id);
        events.emit({ event: "BoardDeleted" }, entry.id);
        tellCatalogWarnings();
      } finally {
        settle();
      }
      return {};
    },
    // Summary: list shall return one row per stored Board, and also the archived ones when asked.
    // Spec: FR-215, FR-726
    // Why: The fields are picked one by one, because a catalog entry holds the Token.
    // @purity semi-pure-mutable
    list({ isArchivedToo = false } = {}) {
      return catalog.list().filter((entry) => isArchivedToo || !entry.archived).map((entry) => {
        // @purity semi-pure-mutable
        const session = sessions.get(entry.id);
        return {
          id: entry.id,
          title: entry.title,
          loaded: Boolean(session),
          archived: entry.archived,
          pageCount: session ? session.pageCount() : 0,
          watchers: session ? session.watchers() : { count: 0, names: [] },
          lastUsedMs: session ? session.lastTouchMs() : entry.lastUsedMs,
        };
      });
    },
    // Spec: IMPS-291, IMPS-348
    // @purity semi-pure-mutable
    sessionFor(id) {
      const entry = entryOf(id);
      const session = sessions.get(entry.id);
      if (!session) throw new AppError("BoardStopped", 409, `board ${entry.id} is not loaded; open it first`);
      return session;
    },
    // Spec: FR-245, FR-774, FR-775, FR-776
    // @purity semi-pure-mutable
    storedView(id) {
      return createStoredView({ id: entryOf(id).id, catalog, config, events, clock });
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
    // Summary: sendCountOf shall return the running count of Sends of a Board, also of an Unloaded one.
    // Spec: IMPS-340
    // Why: Every reply carries the count, so a Send file of a newer version gives 0 here and no error.
    // @purity non-pure
    sendCountOf(id) {
      const entry = entryOf(id);
      const session = sessions.get(entry.id);
      if (session) return session.sendCount();
      try {
        return createSentLog(() => catalog.pathsOf(entry.id), clock.now).sendCount();
      } catch (error) {
        if (error.code === "UnsupportedDataVersion") return 0;
        throw error;
      }
    },
    // Spec: IMPS-342, IMPS-436, IMPS-533
    // @purity semi-pure-mutable
    status() {
      return {
        state: currentServerState,
        version: PACKAGE_VERSION,
        controlApiVersion: CONTROL_API_VERSION,
        lan: config.lan,
        port: config.port,
        controlPort: config.controlPort,
        loaded: sessions.size,
        stored: storedCount(),
        dataDir: config.dataDir,
        logPath: config.logPath,
        shotDir: config.shotDir,
      };
    },
    // Spec: IMPS-435
    // @purity semi-pure-mutable
    get isStopping() {
      return isServerStopping();
    },
    // Summary: stopAll shall reject the Jobs, say bye, save every Board, send ServerStopped, and end the watch streams, in this order.
    // Spec: FR-006, IMPS-5, IMPS-6, IMPS-7, IMPS-8, IMPS-9, FR-573
    // Why: It is synchronous and runs once; server.js then closes the ports.
    // @purity non-pure
    stopAll(reason) {
      if (currentServerState === "Stopped") return;
      dispatch("StopRequested");
      const ending = [...sessions.values()];
      for (const session of ending) session.closeForStop();
      dispatch("Saved");
      const line = events.emit({ event: "ServerStopped", reason });
      for (const session of ending) session.endWatch(line);
      sessions.clear();
    },
  });
}

module.exports = {
  BOARD_LIFECYCLE_TABLE, CONTROL_API_VERSION, MAX_IMAGE_CHARS, MAX_LOADED_BOARDS, MAX_STORED_BOARDS, SERVER_STATE_TABLE,
  createBoardHost, unloadOrderOf,
};
