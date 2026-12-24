"use strict";

// Summary: Tests of the BoardSignalStateMachine of the Board Server: the table against state-machines.json, every cell, the race of ADR-54,
// and the state `unresponsive` of a session (FR-1210).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { BOARD_SIGNAL_STATE_MACHINE, createBoardSignal, isActivity, signalOf, transitionOf } = require(path.join(LIB, "board-signal"));

const SPEC_MACHINE = require(path.join(__dirname, "..", "..", "docs", "data", "state-machines.json"))
  .stateMachines.find((machine) => machine.name === "BoardSignalStateMachine");

// Why: The words of the guards and the effects of the BoardSignalStateMachine, as state-machines.json writes them.
const GUARD_TEXTS = Object.freeze({
  isAnySessionUnresponsive: "a session is `unresponsive`",
  isAnySessionWorkingAndNoneUnresponsive: "a session is `working`, no session is `unresponsive`",
  isAnySessionReadingAndNoneUnresponsiveOrWorking: "a session is `reading`, no session is `unresponsive` or `working`",
  isNoSessionUnresponsiveReadingOrWorking: "no session is `unresponsive`, `reading`, or `working`",
});
// Why: `keepActivity` reads "keep the activity of the session" in Unwatched, where no session state is replaced yet.
const EFFECT_TEXTS = Object.freeze({
  keepActivity: "keep the activity of the session in place of the state of the session",
  countUnresponsive: "count the session as `unresponsive`",
  dropSessionState: "drop the state of the session",
  dropEverySessionState: "drop the state of every session",
  sendSignalChanged: "send `signalChanged`",
});
const UNWATCHED_EFFECT_TEXTS = Object.freeze({ ...EFFECT_TEXTS, keepActivity: "keep the activity of the session" });
// Why: The state of a session that makes each guard hold, for the cell tests.
const GUARD_ACTIVITY = Object.freeze({
  "a session is `unresponsive`": "unresponsive",
  "a session is `working`, no session is `unresponsive`": "working",
  "a session is `reading`, no session is `unresponsive` or `working`": "reading",
  "no session is `unresponsive`, `reading`, or `working`": "waiting",
});
// Why: The state of session "s1" that puts a watched Board in each state; `unresponsive` wins over `working` over `reading` over
// `waiting` (FR-917).
const SOURCE_ACTIVITY = Object.freeze({ Unwatched: null, Waiting: "waiting", Reading: "reading", Working: "working", Unresponsive: "unresponsive" });
const ACTIVITY_RANK = Object.freeze({ waiting: 0, reading: 1, working: 2, unresponsive: 3 });

function boardSignal() {
  const sent = [];
  const errors = [];
  const machine = createBoardSignal({ onSignalChanged: (signal) => sent.push(signal), onStateError: (eventName, stateName) => errors.push(`${eventName} ${stateName}`) });
  return { machine, sent, errors };
}

// Section: the cells of the BoardSignalStateMachine

// Summary: boardSignalIn shall return a machine in `source` whose sessions hold `activities` ([session, activity] pairs), with no send yet.
// Why: A session never posts `unresponsive` (FR-417); it becomes `unresponsive` by AliveReplyMissed after a post.
function boardSignalIn(source, activities) {
  const fixture = boardSignal();
  for (const [session, activity] of activities) {
    if (activity !== "unresponsive") fixture.machine.dispatch({ trigger: "ActivityPosted", session, activity });
    else {
      fixture.machine.dispatch({ trigger: "ActivityPosted", session, activity: "working" });
      fixture.machine.dispatch({ trigger: "AliveReplyMissed", session });
    }
  }
  if (source !== "Unwatched") fixture.machine.dispatch({ trigger: "BoardWatched" });
  fixture.sent.splice(0);
  return fixture;
}

