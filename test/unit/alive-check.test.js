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
  ALIVE_CHECK_AFTER_MS, ALIVE_CHECK_STATE_MACHINE, ALIVE_REPLY_TIMEOUT_MS, aliveCheckEventOf, createAliveChecks, createBoardSignal,
} = require(path.join(LIB, "board-signal"));
const { createEventDispatcher } = require(path.join(LIB, "event-dispatcher"));
const { createBoardCatalog } = require(path.join(LIB, "board-folder"));
const { createHostBoards } = require(path.join(LIB, "host-boards"));
const { BOARD_SERVER_PORTS } = require(path.join(LIB, "board-server-ports"));
const { parseConfig } = require(path.join(LIB, "config"));
const { createEventSink } = require(path.join(LIB, "event-sink"));
const { assertMachineCells, cellTitleOf, cellsOf, machineOf } = require("./state-machine-cells");

const SPEC_MACHINE = machineOf("AliveCheckStateMachine");
const START_MS = Date.UTC(2026, 11, 24);
const EFFECT_TEXTS = Object.freeze({
  writeCheckOnSessionStreams: "write `AliveCheckRequested` on each open watch stream of the session",
  writeCheckOnNewStream: "write `AliveCheckRequested` on the new stream after `WatchStarted` and the lines of FR-1125",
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
    callbackFor: (ms) => [...timers.values()].find((timer) => timer.everyMs === null && timer.ms === ms).callback,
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
  const openSessionKeys = new Set();
  const postIdentity = Symbol();
  const checks = createAliveChecks({
    clock, dispatcher: createEventDispatcher(),
    readOpenSessionKeys: () => new Set(openSessionKeys),
    writeCheckToSession: (session) => heard.push(`session ${session}`),
    writeCheckToStream: (writeLine) => writeLine("AliveCheckRequested"),
    raiseToBoardSignal: ({ trigger, session, postIdentity: identity, disposition }) => heard.push(
      trigger === "AliveReplyMissed" ? { session, identity, disposition } : { trigger, session },
    ),
  });
  return { clock, heard, checks, openSessionKeys, postIdentity };
}

// Section: the table of the AliveCheckStateMachine

// Spec: IMPS-722
test("AliveCheckStateMachine: every cell equals the JSON master", () => {
  assertMachineCells(assert, ALIVE_CHECK_STATE_MACHINE);
});

// Spec: FR-1208, FR-1213
test("aliveCheckEventOf should map waiting to WaitingActivityPosted, and reading and working to BusyActivityPosted", () => {
  assert.deepEqual(["reading", "working", "waiting"].map(aliveCheckEventOf), ["BusyActivityPosted", "BusyActivityPosted", "WaitingActivityPosted"]);
});

// Section: the cells of the AliveCheckStateMachine

// Why: The posts that put the machine of session "s1" in each state; a machine starts at the first post of the session (IMPS-722).
const ARRANGE = Object.freeze({
  Idle: (fixture) => fixture.checks.dispatch({ trigger: "WaitingActivityPosted", session: "s1" }),
  Scheduled: (fixture) => fixture.checks.dispatch({ trigger: "BusyActivityPosted", session: "s1", postIdentity: fixture.postIdentity }),
  Asking: (fixture) => {
    ARRANGE.Scheduled(fixture);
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
  if (trigger === "OtherSessionWatchOpened") event.openSessionKeys = new Set(fixture.openSessionKeys);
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
    if (cell.guard === "open streams belong to other sessions only" || cell.trigger === "OtherSessionWatchOpened") {
      fixture.openSessionKeys.add("s2");
    }
    if (cell.guard === "the checked session has an open stream") fixture.openSessionKeys.add("s1");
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
      else if (part.startsWith("raise AliveReplyMissed with ")) {
        expectedHeard.push({ session: "s1", identity: fixture.postIdentity, disposition: part.split(" ").at(-1) });
      } else if (part === "raise UnresponsiveSessionDropped") {
        expectedHeard.push({ trigger: "UnresponsiveSessionDropped", session: "s1" });
      } else assert.fail(`no check for the effect part "${part}"`);
    }
    assert.deepEqual(fixture.heard, expectedHeard);
    assert.deepEqual(streamLines, expectedStream);
    assert.deepEqual(fixture.clock.pendingTimes(), expectedTimers, "the timers after the cell");
  });
}

