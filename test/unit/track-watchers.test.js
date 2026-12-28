"use strict";

// Summary: Tests of the Watchers of one Board, with a fake clock and fake streams: the WatcherPresenceStateMachine cell by cell
// (from state-machines.json), the grace of a name, and the streams.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { WATCHER_GRACE_MS, WATCHER_PRESENCE_STATE_MACHINE, createTrackWatchers, presenceTransitionOf } = require(path.join(LIB, "track-watchers"));
const { cellKeyOf, cellTitleOf, cellsOf, machineOf, pairsWithoutCellOf } = require("./state-machine-cells");
const { eventLine } = require(path.join(LIB, "event-sink"));

// @purity non-pure
function setup() {
  let nowMs = 5;
  let timers = [];
  const expired = [];
  const told = [];
  const errors = [];
  const raised = [];
  const registry = createTrackWatchers({
    clock: {
      now: () => nowMs,
      monoNowMs: () => nowMs,
      // @purity non-pure
      setTimeout(callback, ms) {
        const timer = { callback, atMs: nowMs + ms };
        timers.push(timer);
        return timer;
      },
      // @purity non-pure
      clearTimeout(given) {
        timers = timers.filter((timer) => timer !== given);
      },
    },
    boardIdOf: () => "plan",
    eventLine,
    onWatchers: (view) => told.push([view.count, ...view.names]),
    raiseToBoardSignal: (eventName, session) => raised.push([eventName, session]),
    onStateError: (eventName, stateName) => errors.push([eventName, stateName]),
  });
  // @purity non-pure
  const join = (asked, session = null) => {
    const stream = { lines: [], isEnded: false };
    const { name, close } = registry.join(asked, session, (line) => stream.lines.push(JSON.parse(line)), () => { stream.isEnded = true; });
    return Object.assign(stream, { name, close });
  };
  return {
    registry, told, errors, raised, join, expired, timerCount: () => timers.length,
    // @purity non-pure
    pass(ms) {
      const untilMs = nowMs + ms;
      for (;;) {
        const [due] = timers.filter((timer) => timer.atMs <= untilMs).sort((a, b) => a.atMs - b.atMs);
        if (!due) break;
        timers = timers.filter((timer) => timer !== due);
        expired.push(due);
        nowMs = due.atMs;
        due.callback();
      }
      nowMs = untilMs;
    },
  };
}

// Summary: joinKeepingRecords shall join Watchers and return them with the records that the registry keeps for them.
// Why: No call from outside can raise WatcherLeft for a closed stream, so a test that needs it puts the record back on by hand.
// @purity non-pure
function joinKeepingRecords(t, context, names) {
  const kept = [];
  const { set } = Map.prototype;
  const mock = t.mock.method(Map.prototype, "set", function keep(key, value) {
    if (value && value.writeLine) kept.push({ map: this, key, value });
    return set.call(this, key, value);
  });
  const watchers = names.map(([name, session]) => context.join(name, session));
  mock.mock.restore();
  // @purity non-pure
  const reopen = () => {
    for (const { map, key, value } of kept) map.set(key, Object.assign(value, { isOn: true }));
  };
  return { watchers, reopen };
}

// Section: WatcherPresenceStateMachine (4.4.6), cell by cell

const PRESENCE_MACHINE = machineOf("WatcherPresenceStateMachine");

