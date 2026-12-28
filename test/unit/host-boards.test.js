"use strict";

// Summary: Tests of the set of Boards: the ServerStateMachine and the BoardLifecycleStateMachine cell by cell (from
// state-machines.json), the limits, the order of an unload, and the stop of the Server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { createBoardCatalog } = require(path.join(LIB, "board-folder"));
const { BOARD_SERVER_PORTS } = require(path.join(LIB, "board-server-ports"));
const { AppError } = require(path.join(LIB, "app-error"));
const { MAX_TOTAL_CHARS } = require(path.join(LIB, "board-files"));
const {
  MAX_IMAGE_CHARS, MAX_LOADED_BOARDS, MAX_STORED_BOARDS, createHostBoards, unloadOrderOf,
} = require(path.join(LIB, "host-boards"));
const {
  AT_TRY_LIMIT, BOARD_LIFECYCLE_STATE_MACHINE, FOLDER_MOVE_GAP_MS, FOLDER_MOVE_TRIES, UNDER_TRY_LIMIT, createBoardLifecycle,
} = require(path.join(LIB, "board-lifecycle"));
const { SERVER_STATE_MACHINE } = require(path.join(LIB, "server-state-machine"));
const { parseConfig } = require(path.join(LIB, "config"));
const { createEventSink } = require(path.join(LIB, "event-sink"));
const { cellKeyOf, cellTitleOf, cellsOf, machineOf, pairsWithoutCellOf } = require("./state-machine-cells");

const START_MS = Date.UTC(2026, 11, 1);
const IDLE_MS = 600000;

// @purity non-pure
function fakeClock() {
  let nowMs = START_MS;
  let nextId = 1;
  const timers = new Map();
  // @purity non-pure
  const add = (callback, ms, everyMs) => {
    const id = nextId;
    nextId += 1;
    timers.set(id, { callback, atMs: nowMs + ms, everyMs });
    return id;
  };
  return {
    timers,
    now: () => nowMs,
    monoNowMs: () => nowMs,
    setTimeout: (callback, ms) => add(callback, ms, null),
    setInterval: (callback, ms) => add(callback, ms, ms),
    clearTimeout: (id) => timers.delete(id),
    clearInterval: (id) => timers.delete(id),
    // @purity non-pure
    advance(ms) {
      const untilMs = nowMs + ms;
      for (;;) {
        const [due] = [...timers].filter(([, timer]) => timer.atMs <= untilMs).sort((a, b) => a[1].atMs - b[1].atMs || a[0] - b[0]);
        if (!due) break;
        const [id, timer] = due;
        nowMs = timer.atMs;
        if (timer.everyMs === null) timers.delete(id);
        else timer.atMs += timer.everyMs;
        timer.callback();
      }
      nowMs = untilMs;
    },
  };
}

// Summary: setup makes a Host on a Data Root of its own.
// Why: `port.isMoveBroken` makes every folder move fail; `port.failingMoveCount` makes the next moves fail that many times.
// `port.moveTries` and `port.pauses` record each try of a folder move and each blocking pause (ADR-013 wants none).
// `port.onEvent(event)` sees each Event as it is written, inside the step that writes it.
// `port.onMetaUpdate(id, patch)` runs before each change of `meta.json` through the Host and the sessions, and may throw.
// @purity non-pure
function setup(t, { isStarted = true, ...extra } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-host-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const { config } = parseConfig(["--data-root", folder, "--idle-unload-ms", String(IDLE_MS), "--save-ms", "600000"], os.tmpdir(), folder);
  const clock = fakeClock();
  const log = [];
  const port = { isMoveBroken: false, failingMoveCount: 0, moveTries: [], pauses: [], onEvent: () => {}, onMetaUpdate: () => {} };
  // @purity non-pure
  const write = (line) => {
    const event = JSON.parse(line);
    log.push(event);
    port.onEvent(event);
  };
  const events = createEventSink({ write, nowMs: clock.now, secrets: [] });
  const catalog = createBoardCatalog(folder, clock.now, {
    moveOptions: {
      pauseMs: (ms) => port.pauses.push(ms),
      // @purity non-pure
      renameSync(from, to) {
        port.moveTries.push(to);
        if (port.isMoveBroken || port.failingMoveCount > 0) {
          port.failingMoveCount = Math.max(0, port.failingMoveCount - 1);
          throw Object.assign(new Error("locked"), { code: "EPERM" });
        }
        fs.renameSync(from, to);
      },
    },
  });
  const emptied = [];
  const faults = [];
  // @purity non-pure
  const update = (id, patch) => {
    port.onMetaUpdate(id, patch);
    return catalog.update(id, patch);
  };
  const host = createHostBoards({
    catalog: Object.freeze({ ...catalog, update }), config, events, clock, ports: BOARD_SERVER_PORTS, onEmpty: (reason) => emptied.push(reason),
    debugLog: { write: (fields) => faults.push(fields) }, ...extra,
  });
  if (isStarted) host.start();
  return {
    host, catalog, clock, log, port, emptied, faults, folder, config,
    eventsOf: (name) => log.filter((event) => event.event === name),
    // @purity non-pure
    loadBoards(...ids) {
      for (const id of ids) {
        host.create({ id, title: `Title ${id}` });
        host.open(id, {});
        clock.advance(1000);
      }
    },
    // Why: A folder in the place of the temporary file makes every save of `board.json` fail.
    // @purity non-pure
    breakSave(id) {
      const { board } = catalog.pathsOf(id);
      fs.mkdirSync(`${board}.tmp`);
      const page = host.sessionFor(id).addPage("page-dirt", () => {}, true, () => {});
      host.sessionFor(id).receiveElements("page-dirt", [element("x")], null);
      page.remove();
      return () => fs.rmdirSync(`${board}.tmp`);
    },
  };
}

// @purity pure
function element(id, extra = {}) {
  return { id, type: "rectangle", version: 1, versionNonce: 1, x: 0, y: 0, width: 10, height: 10, updated: START_MS, ...extra };
}

// Summary: replyOf shall return `{code, value}` of a call: "ok" and its value, or the code of its error.
// Why: The lifecycle calls of the Host return a Promise (ADR-013), `create` returns at once; both come here.
// @purity non-pure
async function replyOf(act) {
  try {
    return { code: "ok", value: await act() };
  } catch (error) {
    return { code: error.code, value: null };
  }
}

// @purity non-pure
async function codeOf(act) {
  return (await replyOf(act)).code;
}

// Section: ServerStateMachine (4.4.1), cell by cell

const SERVER_MACHINE = machineOf("ServerStateMachine");

// Summary: serverInState shall return a Host whose ServerStateMachine is in `stateName`; Serving and Stopping have the Board "a".
// @purity non-pure
function serverInState(t, stateName) {
  if (stateName === "Starting") return setup(t, { isStarted: false });
  const context = setup(t);
  if (stateName === "Serving" || stateName === "Stopping") context.loadBoards("a");
  if (stateName === "Stopping") context.host.close("a", "request");
  return context;
}

// Why: The Host says "Stopping" while it still answers, also after Saved (IMPS-436); ServerStopped tells that Saved came.
// @purity semi-pure-mutable
function serverStateOf(context) {
  return context.eventsOf("ServerStopped").length > 0 ? "Stopped" : context.host.status().state;
}

// Summary: SERVER_FIRES raises each event of the ServerStateMachine through the public calls of the Host.
// Why: stopAll raises StopRequested and then Saved in one call, so StopRequested and Saved share the call.
const SERVER_FIRES = Object.freeze({
  ListenCompleted: (context) => context.host.start(),
  // @purity non-pure
  BoardLoaded(context) {
    context.host.create({ id: "new", title: "New" });
    return context.host.open("new", {});
  },
  LastBoardUnloaded: (context) => context.host.close("a", "request"),
  EmptyServerTimerExpired: (context) => context.clock.advance(context.config.emptyStopMs),
  StopRequested: (context) => context.host.stopAll("request"),
  Saved: (context) => context.host.stopAll("request"),
  LifecycleRequested: (context) => context.host.create({ id: "asked", title: "Asked" }),
});

// Summary: SERVER_CELLS_ON_TABLE names the cells whose event no call of the Host can raise in the state, with the reason.
// Why: For these cells the test checks the cell of the code table, which the same `dispatch` reads for every event.
const SERVER_CELLS_ON_TABLE = Object.freeze({
  "Starting + StartFailed": "server.js raises StartFailed when a port cannot listen; the Host only learns ListenCompleted",
  "Waiting + StartFailed": "server.js raises StartFailed only before ListenCompleted",
  "Serving + StartFailed": "server.js raises StartFailed only before ListenCompleted",
  "Stopping + StartFailed": "server.js raises StartFailed only before ListenCompleted",
  "Starting + BoardLoaded": "a load needs a lifecycle request, which the Host refuses before the start",
  "Stopping + BoardLoaded": "a load needs a lifecycle request, which the Host refuses while it stops",
  "Starting + LastBoardUnloaded": "settle raises LastBoardUnloaded only in Serving",
  "Waiting + LastBoardUnloaded": "settle raises LastBoardUnloaded only in Serving",
  "Stopping + LastBoardUnloaded": "settle raises LastBoardUnloaded only in Serving",
  "Starting + Saved": "stopAll raises Saved only after StopRequested, which leaves Starting",
  "Waiting + Saved": "stopAll raises Saved only after StopRequested, which leaves Waiting",
  "Serving + Saved": "stopAll raises Saved only after StopRequested, which leaves Serving",
});

for (const cell of cellsOf(SERVER_MACHINE)) {
  const key = cellKeyOf(cell);
  const reason = SERVER_CELLS_ON_TABLE[key];
  // Spec: FR-237, FR-572, FR-752, FR-006, FR-1054, IMPS-435, IMPS-601
  test(`${cellTitleOf("ServerStateMachine", cell)}${reason ? " (on the code table)" : ""}`, async (t) => {
    if (reason) {
      // Why: The reason stands in SERVER_CELLS_ON_TABLE.
      assert.equal(SERVER_STATE_MACHINE[cell.trigger][cell.source], cell.handling || cell.target, reason);
      return;
    }
    const context = serverInState(t, cell.source);
    assert.equal(serverStateOf(context), cell.source, "the arrangement reaches the source state");
    const faultCount = context.faults.length;
    const emptiedCount = context.emptied.length;
    const reply = await replyOf(() => SERVER_FIRES[cell.trigger](context));
    const faults = context.faults.slice(faultCount);
    // Why: stopAll runs Saved right after StopRequested, so its call ends in Stopped.
    const stateAfter = cell.trigger === "StopRequested" ? "Stopped" : cell.target;
    assert.equal(serverStateOf(context), stateAfter);
    if (cell.handling === "error") {
      assert.deepEqual(faults, [{ component: "ServerStateMachine", event: cell.trigger, errorCode: `UnexpectedIn${cell.source}` }]);
      if (cell.trigger === "LifecycleRequested") assert.equal(reply.code, "Internal");
      return;
    }
    assert.deepEqual(faults, [], "a cell that is no error writes no fault");
    const refusal = /reply 503 (\w+)/.exec(cell.effect);
    assert.equal(reply.code, refusal ? refusal[1] : "ok");
    const emptied = context.emptied.slice(emptiedCount);
    if (/reason lastBoard/.test(cell.effect)) assert.deepEqual(emptied, ["lastBoard"]);
    if (/reason noBoard/.test(cell.effect)) assert.deepEqual(emptied, ["noBoard"]);
    if (/reason request/.test(cell.effect)) assert.deepEqual(context.eventsOf("ServerStopped").map((event) => event.reason), ["request"]);
    if (/send ServerStopped/.test(cell.effect)) assert.equal(context.eventsOf("ServerStopped").length, 1);
    if (/run the request/.test(cell.effect)) assert.notEqual(context.host.resolve("asked"), null);
    // Spec: FR-1229, 4.4.14
    if (/to the LanModeStateMachine/.test(cell.effect)) assert.equal(context.host.lanModeState(), "Ending", "LAN mode ends with the Board Server");
    if (/start the EmptyServerTimer/.test(cell.effect)) {
      context.clock.advance(context.config.emptyStopMs);
      assert.deepEqual(context.emptied.slice(emptiedCount), ["noBoard"], "the EmptyServerTimer runs");
    }
    if (/clear the EmptyServerTimer/.test(cell.effect)) {
      context.clock.advance(context.config.emptyStopMs);
      assert.deepEqual(context.emptied.slice(emptiedCount), [], "the EmptyServerTimer was cleared");
    }
  });
}

