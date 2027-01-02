"use strict";

// Summary: LanMode (Entity) runs the LanModeStateMachine (4.4.14) of the Board Server: one generic dispatcher over the table, with a
// queue of events, the deferred requests of `Starting`, and run-to-completion.
// Spec: FR-1222, FR-1226, FR-1227, FR-1229, FR-1238, ADR-57, R-315
// Why: R4 asks for the table as data and one routine that holds it. The Host gives the ports (open and close the ports of LAN mode,
// the Events, the links, the notice), so this file reads no file and opens no port.
// Why: An effect never waits. The open of the ports raises its result as an event, LanListenCompleted or LanModeStartFailed, and the
// dispatcher takes that event after the effect ended (R4 Glitch: no guard reads the result of an effect, and no guard reads the clock).

const { AppError } = require("./app-error");

// @purity pure
function transition(source, trigger, target, effects) {
  return Object.freeze({ source, trigger, target, effects: Object.freeze(effects) });
}

// @purity pure
function unhandled(source, trigger, handling) {
  return Object.freeze({ source, trigger, handling });
}

// Summary: LAN_MODE_STATE_MACHINE is the LanModeStateMachine of `docs/data/state-machines.json`, one row per cell.
// Why: The effects are the names of the effect functions below, in the order of the words of the JSON.
const LAN_MODE_STATE_MACHINE = Object.freeze({
  name: "LanModeStateMachine",
  initial: "Off",
  states: Object.freeze(["Off", "Starting", "On", "Ending"]),
  transitions: Object.freeze([
    transition("Off", "LanModeRequested", "Starting", ["openLanPorts"]),
    transition("Starting", "LanModeRequested", "Starting", ["deferRequest"]),
    transition("On", "LanModeRequested", "On", ["replyLanModeOn"]),
    transition("Ending", "LanModeRequested", "Ending", ["replyServerStopping"]),
    transition("Starting", "LanListenCompleted", "On", [
      "replyLanModeOn", "sendLanModeStarted", "sendLanModeChanged", "addDeprecationNotice", "startServerCertEndTimer",
    ]),
    transition("Starting", "LanModeStartFailed", "Off", ["closeLanPorts", "replyRefusal", "sendLanModeFailed"]),
    transition("On", "ServerCertEndTimerExpired", "Off", ["closeLanPorts", "sendLanModeChanged", "sendServerCertEnded"]),
    transition("Off", "ServerStopStarted", "Ending", []),
    transition("Starting", "ServerStopStarted", "Ending", ["replyServerStopping"]),
    transition("On", "ServerStopStarted", "Ending", ["clearServerCertEndTimer"]),
  ]),
  unhandled: Object.freeze([
    unhandled("Off", "LanListenCompleted", "error"),
    unhandled("On", "LanListenCompleted", "error"),
    unhandled("Ending", "LanListenCompleted", "ignore"),
    unhandled("Off", "LanModeStartFailed", "error"),
    unhandled("On", "LanModeStartFailed", "error"),
    unhandled("Ending", "LanModeStartFailed", "ignore"),
    unhandled("Off", "ServerCertEndTimerExpired", "error"),
    unhandled("Starting", "ServerCertEndTimerExpired", "error"),
    unhandled("Ending", "ServerCertEndTimerExpired", "ignore"),
    unhandled("Ending", "ServerStopStarted", "ignore"),
  ]),
});

// Summary: lanModeTransitionOf shall return the transition of the state and the event, or null for a pair that the table leaves unhandled.
// @purity pure
function lanModeTransitionOf(stateName, eventName) {
  return LAN_MODE_STATE_MACHINE.transitions.find((each) => each.source === stateName && each.trigger === eventName) || null;
}

// Summary: lanModeUnhandledOf shall return the unhandled cell of the state and the event, or null.
// @purity pure
function lanModeUnhandledOf(stateName, eventName) {
  return LAN_MODE_STATE_MACHINE.unhandled.find((each) => each.source === stateName && each.trigger === eventName) || null;
}