// Summary: PRESENCE_DRIVERS puts the registry in the source state of each cell (`arrange`), raises the event (`act`), and checks the
// effects of the cell (`check`) on what the Pages heard (`heard.told`) and what the BoardSignalStateMachine got (`heard.raised`).
const PRESENCE_DRIVERS = Object.freeze({
  "Unwatched + WatcherJoined": {
    arrange: () => {},
    act: (context) => context.join("wb-a", "s1"),
    // @purity non-pure
    check(context, heard) {
      assert.deepEqual(heard.told, [[1, "wb-a"]]);
      assert.deepEqual(heard.raised, [["BoardWatched", null]]);
    },
  },
  "Watched + WatcherJoined": {
    arrange: (context) => context.join("wb-a", "s1"),
    act: (context) => context.join("wb-b", "s2"),
    // @purity non-pure
    check(context, heard) {
      assert.deepEqual(heard.told, [[2, "wb-a", "wb-b"]], "the names changed, so the Pages hear them");
      assert.deepEqual(heard.raised, []);
    },
  },
  "GraceWaiting + WatcherJoined": {
    arrange: (context) => context.join("wb-a", "s1").close(),
    act: (context) => context.join("wb-a", "s1"),
    // @purity non-pure
    check(context, heard) {
      assert.deepEqual(heard.told, [], "the names did not change");
      assert.equal(context.timerCount(), 0, "the WatcherGraceTimer of the name is cleared");
      assert.deepEqual(heard.raised, []);
    },
  },
  "Watched + WatcherLeft [others remain]": {
    // @purity non-pure
    arrange(context) {
      context.leaving = context.join("wb-a", "s1");
      context.join("wb-b", "s2");
    },
    act: (context) => context.leaving.close(),
    // @purity non-pure
    check(context, heard) {
      assert.equal(context.timerCount(), 1, "the WatcherGraceTimer of the Watcher starts");
      assert.deepEqual([heard.told, heard.raised], [[], []]);
    },
  },
  "Watched + WatcherLeft [last one]": {
    arrange: (context) => { context.leaving = context.join("wb-a", "s1"); },
    act: (context) => context.leaving.close(),
    // @purity non-pure
    check(context, heard) {
      assert.equal(context.timerCount(), 1, "the WatcherGraceTimer of the Watcher starts");
      assert.deepEqual([heard.told, heard.raised], [[], []]);
    },
  },
  "Watched + WatcherGraceTimerExpired": {
    // @purity non-pure
    arrange(context) {
      context.join("wb-a", "s1").close();
      context.join("wb-b", "s2");
    },
    act: (context) => context.pass(WATCHER_GRACE_MS),
    // @purity non-pure
    check(context, heard) {
      assert.deepEqual(heard.told, [[1, "wb-b"]]);
      assert.deepEqual(heard.raised, [["WatcherDropped", "s1"]]);
    },
  },
  "GraceWaiting + WatcherGraceTimerExpired [other names remain]": {
    // @purity non-pure
    arrange(context) {
      const first = context.join("wb-a", "s1");
      const second = context.join("wb-b", "s2");
      first.close();
      context.pass(1000);
      second.close();
    },
    act: (context) => context.pass(WATCHER_GRACE_MS - 1000),
    // @purity non-pure
    check(context, heard) {
      assert.deepEqual(heard.told, [[1, "wb-b"]]);
      assert.deepEqual(heard.raised, [["WatcherDropped", "s1"]]);
    },
  },
  "GraceWaiting + WatcherGraceTimerExpired [last name]": {
    arrange: (context) => context.join("wb-a", "s1").close(),
    act: (context) => context.pass(WATCHER_GRACE_MS),
    // @purity non-pure
    check(context, heard) {
      assert.deepEqual(heard.told, [[0]]);
      assert.deepEqual(heard.raised, [["BoardUnwatched", null]]);
    },
  },
  "Unwatched + WatcherLeft": {
    // @purity non-pure
    arrange(context, t) {
      const { watchers, reopen } = joinKeepingRecords(t, context, [["wb-a", "s1"]]);
      watchers[0].close();
      context.pass(WATCHER_GRACE_MS);
      reopen();
      context.leaving = watchers[0];
    },
    act: (context) => context.leaving.close(),
    // @purity non-pure
    check(context, heard) {
      assert.deepEqual([heard.told, heard.raised], [[], []]);
    },
  },
  "GraceWaiting + WatcherLeft": {
    // @purity non-pure
    arrange(context, t) {
      const { watchers, reopen } = joinKeepingRecords(t, context, [["wb-a", "s1"]]);
      watchers[0].close();
      reopen();
      context.leaving = watchers[0];
    },
    act: (context) => context.leaving.close(),
    // @purity non-pure
    check(context, heard) {
      assert.deepEqual([heard.told, heard.raised], [[], []]);
    },
  },
  "Unwatched + WatcherGraceTimerExpired": {
    // Why: Each name has its own TimerStateMachine, which ends in Idle when it raises the event; a late callback of the clock
    // meets Idle and is ignored there, so no call can raise the event in Unwatched.
    tableReason: "the WatcherGraceTimer of a name raises its event once, and Unwatched has no name in its grace",
    // @purity non-pure
    arrange(context) {
      context.join("wb-a", "s1").close();
      context.pass(WATCHER_GRACE_MS);
    },
    act: (context) => context.expired[0].callback(),
    // @purity non-pure
    check(context) {
      assert.deepEqual([context.errors, context.registry.state()], [[], "Unwatched"], "the TimerStateMachine ignores the late callback");
    },
  },
});

