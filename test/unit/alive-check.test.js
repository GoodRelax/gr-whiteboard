"use strict";

// Summary: Tests of the AliveCheckStateMachine of the Board Server (4.4.13): the table against state-machines.json, every cell, and
// the scenarios of the alive check on one Loaded Board (SCN-624 to SCN-630).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const {
  ALIVE_CHECK_AFTER_MS, ALIVE_CHECK_STATE_MACHINE, ALIVE_REPLY_TIMEOUT_MS, aliveCheckEventOf, aliveCheckTransitionOf, createAliveChecks,
} = require(path.join(LIB, "board-signal"));
const { createBoardCatalog } = require(path.join(LIB, "board-folder"));
const { createHostBoards } = require(path.join(LIB, "host-boards"));
const { BOARD_SERVER_PORTS } = require(path.join(LIB, "board-server-ports"));
const { parseConfig } = require(path.join(LIB, "config"));
const { createEventSink } = require(path.join(LIB, "event-sink"));
const { cellKeyOf, cellTitleOf, cellsOf, machineOf, pairsWithoutCellOf } = require("./state-machine-cells");

const SPEC_MACHINE = machineOf("AliveCheckStateMachine");
const START_MS = Date.UTC(2026, 11, 24);
// Why: The words of the effects of the AliveCheckStateMachine, as state-machines.json writes them.
const EFFECT_TEXTS = Object.freeze({
  startAliveCheckTimer: "start the AliveCheckTimer",
  clearAliveCheckTimer: "clear the AliveCheckTimer",
  startAliveReplyTimer: "start the AliveReplyTimer",
  clearAliveReplyTimer: "clear the AliveReplyTimer",
  writeCheckOnSessionStreams: "write `AliveCheckRequested` on each open watch stream of the session",
  writeCheckOnNewStream: "write `AliveCheckRequested` on the new stream after `WatchStarted` and the lines of FR-1125",
  raiseAliveReplyMissed: "raise AliveReplyMissed to the BoardSignalStateMachine",
});
// Why: The timer of each name, with its duration (4.4.12), and the timer that raises each timer event.
const TIMER_DELAYS = Object.freeze({ AliveCheckTimer: ALIVE_CHECK_AFTER_MS, AliveReplyTimer: ALIVE_REPLY_TIMEOUT_MS });
const TIMER_OF_EVENT = Object.freeze({ AliveCheckTimerExpired: "AliveCheckTimer", AliveReplyTimerExpired: "AliveReplyTimer" });

// Summary: fakeClock shall return a clock whose `advance(ms)` runs each timer that is due, in the order of its time.
// @purity non-pure
function fakeClock(startMs = 0) {
  let nowMs = startMs;
  let nextId = 1;
  const timers = new Map();
  // @purity non-pure
  const add = (callback, ms, everyMs) => {
    const id = nextId;
    nextId += 1;
    timers.set(id, { callback, ms, atMs: nowMs + ms, everyMs });
    return id;
  };
  return {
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
    // Summary: pendingTimes shall return a Map timer name -> the time at which the pending one-shot timer runs out.
    // @purity semi-pure-mutable
    pendingTimes() {
      const names = new Map(Object.entries(TIMER_DELAYS).map(([name, ms]) => [ms, name]));
      return new Map([...timers.values()].filter((timer) => timer.everyMs === null && names.has(timer.ms)).map((timer) => [names.get(timer.ms), timer.atMs]));
    },
  };
}

// Summary: aliveChecksWithLog shall return the machines of one Board with a fake clock, and the record of the writes and raises.
// @purity non-pure
function aliveChecksWithLog() {
  const clock = fakeClock();
  const heard = [];
  const checks = createAliveChecks({
    clock,
    writeCheckToSession: (session) => heard.push(`session ${session}`),
    writeCheckToStream: (writeLine) => writeLine("AliveCheckRequested"),
    raiseAliveReplyMissed: (session) => heard.push(`missed ${session}`),
  });
  return { clock, heard, checks };
}

// Section: the table of the AliveCheckStateMachine