// Spec: FR-1054
test("given the ServerStateMachine of state-machines.json, when its states and events are paired, then every pair has a cell", () => {
  assert.deepEqual(pairsWithoutCellOf(SERVER_MACHINE), []);
});

// Spec: FR-1054, IMPS-601
test("given a fault of the ServerStateMachine, when it is reported, then it goes to debug.log and is no Event for the Agent", async (t) => {
  const early = setup(t, { isStarted: false });
  assert.equal(await codeOf(() => early.host.create({ id: "a", title: "A" })), "Internal");
  assert.equal(early.faults.length, 1);
  assert.deepEqual(early.log, [], "no Event line");
});

// Section: BoardLifecycleStateMachine (4.4.5), cell by cell

const LIFECYCLE_MACHINE = machineOf("BoardLifecycleStateMachine");
const LIFECYCLE_CELLS = cellsOf(LIFECYCLE_MACHINE);
const STABLE_STATES = Object.freeze(["Unloaded", "Loaded", "Archived", "Removed"]);
// Why: The guards that the arrangement of a Board meets when a test names no other one.
const DEFAULT_GUARDS = Object.freeze(["", "isDeletionPermitted", "new ID free", "stored Boards < `maxStoredBoardCount`"]);
// Why: The event that ends each in-between state when nothing goes wrong.
const SUCCESS_TRIGGERS = Object.freeze({ Loading: "BoardFilesRead", Unloading: "SaveSucceeded" });
// Why: A reply that never comes fails the test, and does not hold the run.
const CELL_TIMEOUT_MS = 10000;
const FOLDER_MOVE_STATES = Object.freeze(["Archiving", "Restoring", "Deleting", "DeletingFromArchive", "RenamingUnloaded", "RenamingLoaded"]);

// Summary: entryOf shall return the stable state and the request that lead into an in-between state, for the outcome `trigger`.
// Why: A failed save in Unloading replies SaveFailed to a deferred request, so that cell enters Unloading by an archive.
// @purity pure
function entryOf(stateName, trigger) {
  if (stateName === "Unloading") return trigger === "SaveFailed" ? ["Loaded", "ArchiveRequested"] : ["Loaded", "UnloadRequested"];
  return {
    Loading: ["Unloaded", "LoadRequested"], Archiving: ["Unloaded", "ArchiveRequested"], Restoring: ["Archived", "RestoreRequested"],
    Deleting: ["Unloaded", "DeleteRequested"], DeletingFromArchive: ["Archived", "DeleteRequested"],
    RenamingUnloaded: ["Unloaded", "RenameRequested"], RenamingLoaded: ["Loaded", "RenameRequested"],
  }[stateName];
}

// @purity semi-pure-mutable
function defaultCellOf(stateName, trigger) {
  return LIFECYCLE_CELLS.find((cell) => cell.source === stateName && cell.trigger === trigger && cell.handling === null && DEFAULT_GUARDS.includes(cell.guard));
}

// Summary: settledStateOf shall return the stable state that the JSON reaches from `stateName` when every step goes well,
// after the deferred request `deferred` (or none).
// @purity pure
function settledStateOf(stateName, deferred) {
  if (stateName === "Removed") return "Removed";
  if (STABLE_STATES.includes(stateName)) {
    if (!deferred) return stateName;
    const next = defaultCellOf(stateName, deferred);
    const nested = /defer the (\w+Requested)/.exec(next.effect);
    return settledStateOf(next.target, nested ? nested[1] : null);
  }
  const trigger = SUCCESS_TRIGGERS[stateName] || "FolderMoved";
  const next = LIFECYCLE_CELLS.find((cell) => cell.source === stateName && cell.trigger === trigger && cell.handling === null);
  return settledStateOf(next.target, deferred);
}

// Summary: replyCodeOf shall return the code that a cell replies to its own request: the code after "reply", UnsupportedDataVersion
// for "reply the reason", or "ok".
// Why: "reply UnknownBoard to each deferred request" answers the other requests, not the request of the cell.
// @purity pure
function replyCodeOf(effect) {
  if (/reply the reason/.test(effect)) return "UnsupportedDataVersion";
  const refusal = /reply ([A-Z]\w+)/.exec(effect.replace(/reply \w+ to each deferred request/g, ""));
  return refusal ? refusal[1] : "ok";
}

// Summary: boardInState shall return a Host with the Board "plan" in a stable state, beside a Loaded Board "other".
// @purity non-pure
async function boardInState(t, stateName) {
  const context = setup(t);
  context.loadBoards("other");
  context.host.create({ id: "plan", title: "Plan" });
  if (stateName === "Loaded") await context.host.open("plan", {});
  if (stateName === "Archived") await context.host.archive("plan");
  // Why: The moves of the arrangement do not count for the cell.
  context.port.moveTries.length = 0;
  context.port.pauses.length = 0;
  return Object.assign(context, { isDeletionPermitted: true, nextId: "fresh" });
}

// Why: A Board that is gone has no state. A renamed Board goes by its newest ID ("fresh", then "later"), because the Board ID
// Redirect of an archived Board leads nowhere (IMPS-279).
// @purity semi-pure-mutable
function boardStateOf(context) {
  return ["later", "fresh", "plan"].map((id) => context.host.lifecycleStateOf(id)).find((state) => state !== null) || "Removed";
}

// Summary: track shall follow one call of the Host: `isSettled`, and then `code` ("ok" or the error code) and `value`.
// @purity non-pure
function track(act) {
  const tracked = { isSettled: false, code: null, value: null };
  let promise;
  try {
    promise = Promise.resolve(act());
  } catch (error) {
    promise = Promise.reject(error);
  }
  tracked.done = promise.then(
    (value) => Object.assign(tracked, { isSettled: true, code: "ok", value }),
    (error) => Object.assign(tracked, { isSettled: true, code: error.code }),
  );
  return tracked;
}

// Why: Every reply that is ready has reached its caller after this.
// @purity non-pure
function repliesDelivered() {
  return new Promise((resolve) => setImmediate(resolve));
}

// Why: The title of a rename with no new ID (the guard `no new ID`).
const RENAMED_TITLE = "Renamed";

// Summary: redirectsFrom shall return the Board ID Redirects from `oldBoardId` in `board-id-redirects.json` of the Data Root.
// @purity semi-pure-mutable
function redirectsFrom(context, oldBoardId) {
  const file = path.join(context.folder, "board-id-redirects.json");
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, "utf8")).redirects.filter((redirect) => redirect.oldBoardId === oldBoardId);
}

// Summary: LIFECYCLE_REQUESTS raises each request of the Board "plan" through the Host.
// Why: A rename with `nextId` null changes only the title.
const LIFECYCLE_REQUESTS = Object.freeze({
  LoadRequested: (context) => context.host.open("plan", {}),
  UnloadRequested: (context) => context.host.close("plan", "request"),
  ArchiveRequested: (context) => context.host.archive("plan"),
  RestoreRequested: (context) => context.host.restore("plan"),
  DeleteRequested: (context) => context.host.remove("plan", { isDeletionPermitted: context.isDeletionPermitted }),
  RenameRequested: (context) => context.host.rename("plan", context.nextId === null ? { title: RENAMED_TITLE } : { id: context.nextId }),
});

// Summary: GUARD_ARRANGEMENTS makes the guard of a request cell hold.
const GUARD_ARRANGEMENTS = Object.freeze({
  "isDeletionPermitted": (context) => { context.isDeletionPermitted = true; },
  "no isDeletionPermitted": (context) => { context.isDeletionPermitted = false; },
  "new ID free": (context) => { context.nextId = "fresh"; },
  "new ID in use": (context) => { context.nextId = "other"; },
  "no new ID": (context) => { context.nextId = null; },
  "stored Boards < `maxStoredBoardCount`": () => {},
  // @purity non-pure
  "stored Boards >= `maxStoredBoardCount`"(context) {
    for (let index = 1; index < MAX_STORED_BOARDS; index += 1) context.host.create({ id: `b-${index}`, title: "B" });
  },
});

// Summary: OUTCOME_ARRANGEMENTS makes the step of an in-between state end with the outcome event of a cell (and its guard).
const OUTCOME_ARRANGEMENTS = Object.freeze({
  BoardFilesRead: () => {},
  BoardFilesUnreadable: (context) => fs.writeFileSync(context.catalog.pathsOf("plan").board, JSON.stringify({ formatVersion: 99, elements: [] })),
  // Why: Eight Loaded Boards none of which can be saved leave no room for "plan".
  // @purity non-pure
  UnloadForRoomFailed(context) {
    const more = Array.from({ length: MAX_LOADED_BOARDS - 1 }, (_, index) => `full-${index}`);
    context.loadBoards(...more);
    for (const id of ["other", ...more]) context.breakSave(id);
  },
  SaveSucceeded: () => {},
  SaveFailed: (context) => context.breakSave("plan"),
  FolderMoved: () => {},
  // @purity non-pure
  FolderMoveFailed(context, guard) {
    if (guard === UNDER_TRY_LIMIT) context.port.failingMoveCount = 1;
    else context.port.isMoveBroken = true;
  },
  FolderMoveRetryTimerExpired: (context) => { context.port.failingMoveCount = 1; },
});

// Summary: driveRequestCell drives a cell of a request in a stable state through the Host.
// @purity non-pure
async function driveRequestCell(t, cell) {
  const context = await boardInState(t, cell.source);
  GUARD_ARRANGEMENTS[cell.guard || "stored Boards < `maxStoredBoardCount`"](context);
  const boardLoadedCount = context.eventsOf("BoardLoaded").length;
  const pageMessages = [];
  if (/send `titleChanged`/.test(cell.effect)) context.host.sessionFor("plan").addPage("page-0001", (type, data) => pageMessages.push([type, data]), true, () => {});
  const reply = await replyOf(() => LIFECYCLE_REQUESTS[cell.trigger](context));
  const deferred = /defer the (\w+Requested)/.exec(cell.effect);
  assert.equal(boardStateOf(context), settledStateOf(cell.target, deferred && deferred[1]));
  assert.equal(reply.code, replyCodeOf(cell.effect));
  if (/send BoardLoaded/.test(cell.effect)) assert.equal(context.eventsOf("BoardLoaded").length, boardLoadedCount + 1);
  if (/isLoadedBeforeOpen: true/.test(cell.effect)) assert.equal(reply.value.isLoadedBeforeOpen, true);
  if (/isLoadedBeforeClose: false/.test(cell.effect)) assert.equal(reply.value.isLoadedBeforeClose, false);
  if (/move the folder/.test(cell.effect)) assert.equal(context.port.moveTries.length, 1, "one try, and it worked");
  if (/write the title into `meta.json`/.test(cell.effect)) {
    assert.deepEqual([reply.value, context.catalog.get("plan").title, context.port.moveTries.length], [{ id: "plan", title: RENAMED_TITLE }, RENAMED_TITLE, 0]);
  }
  if (/send `titleChanged`/.test(cell.effect)) {
    assert.deepEqual(pageMessages.filter(([type]) => type === "titleChanged"), [["titleChanged", { title: RENAMED_TITLE }]]);
  }
}