for (const cell of cellsOf(PRESENCE_MACHINE)) {
  // Spec: IMPS-299, IMPS-309, IMPS-323, FR-230, FR-742, FR-1027, FR-1054, ADR-54
  test(cellTitleOf("WatcherPresenceStateMachine", cell), (t) => {
    const driver = PRESENCE_DRIVERS[cellKeyOf(cell)];
    assert.ok(driver, `a driver for ${cellKeyOf(cell)}`);
    if (driver.tableReason) {
      // Why: The cell of the code table is checked; the late callback is checked to change nothing.
      assert.equal(presenceTransitionOf(cell.source, cell.trigger, { openStreamCount: 0, nameCount: 0 }), null, driver.tableReason);
      assert.ok(WATCHER_PRESENCE_STATE_MACHINE.errors.some((each) => each.source === cell.source && each.trigger === cell.trigger));
      const late = setup();
      driver.arrange(late, t);
      driver.act(late);
      driver.check(late);
      return;
    }
    const context = setup();
    driver.arrange(context, t);
    assert.equal(context.registry.state(), cell.source, "the arrangement reaches the source state");
    const counts = { told: context.told.length, raised: context.raised.length, errors: context.errors.length };
    driver.act(context);
    assert.equal(context.registry.state(), cell.target);
    assert.deepEqual(context.errors.slice(counts.errors), cell.handling === "error" ? [[cell.trigger, cell.source]] : []);
    driver.check(context, { told: context.told.slice(counts.told), raised: context.raised.slice(counts.raised) });
  });
}

// Spec: IMPS-323
test("given the drivers of the presence cells, when they are matched with state-machines.json, then each names a cell and every pair has a cell", () => {
  const keys = cellsOf(PRESENCE_MACHINE).map(cellKeyOf);
  assert.deepEqual(Object.keys(PRESENCE_DRIVERS).filter((key) => !keys.includes(key)), []);
  assert.deepEqual(pairsWithoutCellOf(PRESENCE_MACHINE), []);
});

// Why: The words of the guards and the effects of 4.4.6, as state-machines.json writes them.
const GUARD_TEXTS = Object.freeze({
  isOtherStreamOpen: "others remain", isLastStream: "last one", isOtherNameLeft: "other names remain", isLastName: "last name",
});
const EFFECT_TEXTS = Object.freeze({
  sendWatchers: "send `watchersChanged`",
  sendWatchersIfChanged: "send `watchersChanged` if the names changed",
  sendNoWatchers: "send `watchersChanged {count: 0}`",
  clearGraceTimer: "clear the WatcherGraceTimer of the Watcher name",
  startGraceTimer: "start the WatcherGraceTimer of the Watcher",
  raiseBoardWatched: "raise BoardWatched",
  raiseWatcherDropped: "raise WatcherDropped",
  raiseBoardUnwatched: "raise BoardUnwatched",
});

// Spec: IMPS-323, ADR-54
test("given the presence table of the code, when it is compared with state-machines.json, then the rows, guards, effects, and error cells are the same", () => {
  const specRows = PRESENCE_MACHINE.transitions.filter((row) => row.source !== "initial")
    .map((row) => `${row.source} ${row.trigger} [${row.guard || ""}] ${row.target} / ${row.effect}`).sort();
  const codeRows = WATCHER_PRESENCE_STATE_MACHINE.transitions
    .map((row) => `${row.source} ${row.trigger} [${row.guard === null ? "" : GUARD_TEXTS[row.guard]}] ${row.target} / ${row.effects.map((effect) => EFFECT_TEXTS[effect]).join(", ")}`).sort();
  assert.deepEqual(codeRows, specRows);
  assert.deepEqual(WATCHER_PRESENCE_STATE_MACHINE.errors.map((cell) => `${cell.source} ${cell.trigger} error`).sort(),
    PRESENCE_MACHINE.unhandled.map((cell) => `${cell.source} ${cell.trigger} ${cell.handling}`).sort());
  assert.deepEqual([WATCHER_PRESENCE_STATE_MACHINE.initial, [...WATCHER_PRESENCE_STATE_MACHINE.states].sort()],
    [PRESENCE_MACHINE.transitions.find((row) => row.source === "initial").target, [...PRESENCE_MACHINE.states].sort()]);
});