// Spec: IMPS-722
test("should hold in the table of board-signal.js the rows of the AliveCheckStateMachine of state-machines.json, with the effects", () => {
  const specRows = SPEC_MACHINE.transitions.filter((row) => row.source !== "initial")
    .map((row) => `${row.source} ${row.trigger} ${row.target} / ${row.effect || ""}`).sort();
  const codeRows = ALIVE_CHECK_STATE_MACHINE.transitions
    .map((row) => `${row.source} ${row.trigger} ${row.target} / ${row.effects.map((effect) => EFFECT_TEXTS[effect]).join(", ")}`).sort();
  // Why: The JSON writes "start the AliveCheckTimer again" for the restart of a running timer; the code starts it the same way.
  assert.deepEqual(codeRows, specRows.map((row) => row.replace("start the AliveCheckTimer again", "start the AliveCheckTimer")));
  assert.deepEqual([...ALIVE_CHECK_STATE_MACHINE.states].sort(), [...SPEC_MACHINE.states].sort());
  assert.deepEqual([...ALIVE_CHECK_STATE_MACHINE.finalStates], SPEC_MACHINE.finalStates);
  assert.equal(ALIVE_CHECK_STATE_MACHINE.initial, SPEC_MACHINE.transitions.find((row) => row.source === "initial").target);
  for (const cell of SPEC_MACHINE.unhandled) assert.equal(aliveCheckTransitionOf(cell.source, cell.trigger), null, `${cellKeyOf(cell)} is ${cell.handling}`);
});

// Spec: IMPS-722
test("should find a cell for every pair of a state and an event of the AliveCheckStateMachine", () => {
  assert.deepEqual(pairsWithoutCellOf(SPEC_MACHINE), []);
  assert.equal(cellsOf(SPEC_MACHINE).length, 24, "15 transitions and 9 ignore cells");
});

// Spec: FR-1208, FR-1213
test("aliveCheckEventOf should map waiting to WaitingActivityPosted, and reading and working to BusyActivityPosted", () => {
  assert.deepEqual(["reading", "working", "waiting"].map(aliveCheckEventOf), ["BusyActivityPosted", "BusyActivityPosted", "WaitingActivityPosted"]);
});

// Section: the cells of the AliveCheckStateMachine

// Why: The posts that put the machine of session "s1" in each state; a machine starts at the first post of the session (IMPS-722).
const ARRANGE = Object.freeze({
  Idle: (fixture) => fixture.checks.dispatch({ trigger: "WaitingActivityPosted", session: "s1" }),
  Counting: (fixture) => fixture.checks.dispatch({ trigger: "BusyActivityPosted", session: "s1" }),
  Asking: (fixture) => {
    ARRANGE.Counting(fixture);
    fixture.clock.advance(ALIVE_CHECK_AFTER_MS);
  },
  Unresponsive: (fixture) => {
    ARRANGE.Asking(fixture);
    fixture.clock.advance(ALIVE_REPLY_TIMEOUT_MS);
  },
});

// Summary: actOn shall raise the event of a cell on the machine of "s1": a timer event from its running timer, else straight.
// @purity non-pure
function actOn(fixture, trigger, streamLines) {
  const timerName = TIMER_OF_EVENT[trigger];
  if (timerName && fixture.clock.pendingTimes().has(timerName)) {
    fixture.clock.advance(fixture.clock.pendingTimes().get(timerName) - fixture.clock.now());
    return;
  }
  const event = { trigger, session: "s1" };
  if (trigger === "SessionWatchOpened") event.writeLine = (line) => streamLines.push(line);
  fixture.checks.dispatch(event);
}

