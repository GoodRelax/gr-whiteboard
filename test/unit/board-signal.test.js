"use strict";

// Summary: Tests of the BoardSignalStateMachine of the Board Server: the table against state-machines.json, every cell, the race of ADR-54,
// and the state `unresponsive` of a session (FR-1210).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { BOARD_SIGNAL_STATE_MACHINE, createBoardSignal, isActivity, signalOf, transitionOf } = require(path.join(LIB, "board-signal"));
const { createEventDispatcher } = require(path.join(LIB, "event-dispatcher"));

const { assertMachineCells, cellTitleOf, cellsOf, machineOf } = require("./state-machine-cells");
const SPEC_MACHINE = machineOf("BoardSignalStateMachine");

function boardSignal() {
  const sent = [];
  const errors = [];
  const raised = [];
  const machine = createBoardSignal({
    dispatcher: createEventDispatcher(),
    onSignalChanged: (signal) => sent.push(signal),
    onStateError: (eventName, stateName) => errors.push(`${eventName} ${stateName}`),
    raiseToAliveChecks: (event) => raised.push(event),
  });
  function miss(session, disposition = "retain") {
    const postIdentity = raised.findLast((event) => event.session === session && event.trigger === "BusyActivityPosted").postIdentity;
    machine.dispatch({ trigger: "AliveReplyMissed", session, postIdentity, disposition });
    return postIdentity;
  }
  return { machine, sent, errors, raised, miss };
}

// Why: Some candidate priorities can only be exercised at the selector. For example, dropping a session cannot raise the Signal.
function boardSignalCellSetupOf(cell) {
  const priority = /highest priority is (\w+)$/.exec(cell.guard)?.[1];
  const postIdentity = Symbol();
  const entries = new Map();
  const event = { trigger: cell.trigger, session: "s1" };
  switch (cell.trigger) {
    case "ActivityPosted":
      event.activity = priority === "unresponsive" ? "waiting" : priority ?? "working";
      if (priority === "unresponsive") entries.set("s2", { activity: "unresponsive" });
      break;
    case "AliveReplyMissed":
      entries.set("s1", { activity: "working", postIdentity });
      event.postIdentity = cell.guard.startsWith("current post") ? postIdentity : Symbol();
      event.disposition = priority && priority !== "unresponsive" ? "remove" : "retain";
      if (event.disposition === "remove") entries.set("s2", { activity: priority });
      break;
    case "WatcherDropped":
    case "UnresponsiveSessionDropped":
      entries.set("s1", { activity: signalOf(cell.source), postIdentity });
      if (priority) entries.set("s2", { activity: priority });
      break;
    case "BoardWatched":
      if (priority) entries.set("s1", { activity: priority });
      break;
  }
  return { entries, event };
}

for (const cell of cellsOf(SPEC_MACHINE)) {
  test(cellTitleOf("BoardSignalStateMachine", cell), () => {
    const { entries: sessionStates, event } = boardSignalCellSetupOf(cell);
    const statesBefore = new Map(sessionStates);
    const selected = transitionOf(cell.source, event, sessionStates);
    assert.deepEqual(sessionStates, statesBefore);
    if (cell.handling) assert.equal(selected, null);
    else assert.deepEqual([selected.target, selected.guard ?? "", selected.effect], [cell.target, cell.guard, cell.effect]);
  });
}

test("BoardSignalStateMachine: every cell equals the JSON master and the initial Signal is unwatched", () => {
  assertMachineCells(assert, BOARD_SIGNAL_STATE_MACHINE);
  const { machine } = boardSignal();
  assert.deepEqual([machine.state(), machine.signal()], [BOARD_SIGNAL_STATE_MACHINE.initial, "unwatched"]);
});

// Section: the activities of the sessions

// Spec: FR-417
test("isActivity should accept only reading, working, and waiting", () => {
  for (const value of ["reading", "working", "waiting"]) assert.equal(isActivity(value), true, value);
  for (const value of ["none", "unwatched", "", null, undefined, "Working"]) assert.equal(isActivity(value), false, String(value));
});