// Summary: createLanMode shall return `{dispatch, request, state, listened}` of the one LanModeStateMachine of the Board Server.
// Why: `ports` holds `openLanPorts()` (a Promise of the listen result `{lanPort, caPort, addresses, interfaces, routeAddress,
// isDeprecated, certEndMs}`, or a rejection with an AppError `CertMissing` or `PortInUse`, or with any other error), `closeLanPorts()`,
// `replyOf(listened)`, `sendLanModeStarted(listened)`, `sendLanModeChanged()`, `addDeprecationNotice(listened)`, `sendLanModeFailed(error)`,
// `startServerCertEndTimer(listened)` and `clearServerCertEndTimer()` (the ServerCertEndTimer of 4.4.12, which raises
// ServerCertEndTimerExpired through `dispatch`), `sendServerCertEnded()`, and
// `onStateError(eventName, stateName)` for a cell "error" (it cannot happen by design; it goes to debug.log), and
// `onEffectError(effectName, error)` for an effect that threw (it goes to debug.log).
// Why: `listened()` is the listen result while LAN mode is on, else null; LAN mode ends with the Board Server (ADR-57), or when the
// server certificate ends (FR-1238).
// @purity non-pure
function createLanMode(ports) {
  let currentLanModeState = LAN_MODE_STATE_MACHINE.initial;
  let listenResult = null;
  let isRunning = false;
  const queue = [];
  const deferred = [];
  // Why: The requests of the try that runs now; each gets the reply of `On`, or the refusal of the failure, or 503 at the stop.
  const waiting = [];

  // @purity non-pure
  function rejectAll(waiters, error) {
    for (const waiter of waiters.splice(0)) waiter.reject(error);
  }

  const effects = Object.freeze({
    // Spec: FR-1222, FR-998, FR-1218, FR-1227
    // @purity non-pure
    // Why: The last `.catch` takes an error of the dispatch itself, so no rejection is left unhandled (R4 failure, review N No 6).
    openLanPorts(event) {
      waiting.push(event.waiter);
      Promise.resolve().then(() => ports.openLanPorts()).then(
        (result) => machine.dispatch({ trigger: "LanListenCompleted", result }),
        (error) => machine.dispatch({ trigger: "LanModeStartFailed", error }),
      ).catch((error) => ports.onEffectError("openLanPorts", error));
    },
    // @purity non-pure
    deferRequest(event) {
      deferred.push(event);
    },
    // Spec: FR-1226, IMPS-732
    // @purity non-pure
    replyLanModeOn(event) {
      const reply = ports.replyOf(listenResult);
      const waiters = event.waiter ? [event.waiter] : waiting.splice(0);
      for (const waiter of waiters) waiter.resolve(reply);
    },
    // Spec: IMPS-435
    // @purity non-pure
    replyServerStopping(event) {
      const error = new AppError("ServerStopping", 503, "the Server is stopping; try again");
      if (event.waiter) event.waiter.reject(error);
      else rejectAll(waiting, error);
    },
    // Spec: FR-1225
    // @purity non-pure
    sendLanModeStarted() {
      ports.sendLanModeStarted(listenResult);
    },
    // Spec: FR-1224, FR-1239, IMPS-731
    // @purity non-pure
    sendLanModeChanged() {
      ports.sendLanModeChanged();
    },
    // Spec: FR-1219, IMPS-726
    // @purity non-pure
    addDeprecationNotice() {
      ports.addDeprecationNotice(listenResult);
    },
    // Spec: FR-1227, FR-1238
    // @purity non-pure
    closeLanPorts() {
      ports.closeLanPorts();
    },
    // Spec: FR-1238, IMPS-742
    // @purity non-pure
    startServerCertEndTimer() {
      ports.startServerCertEndTimer(listenResult);
    },
    // Spec: FR-1229, FR-1238
    // @purity non-pure
    clearServerCertEndTimer() {
      ports.clearServerCertEndTimer();
    },
    // Spec: FR-1240
    // @purity non-pure
    sendServerCertEnded() {
      ports.sendServerCertEnded();
    },
    // Spec: IMPS-553, IMPS-729, IMPS-733, IMPS-737
    // @purity non-pure
    replyRefusal(event) {
      rejectAll(waiting, event.error);
    },
    // Spec: FR-1228
    // @purity non-pure
    sendLanModeFailed(event) {
      ports.sendLanModeFailed(event.error);
    },
  });

  // @purity non-pure
  function step(event) {
    const sourceState = currentLanModeState;
    const branch = lanModeTransitionOf(sourceState, event.trigger);
    if (branch === null) {
      const cell = lanModeUnhandledOf(sourceState, event.trigger);
      if (!cell || cell.handling === "error") ports.onStateError(event.trigger, sourceState);
      return;
    }
    currentLanModeState = branch.target;
    // Why: The listen result is the data of LanListenCompleted; it holds from the entry into `On` on, so the reply and the links see it.
    if (branch.target === "On" && sourceState !== "On") listenResult = event.result;
    // Why: After the end of the server certificate LAN mode is off, so the links of each Page and the status say so (FR-1239).
    if (branch.target === "Off") listenResult = null;
    // Why: An effect that throws goes to debug.log and the next effects run, so a waiting request still gets its reply and the
    // deferred requests still move on (R4 failure, review N No 6).
    try {
      for (const effectName of branch.effects) runEffect(effectName, event);
    } finally {
      // Why: A deferred request waits until `Starting` ends; then it comes first: in `On` it gets the reply, in `Off` it starts a new
      // try, and in `Ending` it gets 503 (4.4.14).
      if (currentLanModeState !== "Starting") queue.unshift(...deferred.splice(0));
    }
  }

  // @purity non-pure
  function runEffect(effectName, event) {
    try {
      effects[effectName](event);
    } catch (error) {
      ports.onEffectError(effectName, error);
    }
  }

  const machine = Object.freeze({
    // Summary: dispatch shall put the event into the queue and, unless the machine runs already, take the events one by one.
    // @purity non-pure
    dispatch(event) {
      queue.push(event);
      if (isRunning) return;
      isRunning = true;
      try {
        while (queue.length > 0) step(queue.shift());
      } finally {
        isRunning = false;
      }
    },
    // Summary: request shall give one LanModeRequested and return a Promise of the reply of IMPS-732, or of the refusal.
    // Spec: FR-1222
    // @purity non-pure
    request() {
      return new Promise((resolve, reject) => machine.dispatch({ trigger: "LanModeRequested", waiter: { resolve, reject } }));
    },
    // @purity semi-pure-mutable
    state: () => currentLanModeState,
    // @purity semi-pure-mutable
    listened: () => listenResult,
  });
  return machine;
}

module.exports = { LAN_MODE_STATE_MACHINE, createLanMode, lanModeTransitionOf, lanModeUnhandledOf };