// Summary: boardSignalCellSetupOf shall return the activities before the event and the event of a cell.
// Why: For WatcherDropped, "s1" holds the state of the source and "s2" the state of the guard, and "s1" goes; for ActivityPosted
// with the guard `unresponsive`, "s2" is `unresponsive` and "s1" posts `waiting`, because no session posts `unresponsive`; for the
// other events "s1" holds the state of the source (or of the guard before BoardWatched).
function boardSignalCellSetupOf(cell) {
  const wanted = cell.guard ? GUARD_ACTIVITY[cell.guard] : "working";
  const sourceActivity = SOURCE_ACTIVITY[cell.source];
  const sourceActivities = sourceActivity ? [["s1", sourceActivity]] : [];
  switch (cell.trigger) {
    case "ActivityPosted":
      if (wanted === "unresponsive") return { activities: [...sourceActivities, ["s2", "unresponsive"]], event: { trigger: "ActivityPosted", session: "s1", activity: "waiting" } };
      return { activities: sourceActivities, event: { trigger: "ActivityPosted", session: "s1", activity: wanted } };
    case "AliveReplyMissed": return { activities: sourceActivities, event: { trigger: "AliveReplyMissed", session: "s1" } };
    case "WatcherDropped": return { activities: [...sourceActivities, ["s2", wanted]], event: { trigger: "WatcherDropped", session: "s1" } };
    case "BoardWatched": return { activities: cell.source === "Unwatched" ? [["s1", wanted]] : sourceActivities, event: { trigger: "BoardWatched" } };
    case "BoardUnwatched": return { activities: sourceActivities, event: { trigger: "BoardUnwatched" } };
    default: throw new Error(`no driver for the event ${cell.trigger}`);
  }
}

// Summary: isReachable shall be true when the activities of a cell put a watched Board in the source of the cell.
// Why: A dropped Watcher only takes a session state away, so a drop never raises the Signal: a source with a busier session than
// the source cannot be reached through `dispatch`; such cells are checked on the table of `transitionOf`.
function isReachable(cell, activities) {
  if (cell.source === "Unwatched" || activities.length === 0) return true;
  const busiest = activities.map(([, activity]) => activity).sort((a, b) => ACTIVITY_RANK[b] - ACTIVITY_RANK[a])[0];
  return busiest === SOURCE_ACTIVITY[cell.source];
}

// Summary: assertBoardSignalEffect shall check one part of the effect of a cell on the machine after the event.
// Why: A kept or dropped activity shows only in a later Signal, so the check sends one more event when the target hides it.
function assertBoardSignalEffect(part, cell, fixture) {
  switch (part) {
    case "send `signalChanged`": return assert.deepEqual(fixture.sent, [signalOf(cell.target)]);
    case "keep the activity of the session":
      fixture.machine.dispatch({ trigger: "BoardWatched" });
      return assert.equal(fixture.machine.state(), "Working", "the kept working shows when a Watcher comes");
    // Why: The target state of the cell shows the kept activity in place of the former state of "s1".
    case "keep the activity of the session in place of the state of the session": return undefined;
    case "count the session as `unresponsive`":
      if (cell.source === "Unwatched") fixture.machine.dispatch({ trigger: "BoardWatched" });
      else fixture.machine.dispatch({ trigger: "ActivityPosted", session: "s3", activity: "working" });
      return assert.equal(fixture.machine.state(), "Unresponsive", "s1 counts as unresponsive and wins over the work of s3");
    case "drop the state of the session":
      fixture.machine.dispatch({ trigger: "ActivityPosted", session: "s2", activity: "waiting" });
      return assert.equal(fixture.machine.state(), "Waiting", "the dropped session holds no state");
    case "drop the state of every session":
      fixture.machine.dispatch({ trigger: "BoardWatched" });
      return assert.equal(fixture.machine.state(), "Waiting", "no session state is left");
    default: throw new Error(`no check for the effect part "${part}"`);
  }
}

function cellNameOf(cell, isOnTable) {
  const guard = cell.guard ? ` [${cell.guard}]` : "";
  const outcome = cell.handling ? cell.handling : `-> ${cell.target}`;
  return `BoardSignalStateMachine: given ${cell.source}, when ${cell.trigger}${guard}, then ${outcome}${isOnTable ? " (on the table: no reachable setup)" : ""}`;
}

// Spec: FR-227, FR-417, FR-742, FR-917, FR-1054, FR-1210, FR-1213, IMPS-59, ADR-54
for (const cell of [...SPEC_MACHINE.transitions.filter((row) => row.source !== "initial"), ...SPEC_MACHINE.unhandled]) {
  const { activities, event } = boardSignalCellSetupOf(cell);
  const isOnTable = !isReachable(cell, activities);
  test(cellNameOf(cell, isOnTable), () => {
    if (isOnTable) {
      const transition = transitionOf(cell.source, event, new Map(activities));
      assert.equal(transition && transition.target, cell.target);
      return;
    }
    const fixture = boardSignalIn(cell.source, activities);
    assert.equal(fixture.machine.state(), cell.source, "the machine is in the source state");
    fixture.machine.dispatch(event);
    if (cell.handling === "error") {
      assert.deepEqual([fixture.machine.state(), fixture.sent, fixture.errors], [cell.source, [], [`${cell.trigger} ${cell.source}`]]);
      return;
    }
    assert.ok(!cell.handling, `no check for the handling ${cell.handling}`);
    assert.deepEqual([fixture.machine.state(), fixture.errors], [cell.target, []]);
    // Why: The send is checked first, because the checks of a kept or dropped activity send one more event.
    const parts = cell.effect.split(", ").sort((a, b) => Number(b.startsWith("send ")) - Number(a.startsWith("send ")));
    if (!parts.includes("send `signalChanged`")) assert.deepEqual(fixture.sent, [], "no send without it in the effect");
    for (const part of parts) assertBoardSignalEffect(part, cell, fixture);
  });
}

