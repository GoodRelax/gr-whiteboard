"use strict";

// Summary: Tests of the watch of client.js with a fake stream and a fake clock: every cell of the WatchClientStateMachine read
// from state-machines.json, and the printed lines.
// Why: The tests of client.js as a child process are in test/integration/client-commands.test.js (unit tests start no process).

const test = require("node:test");
const assert = require("node:assert/strict");
const { boardPath, createWatchClient, parseArgs, WATCH_EVENTS } = require("../../skills/talk-on-board/scripts/client");
const { WATCH_CLIENT_STATE_MACHINE } = require("../../skills/talk-on-board/scripts/lib/watch-client-state-machine");
const { assertMachineCells } = require("./state-machine-cells");

const SPEC_MACHINE = require("../../docs/data/state-machines.json").stateMachines.find((machine) => machine.name === "WatchClientStateMachine");

const LAST = JSON.stringify({ formatVersion: 2, event: "BoardUnloaded", board: "a", reason: "idle", idleMinutes: 60 });
// Why: The values of `watchRetryWindowMs` and `watchRetryDelayMs` (5.1); the timers are told apart by their durations.
const WATCH_RETRY_WINDOW_MS = 10000;
const WATCH_RETRY_DELAY_MS = 1000;
const TIMER_DURATIONS = Object.freeze({ WatchRetryTimer: WATCH_RETRY_WINDOW_MS, RetryDelayTimer: WATCH_RETRY_DELAY_MS });
const REFUSAL = Object.freeze({ status: 409, text: "{\"errorCode\":\"BoardNotLoaded\",\"problemText\":\"m\"}" });
const REFUSED_LINE = "{\"formatVersion\":2,\"errorCode\":\"BoardNotLoaded\",\"problemText\":\"m\"}";

// Spec: FR-723
// Why: Every Event of 5.6 has `atMs`, also the one that the client prints itself.
function lostAt(atMs) {
  return JSON.stringify({ formatVersion: 2, event: "WatchLost", board: "a", atMs, level: "warn" });
}

