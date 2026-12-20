"use strict";

// Summary: Tests of the Watchers of one Board, with a fake clock and fake streams.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { WATCHER_GRACE_MS, WATCHER_PRESENCE_TABLE, createWatcherRegistry } = require(path.join(LIB, "watcher-registry"));

// @purity non-pure
function setup() {
  let timer = null;
  const told = [];
  const errors = [];
  const registry = createWatcherRegistry({
    clock: {
      now: () => 5,
      // @purity non-pure
      setTimeout(fn, ms) {
        timer = { fn, ms };
        return timer;
      },
      // @purity non-pure
      clearTimeout(given) {
        if (given === timer) timer = null;
      },
    },
    boardIdOf: () => "plan",
    onWatchers: (view) => told.push([view.count, ...view.names]),
    onGraceOver: () => told.push("grace over"),
    onStateError: (eventName, stateName) => errors.push([eventName, stateName]),
  });
  // @purity non-pure
  const join = (asked, session = null) => {
    const stream = { lines: [], isEnded: false };
    const { name, close } = registry.join(asked, session, (line) => stream.lines.push(JSON.parse(line)), () => { stream.isEnded = true; });
    return Object.assign(stream, { name, close });
  };
  return {
    registry, told, errors, join, timer: () => timer,
    // @purity non-pure
    expire() {
      const { fn } = timer;
      timer = null;
      fn();
    },
  };
}

test("every cell of the presence table is a move, ignore, or error (4.4.6)", () => {
  const states = ["Unwatched", "Watched", "GraceWaiting"];
  const cells = Object.entries(WATCHER_PRESENCE_TABLE).flatMap(([eventName, row]) => states.map((state) => {
    // @purity pure
    const cell = row[state];
    return `${eventName} ${state}: ${typeof cell === "string" ? cell : `${cell.next} ${cell.action}`}`;
  }));
  assert.deepEqual(cells, [
    "WatcherJoined Unwatched: Watched sendWatchers",
    "WatcherJoined Watched: Watched sendWatchers",
    "WatcherJoined GraceWaiting: Watched stopTimerAndSendWatchers",
    "WatcherLeft Unwatched: error",
    "WatcherLeft Watched: Watched sendWatchers",
    "WatcherLeft GraceWaiting: error",
    "LastWatcherLeft Unwatched: error",
    "LastWatcherLeft Watched: GraceWaiting startTimer",
    "LastWatcherLeft GraceWaiting: error",
    "WatcherGraceTimerExpired Unwatched: ignore",
    "WatcherGraceTimerExpired Watched: ignore",
    "WatcherGraceTimerExpired GraceWaiting: Unwatched sendNoWatcher",
  ]);
});

// Spec: IMPS-299, IMPS-309, IMPS-323, FR-742
test("Watchers come and go; the last one leaves a grace of 10 s before the Pages hear it (IMPS-309, FR-230, FR-742)", () => {
  const { registry, told, join, timer, expire } = setup();
  const first = join("wb-a", "s1");
  const second = join("wb-b", "s2");
  first.close();
  assert.deepEqual(told, [[1, "wb-a"], [2, "wb-a", "wb-b"], [1, "wb-b"]]);
  second.close();
  assert.deepEqual([told.length, registry.state(), timer().ms], [3, "GraceWaiting", WATCHER_GRACE_MS]);
  assert.deepEqual([registry.view().count, registry.shown().names], [0, ["wb-b"]], "hello still shows the Watcher");
  expire();
  assert.deepEqual(told.slice(3), [[0], "grace over"]);
  assert.equal(registry.state(), "Unwatched");
});

// Spec: FR-224, FR-961, IMPS-323
test("a Monitor that comes back in the grace makes no notice of a missing Watcher (FR-224, FR-230)", () => {
  const { registry, told, join, timer } = setup();
  join("WB-a", "s1").close();
  assert.deepEqual(registry.unmatchedOf(["wb-A", "x"]), ["x"], "the name counts during the grace");
  const back = join("wb-a", "s1");
  assert.equal(back.name, "wb-a");
  assert.equal(timer(), null);
  assert.deepEqual(told.map(([count]) => count), [1, 1], "the Pages never hear of 0 Watchers");
});

// Spec: IMPS-300, IMPS-301, IMPS-302
test("a new stream of the same session replaces the old one with no gap (IMPS-300, FR-718, FR-719)", () => {
  const { registry, told, errors, join } = setup();
  const old = join("wb-a", "s1");
  const fresh = join("WB-A", "s1");
  assert.equal(fresh.name, "wb-a");
  assert.deepEqual([old.lines, old.isEnded], [[{ v: 1, event: "WatchReplaced", as: "wb-a", board: "plan", atMs: 5 }], true]);
  old.close();
  assert.deepEqual([registry.view().names, told.length, errors], [["wb-a"], 2, []], "the late close of the old stream does nothing");
});

// Spec: IMPS-303, FR-707
test("a name of another session gets -2 (FR-720), and a session finds its own Watcher (FR-707)", () => {
  const { registry, join } = setup();
  join("wb-a", "s1");
  assert.equal(join("wb-a", "s2").name, "wb-a-2");
  assert.deepEqual([registry.nameOfSession("s2"), registry.nameOfSession("s3"), registry.nameOfSession(null)], ["wb-a-2", null, null]);
});

// Spec: FR-225, IMPS-304
test("a broken stream does not stop the line for the others; endAll writes the last line and ends all (FR-219)", () => {
  const { registry, told, join, timer } = setup();
  registry.join("wb-broken", null, () => { throw new Error("gone"); }, () => { throw new Error("gone"); });
  const good = join("wb-a");
  registry.write("{\"event\":\"MessagesSent\"}");
  registry.endAll("{\"event\":\"BoardUnloaded\"}");
  assert.deepEqual([good.lines.map((line) => line.event), good.isEnded], [["MessagesSent", "BoardUnloaded"], true]);
  const toldBefore = told.length;
  good.close();
  assert.deepEqual([told.length, timer()], [toldBefore, null], "no presence event follows the end of the Board");
});

// Spec: IMPS-323
test("a paused grace goes on after an unload that failed (4.5)", () => {
  const { registry, join, timer, expire } = setup();
  registry.resume();
  assert.equal(timer(), null, "no Watcher was there, so nothing waits");
  join("wb-a").close();
  registry.pause();
  assert.equal(timer(), null);
  registry.resume();
  expire();
  assert.equal(registry.state(), "Unwatched");
});