// Summary: driveResultCell drives a cell of a result event in an in-between state: the request enters the state, and the
// arrangement makes its step end with the event of the cell.
// Why: A try of a folder move that fails leaves the Board in its in-between state until the FolderMoveRetryTimer ends; no
// pause blocks the process (ADR-013).
// @purity non-pure
async function driveResultCell(t, cell) {
  const [stableState, request] = entryOf(cell.source, cell.trigger);
  const context = await boardInState(t, stableState);
  OUTCOME_ARRANGEMENTS[cell.trigger](context, cell.guard);
  const boardLoadedCount = context.eventsOf("BoardLoaded").length;
  const call = track(() => LIFECYCLE_REQUESTS[request](context));
  const isRetried = cell.trigger === "FolderMoveRetryTimerExpired" || cell.trigger === "FolderMoveFailed";
  if (isRetried) {
    await repliesDelivered();
    assert.deepEqual([boardStateOf(context), call.isSettled, context.port.moveTries.length], [cell.source, false, 1], "the Board waits");
    if (cell.guard === AT_TRY_LIMIT) {
      context.clock.advance(FOLDER_MOVE_GAP_MS * (FOLDER_MOVE_TRIES - 1));
    } else {
      context.clock.advance(FOLDER_MOVE_GAP_MS - 1);
      assert.equal(context.port.moveTries.length, 1, "no try before the FolderMoveRetryTimer ends");
      context.clock.advance(1);
    }
  }
  await call.done;
  assert.equal(boardStateOf(context), settledStateOf(cell.target, null));
  assert.equal(call.code, replyCodeOf(cell.effect));
  assert.deepEqual(context.port.pauses, [], "no blocking pause");
  if (isRetried) assert.equal(context.port.moveTries.length, cell.guard === AT_TRY_LIMIT ? FOLDER_MOVE_TRIES : 2);
  if (cell.guard === AT_TRY_LIMIT) {
    context.clock.advance(FOLDER_MOVE_GAP_MS);
    assert.equal(context.port.moveTries.length, FOLDER_MOVE_TRIES, "the FolderMoveRetryTimer starts no more try");
  }
  if (/send BoardLoaded/.test(cell.effect)) assert.equal(context.eventsOf("BoardLoaded").length, boardLoadedCount + 1);
  if (cell.trigger === "BoardFilesUnreadable") assert.equal(context.eventsOf("BoardLoaded").length, boardLoadedCount);
  if (cell.trigger === "UnloadForRoomFailed") {
    assert.deepEqual([context.host.status().loadedCount, context.eventsOf("BoardLoaded").length, context.eventsOf("BoardUnloaded").length],
      [MAX_LOADED_BOARDS, boardLoadedCount, 0], "the Loaded Boards stay Loaded");
  }
  if (/drop the Board ID Redirect/.test(cell.effect)) assert.equal(context.host.resolve(context.nextId), null, "the redirect is gone");
}

// Summary: enterAndDefer shall put the Board "plan" into the in-between state `stateName`, raise `request` there, and return
// the two calls and the state in which the request came.
// Why: A folder move waits for the FolderMoveRetryTimer, so the request comes from outside. Loading and Unloading never wait,
// so the request comes from an Event of the step itself: BoardFileSetAside of the read, AnswerFailed of the unload.
// @purity non-pure
async function enterAndDefer(t, stateName, request) {
  const [stableState, entering] = entryOf(stateName, SUCCESS_TRIGGERS[stateName] || "FolderMoved");
  const context = await boardInState(t, stableState);
  const seen = {};
  if (FOLDER_MOVE_STATES.includes(stateName)) {
    context.port.failingMoveCount = 1;
    seen.first = track(() => LIFECYCLE_REQUESTS[entering](context));
    context.nextId = "later";
    seen.stateAtRequest = boardStateOf(context);
    seen.second = track(() => LIFECYCLE_REQUESTS[request](context));
    await repliesDelivered();
    assert.deepEqual([boardStateOf(context), seen.second.isSettled], [stateName, false], "the request waits");
    context.clock.advance(FOLDER_MOVE_GAP_MS);
    return Object.assign(context, seen);
  }
  const eventName = stateName === "Loading" ? "BoardFileSetAside" : "AnswerFailed";
  if (stateName === "Loading") fs.writeFileSync(context.catalog.pathsOf("plan").board, "{");
  if (stateName === "Unloading") {
    const session = context.host.sessionFor("plan");
    session.addPage("page-0001", () => {}, true, () => {});
    session.writeAnswer({ text: "hi" }).done.catch(() => {});
  }
  context.port.onEvent = (event) => {
    if (event.event !== eventName || event.board !== "plan" || seen.second) return;
    seen.stateAtRequest = boardStateOf(context);
    context.nextId = "later";
    seen.second = track(() => LIFECYCLE_REQUESTS[request](context));
  };
  seen.first = track(() => LIFECYCLE_REQUESTS[entering](context));
  return Object.assign(context, seen);
}

// Summary: driveDeferCell drives a cell "defer the request" of an in-between state: the request waits until the state ends and
// then runs first, in the stable state that the step reached.
// Why: A request deferred by Deleting finds no Board after Removed, so it gets UnknownBoard.
// @purity non-pure
async function driveDeferCell(t, cell) {
  const context = await enterAndDefer(t, cell.source, cell.trigger);
  await context.first.done;
  await context.second.done;
  assert.equal(context.stateAtRequest, cell.source, "the request came in the in-between state");
  const stable = settledStateOf(cell.source, null);
  assert.equal(boardStateOf(context), settledStateOf(stable, cell.trigger));
  assert.equal(context.second.code, stable === "Removed" ? "UnknownBoard" : replyCodeOf(defaultCellOf(stable, cell.trigger).effect));
  assert.equal(context.first.code, "ok", "the request of the state itself ends well");
}

// Summary: driveStopCell drives a cell of ServerStopStarted in a state that waits for the FolderMoveRetryTimer: the request and
// a deferred open wait, and the stop of the Board Server ends both.
// @purity non-pure
async function driveStopCell(t, cell) {
  const [stableState, entering] = entryOf(cell.source, "FolderMoved");
  const context = await boardInState(t, stableState);
  context.port.failingMoveCount = 1;
  const first = track(() => LIFECYCLE_REQUESTS[entering](context));
  const deferred = track(() => context.host.open("plan", {}));
  await repliesDelivered();
  assert.deepEqual([boardStateOf(context), first.isSettled, deferred.isSettled], [cell.source, false, false], "both requests wait");
  const faultCount = context.faults.length;
  context.host.stopAll("request");
  await Promise.all([first.done, deferred.done]);
  assert.deepEqual([boardStateOf(context), first.code, deferred.code], [cell.target, "ServerStopping", "ServerStopping"]);
  context.clock.advance(FOLDER_MOVE_GAP_MS * FOLDER_MOVE_TRIES);
  assert.equal(context.port.moveTries.length, 1, "the FolderMoveRetryTimer was cleared");
  if (/drop the Board ID Redirect/.test(cell.effect)) assert.deepEqual(redirectsFrom(context, "plan"), [], "the redirect is gone");
  assert.deepEqual(context.faults.slice(faultCount), [], "the stop writes no fault");
}

// Summary: driveIgnoredStopCell drives a cell "ignore" of ServerStopStarted: a Board in a stable state stays in it, and no fault
// comes.
// Why: The Board gets its BoardLifecycleStateMachine at its first request, so an Unloaded Board first gets a close.
// @purity non-pure
async function driveIgnoredStopCell(t, cell) {
  const context = await boardInState(t, cell.source);
  if (cell.source === "Unloaded") assert.equal(await codeOf(() => context.host.close("plan", "request")), "ok");
  const faultCount = context.faults.length;
  context.host.stopAll("request");
  assert.deepEqual([boardStateOf(context), context.faults.slice(faultCount)], [cell.source, []]);
}

// Summary: checkErrorCell gives a result event to the dispatcher of the Host in a state where the table marks it "error".
// Why: The event comes only from the step of its own in-between state, so no call of the Host raises it in another state; the
// test gives it to the same dispatcher (board-lifecycle.js) that the Host runs.
// @purity non-pure
function checkErrorCell(cell) {
  const faults = [];
  const ran = [];
  const machine = createBoardLifecycle({
    initialState: cell.source,
    guards: {},
    effects: new Proxy({}, { get: (target, name) => () => ran.push(name) }),
    onStateError: (trigger, stateName) => faults.push([trigger, stateName]),
    onEffectError: (error) => assert.fail(error),
  });
  machine.dispatch({ trigger: cell.trigger });
  assert.deepEqual([machine.state(), faults, ran], [cell.source, [[cell.trigger, cell.source]], []]);
}

for (const cell of LIFECYCLE_CELLS) {
  if (cell.handling === "error") {
    // Spec: FR-1054, IMPS-601, FR-200
    test(cellTitleOf("BoardLifecycleStateMachine", cell), () => checkErrorCell(cell));
    continue;
  }
  // Spec: FR-200, FR-202, FR-208, FR-216, FR-245, FR-298, FR-668, FR-675, FR-676, FR-685, FR-688, FR-689, FR-690, FR-710, FR-712, FR-713, FR-1003, FR-1004, IMPS-274, IMPS-295, IMPS-296, IMPS-435, IMPS-643, ADR-013
  test(cellTitleOf("BoardLifecycleStateMachine", cell), { timeout: CELL_TIMEOUT_MS }, async (t) => {
    if (cell.trigger === "ServerStopStarted") await (cell.handling === "ignore" ? driveIgnoredStopCell(t, cell) : driveStopCell(t, cell));
    else if (STABLE_STATES.includes(cell.source)) await driveRequestCell(t, cell);
    else if (LIFECYCLE_REQUESTS[cell.trigger]) await driveDeferCell(t, cell);
    else await driveResultCell(t, cell);
  });
}

// Spec: FR-200
test("given the BoardLifecycleStateMachine of state-machines.json, when its states and events are paired, then every pair has a cell", () => {
  assert.deepEqual(pairsWithoutCellOf(LIFECYCLE_MACHINE), []);
});

// Spec: FR-200, ADR-013
test("given the table of the code, when it is compared with state-machines.json, then the states, the transitions with their guards and targets, and the unhandled pairs are the same", () => {
  const transitionKey = (each) => `${each.source} + ${each.trigger} [${each.guard || ""}] -> ${each.target}`;
  const unhandledKey = (each) => `${each.source} + ${each.trigger}: ${each.handling}`;
  assert.deepEqual([...BOARD_LIFECYCLE_STATE_MACHINE.states].sort(), [...LIFECYCLE_MACHINE.states].sort());
  assert.deepEqual(BOARD_LIFECYCLE_STATE_MACHINE.finalStates, LIFECYCLE_MACHINE.finalStates);
  assert.deepEqual(BOARD_LIFECYCLE_STATE_MACHINE.transitions.map(transitionKey).sort(),
    LIFECYCLE_MACHINE.transitions.filter((each) => each.source !== "initial").map(transitionKey).sort());
  assert.deepEqual(BOARD_LIFECYCLE_STATE_MACHINE.unhandled.map(unhandledKey).sort(), LIFECYCLE_MACHINE.unhandled.map(unhandledKey).sort());
});

