"use strict";

// Summary: Tests of the set of Boards: the two lifecycle tables, the limits, the order of an unload, and the stop of the Server.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { createBoardCatalog } = require(path.join(LIB, "board-folder"));
const { MAX_TOTAL_CHARS } = require(path.join(LIB, "board-files"));
const {
  BOARD_LIFECYCLE_TABLE, MAX_IMAGE_CHARS, MAX_LOADED_BOARDS, MAX_STORED_BOARDS, SERVER_STATE_TABLE, createBoardHost, unloadOrderOf,
} = require(path.join(LIB, "board-host"));
const { parseConfig } = require(path.join(LIB, "config"));
const { createEventSink } = require(path.join(LIB, "event-sink"));

const START_MS = Date.UTC(2026, 11, 1);
const IDLE_MS = 600000;

// @purity non-pure
function fakeClock() {
  let nowMs = START_MS;
  let nextId = 1;
  const timers = new Map();
  // @purity non-pure
  const add = (fn, ms, everyMs) => {
    const id = nextId;
    nextId += 1;
    timers.set(id, { fn, atMs: nowMs + ms, everyMs });
    return id;
  };
  return {
    timers,
    now: () => nowMs,
    setTimeout: (fn, ms) => add(fn, ms, null),
    setInterval: (fn, ms) => add(fn, ms, ms),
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
        timer.fn();
      }
      nowMs = untilMs;
    },
  };
}