// Spec: IMPS-722
for (const [trigger, target] of Object.entries({
  SessionWatchOpened: "Ended", OtherSessionWatchOpened: "Ended", AliveCheckTimerExpired: "Ended", AliveReplyTimerExpired: "Ended",
  SessionDropped: "Ended", WaitingActivityPosted: "Idle", BusyActivityPosted: "Scheduled",
})) {
  test(`AliveCheckStateMachine: given a disposed session, when ${trigger} comes, then the session is ${target}`, () => {
    const fixture = aliveChecksWithLog();
    ARRANGE.Scheduled(fixture);
    fixture.checks.dispatch({ trigger: "SessionDropped", session: "s1" });
    const lines = [];
    fixture.checks.dispatch({ trigger, session: "s1", postIdentity: Symbol(), writeLine: (line) => lines.push(line) });
    assert.equal(fixture.checks.stateOf("s1"), target);
    assert.deepEqual([fixture.heard, lines], [[], []]);
    assert.equal(fixture.clock.pendingTimes().size, target === "Scheduled" ? 1 : 0);
  });
}

// Spec: IMPS-722
test("given two sessions, when only one stays busy, then each session has its own machine and its own check", () => {
  const fixture = aliveChecksWithLog();
  fixture.checks.dispatch({ trigger: "BusyActivityPosted", session: "a", postIdentity: fixture.postIdentity });
  fixture.checks.dispatch({ trigger: "BusyActivityPosted", session: "b" });
  fixture.checks.dispatch({ trigger: "WaitingActivityPosted", session: "b" });
  fixture.clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual([fixture.checks.stateOf("a"), fixture.checks.stateOf("b"), fixture.heard], [
    "Unresponsive", "Idle", ["session a", { session: "a", identity: fixture.postIdentity, disposition: "retain" }],
  ]);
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

// Spec: SCN-629, FR-1210, FR-1277
test("SCN-629: Only another session has an open watch stream at the reply deadline", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  const watchB = watch(session, "wb-b", "B");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
  assert.deepEqual(session.postActivity("B", "reading"), { signal: "working" });
  clock.advance(1);
  assert.deepEqual([session.status().signal, signals], ["reading", ["waiting", "working", "reading"]]);
  assert.deepEqual(watch(session, "wb-a", "A").lines, []);
  clock.advance(ALIVE_CHECK_AFTER_MS - 2);
  assert.deepEqual(watchB.lines, []);
  clock.advance(1);
  assert.deepEqual(watchB.lines, ["AliveCheckRequested"]);
});

// Spec: SCN-671, FR-1208, FR-1210, FR-1213
test("SCN-671: A long step prevents a reply", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  const watchA = watch(session, "wb-a", "A");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS - 1);
  assert.deepEqual(watchA.lines, []);
  clock.advance(1);
  assert.deepEqual(watchA.lines, ["AliveCheckRequested"]);
  clock.advance(ALIVE_REPLY_TIMEOUT_MS - 1);
  assert.equal(session.status().signal, "working");
  clock.advance(1);
  assert.equal(session.status().signal, "unresponsive");
  assert.equal(session.status().signal, "unresponsive", "a status read leaves the fault in place");
  assert.deepEqual(session.postActivity("A", "waiting"), { signal: "waiting" });
  assert.deepEqual(signals, ["waiting", "working", "unresponsive", "waiting"]);
});

// Spec: SCN-676, FR-1209, FR-1210
test("SCN-676: The set of sessions with open streams is empty at the deadline", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  const watchA = watch(session, "wb-a", "A");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
  assert.deepEqual(watchA.lines, ["AliveCheckRequested"]);
  watchA.close();
  clock.advance(1);
  assert.equal(session.status().signal, "unresponsive");
  assert.deepEqual(watch(session, "wb-a", "A").lines, ["AliveCheckRequested"]);
  assert.equal(session.status().signal, "unresponsive");
  session.postActivity("A", "waiting");
  assert.deepEqual(signals, ["waiting", "working", "unresponsive", "waiting"]);
});

// Spec: SCN-685, FR-1277, FR-917, FR-1278
test("SCN-685: A new Watcher reveals the active session", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  session.postActivity("A", "working");
  session.postActivity("C", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  session.postActivity("B", "reading");

  const signalCountBeforeWatch = signals.length;
  watch(session, "wb-b", "B");
  assert.equal(session.status().signal, "reading");
  assert.deepEqual(signals.slice(signalCountBeforeWatch), ["reading"]);
  assert.deepEqual(watch(session, "wb-a", "A").lines, []);
  assert.deepEqual(watch(session, "wb-c", "C").lines, []);
});

// Spec: SCN-686, FR-1277, FR-1210
test("SCN-686: An unresponsive session keeps its open stream", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  watch(session, "wb-a", "A");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  session.postActivity("B", "reading");

  watch(session, "wb-b", "B");
  assert.equal(session.status().signal, "unresponsive");
  assert.deepEqual(signals, ["waiting", "working", "unresponsive"]);
  assert.deepEqual(session.postActivity("A", "waiting"), { signal: "reading" });
  assert.equal(signals.at(-1), "reading");
});