// Spec: FR-571, FR-572
test("given a Loaded Board whose save fails, when the Agent closes it, then the close is refused with SaveFailed and the Board stays loaded", async (t) => {
  const context = await boardInState(t, "Loaded");
  context.breakSave("plan");
  assert.equal(await codeOf(() => context.host.close("plan", "request")), "SaveFailed");
  assert.equal(boardStateOf(context), "Loaded");
});

// Spec: FR-712, FR-688
// Why: The defect of R-302 (record T2.md 5.2): the delete removed a Loaded Board whose save had failed.
test("given a Loaded Board whose save fails, when the Agent deletes it with the permission, then the delete is refused with SaveFailed and the Board and its folder stay", async (t) => {
  const context = await boardInState(t, "Loaded");
  context.breakSave("plan");
  const { folder } = context.catalog.pathsOf("plan");
  assert.equal(await codeOf(() => context.host.remove("plan", { isDeletionPermitted: true })), "SaveFailed");
  assert.deepEqual([boardStateOf(context), fs.existsSync(folder), context.eventsOf("BoardDeleted").length], ["Loaded", true, 0]);
});

// Spec: FR-298, IMPS-435, FR-675, FR-1003
test("given a Board that waits for the FolderMoveRetryTimer, when the Server stops, then the requests get ServerStopping, the timer stops, and the folder and the redirects stay", { timeout: CELL_TIMEOUT_MS }, async (t) => {
  const context = await boardInState(t, "Unloaded");
  context.port.failingMoveCount = 1;
  const renaming = track(() => context.host.rename("plan", { id: "fresh" }));
  const waiting = track(() => context.host.open("plan", {}));
  await repliesDelivered();
  const { folder } = context.catalog.pathsOf("plan");
  context.host.stopAll("request");
  await Promise.all([renaming.done, waiting.done]);
  assert.deepEqual([renaming.code, waiting.code], ["ServerStopping", "ServerStopping"]);
  context.clock.advance(FOLDER_MOVE_GAP_MS);
  assert.deepEqual([context.port.moveTries.length, fs.existsSync(folder), context.host.resolve("fresh")], [1, true, null]);
});

// Spec: FR-572, FR-711
test("given the last Loaded Board, when the Agent archives it and the first try of the move fails, then the Server stops only after the folder moved", { timeout: CELL_TIMEOUT_MS }, async (t) => {
  const { host, port, clock, emptied, catalog } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  await host.open("plan", {});
  port.failingMoveCount = 1;
  const archiving = track(() => host.archive("plan"));
  await repliesDelivered();
  assert.deepEqual([host.lifecycleStateOf("plan"), emptied], ["Archiving", []]);
  clock.advance(FOLDER_MOVE_GAP_MS);
  await archiving.done;
  assert.deepEqual([archiving.code, host.lifecycleStateOf("plan"), emptied, catalog.get("plan").isArchived], ["ok", "Archived", ["lastBoard"], true]);
});

// Spec: FR-298, IMPS-435, FR-1053, IMPS-600
test("given a rename that waits for the FolderMoveRetryTimer and a redirect file that cannot be written, when the Server stops, then the requests get ServerStopping and debug.log gets one ErrorCaught line", { timeout: CELL_TIMEOUT_MS }, async (t) => {
  const context = await boardInState(t, "Unloaded");
  context.port.failingMoveCount = 1;
  const renaming = track(() => context.host.rename("plan", { id: "fresh" }));
  await repliesDelivered();
  fs.mkdirSync(path.join(context.folder, "board-id-redirects.json.tmp"));
  const faultCount = context.faults.length;
  context.host.stopAll("request");
  await renaming.done;
  const faults = context.faults.slice(faultCount);
  assert.deepEqual([renaming.code, boardStateOf(context), faults.length], ["ServerStopping", "Unloaded", 1]);
  assert.deepEqual([faults[0].component, faults[0].board, faults[0].event, typeof faults[0].errorCode], ["BoardLifecycleStateMachine", "plan", "ErrorCaught", "string"]);
  assert.notEqual(faults[0].errorCode, "ErrorCaught", "errorCode names the error, not the event");
});

// Spec: FR-237, FR-752, FR-298, IMPS-435
test("given an archive that waits for the FolderMoveRetryTimer and no Loaded Board, when the EmptyServerTimer ends, then the archive gets ServerStopping and the folder stays", { timeout: CELL_TIMEOUT_MS }, async (t) => {
  const { host, port, clock, config, emptied, catalog } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  clock.advance(config.emptyStopMs - FOLDER_MOVE_GAP_MS / 2);
  port.failingMoveCount = 1;
  const archiving = track(() => host.archive("plan"));
  await repliesDelivered();
  assert.deepEqual([host.lifecycleStateOf("plan"), archiving.isSettled, emptied], ["Archiving", false, []]);
  clock.advance(FOLDER_MOVE_GAP_MS / 2);
  await archiving.done;
  assert.deepEqual([archiving.code, host.lifecycleStateOf("plan"), emptied, catalog.get("plan").isArchived], ["ServerStopping", "Unloaded", ["noBoard"], false]);
  clock.advance(FOLDER_MOVE_GAP_MS * FOLDER_MOVE_TRIES);
  assert.equal(port.moveTries.length, 1, "no try after the stop");
});

// Spec: FR-211, FR-686, FR-687
// Why: The risk of R-302 round 6 (r302-spec/round6-lifecycle.md 2.5): the read saves each chosen Board, and the unload saved it
// again; a second save that failed kept the Board Loaded, one above `maxLoadedBoardCount`.
test("given eight Loaded Boards and a meta.json of the oldest that can be written once more, when a ninth loads, then the oldest unloads and eight Boards stay loaded", (t) => {
  const { host, port, loadBoards, eventsOf } = setup(t);
  const ids = Array.from({ length: MAX_LOADED_BOARDS }, (_, index) => `b-${index}`);
  loadBoards(...ids);
  let writesLeft = 1;
  // @purity non-pure
  port.onMetaUpdate = (id) => {
    if (id !== "b-0") return;
    if (writesLeft === 0) throw Object.assign(new Error("locked"), { code: "EPERM" });
    writesLeft -= 1;
  };
  loadBoards("ninth");
  assert.deepEqual(eventsOf("BoardUnloaded").map((event) => [event.board, event.reason]), [["b-0", "lru"]]);
  assert.deepEqual([host.status().loadedCount, host.resolve("ninth").isLoaded, host.resolve("b-0").isLoaded], [MAX_LOADED_BOARDS, true, false]);
});

// Section: the scenarios of the BoardLifecycleStateMachine (6.2)

// Summary: storedBoardWithItem shall make the Unloaded Board `id` whose `board.json` holds the Item "item-a".
// @purity non-pure
async function storedBoardWithItem(context, id) {
  context.host.create({ id, title: `Title ${id}` });
  await context.host.open(id, {});
  const page = context.host.sessionFor(id).addPage("page-item", () => {}, true, () => {});
  context.host.sessionFor(id).receiveElements("page-item", [element("item-a")], null);
  page.remove();
  assert.equal(await codeOf(() => context.host.close(id, "request")), "ok");
  context.port.moveTries.length = 0;
}

// @purity semi-pure-mutable
function itemIdsInBoardFile(folder) {
  return JSON.parse(fs.readFileSync(path.join(folder, "board.json"), "utf8")).elements.map((each) => each.id);
}

// Spec: SCN-631, FR-298, FR-1003, IMPS-435
test("SCN-631: A stop while an archive waits for the folder", { timeout: CELL_TIMEOUT_MS }, async (t) => {
  const context = setup(t);
  context.loadBoards("other");
  await storedBoardWithItem(context, "hiring");
  context.port.failingMoveCount = 1;
  const archiving = track(() => context.host.archive("hiring"));
  await repliesDelivered();
  context.host.stopAll("request");
  await archiving.done;
  assert.equal(archiving.code, "ServerStopping");
  assert.deepEqual(itemIdsInBoardFile(path.join(context.folder, "boards", "hiring")), ["item-a"]);
  assert.equal(fs.existsSync(path.join(context.folder, "archive", "hiring")), false);
});

// Spec: SCN-632, FR-298, FR-675, IMPS-277, IMPS-435
test("SCN-632: A stop while a rename waits for the folder", { timeout: CELL_TIMEOUT_MS }, async (t) => {
  const context = setup(t);
  context.loadBoards("other");
  await storedBoardWithItem(context, "hiring");
  context.port.failingMoveCount = 1;
  const renaming = track(() => context.host.rename("hiring", { id: "dev-fun" }));
  await repliesDelivered();
  assert.equal(redirectsFrom(context, "hiring").length, 1, "the rename added its redirect before the move");
  context.host.stopAll("request");
  await renaming.done;
  assert.equal(renaming.code, "ServerStopping");
  assert.deepEqual(itemIdsInBoardFile(path.join(context.folder, "boards", "hiring")), ["item-a"]);
  assert.deepEqual(redirectsFrom(context, "hiring"), []);
});

// Spec: SCN-633, FR-712
test("SCN-633: A request which waits for a deletion", { timeout: CELL_TIMEOUT_MS }, async (t) => {
  const context = setup(t);
  context.loadBoards("other");
  context.host.create({ id: "hiring", title: "Hiring" });
  context.port.failingMoveCount = 1;
  const deleting = track(() => context.host.remove("hiring", { isDeletionPermitted: true }));
  const opening = track(() => context.host.open("hiring", {}));
  await repliesDelivered();
  assert.deepEqual([deleting.isSettled, opening.isSettled], [false, false], "both wait for the folder");
  context.clock.advance(FOLDER_MOVE_GAP_MS);
  await Promise.all([deleting.done, opening.done]);
  assert.deepEqual([deleting.code, opening.code], ["ok", "UnknownBoard"]);
});

// Spec: SCN-634, FR-712
test("SCN-634: A deletion from the archive drops the Board ID Redirects", async (t) => {
  const context = setup(t);
  context.loadBoards("other");
  context.host.create({ id: "draft", title: "Draft" });
  await context.host.rename("draft", { id: "hiring" });
  await context.host.archive("hiring");
  assert.equal(redirectsFrom(context, "draft").length, 1, "the rename left its redirect");
  assert.equal(await codeOf(() => context.host.remove("hiring", { isDeletionPermitted: true })), "ok");
  assert.equal(fs.existsSync(path.join(context.folder, "archive", "hiring")), false);
  assert.deepEqual(redirectsFrom(context, "draft"), []);
});

// Spec: SCN-635, FR-216, IMPS-643
test("SCN-635: A new title which waits for a folder move", { timeout: CELL_TIMEOUT_MS }, async (t) => {
  const context = setup(t);
  context.loadBoards("other");
  context.host.create({ id: "hiring", title: "Hiring" });
  context.port.failingMoveCount = 1;
  const order = [];
  const renaming = track(() => context.host.rename("hiring", { id: "dev-fun" }));
  const retitling = track(() => context.host.rename("hiring", { title: "Dev fun" }));
  renaming.done.then(() => order.push("first"));
  retitling.done.then(() => order.push("second"));
  await repliesDelivered();
  assert.deepEqual([renaming.isSettled, retitling.isSettled, context.catalog.get("hiring").title], [false, false, "Hiring"], "the title waits");
  context.clock.advance(FOLDER_MOVE_GAP_MS);
  await Promise.all([renaming.done, retitling.done]);
  await repliesDelivered();
  assert.deepEqual([renaming.code, retitling.code, order], ["ok", "ok", ["first", "second"]]);
  const meta = JSON.parse(fs.readFileSync(path.join(context.folder, "boards", "dev-fun", "meta.json"), "utf8"));
  assert.equal(meta.title, "Dev fun");
  assert.equal(fs.existsSync(path.join(context.folder, "boards", "hiring")), false);
});