// Summary: setup makes a Host on a Data Root of its own; `port.isMoveBroken` makes every folder move fail.
// @purity non-pure
function setup(t, { isStarted = true } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-host-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const { config } = parseConfig(["--data", folder, "--idle-stop-ms", String(IDLE_MS), "--save-ms", "600000"], os.tmpdir(), folder);
  const clock = fakeClock();
  const log = [];
  const port = { isMoveBroken: false };
  const events = createEventSink({ write: (line) => log.push(JSON.parse(line)), nowMs: clock.now, secrets: [] });
  const catalog = createBoardCatalog(folder, clock.now, {
    moveOptions: {
      pauseMs: () => {},
      // @purity non-pure
      renameSync(from, to) {
        if (port.isMoveBroken) throw Object.assign(new Error("locked"), { code: "EPERM" });
        fs.renameSync(from, to);
      },
    },
  });
  const emptied = [];
  const host = createBoardHost({
    catalog, config, events, clock, onEmpty: (reason) => emptied.push(reason),
    networkOf: () => ({ addresses: [], interfaces: [], caPort: null, routeAddress: null }),
  });
  if (isStarted) host.start();
  return {
    host, catalog, clock, log, port, emptied, folder, config,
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

// @purity non-pure
function codeOf(run) {
  try {
    run();
    return "ok";
  } catch (error) {
    return error.code;
  }
}

test("the table of the Server has the 32 cells of 4.4.1", () => {
  const row = (name) => ["Starting", "Waiting", "Serving", "Stopping"].map((state) => SERVER_STATE_TABLE[name][state]).join(" ");
  assert.deepEqual(Object.keys(SERVER_STATE_TABLE).map((name) => `${name}: ${row(name)}`), [
    "StartFailed: Failed error error error",
    "ListenCompleted: Waiting error error ignore",
    "BoardLoaded: error Serving ignore error",
    "LastBoardUnloaded: error error Stopping ignore",
    "EmptyTimerExpired: ignore Stopping ignore ignore",
    "StopRequested: Stopping Stopping Stopping ignore",
    "Saved: error error error Stopped",
    "LifecycleRequested: error Waiting Serving Stopping",
  ]);
});

// Spec: FR-572
test("the Server waits, serves, and stops with its last Board (FR-237, FR-572)", (t) => {
  const { host, clock, emptied, loadBoards, eventsOf } = setup(t);
  assert.equal(host.status().state, "Waiting");
  loadBoards("a", "b");
  assert.deepEqual([host.status().state, host.status().loaded, host.status().stored], ["Serving", 2, 2]);
  clock.advance(120000);
  assert.deepEqual(emptied, [], "the EmptyServerTimer ended with the first load");
  assert.deepEqual(host.close("a", "request"), { wasLoaded: true, serverStopping: false });
  assert.deepEqual(host.close("a", "request"), { wasLoaded: false, serverStopping: false });
  assert.deepEqual(host.close("b", "request"), { wasLoaded: true, serverStopping: true });
  assert.deepEqual([emptied, host.isStopping, host.status().state], [["lastBoard"], true, "Stopping"]);
  assert.equal(codeOf(() => host.open("a", {})), "ServerStopping");
  host.stopAll("lastBoard");
  host.stopAll("request");
  assert.deepEqual(eventsOf("ServerStopped").map((event) => event.reason), ["lastBoard"], "it stops once");
  assert.equal(host.status().state, "Stopped");
});

// Spec: FR-237, FR-752
test("with no Board for --empty-stop-ms, the Server stops with noBoard (FR-752)", (t) => {
  const { host, clock, emptied, config } = setup(t);
  host.list({});
  clock.advance(config.emptyStopMs - 1);
  assert.deepEqual(emptied, []);
  clock.advance(1);
  assert.deepEqual([emptied, host.isStopping], [["noBoard"], true]);
});

test("a request before the start is an error, and a stop works in every state (4.4.1)", (t) => {
  const early = setup(t, { isStarted: false });
  assert.equal(codeOf(() => early.host.create({ id: "a", title: "A" })), "Internal");
  assert.equal(early.eventsOf("BoardWarning").length, 1);
  early.host.stopAll("request");
  assert.equal(early.host.status().state, "Stopped");
  const twice = setup(t);
  twice.host.start();
  assert.match(twice.eventsOf("BoardWarning")[0].message, /ListenCompleted cannot happen in Waiting/);
});

// Summary: LIFECYCLE_CELLS holds every cell and guard of 4.4.5: event, state, guard, reply, state after it.
const LIFECYCLE_CELLS = [
  ["LoadRequested", "Unloaded", "data readable", "ok", "Loaded"],
  ["LoadRequested", "Unloaded", "v unknown", "UnsupportedDataVersion", "Unloaded"],
  ["LoadRequested", "Loaded", "", "ok", "Loaded"],
  ["LoadRequested", "Archived", "", "BoardArchived", "Archived"],
  ["UnloadRequested", "Unloaded", "", "ok", "Unloaded"],
  ["UnloadRequested", "Loaded", "saved", "ok", "Unloaded"],
  ["UnloadRequested", "Loaded", "save failed", "SaveFailed", "Loaded"],
  ["UnloadRequested", "Archived", "", "NoSuchBoard", "Archived"],
  ["ArchiveRequested", "Unloaded", "moved", "ok", "Archived"],
  ["ArchiveRequested", "Unloaded", "move failed", "FolderMoveFailed", "Unloaded"],
  ["ArchiveRequested", "Loaded", "saved, moved", "ok", "Archived"],
  ["ArchiveRequested", "Loaded", "move failed", "FolderMoveFailed", "Unloaded"],
  ["ArchiveRequested", "Loaded", "save failed", "SaveFailed", "Loaded"],
  ["ArchiveRequested", "Archived", "", "NoSuchBoard", "Archived"],
  ["RestoreRequested", "Unloaded", "", "BoardExists", "Unloaded"],
  ["RestoreRequested", "Loaded", "", "BoardExists", "Loaded"],
  ["RestoreRequested", "Archived", "stored < 50, moved", "ok", "Unloaded"],
  ["RestoreRequested", "Archived", "move failed", "FolderMoveFailed", "Archived"],
  ["RestoreRequested", "Archived", "full", "TooManyBoards", "Archived"],
  ["DeleteRequested", "Unloaded", "confirm, moved", "ok", "Removed"],
  ["DeleteRequested", "Unloaded", "move failed", "FolderMoveFailed", "Unloaded"],
  ["DeleteRequested", "Unloaded", "no confirm", "ConfirmNeeded", "Unloaded"],
  ["DeleteRequested", "Loaded", "confirm, moved", "ok", "Removed"],
  ["DeleteRequested", "Loaded", "move failed", "FolderMoveFailed", "Unloaded"],
  ["DeleteRequested", "Loaded", "no confirm", "ConfirmNeeded", "Loaded"],
  ["DeleteRequested", "Archived", "confirm, moved", "ok", "Removed"],
  ["DeleteRequested", "Archived", "move failed", "FolderMoveFailed", "Archived"],
  ["DeleteRequested", "Archived", "no confirm", "ConfirmNeeded", "Archived"],
  ["RenameRequested", "Unloaded", "free ID", "ok", "Unloaded"],
  ["RenameRequested", "Unloaded", "clash", "BoardExists", "Unloaded"],
  ["RenameRequested", "Unloaded", "move failed", "RenameFailed", "Unloaded"],
  ["RenameRequested", "Loaded", "free ID", "ok", "Loaded"],
  ["RenameRequested", "Loaded", "clash", "BoardExists", "Loaded"],
  ["RenameRequested", "Loaded", "move failed", "RenameFailed", "Loaded"],
  ["RenameRequested", "Archived", "", "NoSuchBoard", "Archived"],
];

for (const [eventName, stateName, guard, reply, next] of LIFECYCLE_CELLS) {
  test(`Board cell ${eventName} in ${stateName}${guard && ` [${guard}]`}: ${reply}, ${next} (4.4.5)`, (t) => {
    const { host, catalog, port, loadBoards, breakSave } = setup(t);
    loadBoards("other");
    host.create({ id: "plan", title: "Plan" });
    if (stateName === "Loaded") host.open("plan", {});
    if (stateName === "Archived") host.archive("plan");
    if (guard === "save failed") breakSave("plan");
    if (guard === "move failed") port.isMoveBroken = true;
    if (guard === "v unknown") fs.writeFileSync(catalog.pathsOf("plan").board, JSON.stringify({ v: 99, elements: [] }));
    if (guard === "full") for (let i = 1; i < MAX_STORED_BOARDS; i += 1) host.create({ id: `b-${i}`, title: "B" });
    const nextId = guard === "clash" ? "other" : "fresh";
    const run = {
      LoadRequested: () => host.open("plan", {}),
      UnloadRequested: () => host.close("plan", "request"),
      ArchiveRequested: () => host.archive("plan"),
      RestoreRequested: () => host.restore("plan"),
      DeleteRequested: () => host.remove("plan", { confirm: guard !== "no confirm" }),
      RenameRequested: () => host.rename("plan", { id: nextId }),
    }[eventName];
    assert.equal(codeOf(run), reply);
    const found = host.resolve("plan");
    const stateAfter = !found ? "Removed" : found.isArchived ? "Archived" : found.isLoaded ? "Loaded" : "Unloaded";
    assert.equal(stateAfter, next);
  });
}

test("every event and state of 4.4.5 has a cell in the table and in the tests", () => {
  for (const [eventName, row] of Object.entries(BOARD_LIFECYCLE_TABLE)) {
    for (const stateName of ["Unloaded", "Loaded", "Archived"]) {
      assert.ok(row[stateName], `${eventName} ${stateName}`);
      assert.ok(LIFECYCLE_CELLS.some((cell) => cell[0] === eventName && cell[1] === stateName), `${eventName} ${stateName}`);
    }
  }
});

// Spec: IMPS-255, FR-649, FR-685, IMPS-290
test("create checks the ID rule and the 50 Boards, and makes nothing (FR-201, FR-649, FR-685, FR-690)", (t) => {
  const { host } = setup(t);
  for (const id of ["Plan", "con", "a b", "", "../x"]) assert.equal(codeOf(() => host.create({ id, title: "T" })), "InvalidBoardId", id);
  for (let i = 0; i < MAX_STORED_BOARDS; i += 1) host.create({ id: `b-${i}`, title: "B" });
  assert.throws(() => host.create({ id: "more", title: "M" }), (error) => error.code === "TooManyBoards" && error.details.stored === 50);
  host.archive("b-0");
  assert.deepEqual(host.create({ id: "more", title: "M" }), { id: "more", title: "M" }, "archived Boards do not count");
});

// Spec: FR-215, IMPS-63, FR-707
test("open tells the opener what it needs, and list holds no Token (FR-213, FR-215, FR-424, FR-707)", (t) => {
  const { host, catalog } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  const token = host.tokenOf("plan");
  const first = host.open("plan", { sessionKey: "s1" });
  assert.deepEqual(first, {
    id: "plan", title: "Plan", pageCount: 0, watchers: { count: 0, names: [] }, watcherOfSession: null, wasLoaded: false,
    lineHeight: 1.6, url: `http://127.0.0.1:47830/b/plan/#t=${token}`, lanUrls: [],
  });
  host.sessionFor("plan").openWatch("wb-a", "s1", () => {}, () => {});
  const second = host.open("plan", { sessionKey: "s1", lineHeight: 2 });
  assert.deepEqual([second.watcherOfSession, second.wasLoaded, second.lineHeight, catalog.get("plan").lineHeight], ["wb-a", true, 2, 2]);
  assert.equal(codeOf(() => host.open("plan", { lineHeight: 4 })), "InvalidLineHeight");
  assert.equal(codeOf(() => host.open("gone", {})), "NoSuchBoard");
  const rows = host.list({});
  assert.deepEqual(Object.keys(rows[0]), ["id", "title", "loaded", "archived", "pageCount", "watchers", "lastUsedMs"]);
  assert.equal(JSON.stringify([rows, host.status()]).includes(token), false);
  host.create({ id: "old", title: "Old" });
  host.archive("old");
  assert.deepEqual([host.list({}).length, host.list({ isArchivedToo: true }).map((row) => [row.id, row.archived])],
    [1, [["old", true], ["plan", false]]]);
  assert.equal(typeof host.tokenOf("old"), "string");
  assert.equal(host.sendCountOf("old"), 0);
  assert.equal(host.tokenOf("gone"), null);
});

// Spec: IMPS-279, FR-668, IMPS-275, IMPS-276
test("a rename keeps the streams, the Token, and the old ID for a while (FR-206, FR-207, FR-668, IMPS-275, FR-670)", (t) => {
  const { host, catalog, loadBoards, eventsOf } = setup(t);
  loadBoards("plan");
  const token = host.tokenOf("plan");
  const session = host.sessionFor("plan");
  const got = [];
  const lines = [];
  session.addPage("page-0001", (type, data) => got.push([type, data]), true, () => {});
  session.openWatch("wb-a", null, (line) => lines.push(JSON.parse(line)), () => {});
  assert.deepEqual(host.rename("plan", { id: "next", title: "Next" }), { id: "next", title: "Next" });
  assert.deepEqual([session.id, host.sessionFor("next") === session, host.sessionFor("plan") === session], ["next", true, true]);
  assert.deepEqual(got.at(-1), ["moved", { id: "next" }]);
  assert.deepEqual([lines.at(-1).event, lines.at(-1).board, lines.at(-1).oldBoard], ["BoardRenamed", "next", "plan"]);
  assert.deepEqual([host.tokenOf("plan"), host.resolve("plan").movedFrom, host.resolve("next").movedFrom], [token, "plan", null]);
  session.receiveElements("page-0001", [element("a")], null);
  assert.equal(session.saveAll(), true);
  assert.equal(fs.existsSync(path.join(catalog.pathsOf("next").folder, "board.json")), true, "the stores follow the new folder");
  assert.deepEqual(host.rename("next", { title: "Only the title" }), { id: "next", title: "Only the title" });
  assert.equal(codeOf(() => host.rename("next", { id: "Bad ID" })), "InvalidBoardId");
  host.close("next", "request");
  assert.equal(eventsOf("BoardRenamed").length, 1);
});

// Spec: FR-211, FR-686
test("the ninth Board pushes out the oldest one with no Page, and never the new one (FR-211, FR-686)", (t) => {
  const { host, loadBoards, eventsOf } = setup(t);
  const ids = Array.from({ length: MAX_LOADED_BOARDS }, (_, index) => `b-${index}`);
  loadBoards(...ids);
  host.sessionFor("b-0").addPage("page-0001", () => {}, true, () => {});
  loadBoards("ninth");
  assert.deepEqual(eventsOf("BoardUnloaded").map((event) => [event.board, event.reason]), [["b-1", "lru"]]);
  assert.deepEqual([host.status().loaded, host.resolve("ninth").isLoaded, host.resolve("b-0").isLoaded], [8, true, true]);
});

// Spec: FR-686
test("the order of the unloads for room: no Page first, then the oldest touch (FR-686)", () => {
  const board = (name, pageCount, touchedMs) => ({ name, pageCount: () => pageCount, lastTouchMs: () => touchedMs });
  const order = unloadOrderOf([board("page-old", 1, 1), board("late", 0, 9), board("early", 0, 5), board("page-new", 2, 7)]);
  assert.deepEqual(order.map((each) => each.name), ["early", "late", "page-old", "page-new"]);
  assert.equal(MAX_IMAGE_CHARS, 2 * MAX_TOTAL_CHARS);
});

// Spec: FR-687, IMPS-289, FR-689
test("a Board that cannot be saved stays, and the next one goes; with none left the load changes nothing (FR-687, FR-688, FR-689)", (t) => {
  const { host, loadBoards, breakSave, eventsOf } = setup(t);
  const ids = Array.from({ length: MAX_LOADED_BOARDS }, (_, index) => `b-${index}`);
  loadBoards(...ids);
  breakSave("b-0");
  loadBoards("ninth");
  assert.deepEqual(eventsOf("BoardUnloaded").map((event) => event.board), ["b-1"]);
  for (const id of ["b-2", "b-3", "b-4", "b-5", "b-6", "b-7", "ninth"]) breakSave(id);
  host.create({ id: "tenth", title: "T" });
  assert.equal(codeOf(() => host.open("tenth", {})), "SaveFailed");
  assert.deepEqual([host.status().loaded, host.resolve("tenth").isLoaded, eventsOf("BoardUnloaded").length], [8, false, 1]);
});

// Spec: FR-161, FR-162, FR-571, IMPS-304, IMPS-324
test("an idle Board writes its export, saves, says bye, and ends its streams, in this order (FR-161, FR-162, FR-219, IMPS-324)", async (t) => {
  const { host, clock, loadBoards, log, emptied, catalog } = setup(t);
  loadBoards("plan");
  const session = host.sessionFor("plan");
  const steps = [];
  session.addPage("page-0001", (type, data) => type === "bye" && steps.push(`bye ${data.reason}, saved ${fs.existsSync(catalog.pathsOf("plan").board)}`),
    true, () => steps.push("page ends"));
  session.openWatch("wb-a", null, (line) => steps.push(JSON.parse(line).event), () => steps.push("watch ends"));
  session.receiveElements("page-0001", [element("a")], null);
  clock.advance(IDLE_MS - 1010);
  const waiting = session.say({ text: "hi" });
  steps.length = 0;
  clock.advance(10);
  await assert.rejects(waiting.done, { code: "BoardStopped", status: 409 });
  assert.deepEqual(steps, ["bye idle, saved true", "page ends", "BoardUnloaded", "watch ends"]);
  const last = log.filter((event) => event.event === "BoardUnloaded")[0];
  assert.deepEqual([last.board, last.reason, last.idleMinutes, path.dirname(last.exportPath)],
    ["plan", "idle", 10, catalog.pathsOf("plan").exports]);
  assert.equal(JSON.parse(fs.readFileSync(last.exportPath, "utf8")).elements.length, 1);
  assert.deepEqual([emptied, clock.timers.size], [["lastBoard"], 0], "no timer stays");
});

// Spec: IMPS-200
test("a Watcher is no touch, and a stream that comes back does not unload or keep a Board (FR-159)", (t) => {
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

test("an idle Board that cannot be saved stays loaded and tries again later (4.4.5)", (t) => {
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

// Spec: IMPS-5, IMPS-6, IMPS-7, IMPS-8, IMPS-9
test("stopAll rejects, says bye, saves, sends ServerStopped, and ends the watch streams (FR-006, FR-377 to IMPS-9)", async (t) => {
  const { host, loadBoards, catalog, log, clock } = setup(t);
  loadBoards("a", "b");
  const steps = [];
  const session = host.sessionFor("a");
  session.addPage("page-0001", (type, data) => type === "bye" && steps.push(`bye ${data.reason}`), true, () => {});
  session.receiveElements("page-0001", [element("e")], null);
  for (const id of ["a", "b"]) host.sessionFor(id).openWatch("wb", null, (line) => steps.push(JSON.parse(line).event), () => steps.push(`end ${id}`));
  const { done } = session.say({ text: "hi" });
  steps.length = 0;
  host.stopAll("request");
  await assert.rejects(done, { code: "Stopping", status: 503 });
  assert.deepEqual(steps, ["bye stopped", "ServerStopped", "end a", "ServerStopped", "end b"]);
  assert.equal(fs.existsSync(catalog.pathsOf("a").board), true);
  assert.deepEqual([log.at(-1).event, log.at(-1).reason, "board" in log.at(-1), clock.timers.size], ["ServerStopped", "request", false, 0]);
  assert.equal(codeOf(() => host.create({ id: "c", title: "C" })), "ServerStopping");
});

// Spec: FR-245, FR-774, FR-775, FR-776, IMPS-348
test("an Unloaded Board answers from its files, and nothing loads (FR-245, FR-774 to FR-777)", (t) => {
  const { host, loadBoards } = setup(t);
  loadBoards("other", "plan");
  const session = host.sessionFor("plan");
  session.addPage("page-0001", () => {}, true, () => {});
  session.receiveElements("page-0001", [element("a")], null);
  session.send("page-0001");
  session.receiveElements("page-0001", [element("b")], null);
  session.deleteItems({ ids: ["a"] });
  const loaded = session.status();
  assert.equal(loaded.loaded, true);
  host.close("plan", "request");
  const view = host.storedView("plan");
  assert.deepEqual(view.status(), { ...loaded, loaded: false, pageCount: 0 });
  assert.deepEqual([view.sends({ since: 0 }).sends.length, host.sendCountOf("plan")], [1, 1]);
  assert.deepEqual(view.excalidrawFile().elements.map((each) => each.id), ["b"]);
  assert.throws(() => view.sends({ atMs: 1 }), { code: "NoSent" });
  assert.equal(codeOf(() => host.sessionFor("plan")), "BoardStopped");
  assert.equal(codeOf(() => host.sessionFor("gone")), "NoSuchBoard");
  assert.equal(host.resolve("plan").isLoaded, false);
});

// Spec: IMPS-417, IMPS-418
test("a broken file of a Board is kept aside with a warning, and the Board loads empty (FR-854, FR-855)", (t) => {
  const { host, catalog, eventsOf } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  fs.writeFileSync(catalog.pathsOf("plan").board, "{broken");
  host.open("plan", {});
  assert.deepEqual([host.sessionFor("plan").items().items.length, eventsOf("BoardWarning").length], [0, 1]);
  assert.equal(eventsOf("BoardWarning")[0].board, "plan");
});

// Spec: IMPS-440, IMPS-441
test("the link of an Unloaded Board has url and lanUrls, and loads nothing", (t) => {
  const { host, catalog } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  const { token } = catalog.get("plan");
  const link = host.linkOf("plan");
  assert.ok(link.url.endsWith(`/b/plan/#t=${token}`), "the link of the Board");
  assert.deepEqual(link.lanUrls, []);
  assert.deepEqual([host.resolve("plan").isLoaded, host.status().loaded], [false, 0]);
});

// Spec: IMPS-533
test("the status has the version of the package.json of debug-board-server", (t) => {
  const { version } = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "skills", "debug-board-server", "package.json"), "utf8"));
  assert.equal(setup(t).host.status().version, version);
});

// Spec: FR-710, IMPS-295
test("archive unloads the Board, and an open of the archived Board is refused with BoardArchived", (t) => {
  const { host, eventsOf, loadBoards } = setup(t);
  loadBoards("plan", "other");
  host.archive("plan");
  assert.deepEqual(eventsOf("BoardUnloaded").map((event) => [event.board, event.reason]), [["plan", "archived"]]);
  assert.throws(() => host.open("plan", {}), { code: "BoardArchived", status: 409 });
  assert.equal(host.status().loaded, 1);
});

// Spec: FR-673
test("a rename of an Unloaded Board keeps it unloaded and sends no Event", (t) => {
  const { host, catalog, log } = setup(t);
  host.create({ id: "plan", title: "Plan" });
  const { token } = catalog.get("plan");
  const countBefore = log.length;
  host.rename("plan", { id: "next" });
  assert.deepEqual([host.resolve("plan").id, host.resolve("next").isLoaded, catalog.get("next").token], ["next", false, token]);
  assert.equal(log.length, countBefore);
});

// Spec: FR-573
test("ServerStopped tells its reason", (t) => {
  for (const reason of ["request", "lastBoard", "noBoard"]) {
    const { host, eventsOf } = setup(t);
    host.stopAll(reason);
    assert.deepEqual(eventsOf("ServerStopped").map((event) => event.reason), [reason]);
  }
});