// Spec: IMPS-323
test("given the facts after an event, when the presence table picks a row, then each guard picks by the open streams or the names in the grace", () => {
  assert.equal(presenceTransitionOf("Watched", "WatcherLeft", { openStreamCount: 1, nameCount: 2 }).target, "Watched");
  assert.equal(presenceTransitionOf("Watched", "WatcherLeft", { openStreamCount: 0, nameCount: 1 }).target, "GraceWaiting");
  assert.equal(presenceTransitionOf("GraceWaiting", "WatcherGraceTimerExpired", { openStreamCount: 0, nameCount: 1 }).target, "GraceWaiting");
  assert.equal(presenceTransitionOf("GraceWaiting", "WatcherGraceTimerExpired", { openStreamCount: 0, nameCount: 0 }).target, "Unwatched");
  assert.equal(presenceTransitionOf("Unwatched", "WatcherLeft", { openStreamCount: 0, nameCount: 0 }), null);
});

// Spec: SCN-485, GL-11, FR-1054, IMPS-601
test("SCN-485: An event which the state never expects", (t) => {
  const context = setup();
  const { watchers, reopen } = joinKeepingRecords(t, context, [["wb-a", "s1"], ["wb-b", "s2"]]);
  for (const watcher of watchers) watcher.close();
  context.pass(WATCHER_GRACE_MS);
  assert.equal(context.registry.state(), "Unwatched");
  const toldCount = context.told.length;
  reopen();
  watchers[0].close();
  assert.deepEqual(context.errors, [["WatcherLeft", "Unwatched"]]);
  assert.deepEqual([context.registry.state(), context.told.length], ["Unwatched", toldCount]);
});

// Section: the grace of a name

// Spec: IMPS-309, FR-230
test("should keep the name of a Watcher for a grace of 10 s", () => {
  assert.equal(WATCHER_GRACE_MS, 10000);
});

// Spec: ADR-54, FR-742
test("given three Watchers, when two leave one by one, then only the first join raises BoardWatched and each WatcherDropped carries the session of its name", () => {
  const { raised, join, pass } = setup();
  const first = join("wb-a", "s1");
  join("wb-b", "s2").close();
  join("wb-c", null);
  assert.deepEqual(raised, [["BoardWatched", null]], "only the first Watcher raises BoardWatched");
  pass(WATCHER_GRACE_MS);
  assert.deepEqual(raised.at(-1), ["WatcherDropped", "s2"]);
  first.close();
  pass(WATCHER_GRACE_MS);
  assert.deepEqual(raised.at(-1), ["WatcherDropped", "s1"], "another stream is open, so the grace of wb-a ends in Watched");
});

// Spec: IMPS-299, IMPS-309, IMPS-323, FR-230, FR-742, FR-1027
test("given two Watchers, when both leave 4 s apart, then the Pages hear each one only after its grace, and the last one ends in Unwatched", () => {
  const { registry, told, errors, raised, join, pass } = setup();
  const first = join("wb-a", "s1");
  const second = join("wb-b", "s2");
  first.close();
  pass(4000);
  second.close();
  assert.deepEqual([told, registry.state()], [[[1, "wb-a"], [2, "wb-a", "wb-b"]], "GraceWaiting"]);
  assert.deepEqual([registry.view().count, registry.shown().names], [0, ["wb-a", "wb-b"]], "streamOpened still shows the Watchers");
  pass(5999);
  assert.equal(told.length, 2);
  pass(1);
  assert.deepEqual([told.slice(2), registry.state()], [[[1, "wb-b"]], "GraceWaiting"]);
  pass(3999);
  assert.equal(told.length, 3);
  pass(1);
  assert.deepEqual([told.slice(3), registry.state(), errors], [[[0]], "Unwatched", []]);
  assert.deepEqual(raised, [["BoardWatched", null], ["WatcherDropped", "s1"], ["BoardUnwatched", null]]);
});

// Summary: monitorRestartSetup makes the Watchers claude (s1), claude-2 (s2), and wb-c (s3), and closes the stream of claude-2
// for 9999 ms.
// @purity non-pure
function monitorRestartSetup() {
  const context = setup();
  context.join("claude", "s1");
  const second = context.join("claude", "s2");
  context.join("wb-c", "s3");
  assert.equal(second.name, "claude-2");
  second.close();
  context.pass(9999);
  return Object.assign(context, { second });
}

