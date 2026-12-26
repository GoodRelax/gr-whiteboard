"use strict";

// Summary: Unit tests of ServerStateMachine (Entity): the table of the ServerStateMachine against state-machines.json, and the effects and
// the error report of its dispatcher. host-boards.test.js drives each cell through the Host.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { SERVER_STATE_MACHINE, createServerStateMachine, serverStateCellOf } = require(path.join(LIB, "server-state-machine"));
const { cellsOf, machineOf } = require("./state-machine-cells");

// @purity non-pure
function serverStateWithLog() {
  const calls = [];
  const serverState = createServerStateMachine({
    effects: { clearEmptyServerTimer: () => calls.push("clearEmptyServerTimer"), raiseServerStopStarted: () => calls.push("raiseServerStopStarted") },
    onStateError: (eventName, stateName) => calls.push(`error ${eventName} in ${stateName}`),
  });
  return { serverState, calls };
}

// Spec: FR-008, FR-1054
test("ServerStateMachine: every cell of the table equals the cell of state-machines.json", () => {
  for (const cell of cellsOf(machineOf("ServerStateMachine"))) {
    assert.equal(SERVER_STATE_MACHINE[cell.trigger][cell.source], cell.handling || cell.target, `${cell.source} + ${cell.trigger}`);
  }
});

// Spec: FR-008
test("ServerStateMachine: a final state takes every event as ignore", () => {
  assert.deepEqual(Object.keys(SERVER_STATE_MACHINE).map((eventName) => serverStateCellOf("Stopped", eventName)), Object.keys(SERVER_STATE_MACHINE).map(() => "ignore"));
});

// Spec: FR-237, FR-298, IMPS-435
test("ServerStateMachine: given Waiting, when StopRequested, then it clears the EmptyServerTimer and raises ServerStopStarted once", () => {
  const { serverState, calls } = serverStateWithLog();
  assert.equal(serverState.dispatch("ListenCompleted"), "Waiting");
  assert.deepEqual(calls, [], "Waiting keeps the EmptyServerTimer");
  assert.equal(serverState.dispatch("StopRequested"), "Stopping");
  assert.equal(serverState.dispatch("StopRequested"), "ignore");
  assert.deepEqual(calls, ["clearEmptyServerTimer", "raiseServerStopStarted"]);
  assert.equal(serverState.isStoppingOrStopped(), true);
});

// Spec: FR-1054, IMPS-601
test("ServerStateMachine: given Starting, when Saved, then it reports the error and stays in Starting", () => {
  const { serverState, calls } = serverStateWithLog();
  assert.equal(serverState.dispatch("Saved"), "error");
  assert.deepEqual([serverState.state(), calls], ["Starting", ["error Saved in Starting"]]);
});
