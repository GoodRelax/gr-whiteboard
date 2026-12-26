"use strict";

// Summary: ServerStateMachine (Entity) runs the state transition table (4.4.1) of the Board Server: the table, one cell per event and state,
// and one generic dispatcher over the table.
// Spec: FR-008, FR-237, FR-298, FR-572, FR-752, FR-1054, IMPS-435, IMPS-601
// Why: R4 asks for the table as data and one routine that runs it; the Host (host-boards.js) raises most of the events (a load, the
// last unload, a timer) and gives the effects, so this file holds no timer and reads no file (as board-lifecycle.js and lan-mode.js).

// Summary: SERVER_STATE_MACHINE is the ServerStateMachine of 4.4.1, one cell per event and state.
// Why: A cell is the next state, "ignore", or "error". The final states Stopped and Failed take no event.
const SERVER_STATE_MACHINE = Object.freeze({
  StartFailed: Object.freeze({ Starting: "Failed", Waiting: "error", Serving: "error", Stopping: "error" }),
  ListenCompleted: Object.freeze({ Starting: "Waiting", Waiting: "error", Serving: "error", Stopping: "ignore" }),
  BoardLoaded: Object.freeze({ Starting: "error", Waiting: "Serving", Serving: "ignore", Stopping: "error" }),
  LastBoardUnloaded: Object.freeze({ Starting: "error", Waiting: "error", Serving: "Stopping", Stopping: "ignore" }),
  EmptyServerTimerExpired: Object.freeze({ Starting: "ignore", Waiting: "Stopping", Serving: "ignore", Stopping: "ignore" }),
  StopRequested: Object.freeze({ Starting: "Stopping", Waiting: "Stopping", Serving: "Stopping", Stopping: "ignore" }),
  Saved: Object.freeze({ Starting: "error", Waiting: "error", Serving: "error", Stopping: "Stopped" }),
  LifecycleRequested: Object.freeze({ Starting: "error", Waiting: "Waiting", Serving: "Serving", Stopping: "Stopping" }),
});
// Spec: FR-005
const INITIAL_SERVER_STATE = "Starting";
// Spec: IMPS-435, IMPS-436
const STOPPING_STATES = Object.freeze(["Stopping", "Stopped"]);

// Summary: serverStateCellOf shall return the cell of `eventName` in `stateName`: the next state, "ignore", or "error".
// Why: A final state has no cell, so every event there is "ignore".
// @purity pure
function serverStateCellOf(stateName, eventName) {
  const row = SERVER_STATE_MACHINE[eventName];
  return stateName in row ? row[stateName] : "ignore";
}

// Summary: createServerStateMachine shall return the ServerStateMachine of one Board Server, in Starting.
// Why: `effects.clearEmptyServerTimer()` runs at each transition into a state other than Waiting; `effects.raiseServerStopStarted()`
// runs at each transition into Stopping from another state (4.4.1). `onStateError(eventName, stateName)` gets a cell "error", which
// cannot happen by design; it goes to debug.log, and the Server stays in its state (4.4 of the spec).
// @purity non-pure
function createServerStateMachine({ effects, onStateError }) {
  let currentServerState = INITIAL_SERVER_STATE;

  return Object.freeze({
    // Summary: dispatch shall move the Server by one cell of the table and return the cell.
    // @purity non-pure
    dispatch(eventName) {
      const sourceState = currentServerState;
      const cell = serverStateCellOf(sourceState, eventName);
      if (cell === "error") {
        onStateError(eventName, sourceState);
      } else if (cell !== "ignore") {
        currentServerState = cell;
        if (cell !== "Waiting") effects.clearEmptyServerTimer();
        if (cell === "Stopping" && sourceState !== "Stopping") effects.raiseServerStopStarted();
      }
      return cell;
    },
    // @purity semi-pure-mutable
    state: () => currentServerState,
    // @purity semi-pure-mutable
    isStoppingOrStopped: () => STOPPING_STATES.includes(currentServerState),
  });
}

module.exports = { SERVER_STATE_MACHINE, createServerStateMachine, serverStateCellOf };