// Spec: FR-230, FR-707, IMPS-299
test("given a Watcher in its grace beside others, when the grace runs, then its name stays shown, its session finds no Watcher, and the state stays Watched", () => {
  const { registry } = monitorRestartSetup();
  assert.deepEqual([registry.view().names, registry.nameOfSession("s2"), registry.state()], [["claude", "wb-c"], null, "Watched"]);
});

// Spec: FR-961, FR-230
test("given a Watcher claude-2 in its grace, when the Agent mentions Claude-2, then the name counts as a Watcher", () => {
  const { registry } = monitorRestartSetup();
  assert.deepEqual(registry.unmatchedOf(["Claude-2", "x"]), ["x"]);
});

// Spec: FR-230, FR-718, IMPS-309
test("given a Monitor in its grace beside other Watchers, when it starts again, then it keeps its name and its place and the Pages hear nothing", () => {
  const { registry, told, errors, join, pass, timerCount } = monitorRestartSetup();
  const back = join("Claude", "s2");
  assert.deepEqual([back.name, back.lines, registry.nameOfSession("s2"), timerCount()], ["claude-2", [], "claude-2", 0]);
  pass(60000);
  assert.deepEqual([told.length, registry.shown().names, errors], [3, ["claude", "claude-2", "wb-c"], []]);
});

// Spec: FR-718, IMPS-301
test("given a Monitor that came back in its grace, when the late close of its old stream comes, then nothing changes", () => {
  const { registry, join, timerCount, second } = monitorRestartSetup();
  join("Claude", "s2");
  second.close();
  assert.deepEqual([registry.view().count, timerCount()], [3, 0]);
});

// Spec: FR-225
test("given one closed and one open stream, when an Event line is written, then only the open stream gets it", () => {
  const { registry, join } = setup();
  const gone = join("wb-a", "s1");
  const stays = join("wb-b", "s2");
  gone.close();
  registry.write("{\"event\":\"MessagesSent\"}");
  assert.deepEqual([gone.lines.length, stays.lines.length], [0, 1]);
});

// Spec: FR-230, FR-961
test("given a Watcher that stays away beside another, when 10 s pass, then its name leaves the list and the other goes on", () => {
  const { registry, told, join, pass } = setup();
  join("wb-a", "s1").close();
  join("wb-b", "s2");
  pass(10000);
  assert.deepEqual([told.at(-1), registry.state(), registry.unmatchedOf(["wb-a"])], [[1, "wb-b"], "Watched", ["wb-a"]]);
});

// Spec: FR-961, IMPS-323
test("given a Watcher in its grace, when the Agent mentions its name in other letters, then the name counts", () => {
  const { registry, join } = setup();
  join("WB-a", "s1").close();
  assert.deepEqual(registry.unmatchedOf(["wb-A", "x"]), ["x"]);
});

// Spec: FR-224, FR-230, IMPS-323
test("given a Monitor in its grace, when it comes back, then it keeps its name, no timer runs, and the Pages hear of it once", () => {
  const { told, join, timerCount } = setup();
  join("WB-a", "s1").close();
  const back = join("wb-a", "s1");
  assert.equal(back.name, "WB-a", "the name stays as it was");
  assert.equal(timerCount(), 0);
  assert.deepEqual(told, [[1, "WB-a"]]);
});

// Spec: IMPS-300, FR-719
test("given a stream of a session, when a new stream of the same session joins, then the old one ends with WatchReplaced and the name stays", () => {
  const { join } = setup();
  const old = join("wb-a", "s1");
  const fresh = join("WB-A", "s1");
  assert.equal(fresh.name, "wb-a");
  assert.deepEqual([old.lines, old.isEnded], [[{ formatVersion: 2, event: "WatchReplaced", watcherName: "wb-a", board: "plan", atMs: 5, level: "info" }], true]);
});

// Spec: IMPS-301, IMPS-302
test("given a replaced stream, when its late close comes, then the names, the Pages, and the state stay as they are", () => {
  const { registry, told, errors, join } = setup();
  const old = join("wb-a", "s1");
  join("WB-A", "s1");
  old.close();
  assert.deepEqual([registry.view().names, told.length, errors], [["wb-a"], 1, []]);
});

// Spec: IMPS-303, FR-720
test("given a name of another session, when a Watcher asks for it, then it gets the name with -2", () => {
  const { join } = setup();
  join("wb-a", "s1");
  assert.equal(join("wb-a", "s2").name, "wb-a-2");
});