// Spec: FR-1207, FR-1208, FR-1209, FR-1210, FR-1213, IMPS-722, IMPS-724
for (const cell of cellsOf(SPEC_MACHINE)) {
  test(cellTitleOf("AliveCheckStateMachine", cell), () => {
    const fixture = aliveChecksWithLog();
    ARRANGE[cell.source](fixture);
    assert.equal(fixture.checks.stateOf("s1"), cell.source, "the arrangement reaches the source state");
    fixture.clock.advance(10);
    fixture.heard.splice(0);
    const timersBefore = fixture.clock.pendingTimes();
    const streamLines = [];
    actOn(fixture, cell.trigger, streamLines);
    assert.equal(fixture.checks.stateOf("s1"), cell.target);
    const parts = cell.effect === "" ? [] : cell.effect.split(", ");
    const expectedTimers = new Map(timersBefore);
    const expectedHeard = [];
    const expectedStream = [];
    if (TIMER_OF_EVENT[cell.trigger] && cell.handling === null) expectedTimers.delete(TIMER_OF_EVENT[cell.trigger]);
    for (const part of parts) {
      const timerStep = /^(start|clear) the (\w+)(?: again)?$/.exec(part);
      if (timerStep) {
        if (timerStep[1] === "clear") expectedTimers.delete(timerStep[2]);
        else expectedTimers.set(timerStep[2], fixture.clock.now() + TIMER_DELAYS[timerStep[2]]);
      } else if (part === EFFECT_TEXTS.writeCheckOnSessionStreams) expectedHeard.push("session s1");
      else if (part === EFFECT_TEXTS.writeCheckOnNewStream) expectedStream.push("AliveCheckRequested");
      else if (part === EFFECT_TEXTS.raiseAliveReplyMissed) expectedHeard.push("missed s1");
      else assert.fail(`no check for the effect part "${part}"`);
    }
    assert.deepEqual(fixture.heard, expectedHeard);
    assert.deepEqual(streamLines, expectedStream);
    assert.deepEqual(fixture.clock.pendingTimes(), expectedTimers, "the timers after the cell");
  });
}

// Spec: IMPS-722
test("AliveCheckStateMachine: given a session with no post, when a timer event or SessionWatchOpened comes, then no machine starts", () => {
  const fixture = aliveChecksWithLog();
  fixture.checks.dispatch({ trigger: "SessionWatchOpened", session: "s1", writeLine: () => assert.fail("no line") });
  fixture.checks.dispatch({ trigger: "AliveCheckTimerExpired", session: "s1" });
  assert.equal(fixture.checks.stateOf("s1"), "Ended");
});

// Spec: IMPS-722
test("AliveCheckStateMachine: given an ended machine, when the session posts again, then a new machine starts in Idle and counts", () => {
  const fixture = aliveChecksWithLog();
  ARRANGE.Counting(fixture);
  fixture.checks.dispatch({ trigger: "SessionDropped", session: "s1" });
  fixture.checks.dispatch({ trigger: "BusyActivityPosted", session: "s1" });
  assert.equal(fixture.checks.stateOf("s1"), "Counting");
  fixture.clock.advance(ALIVE_CHECK_AFTER_MS);
  assert.deepEqual(fixture.heard, ["session s1"]);
});

// Spec: IMPS-722
test("given two sessions, when only one stays busy, then each session has its own machine and its own check", () => {
  const fixture = aliveChecksWithLog();
  fixture.checks.dispatch({ trigger: "BusyActivityPosted", session: "a" });
  fixture.checks.dispatch({ trigger: "BusyActivityPosted", session: "b" });
  fixture.checks.dispatch({ trigger: "WaitingActivityPosted", session: "b" });
  fixture.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual([fixture.checks.stateOf("a"), fixture.checks.stateOf("b"), fixture.heard], ["Unresponsive", "Idle", ["session a", "missed a"]]);
});

// Section: the alive check on one Loaded Board

// Summary: loadedBoard shall return a Loaded Board "plan" with a Page, a fake clock, and the Events of server.log.
// @purity non-pure
function loadedBoard(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-alive-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const { config } = parseConfig(["--data-root", folder, "--screenshot-dir", path.join(folder, "shots")], os.tmpdir(), folder);
  const clock = fakeClock(START_MS);
  const log = [];
  const events = createEventSink({ write: (line) => log.push(JSON.parse(line)), nowMs: clock.now, secrets: [] });
  const catalog = createBoardCatalog(folder, clock.now);
  let counter = 1;
  const host = createHostBoards({
    catalog, config, events, clock, ports: BOARD_SERVER_PORTS,
    onEmpty: () => {},
    debugLog: { write: () => {} },
    nonce: () => { counter += 1; return counter; },
    newId: () => { counter += 1; return `new-${counter}`; },
  });
  host.start();
  host.create({ id: "plan", title: "Plan" });
  host.open("plan", {});
  const session = host.sessionFor("plan");
  const signals = [];
  session.addPage("page-0001", (type, data) => { if (type === "signalChanged") signals.push(data.signal); }, true, () => {});
  return { session, clock, log, signals };
}