// Why: A clock that runs only when a test says so, and a stream that the test drives.
function makeWatch({ readSends = async () => [], openStream } = {}) {
  const printed = [];
  const exits = [];
  const warnings = [];
  const streams = [];
  let now = 0;
  let timers = [];
  const clock = {
    now: () => now,
    monoNowMs: () => now,
    setTimeout(run, ms) {
      const timer = { run, ms, at: now + ms };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      timers = timers.filter((entry) => entry !== timer);
    },
  };
  const client = createWatchClient({
    board: "a",
    openStream: openStream ?? ((board, handlers) => {
      streams.push({ board, ...handlers });
      return () => undefined;
    }),
    readSends, print: (line) => printed.push(line), exit: (code) => exits.push(code), warn: (text) => warnings.push(text), clock,
  });
  return {
    client, printed, exits, warnings, streams,
    stream: () => streams[streams.length - 1],
    now: () => now,
    pass(ms) {
      const until = now + ms;
      for (;;) {
        const next = timers.filter((timer) => timer.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers = timers.filter((timer) => timer !== next);
        now = next.at;
        next.run();
      }
      now = until;
    },
    // Why: Runs the pending timer of the duration at its time at once; false when no such timer runs.
    expire(ms) {
      const timer = timers.find((entry) => entry.ms === ms);
      if (!timer) return false;
      timers = timers.filter((entry) => entry !== timer);
      now = timer.at;
      timer.run();
      return true;
    },
    pendingTimers: () => new Map(Object.entries(TIMER_DURATIONS)
      .map(([name, ms]) => [name, timers.find((timer) => timer.ms === ms)]).filter(([, timer]) => timer).map(([name, timer]) => [name, timer.at])),
  };
}

// Section: the cells of the WatchClientStateMachine

const TO_STATE = Object.freeze({
  Connecting: () => undefined,
  Streaming: (watch) => watch.stream().onOpen(),
  Retrying: (watch) => watch.stream().onEnd(),
});

// Why: How each event reaches the watch: by the handlers of the stream, or by its timer when the timer runs (else straight to dispatch).
const FIRE_EVENT = Object.freeze({
  StreamOpened: (watch) => watch.stream().onOpen(),
  LastLineReceived: (watch) => watch.stream().onLine(LAST),
  StreamBroken: (watch) => watch.stream().onEnd(),
  ConnectRefused: (watch) => watch.stream().onRefused(REFUSAL),
  WatchRetryTimerExpired: (watch) => watch.expire(WATCH_RETRY_WINDOW_MS) || watch.client.dispatch("WatchRetryTimerExpired"),
  RetryDelayExpired: (watch) => watch.expire(WATCH_RETRY_DELAY_MS) || watch.client.dispatch("RetryDelayExpired"),
});

// Summary: fireWatchClientEvent shall put a watch in `source`, move the clock 10 ms, raise `trigger`, and return what the checks need.
function fireWatchClientEvent(source, trigger) {
  const watch = makeWatch();
  watch.client.start();
  TO_STATE[source](watch);
  assert.equal(watch.client.state(), source, "the watch is in the source state");
  watch.pass(10);
  const before = { timers: watch.pendingTimers(), streamCount: watch.streams.length };
  assert.ok(FIRE_EVENT[trigger], `no driver for the event ${trigger}`);
  FIRE_EVENT[trigger](watch);
  return { watch, before };
}

// Summary: timersWithout shall return the timers of `timers` without the named ones.
function timersWithout(timers, names) {
  return new Map([...timers].filter(([name]) => !names.includes(name)));
}

// Why: Each effect of state-machines.json, word for word, with its check; an effect that is not here fails the test.
// "print WatchStarted" prints nothing of the client's own: the Board Server writes the line, and the client prints it as it comes.
const WATCH_CLIENT_EFFECT_CHECKS = Object.freeze({
  "print WatchStarted": ({ watch, before }) => {
    assert.deepEqual([watch.printed, watch.exits, watch.streams.length], [[], [], before.streamCount]);
    assert.deepEqual(watch.pendingTimers(), before.timers);
  },
  "clear the WatchRetryTimer": ({ watch, before }) => {
    assert.deepEqual([watch.printed, watch.exits], [[], []]);
    assert.deepEqual(watch.pendingTimers(), timersWithout(before.timers, ["WatchRetryTimer"]));
  },
  "print the last line, exit 0": ({ watch }) => {
    assert.deepEqual([watch.printed, watch.exits], [[LAST], [0]]);
    assert.equal(watch.pendingTimers().size, 0, "no timer runs after the end");
  },
  "start the WatchRetryTimer and the RetryDelayTimer": ({ watch }) => {
    assert.deepEqual(watch.pendingTimers(), new Map([["WatchRetryTimer", watch.now() + WATCH_RETRY_WINDOW_MS], ["RetryDelayTimer", watch.now() + WATCH_RETRY_DELAY_MS]]));
    assert.deepEqual([watch.printed, watch.exits], [[], []]);
  },
  "start the RetryDelayTimer": ({ watch, before }) => {
    assert.deepEqual(watch.pendingTimers(), new Map([...before.timers, ["RetryDelayTimer", watch.now() + WATCH_RETRY_DELAY_MS]]));
    assert.deepEqual([watch.printed, watch.exits], [[], []]);
  },
  "print the error line, exit 1": ({ watch }) => {
    assert.deepEqual([watch.printed, watch.exits], [[REFUSED_LINE], [1]]);
    assert.equal(watch.pendingTimers().size, 0, "no timer runs after the end");
  },
  "print WatchLost, exit 1": ({ watch }) => {
    assert.deepEqual([watch.printed, watch.exits], [[lostAt(watch.now())], [1]]);
    assert.equal(watch.pendingTimers().size, 0, "no timer runs after the end");
  },
  "open the stream again": ({ watch, before }) => {
    assert.equal(watch.streams.length, before.streamCount + 1);
    assert.deepEqual(watch.pendingTimers(), timersWithout(before.timers, ["RetryDelayTimer"]), "the delay timer ran out");
    assert.deepEqual([watch.printed, watch.exits], [[], []]);
  },
});

function cellNameOf(cell) {
  const outcome = cell.handling ? cell.handling : `-> ${cell.target}`;
  return `WatchClientStateMachine: given ${cell.source}, when ${cell.trigger}, then ${outcome}`;
}

// Spec: FR-219, FR-723, IMPS-305, IMPS-306, IMPS-307, IMPS-308
for (const cell of [...SPEC_MACHINE.transitions.filter((row) => row.source !== "initial"), ...SPEC_MACHINE.unhandled]) {
  test(cellNameOf(cell), () => {
    const { watch, before } = fireWatchClientEvent(cell.source, cell.trigger);
    if (cell.handling) {
      assert.ok(["ignore", "error"].includes(cell.handling), `no check for the handling ${cell.handling}`);
      assert.deepEqual([watch.client.state(), watch.printed, watch.exits, watch.streams.length], [cell.source, [], [], before.streamCount]);
      assert.equal(watch.warnings.length, cell.handling === "error" ? 1 : 0, "an error cell writes one warning");
      assert.deepEqual(watch.pendingTimers(), before.timers, "the timers stay as they were");
      return;
    }
    assert.deepEqual([watch.client.state(), watch.warnings], [cell.target, []]);
    const check = WATCH_CLIENT_EFFECT_CHECKS[cell.effect];
    assert.ok(check, `no check for the effect "${cell.effect}"`);
    check({ watch, before });
  });
}

// Spec: FR-219, IMPS-305
test("WatchClientStateMachine: given the initial pseudostate, when the watch is made, then Connecting", () => {
  const watch = makeWatch();
  assert.equal(watch.client.state(), SPEC_MACHINE.transitions.find((row) => row.source === "initial").target);
});

// Spec: FR-219, FR-723, IMPS-305, IMPS-306, IMPS-307, IMPS-308
test("should find a cell for every pair of a state that is not final and an event of the WatchClientStateMachine", () => {
  const cells = [...SPEC_MACHINE.transitions, ...SPEC_MACHINE.unhandled].filter((cell) => cell.source !== "initial");
  const pairs = new Set(cells.map((cell) => `${cell.source} ${cell.trigger}`));
  const states = SPEC_MACHINE.states.filter((state) => !SPEC_MACHINE.finalStates.includes(state));
  assert.deepEqual([...new Set(cells.map((cell) => cell.trigger))].sort(), Object.keys(FIRE_EVENT).sort());
  assert.equal(pairs.size, states.length * Object.keys(FIRE_EVENT).length, "every pair has a cell");
  assert.equal(cells.length, 18, "10 transitions, 4 ignore cells, and 4 error cells");
});

// Spec: FR-219, FR-723, IMPS-305, IMPS-306, IMPS-307, IMPS-308
test("should hold in the WatchClientStateMachine table every cell of state-machines.json", () => {
  assertMachineCells(assert, WATCH_CLIENT_STATE_MACHINE);
});

// Section: the retry of a broken stream

// Spec: IMPS-306
test("given a broken stream, when 1 s passes, then the watch opens the stream again", () => {
  const watch = makeWatch();
  watch.client.start();
  watch.stream().onOpen();
  watch.stream().onEnd();
  watch.pass(1000);
  assert.equal(watch.streams.length, 2);
});

// Spec: IMPS-306, IMPS-307, FR-723
test("given a connection attempt that throws, the watch retries and exits with WatchLost", () => {
  let attemptCount = 0;
  const watch = makeWatch({
    openStream() {
      attemptCount += 1;
      throw new RangeError("invalid port");
    },
  });

  watch.client.start();
  assert.equal(watch.client.state(), "Retrying");
  watch.pass(WATCH_RETRY_DELAY_MS);
  assert.equal(attemptCount, 2);
  assert.deepEqual(watch.exits, []);
  watch.pass(WATCH_RETRY_WINDOW_MS - WATCH_RETRY_DELAY_MS);
  assert.deepEqual([watch.printed, watch.exits, watch.warnings], [[lostAt(WATCH_RETRY_WINDOW_MS)], [1], []]);
});

// Spec: IMPS-306, IMPS-307
test("given a retried stream, when the Board Server replies 503, then the watch counts it as a broken stream and tries again", () => {
  const watch = makeWatch();
  watch.client.start();
  watch.stream().onOpen();
  watch.stream().onEnd();
  watch.pass(1000);
  watch.stream().onRefused({ status: 503, text: "{}" });
  watch.pass(1000);
  assert.equal(watch.streams.length, 3, "a 503 is a broken stream, not a refusal");
});

// Summary: watchRecoveredAfterBreak shall return a watch whose stream broke, was tried again twice, and opened again 20 s ago.
function watchRecoveredAfterBreak() {
  const watch = makeWatch();
  watch.client.start();
  watch.stream().onOpen();
  watch.stream().onEnd();
  watch.pass(1000);
  watch.stream().onRefused({ status: 503, text: "{}" });
  watch.pass(1000);
  watch.stream().onOpen();
  watch.pass(20000);
  return watch;
}

// Spec: IMPS-306, IMPS-308
test("given a broken stream, when a stream opens again within the window, then the retry window stops", () => {
  const watch = watchRecoveredAfterBreak();
  assert.deepEqual([watch.client.state(), watch.exits], ["Streaming", []], "the retry timer stopped");
});

// Spec: IMPS-306, IMPS-308, FR-723
test("given a stream that stays broken, when 10 s of tries pass, then the watch prints WatchLost, exits with 1, and runs nothing more", () => {
  const watch = watchRecoveredAfterBreak();
  watch.stream().onEnd();
  for (let second = 0; second < 9; second += 1) {
    watch.pass(1000);
    watch.stream().onEnd();
  }
  assert.deepEqual(watch.exits, []);
  watch.pass(1000);
  assert.deepEqual([watch.printed, watch.exits], [[lostAt(32000)], [1]]);
  const tries = watch.streams.length;
  watch.pass(60000);
  assert.equal(watch.streams.length, tries, "nothing runs after the end");
});

// Section: the printed lines

const STARTED_LINE = "{\"formatVersion\":2,\"event\":\"WatchStarted\",\"board\":\"a\",\"watcherName\":\"x-2\",\"atMs\":1}";

// Spec: FR-715, FR-1208, FR-1209
test("given an AliveCheckRequested on the stream, when the watch receives it and reconnects, then the line prints unchanged and Sends still recover", async () => {
  const asked = [];
  const kept = { seq: 1, atMs: 5, sentContent: { event: "MessagesSent", board: "a", messages: [], boardChanges: [] } };
  const watch = makeWatch({ readSends: async (board) => { asked.push(board); return [kept]; } });
  watch.client.start();
  watch.stream().onOpen();
  watch.stream().onLine(STARTED_LINE);
  const line = "{\"formatVersion\":2,\"event\":\"AliveCheckRequested\",\"board\":\"a\",\"atMs\":6,\"level\":\"info\"}";
  const followingLine = "{\"formatVersion\":2,\"event\":\"DrawingAdded\",\"board\":\"a\",\"atMs\":7,\"level\":\"info\"}";
  watch.stream().onLine(line);
  watch.stream().onLine(followingLine);
  assert.deepEqual(watch.printed, [STARTED_LINE, line, followingLine]);
  assert.deepEqual(asked, []);
  watch.stream().onEnd();
  watch.pass(1000);
  watch.stream().onOpen();
  watch.stream().onLine(STARTED_LINE.replace('"atMs":1', '"atMs":8'));
  await new Promise(setImmediate);
  assert.deepEqual(asked, ["a"]);
  assert.deepEqual(JSON.parse(watch.printed.at(-1)), {
    formatVersion: 2, event: "MessagesSent", board: "a", atMs: 5, level: "info", messageCount: 0, changeCount: 0,
    nextCall: "read_messages sentAtMs=5 board=a",
  });
  assert.deepEqual([watch.client.state(), watch.exits], ["Streaming", []]);
});

// Spec: FR-715, section 5.6
test("given the Monitor list of section 5.6, then WATCH_EVENTS contains exactly its Events", () => {
  const monitorEvents = new Set([
    "ServerStarted", "ServerStopped", "ServerFailed", "MessagesSent", "MessageReceived", "MessageEdited",
    "DrawingAdded", "PageJoined", "PageLeft", "AnswerFailed", "SaveFailed", "FileRefused",
    "BoardFileSetAside", "CaPortFailed", "WatchStarted", "BoardIdChanged", "BoardUnloaded",
    "WatchLost", "WatchReplaced", "AliveCheckRequested",
  ]);
  assert.ok(Array.isArray(WATCH_EVENTS));
  assert.ok(Object.isFrozen(WATCH_EVENTS));
  assert.equal(WATCH_EVENTS.length, monitorEvents.size);
  assert.deepEqual(new Set(WATCH_EVENTS), monitorEvents);
});

// Spec: FR-715, section 5.6
test("given Events outside the Monitor list, when the watch receives them, then the watch prints no lines", () => {
  const watch = makeWatch();
  watch.client.start();
  watch.stream().onOpen();
  for (const event of [
    "LanModeStarted", "LanModeFailed", "ServerCertEnded", "BoardUnloadScheduled", "AnswerQueued",
    "AnswerPosted", "JobRetried", "OperationApplied", "OperationFailed", "OperationUndone",
    "BoardLoaded", "BoardArchived", "BoardDeleted",
  ]) {
    watch.stream().onLine(JSON.stringify({ formatVersion: 2, event, board: "a", atMs: 2, level: "info" }));
  }
  assert.deepEqual(watch.printed, []);
});

// Summary: watchOverRename shall run a watch through WatchStarted, an event outside the Monitor list, a Send, a rename of the
// Board, a retry, and a second WatchStarted, and return it.
function watchOverRename() {
  const watch = makeWatch();
  watch.client.start();
  const { onOpen, onLine } = watch.stream();
  onOpen();
  onLine(STARTED_LINE);
  onLine(JSON.stringify({ formatVersion: 2, event: "OperationApplied", board: "a", opId: 1 }));
  onLine("no json");
  onLine(JSON.stringify({ formatVersion: 2, event: "MessagesSent", board: "a", atMs: 5, messages: [{ id: "m", text: "secret", to: ["x", "y"] }, { id: "n", text: "t", to: ["y"] }], boardChanges: [{}] }));
  onLine(JSON.stringify({ formatVersion: 2, event: "BoardIdChanged", board: "b", oldBoardId: "a", atMs: 6 }));
  onLine(JSON.stringify({ formatVersion: 2, event: "MessagesSent", atMs: 7, messages: [], boardChanges: [] }));
  watch.stream().onEnd();
  watch.pass(1000);
  watch.stream().onOpen();
  watch.stream().onLine(STARTED_LINE);
  return watch;
}

// Spec: FR-145, FR-716
test("should print the line WatchStarted as it comes, and only once over a retry", () => {
  const watch = watchOverRename();
  assert.equal(watch.printed[0], STARTED_LINE);
  assert.equal(watch.printed.filter((line) => line.includes("WatchStarted")).length, 1);
});

// Spec: FR-715, FR-737
test("given a Send on the stream, when the watch prints it, then it prints the short line with the counts, the next call, and the names", () => {
  const watch = watchOverRename();
  assert.equal(watch.printed[1],
    "{\"formatVersion\":2,\"event\":\"MessagesSent\",\"board\":\"a\",\"atMs\":5,\"level\":\"info\",\"messageCount\":2,\"changeCount\":1,\"nextCall\":\"read_messages sentAtMs=5 board=a\",\"to\":[\"x\",\"y\"]}");
});

// Spec: FR-737
test("should print no Event outside the Monitor list and no line that is not JSON", () => {
  const watch = watchOverRename();
  assert.equal(watch.printed.length, 4);
  assert.equal(watch.printed.some((line) => line.includes("OperationApplied") || line === "no json"), false);
});

// Spec: FR-715, IMPS-306
test("given a rename of the Board, when the stream is tried again, then the watch asks for the new ID", () => {
  const watch = watchOverRename();
  assert.equal(watch.stream().board, "b", "a retry after a rename asks for the new ID");
});

// Spec: FR-715, FR-737
test("given a rename of the Board, when the watch goes on, then it prints BoardIdChanged and names the new ID in a later Send", () => {
  const watch = watchOverRename();
  assert.deepEqual(watch.printed.slice(2), [
    "{\"formatVersion\":2,\"event\":\"BoardIdChanged\",\"board\":\"b\",\"oldBoardId\":\"a\",\"atMs\":6}",
    "{\"formatVersion\":2,\"event\":\"MessagesSent\",\"board\":\"b\",\"atMs\":7,\"level\":\"info\",\"messageCount\":0,\"changeCount\":0,\"nextCall\":\"read_messages sentAtMs=7 board=b\"}",
  ]);
});

// Summary: watchWithMissedSends shall run a watch that printed the Send at 200, broke, and opened again at 400 with kept Sends
// at 50, 200, 300, 310, and 500, and return it after the kept Sends were read.
// Why: The wait is for the promise of `readSends`, which the watch resolves on the next turn of the event loop.
async function watchWithMissedSends() {
  const kept = [];
  const asked = [];
  const watch = makeWatch({ readSends: async (board) => { asked.push(board); return kept; } });
  const line = (event, atMs, extra = {}) => JSON.stringify({ formatVersion: 2, event, board: "a", atMs, ...extra });
  const send = (atMs) => ({ seq: atMs, atMs, sentContent: { event: "MessagesSent", board: "a", messages: [{ id: "m", text: "t", to: ["x"] }], boardChanges: [] } });
  const sentAt = () => watch.printed.map((text) => JSON.parse(text)).filter((event) => event.event === "MessagesSent").map((event) => event.atMs);
  watch.client.start();
  watch.stream().onOpen();
  watch.stream().onLine(line("WatchStarted", 100, { watcherName: "x" }));
  watch.stream().onLine(line("MessagesSent", 200, send(200).sentContent));
  const askedAtFirstStart = [...asked];
  kept.push(send(50), send(200), send(300), send(310), send(500));
  watch.stream().onEnd();
  watch.pass(1000);
  watch.stream().onOpen();
  watch.stream().onLine(line("WatchStarted", 400, { watcherName: "x" }));
  watch.stream().onLine(line("MessagesSent", 500, send(500).sentContent));
  await new Promise(setImmediate);
  return { watch, asked, askedAtFirstStart, sentAt, line };
}

// Spec: FR-715, IMPS-306, IMPS-337, FR-1030, IMPS-579
test("given Sends that came while the stream was broken, when the stream opens again, then the watch prints each of them once", async () => {
  const { watch, asked, askedAtFirstStart, sentAt, line } = await watchWithMissedSends();
  assert.deepEqual(askedAtFirstStart, [], "the first start asks for no old Send");
  assert.deepEqual([asked, sentAt()], [["a"], [200, 500, 300, 310]]);
  assert.deepEqual(JSON.parse(watch.printed.at(-1)), { formatVersion: 2, event: "MessagesSent", board: "a", atMs: 310, level: "info", messageCount: 1, changeCount: 0, to: ["x"], nextCall: "read_messages sentAtMs=310 board=a" });
  watch.stream().onEnd();
  watch.pass(1000);
  watch.stream().onOpen();
  watch.stream().onLine(line("WatchStarted", 600, { watcherName: "x" }));
  await new Promise(setImmediate);
  assert.equal(sentAt().length, 4, "a Send is never told twice");
});

// Spec: FR-1030, FR-1125, FR-1209, IMPS-579, SCN-456
test("given replay and recovery in either order, when two Sends share a time, then each prints once before the alive check", async () => {
  const kept = ["one", "two"].map((name, index) => ({
    seq: index + 1, atMs: 5,
    sentContent: { event: "MessagesSent", messages: [{ id: name, text: name, to: [name] }], boardChanges: [] },
  }));
  const check = JSON.stringify({ formatVersion: 2, event: "AliveCheckRequested", board: "a", atMs: 8, level: "info" });
  for (const firstSource of ["stream", "request"]) {
    const reply = Promise.resolve(kept);
    const watch = makeWatch({ readSends: () => reply });
    watch.client.start();
    watch.stream().onOpen();
    watch.stream().onLine(STARTED_LINE);
    watch.stream().onEnd();
    watch.pass(WATCH_RETRY_DELAY_MS);
    watch.stream().onOpen();
    watch.stream().onLine(STARTED_LINE.replace('"atMs":1', '"atMs":8'));
    if (firstSource === "request") await reply;
    for (const { atMs, sentContent } of kept) {
      watch.stream().onLine(JSON.stringify({ formatVersion: 2, ...sentContent, board: "a", atMs, level: "info" }));
    }
    watch.stream().onLine(check);
    await reply;
    const printed = watch.printed.map((line) => JSON.parse(line));
    assert.deepEqual(printed.map((event) => event.event),
      ["WatchStarted", "MessagesSent", "MessagesSent", "AliveCheckRequested"], firstSource);
    assert.deepEqual(printed.slice(1, 3).map((event) => event.to), [["one"], ["two"]], firstSource);
    assert.equal(watch.printed.at(-1), check);
  }
});

// Spec: IMPS-580, FR-716
test("given a retry, when the Board Server sends WatchStarted again, then the watch prints no second WatchStarted", async () => {
  const { watch } = await watchWithMissedSends();
  assert.equal(watch.printed.filter((text) => text.includes("WatchStarted")).length, 1);
});

// Spec: FR-715
test("given Sends of the broken time that cannot be read, when the stream opens again, then the watch goes on with one warning", async () => {
  const watch = makeWatch({ readSends: async () => { throw new Error("no reply"); } });
  watch.client.start();
  for (const atMs of [1, 2]) {
    watch.stream().onOpen();
    watch.stream().onLine(JSON.stringify({ formatVersion: 2, event: "WatchStarted", board: "a", watcherName: "x", atMs }));
    if (atMs === 1) watch.stream().onEnd();
    watch.pass(1000);
  }
  await new Promise(setImmediate);
  assert.deepEqual([watch.client.state(), watch.printed.length, watch.warnings.length, watch.exits], ["Streaming", 1, 1, []]);
});

// Spec: FR-078
test("should put the field board in the watch line of a Send", () => {
  const watch = makeWatch();
  watch.client.start();
  watch.stream().onOpen();
  watch.stream().onLine(JSON.stringify({ formatVersion: 2, event: "MessagesSent", board: "a", atMs: 5, messages: [], boardChanges: [] }));
  assert.equal(JSON.parse(watch.printed[0]).board, "a");
});

// Section: the flags

// Spec: IMPS-297
test("parseArgs should take the Board, the name, the session, and the port from the flags, with the Board default", () => {
  const args = parseArgs(["watch", "--board", "sales", "--watcher-name", "x", "--session", "k", "--control-port", "5"]);
  assert.deepEqual([args.command, args.board, args.watcherName, args.session, args.port], ["watch", "sales", "x", "k", 5]);
  assert.equal(parseArgs(["say"]).board, "default");
});

// Spec: IMPS-297
test("boardPath should keep the Board ID in its place in the path", () => {
  assert.equal(boardPath({ board: "../x?y" }, "/answer"), "/v1/boards/..%2Fx%3Fy/answer");
});