// Spec: FR-707
test("given Watchers of two sessions, when a session asks for its Watcher, then it finds its own name, and another or no session finds none", () => {
  const { registry, join } = setup();
  join("wb-a", "s1");
  join("wb-a", "s2");
  assert.deepEqual([registry.nameOfSession("s2"), registry.nameOfSession("s3"), registry.nameOfSession(null)], ["wb-a-2", null, null]);
});

// Summary: brokenStreamSetup makes a Watcher in its grace, a Watcher whose stream throws, and a good Watcher.
// @purity non-pure
function brokenStreamSetup() {
  const context = setup();
  context.join("wb-away").close();
  context.registry.join("wb-broken", null, () => { throw new Error("gone"); }, () => { throw new Error("gone"); });
  return Object.assign(context, { good: context.join("wb-a") });
}

// Spec: FR-225
test("given a broken stream, when an Event line is written and the Board ends, then the good stream still gets both lines and ends", () => {
  const { registry, good } = brokenStreamSetup();
  registry.write("{\"event\":\"MessagesSent\"}");
  registry.endAll("{\"event\":\"BoardUnloaded\"}");
  assert.deepEqual([good.lines.map((line) => line.event), good.isEnded], [["MessagesSent", "BoardUnloaded"], true]);
});

// Spec: IMPS-304, FR-219
test("given a Board that ended its Watchers, when a stream closes later, then no presence event follows and no timer runs", () => {
  const { registry, told, good, timerCount } = brokenStreamSetup();
  registry.endAll("{\"event\":\"BoardUnloaded\"}");
  const toldBefore = told.length;
  good.close();
  assert.deepEqual([told.length, timerCount()], [toldBefore, 0]);
});

// Spec: IMPS-323
test("given two names in a paused grace, when the grace resumes after an unload that failed, then the names end and the Board ends Unwatched", () => {
  const { registry, told, raised, join, timerCount, pass } = setup();
  registry.resume();
  assert.equal(timerCount(), 0, "no Watcher was there, so nothing waits");
  join("wb-a").close();
  join("wb-b").close();
  registry.pause();
  assert.equal(timerCount(), 0);
  registry.resume();
  registry.resume();
  assert.equal(timerCount(), 2);
  pass(10000);
  assert.deepEqual([registry.state(), told.at(-1), raised.at(-1)], ["Unwatched", [0], ["BoardUnwatched", null]]);
});

// Spec: FR-230, FR-1027, FR-742, IMPS-323
test("given repeated failed unloads, when the original grace ends, then the last Watcher drops at its original deadline", () => {
  const { registry, told, raised, join, pass, timerCount } = setup();
  join("wb-a", "s1").close();
  pass(4000);
  registry.pause();
  pass(1000);
  registry.resume();
  pass(4999);
  registry.pause();
  registry.resume();
  assert.deepEqual([registry.state(), told.at(-1), timerCount()], ["GraceWaiting", [1, "wb-a"], 1]);
  pass(1);
  assert.deepEqual([registry.state(), told.at(-1), raised.at(-1), timerCount()],
    ["Unwatched", [0], ["BoardUnwatched", null], 0]);
});

// Spec: FR-1210, FR-1277
test("a deadline snapshot keeps distinct open session keys across replacement, grace, and a late close", () => {
  const { registry, join } = setup();
  const firstA = join("wb-a", "A");
  const secondA = join("wb-a-other", "A");
  const watcherB = join("wb-b", "B");
  join("wb-keyless");
  const before = registry.openSessionKeys();
  const replacement = join("WB-A", "A");
  firstA.close();
  secondA.close();
  watcherB.close();
  assert.deepEqual(registry.openSessionKeys(), new Set(["A"]));
  replacement.close();
  assert.deepEqual(registry.openSessionKeys(), new Set());
  assert.deepEqual(before, new Set(["A", "B"]));
});

// Spec: IMPS-724
test("given two matching streams, when the first throws on a check, then the second receives the line", () => {
  const { registry, join } = setup();
  registry.join("wb-broken", "A", () => { throw new Error("gone"); }, () => {});
  const good = join("wb-a", "A");
  const other = join("wb-b", "B");
  registry.writeToSession("A", "{\"event\":\"AliveCheckRequested\"}");
  assert.deepEqual(good.lines, [{ event: "AliveCheckRequested" }]);
  assert.deepEqual(other.lines, []);
  assert.deepEqual(registry.openSessionKeys(), new Set(["A", "B"]));
});