// Spec: FR-227, FR-418, IMPS-59
test("given an activity posted to an unwatched Board, when the first Watcher comes, then the Signal shows the activity", () => {
  const { machine, sent } = boardSignal();
  machine.dispatch({ trigger: "ActivityPosted", session: "s1", activity: "reading" });
  assert.deepEqual([machine.signal(), sent], ["unwatched", []], "no Page hears an activity of an unwatched Board");
  machine.dispatch({ trigger: "BoardWatched" });
  assert.deepEqual([machine.state(), sent], ["Reading", ["reading"]]);
});

// Spec: FR-227
test("given a Board with no reading or working session, when the first Watcher comes, then the Signal is waiting", () => {
  const { machine, sent } = boardSignal();
  machine.dispatch({ trigger: "BoardWatched" });
  assert.deepEqual([machine.signal(), sent], ["waiting", ["waiting"]]);
});

// Spec: FR-917, ADR-54
test("should not let the waiting of one session hide the working of another session", () => {
  const { machine, sent } = boardSignal();
  machine.dispatch({ trigger: "BoardWatched" });
  machine.dispatch({ trigger: "ActivityPosted", session: "s1", activity: "working" });
  machine.dispatch({ trigger: "ActivityPosted", session: "s2", activity: "reading" });
  machine.dispatch({ trigger: "ActivityPosted", session: "s2", activity: "waiting" });
  assert.deepEqual([machine.signal(), sent], ["working", ["waiting", "working"]], "s1 still works");
  machine.dispatch({ trigger: "ActivityPosted", session: "s2", activity: "reading" });
  machine.dispatch({ trigger: "ActivityPosted", session: "s1", activity: "waiting" });
  assert.deepEqual([machine.signal(), sent], ["reading", ["waiting", "working", "reading"]], "s2 reads now");
  machine.dispatch({ trigger: "ActivityPosted", session: "s2", activity: "waiting" });
  assert.deepEqual([machine.signal(), sent.at(-1)], ["waiting", "waiting"]);
});

// Summary: boardSignalWithWorkingAndReading shall return a watched machine where "s1" works and "s2" reads.
function boardSignalWithWorkingAndReading() {
  const fixture = boardSignal();
  fixture.machine.dispatch({ trigger: "BoardWatched" });
  fixture.machine.dispatch({ trigger: "ActivityPosted", session: "s1", activity: "working" });
  fixture.machine.dispatch({ trigger: "ActivityPosted", session: "s2", activity: "reading" });
  return fixture;
}

// Spec: FR-742, FR-917
test("given a working and a reading session, when the Watcher of the working session drops, then the Signal is reading", () => {
  const { machine, sent } = boardSignalWithWorkingAndReading();
  machine.dispatch({ trigger: "WatcherDropped", session: "s1" });
  assert.deepEqual([machine.signal(), sent], ["reading", ["waiting", "working", "reading"]]);
});

// Spec: FR-742
test("given a reading session, when a Watcher with no session drops, then no activity goes", () => {
  const { machine } = boardSignalWithWorkingAndReading();
  machine.dispatch({ trigger: "WatcherDropped", session: "s1" });
  machine.dispatch({ trigger: "WatcherDropped", session: null });
  assert.equal(machine.signal(), "reading", "a Watcher with no session drops nothing");
});

// Spec: FR-742, FR-917
test("given busy sessions, when the last Watcher name goes, then the Signal is unwatched and every activity is dropped", () => {
  const { machine, sent } = boardSignalWithWorkingAndReading();
  machine.dispatch({ trigger: "BoardUnwatched" });
  assert.deepEqual([machine.signal(), sent.at(-1)], ["unwatched", "unwatched"]);
  machine.dispatch({ trigger: "BoardWatched" });
  assert.equal(machine.signal(), "waiting", "BoardUnwatched dropped the activities");
});

// Spec: FR-1054
test("given the error cells, when their events come, then onStateError gets each one and the state and the Pages stay as they are", () => {
  const { machine, sent, errors } = boardSignal();
  machine.dispatch({ trigger: "BoardUnwatched" });
  machine.dispatch({ trigger: "WatcherDropped", session: "s1" });
  machine.dispatch({ trigger: "BoardWatched" });
  machine.dispatch({ trigger: "BoardWatched" });
  assert.deepEqual([machine.state(), sent, errors], ["Waiting", ["waiting"], ["BoardUnwatched Unwatched", "WatcherDropped Unwatched", "BoardWatched Waiting"]]);
});