// Spec: SCN-636, FR-1053, IMPS-600
test("SCN-636: A fault in a rename step", async (t) => {
  const context = setup(t);
  context.loadBoards("hiring");
  fs.mkdirSync(path.join(context.folder, "board-id-redirects.json.tmp"));
  const faultCount = context.faults.length;
  assert.equal(await codeOf(() => context.host.rename("hiring", { id: "dev-fun" })), "Internal");
  const row = context.host.list().find((each) => each.id === "hiring");
  assert.deepEqual([row.isLoaded, context.host.lifecycleStateOf("hiring")], [true, "Loaded"]);
  const faults = context.faults.slice(faultCount);
  assert.deepEqual(faults.map((fault) => [fault.component, fault.event]), [["BoardLifecycleStateMachine", "ErrorCaught"]]);
  assert.deepEqual(await context.host.rename("hiring", { title: "Hiring 2" }), { id: "hiring", title: "Hiring 2" });
});

// Section: the stop of the Server with its last Board

// Spec: FR-572
test("given two Loaded Boards, when the Agent closes them one by one, then only the close of the last one reports isServerStopping", async (t) => {
  const { host, loadBoards } = setup(t);
  loadBoards("a", "b");
  assert.deepEqual(await host.close("a", "request"), { isLoadedBeforeClose: true, isServerStopping: false });
  assert.deepEqual(await host.close("a", "request"), { isLoadedBeforeClose: false, isServerStopping: false });
  assert.deepEqual(await host.close("b", "request"), { isLoadedBeforeClose: true, isServerStopping: true });
});

// Spec: FR-572, FR-573, IMPS-436
test("given a Server that stops with its last Board, when stopAll runs twice, then ServerStopped is sent once and the status still says Stopping", (t) => {
  const { host, loadBoards, eventsOf } = setup(t);
  loadBoards("a");
  host.close("a", "request");
  host.stopAll("lastBoard");
  host.stopAll("request");
  assert.deepEqual(eventsOf("ServerStopped").map((event) => event.reason), ["lastBoard"]);
  assert.equal(host.status().state, "Stopping", "a Server that still answers has not ended");
});

// Spec: FR-237, FR-752
test("given no Board loaded, when --empty-stop-ms passes, then the Server stops with noBoard, and 1 ms before it does not", (t) => {
  const { host, clock, emptied, config } = setup(t);
  host.list({});
  clock.advance(config.emptyStopMs - 1);
  assert.deepEqual(emptied, []);
  clock.advance(1);
  assert.deepEqual([emptied, host.isStoppingOrStopped], [["noBoard"], true]);
});

for (const reason of ["request", "lastBoard", "noBoard"]) {
  // Spec: FR-573
  test(`given a running Server, when it stops for ${reason}, then ServerStopped tells the reason ${reason}`, (t) => {
    const { host, eventsOf } = setup(t);
    host.stopAll(reason);
    assert.deepEqual(eventsOf("ServerStopped").map((event) => event.reason), [reason]);
  });
}

// Section: what the first open tells

// Spec: FR-1035, IMPS-586
test("given a kept folder, when Boards open, then only the reply of the first open names it and the told callback runs once", async (t) => {
  let toldCount = 0;
  const { host } = setup(t, { keptFolder: "board.migrated", onKeptFolderTold: () => { toldCount += 1; } });
  for (const id of ["a", "b"]) host.create({ id, title: id });
  assert.equal(await codeOf(() => host.open("gone", {})), "UnknownBoard");
  assert.equal(toldCount, 0, "a refused open tells nothing");
  assert.equal((await host.open("a", {})).keptFolder, "board.migrated");
  assert.deepEqual([await host.open("a", {}), await host.open("b", {})].map((reply) => "keptFolder" in reply), [false, false]);
  assert.equal(toldCount, 1);
});

// Spec: FR-1073, IMPS-631
test("given a notice about the data folder, when two Boards open, then only the reply of the first open holds it", async (t) => {
  const { host } = setup(t, { startNotices: ["a piece of news"] });
  for (const id of ["a", "b"]) host.create({ id, title: id });
  assert.deepEqual((await host.open("a", {})).notices, ["a piece of news"]);
  assert.equal("notices" in await host.open("b", {}), false);
});

// Summary: noticeSetup makes three start notices and the Boards a, b, c, with a broken board.json in a and c.
// @purity non-pure
function noticeSetup(t) {
  const kept = { left: [] };
  const context = setup(t, {
    startNotices: ["s1", "s2", "s3"], onNoticesLeft: (texts) => { kept.left = texts; }, onKeptFolderTold: (texts) => { kept.left = texts; },
  });
  for (const id of ["a", "b", "c"]) context.host.create({ id, title: id });
  for (const id of ["a", "c"]) fs.writeFileSync(context.catalog.pathsOf(id).board, "{");
  return Object.assign(context, { kept });
}

// Spec: FR-1071, FR-1073, IMPS-631
test("given notices of the opened Board and of the start, when the Board opens, then its own notice comes first, three in one reply, and the rest is kept at once", async (t) => {
  const { host, kept } = noticeSetup(t);
  const first = (await host.open("a", {})).notices;
  assert.equal(first.length, 3);
  assert.match(first[0], /^board\.json could not be read/);
  assert.deepEqual(first.slice(1), ["s1", "s2"]);
  assert.deepEqual(kept.left, ["s3"], "what did not fit is kept at once, so a crash loses nothing");
});

// Spec: FR-1073, FR-1100
test("given a notice that did not fit the first reply, when the next Board opens, then its reply holds the notice and nothing stays kept", async (t) => {
  const { host, kept } = noticeSetup(t);
  host.open("a", {});
  assert.deepEqual((await host.open("b", {})).notices, ["s3"]);
  assert.deepEqual(kept.left, []);
});

// Spec: FR-1100
test("given a new notice from the files of an Unloaded Board, when the Server stops, then the notice is kept with the name of its Board", (t) => {
  const { host, kept } = noticeSetup(t);
  host.open("a", {});
  host.open("b", {});
  host.readUnloadedBoard("c").status();
  assert.equal(kept.left.length, 1, "a new notice is kept before any stop");
  host.stopAll("request");
  assert.equal(kept.left.length, 1);
  assert.match(kept.left[0], /^board c: board\.json could not be read/);
});

// Section: limits

// Summary: imageOf makes an image file of 1000 characters.
// @purity pure
function imageOf(id) {
  return { id, mimeType: "image/png", dataURL: `data:image/png;base64,${"A".repeat(978)}`, created: 1 };
}

// Summary: imageLimitSetup loads the Boards a and b under a limit of 2500 image characters, with one image in each.
// @purity non-pure
function imageLimitSetup(t) {
  const context = setup(t, { maxImageChars: 2500 });
  context.loadBoards("a", "b");
  const take = (id, fileId) => context.host.sessionFor(id).receiveFiles("page-0001", [imageOf(fileId)]);
  assert.equal(imageOf("image-01").dataURL.length, 1000);
  assert.deepEqual([take("a", "image-01").addedFileCount, take("b", "image-02").addedFileCount], [1, 1]);
  return Object.assign(context, { take });
}

// Spec: FR-686, FR-083, FR-1044
test("given images of two Loaded Boards near the limit, when a third image comes to one of them, then the limit of all Boards together refuses it", (t) => {
  const { take, eventsOf } = imageLimitSetup(t);
  const refused = take("b", "image-03");
  assert.deepEqual([refused.addedFileCount, refused.refusedFiles.map((bad) => bad.fileId)], [0, ["image-03"]]);
  assert.deepEqual(eventsOf("FileRefused").map((event) => [event.board, event.fileId]), [["b", "image-03"]]);
});

// Spec: FR-686, FR-1044
test("given the image limit reached, when another Board closes, then its room comes back and the image fits", (t) => {
  const { host, take } = imageLimitSetup(t);
  host.close("a");
  assert.equal(take("b", "image-03").addedFileCount, 1);
});

// Spec: SCN-476, UC-20.RJ1, FR-1044, FR-453
test("SCN-476: The images of all Loaded Boards", (t) => {
  assert.equal(MAX_IMAGE_CHARS, 400 * 1024 * 1024);
  const head = "data:image/png;base64,";
  const image = (id, chars) => ({ id, mimeType: "image/png", dataURL: head + "A".repeat(chars - head.length), created: 1 });
  // Why: The same shares as in the scenario, with 10,000 characters in the place of each MB.
  const unit = 10000;
  const { host, loadBoards, eventsOf } = setup(t, { maxImageChars: 400 * unit });
  loadBoards("a", "b", "c");
  for (const [id, share] of [["a", 150], ["b", 150], ["c", 95]]) {
    assert.equal(host.sessionFor(id).receiveFiles("page-0001", [image(`image-of-${id}`, share * unit)]).addedFileCount, 1);
  }
  const got = [];
  for (const id of ["a", "b", "c"]) host.sessionFor(id).addPage(`page-of-${id}`, (type) => got.push(type), true, () => {});
  const refused = host.sessionFor("a").receiveFiles("page-0001", [image("image-more", 6 * unit)]);
  assert.deepEqual([refused.addedFileCount, refused.refusedFiles.map((bad) => bad.fileId)], [0, ["image-more"]]);
  assert.deepEqual(eventsOf("FileRefused").map((event) => [event.board, event.fileId]), [["a", "image-more"]]);
  assert.equal(got.includes("filesAdded"), false);
  assert.equal(host.sessionFor("a").receiveFiles("page-0001", [image("image-fits", 5 * unit)]).addedFileCount, 1, "the room is exactly the limit");
});

// Spec: FR-649, IMPS-255
test("given an ID that breaks the rule of Board IDs, when the Agent creates a Board, then the create is refused with InvalidBoardId", async (t) => {
  const { host } = setup(t);
  for (const id of ["Plan", "con", "a b", "", "../x"]) assert.equal(await codeOf(() => host.create({ id, title: "T" })), "InvalidBoardId", id);
});

// Summary: fullSetup makes the most stored Boards b-0 to b-49.
// @purity non-pure
function fullSetup(t) {
  const context = setup(t);
  for (let index = 0; index < MAX_STORED_BOARDS; index += 1) context.host.create({ id: `b-${index}`, title: "B" });
  return context;
}

// Spec: FR-685, FR-690, IMPS-290
test("given 50 stored Boards, when the Agent creates one more, then the create is refused with TooManyBoards and the count", (t) => {
  const { host } = fullSetup(t);
  assert.throws(() => host.create({ id: "more", title: "M" }), (error) => error.code === "TooManyBoards" && error.details.storedCount === 50);
});

// Spec: FR-685, IMPS-290
test("given 50 stored Boards and one of them archived, when the Agent creates one more, then the create works, as archived Boards do not count", (t) => {
  const { host } = fullSetup(t);
  host.archive("b-0");
  assert.deepEqual(host.create({ id: "more", title: "M" }), { id: "more", title: "M" });
});

// Section: open, list, and rename