// Spec: FR-227, IMPS-59
test("BoardSignalStateMachine: given the initial pseudostate, when the machine is made, then Unwatched with the Signal unwatched", () => {
  const { machine } = boardSignal();
  assert.equal(machine.state(), SPEC_MACHINE.transitions.find((row) => row.source === "initial").target);
  assert.equal(machine.signal(), "unwatched");
});

// Spec: FR-227, FR-742, FR-917, IMPS-59
test("should find a cell for every pair of a state and an event of the BoardSignalStateMachine", () => {
  const cells = [...SPEC_MACHINE.transitions, ...SPEC_MACHINE.unhandled].filter((cell) => cell.source !== "initial");
  const pairs = new Set(cells.map((cell) => `${cell.source} ${cell.trigger}`));
  const triggers = [...new Set(cells.map((cell) => cell.trigger))];
  assert.equal(pairs.size, SPEC_MACHINE.states.length * triggers.length, "every pair has a cell");
  assert.equal(cells.length, 52, "46 transitions and 6 error cells");
});

// Spec: IMPS-59, ADR-54
test("should hold in the table of board-signal.js the rows of state-machines.json, with the guards and the effects", () => {
  const specRows = SPEC_MACHINE.transitions.filter((row) => row.source !== "initial")
    .map((row) => `${row.source} ${row.trigger} [${row.guard || ""}] ${row.target} / ${row.effect}`).sort();
  const codeRows = BOARD_SIGNAL_STATE_MACHINE.transitions
    .map((row) => `${row.source} ${row.trigger} [${row.guard === null ? "" : GUARD_TEXTS[row.guard]}] ${row.target} / ${row.effects.map((effect) => (row.source === "Unwatched" ? UNWATCHED_EFFECT_TEXTS : EFFECT_TEXTS)[effect]).join(", ")}`).sort();
  assert.deepEqual(codeRows, specRows);
  const specErrors = SPEC_MACHINE.unhandled.map((cell) => `${cell.source} ${cell.trigger} ${cell.handling}`).sort();
  assert.deepEqual(BOARD_SIGNAL_STATE_MACHINE.errors.map((cell) => `${cell.source} ${cell.trigger} error`).sort(), specErrors);
  assert.deepEqual([...BOARD_SIGNAL_STATE_MACHINE.states].sort(), [...SPEC_MACHINE.states].sort());
  assert.equal(BOARD_SIGNAL_STATE_MACHINE.initial, SPEC_MACHINE.transitions.find((row) => row.source === "initial").target);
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

// Spec: SCN-630, FR-917
test("SCN-630: A fault before the work of another session", () => {
  const { machine, sent } = boardSignal();
  machine.dispatch({ trigger: "BoardWatched" });
  machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "working" });
  machine.dispatch({ trigger: "ActivityPosted", session: "b", activity: "working" });
  machine.dispatch({ trigger: "AliveReplyMissed", session: "a" });
  assert.deepEqual([machine.signal(), sent], ["unresponsive", ["waiting", "working", "unresponsive"]]);
});

// Spec: SCN-627, FR-1213
test("SCN-627: A late answer ends the error mark", () => {
  const { machine, sent } = boardSignal();
  machine.dispatch({ trigger: "BoardWatched" });
  machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "working" });
  machine.dispatch({ trigger: "AliveReplyMissed", session: "a" });
  machine.dispatch({ trigger: "ActivityPosted", session: "a", activity: "waiting" });
  assert.deepEqual([machine.signal(), sent.at(-1)], ["waiting", "waiting"]);
});

// Spec: IMPS-59
test("given a transition that sends signalChanged, when an event comes during the send, then the event runs after the transition", () => {
  const seen = [];
  const holder = {};
  holder.machine = createBoardSignal({
    onSignalChanged: (signal) => {
      seen.push(`${signal} ${holder.machine.state()}`);
      if (signal === "waiting") holder.machine.dispatch({ trigger: "ActivityPosted", session: "s1", activity: "working" });
    },
  });
  holder.machine.dispatch({ trigger: "BoardWatched" });
  assert.deepEqual(seen, ["waiting Waiting", "working Working"]);
});