// Section: the state unresponsive

// Spec: FR-1277, FR-1054
test("UnresponsiveSessionDropped is ignored when unwatched and reports an error in each responsive state", () => {
  const { machine, sent, errors } = boardSignal();
  const event = { trigger: "UnresponsiveSessionDropped", session: "s1" };
  machine.dispatch(event);
  assert.deepEqual([machine.state(), sent, errors], ["Unwatched", [], []]);

  machine.dispatch({ trigger: "BoardWatched" });
  for (const activity of ["waiting", "reading", "working"]) {
    machine.dispatch({ trigger: "ActivityPosted", session: "s1", activity });
    const state = machine.state();
    const signalCount = sent.length;
    machine.dispatch(event);
    assert.equal(machine.state(), state);
    assert.equal(sent.length, signalCount);
  }
  assert.deepEqual(errors, [
    "UnresponsiveSessionDropped Waiting",
    "UnresponsiveSessionDropped Reading",
    "UnresponsiveSessionDropped Working",
  ]);
});

// Spec: SCN-630, FR-917
test("SCN-630: A fault before the work of another session", () => {
  const { machine, sent, miss } = boardSignal();
  machine.dispatch({ trigger: "BoardWatched" });
  machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "working" });
  machine.dispatch({ trigger: "ActivityPosted", session: "b", activity: "working" });
  const consumed = miss("a");
  miss("b");
  machine.dispatch({ trigger: "AliveReplyMissed", session: "a", postIdentity: consumed, disposition: "remove" });
  machine.dispatch({ trigger: "WatcherDropped", session: "b" });
  assert.deepEqual([machine.signal(), sent], ["unresponsive", ["waiting", "working", "unresponsive"]]);
});

// Spec: SCN-627, FR-1213
test("SCN-627: A late answer ends the error mark", () => {
  const { machine, sent, miss } = boardSignal();
  machine.dispatch({ trigger: "BoardWatched" });
  machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "working" });
  miss("a");
  machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "waiting" });
  assert.deepEqual([machine.signal(), sent.at(-1)], ["waiting", "waiting"]);
});

test("given a miss on an unwatched Board, when a Watcher joins, then the kept fault becomes visible", () => {
  const { machine, sent, miss } = boardSignal();
  machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "reading" });
  miss("a");
  assert.deepEqual([machine.signal(), sent], ["unwatched", []]);
  machine.dispatch({ trigger: "BoardWatched" });
  assert.deepEqual(sent, ["unresponsive"]);
});

for (const activity of ["working", "reading", "waiting"]) {
  test(`given two sessions, when the miss removes one, then the Signal shows ${activity}`, () => {
    const { machine, sent, miss, raised } = boardSignal();
    machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "working" });
    machine.dispatch({ trigger: "ActivityPosted", session: "b", activity });
    machine.dispatch({ trigger: "BoardWatched" });
    const removed = miss("a", "remove");
    const expected = activity === "working" ? ["working"] : ["working", activity];
    assert.deepEqual(sent, expected);
    machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "working" });
    assert.notEqual(raised.at(-1).postIdentity, removed);
    machine.dispatch({ trigger: "AliveReplyMissed", session: "a", postIdentity: removed, disposition: "retain" });
    assert.deepEqual(sent, activity === "working" ? expected : [...expected, "working"]);
  });
}

// Spec: IMPS-59
test("given a transition that sends signalChanged, when an event comes during the send, then the event runs after the transition", () => {
  const seen = [];
  const holder = {};
  holder.machine = createBoardSignal({
    dispatcher: createEventDispatcher(),
    onSignalChanged: (signal) => {
      seen.push(`${signal} ${holder.machine.state()}`);
      if (signal === "waiting") holder.machine.dispatch({ trigger: "ActivityPosted", session: "s1", activity: "working" });
    },
  });
  holder.machine.dispatch({ trigger: "BoardWatched" });
  assert.deepEqual(seen, ["waiting Waiting", "working Working"]);
});