// Spec: FR-213, IMPS-63, FR-707
test("given an Unloaded Board, when the Agent opens it, then the reply tells the title, the Pages, the Watchers, the line height, and the links", async (t) => {
  const { host } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  const token = host.tokenOf("plan");
  assert.deepEqual(await host.open("plan", { sessionKey: "s1" }), {
    id: "plan", title: "Plan", openPageCount: 0, watchers: { count: 0, names: [] }, watcherName: null, isLoadedBeforeOpen: false,
    lineHeight: 1.6, url: `http://127.0.0.1:47830/b/plan/#t=${token}`, lanUrls: [],
  });
});

// Spec: FR-707, FR-424, FR-425
test("given a Loaded Board with a Watcher of the session, when the session opens it with a line height, then the reply names the Watcher and the height is kept", async (t) => {
  const { host, catalog } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  host.open("plan", { sessionKey: "s1" });
  host.sessionFor("plan").openWatch("wb-a", "s1", () => {}, () => {});
  const second = await host.open("plan", { sessionKey: "s1", lineHeight: 2 });
  assert.deepEqual([second.watcherName, second.isLoadedBeforeOpen, second.lineHeight, catalog.get("plan").lineHeight], ["wb-a", true, 2, 2]);
});

// Spec: FR-424, FR-213
test("given a line height out of range or an unknown Board, when the Agent opens, then the open is refused with InvalidLineHeight or UnknownBoard", async (t) => {
  const { host } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  assert.equal(await codeOf(() => host.open("plan", { lineHeight: 4 })), "InvalidLineHeight");
  assert.equal(await codeOf(() => host.open("gone", {})), "UnknownBoard");
});

// Spec: FR-215, FR-726
test("given stored Boards, when the Agent lists them, then each row has the public fields only and no Token stands in the list or the status", (t) => {
  const { host } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  host.open("plan", {});
  const rows = host.list({});
  assert.deepEqual(Object.keys(rows[0]), ["id", "title", "isLoaded", "isArchived", "openPageCount", "watchers", "lastUsedMs"]);
  assert.equal(JSON.stringify([rows, host.status()]).includes(host.tokenOf("plan")), false);
});

// Spec: FR-215, FR-726
test("given an archived Board, when the Agent lists with and without includesArchived, then only the list with it shows the archived Board", (t) => {
  const { host } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  host.create({ id: "old", title: "Old" });
  host.archive("old");
  assert.deepEqual([host.list({}).length, host.list({ includesArchived: true }).map((row) => [row.id, row.isArchived])],
    [1, [["old", true], ["plan", false]]]);
});

// Spec: IMPS-332, IMPS-340
test("given an archived Board and an unknown ID, when the Host reads their Token and Send count, then the archived Board has both and the unknown ID has no Token", (t) => {
  const { host } = setup(t);
  host.create({ id: "old", title: "Old" });
  host.archive("old");
  assert.equal(typeof host.tokenOf("old"), "string");
  assert.deepEqual(host.sendStateOf("old"), { sendCount: 0 });
  assert.equal(host.tokenOf("gone"), null);
});

// Summary: renameSetup loads the Board "plan" with a Page and a Watcher, and renames it to "next" with the title "Next".
// @purity non-pure
async function renameSetup(t) {
  const context = setup(t);
  context.loadBoards("plan");
  const token = context.host.tokenOf("plan");
  const session = context.host.sessionFor("plan");
  const pageMessages = [];
  const watchLines = [];
  session.addPage("page-0001", (type, data) => pageMessages.push([type, data]), true, () => {});
  session.openWatch("wb-a", null, (line) => watchLines.push(JSON.parse(line)), () => {});
  const reply = await context.host.rename("plan", { id: "next", title: "Next" });
  return Object.assign(context, { token, session, pageMessages, watchLines, reply });
}

// Spec: FR-668, IMPS-275, FR-670
test("given a Loaded Board with a Page and a Watcher, when the Agent renames it, then the session moves and the Page and the Watcher hear the new ID", async (t) => {
  const { host, session, pageMessages, watchLines, reply } = await renameSetup(t);
  assert.deepEqual(reply, { id: "next", title: "Next" });
  assert.deepEqual([session.id, host.sessionFor("next") === session, host.sessionFor("plan") === session], ["next", true, true]);
  assert.deepEqual(pageMessages.slice(-2), [["boardIdChanged", { newBoardId: "next" }], ["titleChanged", { title: "Next" }]]);
  assert.deepEqual([watchLines.at(-1).event, watchLines.at(-1).board, watchLines.at(-1).oldBoardId], ["BoardIdChanged", "next", "plan"]);
});

// Spec: FR-207, IMPS-279, IMPS-276
test("given a renamed Board, when the old ID is looked up, then it finds the Board with the same Token", async (t) => {
  const { host, token } = await renameSetup(t);
  assert.deepEqual([host.tokenOf("plan"), host.resolve("plan").oldBoardId, host.resolve("next").oldBoardId], [token, "plan", undefined]);
});

// Spec: FR-206, IMPS-276
test("given a renamed Loaded Board, when it saves, then the files go to the new folder", async (t) => {
  const { catalog, session } = await renameSetup(t);
  session.receiveElements("page-0001", [element("a")], null);
  assert.equal(session.saveAll(), true);
  assert.equal(fs.existsSync(path.join(catalog.pathsOf("next").folder, "board.json")), true);
});

// Spec: FR-202, FR-670
test("given a renamed Board, when the Agent changes only its title or gives a bad ID, then the ID stays and no second BoardIdChanged comes", async (t) => {
  const { host, eventsOf } = await renameSetup(t);
  assert.deepEqual(await host.rename("next", { title: "Only the title" }), { id: "next", title: "Only the title" });
  assert.equal(await codeOf(() => host.rename("next", { id: "Bad ID" })), "InvalidBoardId");
  host.close("next", "request");
  assert.equal(eventsOf("BoardIdChanged").length, 1);
});

// Spec: FR-202, IMPS-643
test("given two Loaded Boards with Pages, when titles and IDs change, then only the Pages of the renamed Board hear each change once", (t) => {
  const { host, loadBoards } = setup(t);
  loadBoards("plan", "other");
  const got = { plan: [], other: [] };
  for (const id of ["plan", "other"]) host.sessionFor(id).addPage(`page-of-${id}`, (type, data) => got[id].push([type, data]), true, () => {});
  const before = { plan: got.plan.length, other: got.other.length };
  host.rename("plan", { title: "Autumn" });
  host.rename("plan", { title: "Autumn" });
  host.rename("plan", { id: "next", title: "Autumn" });
  host.rename("next", { id: "last", title: "Winter" });
  assert.deepEqual(got.plan.slice(before.plan), [
    ["titleChanged", { title: "Autumn" }], ["boardIdChanged", { newBoardId: "next" }],
    ["boardIdChanged", { newBoardId: "last" }], ["titleChanged", { title: "Winter" }],
  ]);
  assert.equal(got.other.length, before.other);
});

// Spec: FR-673
test("given an Unloaded Board, when the Agent renames it, then it stays unloaded with its Token and no Event is sent", (t) => {
  const { host, catalog, log } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  const { token } = catalog.get("plan");
  const countBefore = log.length;
  host.rename("plan", { id: "next" });
  assert.deepEqual([host.resolve("plan").id, host.resolve("next").isLoaded, catalog.get("next").token], ["next", false, token]);
  assert.equal(log.length, countBefore);
});

// Section: unloads for room and for idle time

// Spec: FR-211, FR-686
test("given eight Loaded Boards, one with a Page, when a ninth loads, then the oldest Board with no Page goes, and never the new one", (t) => {
  const { host, loadBoards, eventsOf } = setup(t);
  const ids = Array.from({ length: MAX_LOADED_BOARDS }, (_, index) => `b-${index}`);
  loadBoards(...ids);
  host.sessionFor("b-0").addPage("page-0001", () => {}, true, () => {});
  loadBoards("ninth");
  assert.deepEqual(eventsOf("BoardUnloaded").map((event) => [event.board, event.reason]), [["b-1", "lru"]]);
  assert.deepEqual([host.status().loadedCount, host.resolve("ninth").isLoaded, host.resolve("b-0").isLoaded], [8, true, true]);
});

// Spec: FR-686
test("given Boards with and without Pages, when the unload order is made, then Boards with no Page come first, each part by the oldest touch", () => {
  const board = (name, openPageCount, touchedMs) => ({ name, openPageCount: () => openPageCount, lastTouchMs: () => touchedMs });
  const order = unloadOrderOf([board("page-old", 1, 1), board("late", 0, 9), board("early", 0, 5), board("page-new", 2, 7)]);
  assert.deepEqual(order.map((each) => each.name), ["early", "late", "page-old", "page-new"]);
});

// Spec: FR-686
test("should give all Loaded Boards together the image room of two full Boards", () => {
  assert.equal(MAX_IMAGE_CHARS, 2 * MAX_TOTAL_CHARS);
});

// Spec: FR-687, IMPS-289
test("given eight Loaded Boards and the oldest cannot be saved, when a ninth loads, then the next Board goes in its place", (t) => {
  const { loadBoards, breakSave, eventsOf } = setup(t);
  loadBoards(...Array.from({ length: MAX_LOADED_BOARDS }, (_, index) => `b-${index}`));
  breakSave("b-0");
  loadBoards("ninth");
  assert.deepEqual(eventsOf("BoardUnloaded").map((event) => event.board), ["b-1"]);
});

// Spec: FR-689
test("given eight Loaded Boards none of which can be saved, when another loads, then the load is refused with SaveFailed and nothing changes", async (t) => {
  const { host, loadBoards, breakSave, eventsOf } = setup(t);
  loadBoards(...Array.from({ length: MAX_LOADED_BOARDS }, (_, index) => `b-${index}`));
  for (let index = 0; index < MAX_LOADED_BOARDS; index += 1) breakSave(`b-${index}`);
  host.create({ id: "tenth", title: "T" });
  assert.equal(await codeOf(() => host.open("tenth", {})), "SaveFailed");
  assert.deepEqual([host.status().loadedCount, host.resolve("tenth").isLoaded, eventsOf("BoardUnloaded").length], [8, false, 0]);
});

// Spec: SCN-688, FR-159, FR-689, IMPS-773, IMPS-774
test("SCN-688: A refused load leaves no idle timers", async (t) => {
  const { host, clock, loadBoards, breakSave, eventsOf } = setup(t);
  const loadedIds = Array.from({ length: MAX_LOADED_BOARDS }, (_, index) => `b-${index}`);
  loadBoards(...loadedIds);
  const repairs = loadedIds.map(breakSave);
  host.create({ id: "tenth", title: "T" });

  const timerHandlesBefore = [...clock.timers.keys()];
  assert.equal(await codeOf(() => host.open("tenth", {})), "SaveFailed");
  assert.deepEqual([...clock.timers.keys()], timerHandlesBefore);
  assert.equal(host.resolve("tenth").isLoaded, false);

  const retryDelayMs = 1000;
  clock.advance(retryDelayMs);
  repairs[0]();
  await host.open("tenth", {});
  const currentSession = host.sessionFor("tenth");
  clock.advance(IDLE_MS - retryDelayMs);
  assert.equal(host.sessionFor("tenth"), currentSession);
  assert.equal(eventsOf("BoardUnloadScheduled").filter(({ board }) => board === "tenth").length, 1);
  assert.equal(eventsOf("BoardUnloaded").some(({ board }) => board === "tenth"), false);

  clock.advance(retryDelayMs);
  assert.equal(host.resolve("tenth").isLoaded, false);
  assert.deepEqual(eventsOf("BoardUnloaded").filter(({ board }) => board === "tenth").map(({ reason }) => reason), ["idle"]);
});