// Summary: watch shall open a watch stream of `sessionKey` and return the Event names that the stream gets.
// @purity non-pure
function watch(session, name, sessionKey) {
  const lines = [];
  const stream = session.openWatch(name, sessionKey, (line) => lines.push(JSON.parse(line).event), () => {});
  return { lines, close: stream.close };
}

// Spec: SCN-624, FR-1208, IMPS-724
test("SCN-624: The alive check after a time with no call", (t) => {
  const { session, clock, log, signals } = loadedBoard(t);
  const watchA = watch(session, "wb-a", "A");
  const watchB = watch(session, "wb-b", "B");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS);
  assert.deepEqual(watchA.lines.filter((name) => name === "AliveCheckRequested"), ["AliveCheckRequested"], "one line on the watch of A");
  assert.deepEqual(watchB.lines.filter((name) => name === "AliveCheckRequested"), [], "no line on the watch of B");
  assert.equal(log.filter((event) => event.event === "AliveCheckRequested").length, 1, "the check is in server.log");
  assert.equal(signals.at(-1), "working", "the Status mark still shows the turning arc");
});

// Spec: SCN-625, FR-1207
test("SCN-625: Tool calls hold off the alive check", (t) => {
  const { session, clock } = loadedBoard(t);
  const watchA = watch(session, "wb-a", "A");
  session.postActivity("A", "working");
  for (let minute = 0; minute < 10; minute += 1) {
    clock.advance(60000);
    session.postActivity("A", "working");
  }
  assert.deepEqual(watchA.lines.filter((name) => name === "AliveCheckRequested"), []);
});

// Spec: SCN-626, FR-1210
test("SCN-626: No answer to the alive check", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  watch(session, "wb-a", "A");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual([session.status().signal, signals.at(-1)], ["unresponsive", "unresponsive"]);
});

// Spec: SCN-627, FR-1213
test("SCN-627: A late answer ends the error mark (on the Board)", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  watch(session, "wb-a", "A");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual(session.postActivity("A", "waiting"), { signal: "waiting" });
  assert.equal(signals.at(-1), "waiting");
});

// Spec: SCN-573, FR-1211
test("given the alive check of A, when A answers working, then the spinner stays and the next check comes after aliveCheckAfterMs", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  const watchA = watch(session, "wb-a", "A");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS);
  session.postActivity("A", "working");
  clock.advance(ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(signals.at(-1), "working", "no error mark after the answer");
  clock.advance(ALIVE_CHECK_AFTER_MS - ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(watchA.lines.filter((name) => name === "AliveCheckRequested").length, 2);
});

// Spec: SCN-628, FR-1209
test("SCN-628: A watch which opens during the alive check", (t) => {
  const { session, clock } = loadedBoard(t);
  watch(session, "wb-b", "B");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS);
  const watchA = watch(session, "wb-a", "A");
  assert.deepEqual(watchA.lines, ["AliveCheckRequested"], "the check comes after the lines that openWatch writes (WatchStarted comes from the Control API first)");
});

// Spec: SCN-629, FR-1210
test("SCN-629: No watch for the alive check", (t) => {
  const { session, clock } = loadedBoard(t);
  watch(session, "wb-b", "B");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(session.status().signal, "unresponsive");
});

// Spec: SCN-630, FR-917
test("SCN-630: A fault before the work of another session (on the Board)", (t) => {
  const { session, clock } = loadedBoard(t);
  watch(session, "wb-a", "A");
  watch(session, "wb-b", "B");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS);
  session.postActivity("B", "working");
  clock.advance(ALIVE_REPLY_TIMEOUT_MS);
  assert.equal(session.status().signal, "unresponsive");
});