// Spec: SCN-677, FR-1209, FR-1210, FR-1277
const DEADLINE_STREAM_CHANGES = [
  ["A opens while B watches", ["B"], (session) => watch(session, "wb-a", "A"), "unresponsive"],
  ["A closes while B watches", ["A", "B"], (session, streams) => streams.get("A").close(), "waiting"],
  ["B opens the only stream", [], (session) => watch(session, "wb-b", "B"), "waiting"],
  ["B closes its only stream", ["B"], (session, streams) => streams.get("B").close(), "unresponsive"],
  ["a keyless stream is the only stream", [], (session) => watch(session, "wb-keyless", null), "unresponsive"],
];

for (const [change, initialSessions, changeStreams, expected] of DEADLINE_STREAM_CHANGES) {
  test(`SCN-677: The deadline uses the open streams at that instant (${change})`, (t) => {
    const { session, clock } = loadedBoard(t);
    const streams = new Map(initialSessions.map((key) => [key, watch(session, `wb-${key.toLowerCase()}`, key)]));
    session.postActivity("A", "working");
    clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS - 1);
    changeStreams(session, streams);
    assert.equal(session.status().signal, "working");
    clock.advance(1);
    assert.equal(session.status().signal, expected);
  });
}

for (const joinFirst of [true, false]) {
  test(`given a matching stream and a reply deadline due together, when ${joinFirst ? "the join" : "the deadline"} runs first, then it determines the miss`, (t) => {
    const { session, clock } = loadedBoard(t);
    watch(session, "wb-b", "B");
    const joinA = () => watch(session, "wb-a", "A");
    if (joinFirst) clock.setTimeout(joinA, ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
    session.postActivity("A", "working");
    clock.advance(ALIVE_CHECK_AFTER_MS);
    if (!joinFirst) clock.setTimeout(joinA, ALIVE_REPLY_TIMEOUT_MS);
    clock.advance(ALIVE_REPLY_TIMEOUT_MS);
    assert.equal(session.status().signal, joinFirst ? "unresponsive" : "waiting");
  });
}

// Spec: SCN-679, FR-1207, FR-1210, FR-1278
test("SCN-679: A superseded deadline and miss cannot change a newer post", () => {
  const clock = fakeClock();
  const dispatcher = createEventDispatcher();
  const identities = [];
  const signals = [];
  const checkTimes = [];
  const checks = createAliveChecks({
    clock, dispatcher,
    readOpenSessionKeys: () => new Set(["A"]),
    writeCheckToSession: () => checkTimes.push(clock.pendingTimes().get("AliveReplyTimer")),
    raiseToBoardSignal: (event) => dispatcher.raiseEvent((stageOutput) => signal.receiveEvent(event, stageOutput)),
  });
  const signal = createBoardSignal({
    dispatcher, onSignalChanged: (value) => signals.push(value),
    raiseToAliveChecks: (event) => dispatcher.raiseEvent((stageOutput) => {
      if (event.trigger === "BusyActivityPosted") identities.push(event.postIdentity);
      checks.receiveEvent(event, stageOutput);
    }),
  });
  const post = { trigger: "ActivityPosted", session: "A", activity: "working" };
  signal.dispatch({ trigger: "BoardWatched" });
  signal.dispatch(post);
  const stale = clock.callbackFor(ALIVE_CHECK_AFTER_MS);
  clock.advance(10);
  signal.dispatch(post);
  assert.notEqual(identities[0], identities[1]);
  stale();
  assert.equal(clock.pendingTimes().get("AliveCheckTimer"), 10 + ALIVE_CHECK_AFTER_MS);
  signal.dispatch({ trigger: "AliveReplyMissed", session: "A", postIdentity: identities[0], disposition: "retain" });
  assert.deepEqual(signals, ["waiting", "working"]);
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual(checkTimes, [10 + ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS], "the reply timer was running at delivery");
  assert.deepEqual(signals, ["waiting", "working", "unresponsive"]);
});

// Spec: SCN-680, FR-1207, FR-1211
test("SCN-680: The Agent waits for a reply from the Person", (t) => {
  const { session, clock, signals } = loadedBoard(t);
  const watchA = watch(session, "wb-a", "A");
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS);
  session.postActivity("A", "working");
  clock.advance(ALIVE_CHECK_AFTER_MS);
  assert.deepEqual(watchA.lines, ["AliveCheckRequested", "AliveCheckRequested"]);
  assert.deepEqual(session.postActivity("A", "waiting"), { signal: "waiting" });
  assert.equal(session.status().signal, "waiting");
  clock.advance(ALIVE_CHECK_AFTER_MS + ALIVE_REPLY_TIMEOUT_MS);
  assert.deepEqual(watchA.lines, ["AliveCheckRequested", "AliveCheckRequested"]);
  assert.deepEqual(signals, ["waiting", "working", "waiting"]);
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