// Spec: IMPS-774
test("given a replacement session at the same Board ID, when the obsolete session requests an idle unload, then the replacement stays loaded", async (t) => {
  const { host, clock, loadBoards, eventsOf } = setup(t);
  loadBoards("other", "plan");
  const obsoleteSession = host.sessionFor("plan");
  await host.close("plan");
  const unloadEventsBeforeExpiry = eventsOf("BoardUnloaded");

  // Why: Closing the Board cancels its timers, so restart them to deliver an idle request from the obsolete session.
  obsoleteSession.start();
  const replacementDelayMs = 1000;
  clock.advance(replacementDelayMs);
  await host.open("other");
  await host.open("plan");
  const replacementSession = host.sessionFor("plan");
  assert.notEqual(replacementSession, obsoleteSession);

  clock.advance(IDLE_MS - replacementDelayMs);
  assert.deepEqual(eventsOf("BoardUnloaded"), unloadEventsBeforeExpiry);
  assert.equal(host.sessionFor("plan"), replacementSession);
});

// Spec: FR-161, FR-162, FR-570, FR-571, IMPS-304, IMPS-324
test("given an idle Board with a Page, a Watcher, and a waiting Answer, when the idle time ends, then it fails the Answer, saves, tells the Page, unloads, and ends the watch, in this order", async (t) => {
  const { host, clock, loadBoards, log, emptied, catalog } = setup(t);
  loadBoards("plan");
  const session = host.sessionFor("plan");
  const steps = [];
  session.addPage("page-0001", (type, data) => type === "streamCloseAnnounced" && steps.push(`streamCloseAnnounced ${data.reason}, saved ${fs.existsSync(catalog.pathsOf("plan").board)}`),
    true, () => steps.push("page ends"));
  session.openWatch("wb-a", null, (line) => steps.push(JSON.parse(line).event), () => steps.push("watch ends"));
  session.receiveElements("page-0001", [element("a")], null);
  clock.advance(IDLE_MS - 1010);
  const waiting = session.writeAnswer({ text: "hi" });
  steps.length = 0;
  clock.advance(10);
  await assert.rejects(waiting.done, { code: "BoardNotLoaded", status: 409 });
  assert.deepEqual(steps, ["AnswerFailed", "streamCloseAnnounced idle, saved true", "page ends", "BoardUnloaded", "watch ends"]);
  assert.deepEqual([emptied, clock.timers.size], [["lastBoard"], 0], "no timer stays");
});

// Spec: FR-161, FR-574, IMPS-324
test("given an idle Board with one Item, when the idle time ends, then BoardUnloaded names the reason, the minutes, and the export file with the Item", (t) => {
  const { host, clock, loadBoards, log, catalog } = setup(t);
  loadBoards("plan");
  const session = host.sessionFor("plan");
  session.addPage("page-0001", () => {}, true, () => {});
  session.receiveElements("page-0001", [element("a")], null);
  clock.advance(IDLE_MS);
  const [unloaded] = log.filter((event) => event.event === "BoardUnloaded");
  assert.deepEqual([unloaded.board, unloaded.reason, unloaded.idleMinutes, path.dirname(unloaded.exportPath)],
    ["plan", "idle", 10, catalog.pathsOf("plan").unloadCopies]);
  assert.equal(JSON.parse(fs.readFileSync(unloaded.exportPath, "utf8")).elements.length, 1);
});

// Spec: IMPS-200, FR-159
test("given a Loaded Board, when a Watcher stream closes and comes back, then neither is a touch and the Board unloads at its idle time", (t) => {
  const { host, clock, loadBoards } = setup(t);
  loadBoards("plan");
  host.open("plan", {});
  const session = host.sessionFor("plan");
  session.openWatch("wb-a", "s1", () => {}, () => {}).close();
  clock.advance(IDLE_MS / 2);
  session.openWatch("wb-a", "s1", () => {}, () => {});
  assert.equal(host.resolve("plan").isLoaded, true);
  clock.advance(IDLE_MS / 2);
  assert.equal(host.resolve("plan").isLoaded, false);
});

// Spec: FR-570, FR-571
// Why: BoardLifecycleStateMachine Unloading + SaveFailed goes back to Loaded and starts the WarnTimer and the IdleTimer again.
test("given an idle Board that cannot be saved, when the idle time ends, then it stays loaded, and after a repair the next idle time unloads it", (t) => {
  const { host, clock, loadBoards, breakSave, eventsOf, emptied } = setup(t);
  loadBoards("plan");
  const repair = breakSave("plan");
  clock.advance(IDLE_MS);
  assert.deepEqual([host.resolve("plan").isLoaded, emptied], [true, []]);
  assert.ok(eventsOf("SaveFailed").length > 0);
  repair();
  clock.advance(IDLE_MS);
  assert.deepEqual([host.resolve("plan").isLoaded, emptied], [false, ["lastBoard"]]);
});

// Spec: FR-006, IMPS-5, IMPS-6, IMPS-7, IMPS-8, IMPS-9
test("given two Loaded Boards with Watchers and a waiting Answer, when stopAll runs, then it rejects, tells the Pages, saves, sends ServerStopped, and ends the watch streams, in this order", async (t) => {
  const { host, loadBoards, catalog, log, clock } = setup(t);
  loadBoards("a", "b");
  const steps = [];
  const session = host.sessionFor("a");
  session.addPage("page-0001", (type, data) => type === "streamCloseAnnounced" && steps.push(`streamCloseAnnounced ${data.reason}`), true, () => {});
  session.receiveElements("page-0001", [element("e")], null);
  for (const id of ["a", "b"]) host.sessionFor(id).openWatch("wb", null, (line) => steps.push(JSON.parse(line).event), () => steps.push(`end ${id}`));
  const { done } = session.writeAnswer({ text: "hi" });
  steps.length = 0;
  host.stopAll("request");
  await assert.rejects(done, { code: "ServerStopping", status: 503 });
  assert.deepEqual(steps, ["AnswerFailed", "streamCloseAnnounced stopped", "ServerStopped", "end a", "ServerStopped", "end b"]);
  assert.equal(fs.existsSync(catalog.pathsOf("a").board), true);
  assert.deepEqual([log.at(-1).event, log.at(-1).reason, "board" in log.at(-1), clock.timers.size], ["ServerStopped", "request", false, 0]);
});

// Spec: IMPS-435
test("given a stopped Server, when the Agent creates a Board, then the create is refused with ServerStopping", async (t) => {
  const { host } = setup(t);
  host.stopAll("request");
  assert.equal(await codeOf(() => host.create({ id: "c", title: "C" })), "ServerStopping");
});

// Section: Unloaded Boards

// Summary: unloadedSetup makes the Board "plan" with one Send, one more Item, a deleted Item, and then unloads it.
// @purity non-pure
function unloadedSetup(t) {
  const context = setup(t);
  context.loadBoards("other", "plan");
  const session = context.host.sessionFor("plan");
  session.addPage("page-0001", () => {}, true, () => {});
  session.receiveElements("page-0001", [element("a")], null);
  session.send("page-0001");
  session.receiveElements("page-0001", [element("b")], null);
  session.deleteItems({ ids: ["a"] });
  const loadedStatus = session.status();
  context.host.close("plan", "request");
  return Object.assign(context, { loadedStatus, view: context.host.readUnloadedBoard("plan") });
}

// Spec: FR-245, FR-774
test("given an Unloaded Board, when the Agent reads its status, then it is the status of the Loaded Board with isLoaded false and no Page", (t) => {
  const { view, loadedStatus, host } = unloadedSetup(t);
  assert.equal(loadedStatus.isLoaded, true);
  assert.deepEqual(view.status(), { ...loadedStatus, isLoaded: false, openPageCount: 0 });
  assert.equal(host.resolve("plan").isLoaded, false, "nothing loads");
});

// Spec: FR-774, FR-1102, IMPS-656, IMPS-659
test("given an Unloaded Board with one Send, when the Agent reads and marks the Sends, then the count and the shown mark come from its files", (t) => {
  const { view, host } = unloadedSetup(t);
  assert.deepEqual([view.sends({ since: 0 }).sends.length, host.sendStateOf("plan")], [1, { sendCount: 1, unreadStartPoint: { seenCount: 0, shownSeqs: [] } }]);
  view.markSendsShown({ seqs: [1] });
  assert.deepEqual(host.sendStateOf("plan"), { sendCount: 1 }, "a read of an Unloaded Board counts too");
});

// Spec: FR-775, FR-776
test("given an Unloaded Board, when the Agent asks for its Excalidraw file or an unknown Send, then the file has the Items left and the Send is UnknownSend", (t) => {
  const { view } = unloadedSetup(t);
  assert.deepEqual(view.excalidrawFile().elements.map((each) => each.id), ["b"]);
  assert.throws(() => view.sends({ sentAtMs: 1 }), { code: "UnknownSend" });
});

// Spec: FR-777, IMPS-348
test("given an Unloaded Board and an unknown ID, when a tool needs the session, then it is refused with BoardNotLoaded and UnknownBoard", async (t) => {
  const { host } = unloadedSetup(t);
  assert.equal(await codeOf(() => host.sessionFor("plan")), "BoardNotLoaded");
  assert.equal(await codeOf(() => host.sessionFor("gone")), "UnknownBoard");
});

// Spec: FR-854, FR-855, IMPS-417, IMPS-418
test("given a broken board.json, when the Board opens, then the file is kept aside with a warning of the Board and the Board loads empty", (t) => {
  const { host, catalog, eventsOf } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  fs.writeFileSync(catalog.pathsOf("plan").board, "{broken");
  host.open("plan", {});
  assert.deepEqual([host.sessionFor("plan").items().items.length, eventsOf("BoardFileSetAside").length], [0, 1]);
  assert.equal(eventsOf("BoardFileSetAside")[0].board, "plan");
});

// Spec: IMPS-440, IMPS-441
test("given an Unloaded Board, when the Agent asks for its link, then the link has url and lanUrls and nothing loads", (t) => {
  const { host, catalog } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  const { token } = catalog.get("plan");
  const link = host.linkOf("plan");
  assert.ok(link.url.endsWith(`/b/plan/#t=${token}`), "the link of the Board");
  assert.deepEqual(link.lanUrls, []);
  assert.deepEqual([host.resolve("plan").isLoaded, host.status().loadedCount], [false, 0]);
});

// Spec: IMPS-533
test("should report in the status the version of the package.json of debug-board-server", (t) => {
  const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "skills", "debug-board-server", "package.json"), "utf8"));
  assert.equal(setup(t).host.status().version, version);
});

// Spec: FR-710
test("given a Loaded Board, when the Agent archives it, then it unloads with the reason archived and the other Board stays", (t) => {
  const { host, eventsOf, loadBoards } = setup(t);
  loadBoards("plan", "other");
  host.archive("plan");
  assert.deepEqual(eventsOf("BoardUnloaded").map((event) => [event.board, event.reason]), [["plan", "archived"]]);
  assert.equal(host.status().loadedCount, 1);
});

// Spec: FR-710, IMPS-295
test("given an archived Board, when the Agent opens it, then the open is refused with BoardIsArchived and status 409", async (t) => {
  const { host, loadBoards } = setup(t);
  loadBoards("plan", "other");
  host.archive("plan");
  await assert.rejects(host.open("plan", {}), { code: "BoardIsArchived", status: 409 });
});

// Section: LAN mode beside the local address (4.4.14, R-315)

const DAY_MS = 86400000;
// Why: The server certificate of the fake listen result ends 300 days after the start of the fake clock (FR-1238), after every test.
const LAN_LISTENED = Object.freeze({
  caPort: 47832, addresses: ["10.0.0.2"], interfaces: [{ address: "10.0.0.2", name: "Wi-Fi" }], routeAddress: "10.0.0.2", isDeprecated: false,
  certEndMs: START_MS + 300 * DAY_MS,
});

// Summary: lanPortsWith shall return fake ports of LAN mode that resolve to `listened`, or reject with `error`, and count the opens and closes.
// @purity non-pure
// Why: `listened` may change between two starts, so a test can give the next start another certificate.
function lanPortsWith({ listened = LAN_LISTENED, error = null } = {}) {
  const calls = { opens: 0, closes: 0 };
  return {
    calls,
    listened,
    // @purity non-pure
    open() {
      calls.opens += 1;
      return error ? Promise.reject(error) : Promise.resolve(this.listened);
    },
    // @purity non-pure
    close() {
      calls.closes += 1;
    },
  };
}

// Spec: SCN-238, FR-1222, FR-1223, FR-1224, FR-1225, IMPS-731, IMPS-732, FR-044, FR-046
test("SCN-238 (Host): given a Loaded Board with a Page and LAN mode off, when LAN mode starts, then the Page gets lanModeChanged and the Board stays loaded", async (t) => {
  const lanPorts = lanPortsWith();
  const { host, eventsOf, loadBoards } = setup(t, { lanPorts });
  loadBoards("hiring");
  const pageMessages = [];
  host.sessionFor("hiring").addPage("page-0001", (type, data) => pageMessages.push([type, data]), true, () => {});
  assert.deepEqual([host.status().isLanMode, "lanPort" in host.status(), host.linkOf("hiring").lanUrls], [false, false, []]);
  const reply = await host.startLanMode();
  assert.deepEqual(reply, { isLanMode: true, lanPort: 47833, caPort: 47832, lanAddressCount: 1 });
  assert.deepEqual(eventsOf("LanModeStarted").map(({ lanPort, caPort, lanAddressCount }) => ({ lanPort, caPort, lanAddressCount })), [
    { lanPort: 47833, caPort: 47832, lanAddressCount: 1 },
  ]);
  const changed = pageMessages.filter(([type]) => type === "lanModeChanged").map(([, data]) => data.lanLinks.map((link) => [link.url.split("#")[0], link.caUrl]));
  assert.deepEqual(changed, [[["https://10.0.0.2:47833/b/hiring/", "http://10.0.0.2:47832/ca.crt"]]]);
  assert.equal(pageMessages.some(([type]) => type === "streamCloseAnnounced"), false, "the stream of the Page stays open");
  assert.deepEqual([host.status().isLanMode, host.status().lanPort, host.status().loadedCount, eventsOf("ServerStopped").length], [true, 47833, 1, 0]);
  const links = host.linkOf("hiring");
  assert.deepEqual([links.url.split("#")[0], links.lanUrls.map((url) => url.split("#")[0])], ["http://127.0.0.1:47830/b/hiring/", ["https://10.0.0.2:47833/b/hiring/"]]);
  assert.equal(host.sessionFor("hiring").status().isLanMode, true);
});

// Spec: SCN-651, FR-1238, FR-1239, FR-1240, FR-1223, IMPS-731, IMPS-742
// Why: The certificate ends 30 s after the start of LAN mode, inside the idle time of the Board, so no idle unload ends the Board Server
// first; the parts of a long time are the test of createTimer (idle-ca.test.js).
test("SCN-651 (Host): given LAN mode on and a server certificate that ends in 30 s, when 30 s pass, then the ports close, ServerCertEnded goes out, and the Page and the Board stay", async (t) => {
  const lanPorts = lanPortsWith();
  const { host, clock, eventsOf, loadBoards } = setup(t, { lanPorts });
  loadBoards("hiring");
  lanPorts.listened = { ...LAN_LISTENED, certEndMs: clock.now() + 30000 };
  const pageMessages = [];
  host.sessionFor("hiring").addPage("page-0001", (type, data) => pageMessages.push([type, data]), true, () => {});
  await host.startLanMode();
  clock.advance(29999);
  assert.deepEqual([host.status().isLanMode, lanPorts.calls.closes, eventsOf("ServerCertEnded").length], [true, 0, 0], "LAN mode runs until the end");
  clock.advance(1);
  assert.deepEqual([host.status().isLanMode, lanPorts.calls.closes, eventsOf("ServerCertEnded").length], [false, 1, 1]);
  assert.equal(eventsOf("ServerCertEnded")[0].level, "warn");
  const changed = pageMessages.filter(([type]) => type === "lanModeChanged").map(([, data]) => data);
  assert.deepEqual(changed.map(({ isLanMode, lanLinks }) => [isLanMode, lanLinks.length]), [[true, 1], [false, 0]]);
  assert.equal(pageMessages.some(([type]) => type === "streamCloseAnnounced"), false, "the stream of the Page on the local address stays open");
  assert.deepEqual([host.status().loadedCount, host.linkOf("hiring").lanUrls, host.sessionFor("hiring").status().isLanMode], [1, [], false]);
  lanPorts.listened = LAN_LISTENED;
  await host.startLanMode();
  assert.deepEqual([lanPorts.calls.opens, host.status().isLanMode], [2, true], "a later request starts LAN mode again");
});

// Spec: SCN-651, FR-1229, FR-1238
test("SCN-651 (Host): given LAN mode on, when the Board Server stops before the end of the certificate, then no ServerCertEnded goes out", async (t) => {
  const lanPorts = lanPortsWith();
  const { host, clock, eventsOf } = setup(t, { lanPorts });
  lanPorts.listened = { ...LAN_LISTENED, certEndMs: clock.now() + 30000 };
  await host.startLanMode();
  host.stopAll("request");
  clock.advance(60000);
  assert.equal(eventsOf("ServerCertEnded").length, 0);
});

// Spec: SCN-652, FR-1227, FR-1228, IMPS-737
test("SCN-652 (Host): given an open of the ports that throws a fault of the code, when LAN mode is asked for, then LanModeFailed has the reason Internal and LAN mode stays off", async (t) => {
  const { host, eventsOf, faults } = setup(t, { lanPorts: lanPortsWith({ error: new TypeError("networkInterfaces broke") }) });
  await assert.rejects(host.startLanMode(), (error) => error instanceof TypeError);
  assert.deepEqual(eventsOf("LanModeFailed").map(({ reason, problemText, level }) => [reason, problemText, level]), [
    ["Internal", "internal error; see debug.log", "warn"],
  ]);
  assert.equal(faults.some((fields) => fields.component === "LanModeStateMachine" && fields.event === "ErrorCaught"), true);
  assert.equal(host.status().isLanMode, false);
});

// Spec: SCN-646, FR-1226
test("SCN-646 (Host): given LAN mode on, when LAN mode is asked for again, then the reply is the same and nothing opens again", async (t) => {
  const lanPorts = lanPortsWith();
  const { host, eventsOf } = setup(t, { lanPorts });
  const first = await host.startLanMode();
  assert.deepEqual(await host.startLanMode(), first);
  assert.deepEqual([lanPorts.calls.opens, eventsOf("LanModeStarted").length], [1, 1]);
});

// Spec: SCN-637, FR-1219, IMPS-726, FR-1073
test("SCN-637 (Host): given the deprecated years, when LAN mode starts and two Boards open, then only the first open reply has the notice, and no file keeps it", async (t) => {
  const left = [];
  const { host, eventsOf } = setup(t, { lanPorts: lanPortsWith({ listened: { ...LAN_LISTENED, isDeprecated: true } }), onNoticesLeft: (texts) => left.push(...texts) });
  await host.startLanMode();
  host.create({ id: "first", title: "First" });
  host.create({ id: "second", title: "Second" });
  const firstReply = await host.open("first", {});
  const secondReply = await host.open("second", {});
  assert.deepEqual(firstReply.notices, [
    "From 2031 on, this certificate is deprecated: the CA of LAN mode (NIST IR 8547). LAN mode works until 2035-12-31; the board on this computer keeps working after that.",
  ]);
  assert.equal(secondReply.notices, undefined);
  host.stopAll("request");
  assert.equal(left.some((text) => text.includes("deprecated")), false, "untoldNotices never gets the text");
  assert.equal(eventsOf("BoardFileSetAside").length, 0);
});

// Spec: SCN-637, FR-1219, IMPS-726, FR-1073
test("SCN-637 (Host): given the deprecated years and three other notices, when LAN mode starts and two Boards open, then the notice waits for the second reply and no file keeps it", async (t) => {
  const kept = [];
  const { host, eventsOf } = setup(t, {
    lanPorts: lanPortsWith({ listened: { ...LAN_LISTENED, isDeprecated: true } }), startNotices: ["s1", "s2", "s3"],
    onNoticesLeft: (texts) => kept.push(...texts), onKeptFolderTold: (texts) => kept.push(...texts),
  });
  await host.startLanMode();
  host.create({ id: "first", title: "First" });
  host.create({ id: "second", title: "Second" });
  assert.deepEqual((await host.open("first", {})).notices, ["s1", "s2", "s3"]);
  assert.equal(kept.some((text) => text.includes("deprecated")), false, "the notice that did not fit stays out of untoldNotices");
  const secondNotices = (await host.open("second", {})).notices;
  assert.equal(secondNotices.length, 1);
  assert.match(secondNotices[0], /^From 2031 on, this certificate is deprecated/);
  host.stopAll("request");
  assert.equal(kept.some((text) => text.includes("deprecated")), false, "untoldNotices never gets the text");
  assert.equal(eventsOf("BoardFileSetAside").length, 0);
});

// Spec: SCN-638, FR-1219
test("SCN-638 (Host): given a time before the deprecated years, when LAN mode starts and a Board opens, then the reply has no notice", async (t) => {
  const { host } = setup(t, { lanPorts: lanPortsWith() });
  await host.startLanMode();
  host.create({ id: "first", title: "First" });
  assert.equal((await host.open("first", {})).notices, undefined);
});

// Spec: SCN-647, FR-1227, FR-1228, IMPS-733
test("SCN-647 (Host): given --lan-port in use, when LAN mode is asked for, then the request gets PortInUse, LanModeFailed tells it, and the Board stays loaded", async (t) => {
  const lanPorts = lanPortsWith({ error: new AppError("PortInUse", 409, "cannot listen on --lan-port 47833: EADDRINUSE") });
  const { host, eventsOf, loadBoards } = setup(t, { lanPorts });
  loadBoards("hiring");
  await assert.rejects(host.startLanMode(), { code: "PortInUse", status: 409 });
  assert.deepEqual(eventsOf("LanModeFailed").map(({ reason, problemText }) => [reason, problemText]), [["PortInUse", "cannot listen on --lan-port 47833: EADDRINUSE"]]);
  assert.deepEqual([host.status().isLanMode, host.status().loadedCount, host.lanModeState(), lanPorts.calls.closes], [false, 1, "Off", 1]);
});

// Spec: SCN-648, FR-1229, IMPS-435
test("SCN-648 (Host): given LAN mode on, when the Board Server stops, then LAN mode ends with it and a later request gets ServerStopping", async (t) => {
  const { host } = setup(t, { lanPorts: lanPortsWith() });
  await host.startLanMode();
  host.stopAll("request");
  assert.equal(host.lanModeState(), "Ending");
  await assert.rejects(host.startLanMode(), { code: "ServerStopping", status: 503 });
});
