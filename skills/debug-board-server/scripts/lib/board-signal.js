"use strict";

// Summary: BoardSignal (Entity) runs the BoardSignalStateMachine (4.4.11) of one Loaded Board, the one owner of its Signal, and the
// AliveCheckStateMachine (4.4.13) of each session of the Board.
// Spec: IMPS-59, FR-227, FR-417, FR-418, FR-742, FR-917, FR-1208, FR-1209, FR-1210, FR-1213, IMPS-722, IMPS-724, ADR-54, ADR-56
// Why: Each session posts only its own activity, and the WatcherPresenceStateMachine only raises BoardWatched, WatcherDropped, and
// BoardUnwatched; the machine alone derives the Signal from them, so no writer hides the activity of another session (R4).
// Why: The MCP Server cannot speak to the Agent before the next tool call, so the Board Server asks the Agent through the watch
// stream of the session (ADR-56).

const { createTimer } = require("./timer-state-machine");

// Spec: FR-417
const ACTIVITIES = Object.freeze(["reading", "working", "waiting"]);
// Spec: FR-1210
// Why: The state of a session that gave no answer to the alive check; a session never posts it (FR-417).
const UNRESPONSIVE = "unresponsive";
// Spec: FR-1208 (5.1 aliveCheckAfterMs), FR-1210 (5.1 aliveReplyTimeoutMs)
// Why: Fixed values of the Board Server, no flag (5.1, R-308).
const ALIVE_CHECK_AFTER_MS = 180000;
const ALIVE_REPLY_TIMEOUT_MS = 60000;

// Summary: SESSION_STATE_GUARDS shall hold the guards of 4.4.11; each reads the states of the sessions after the event.
// Spec: FR-917
// Why: An `unresponsive` session wins over a `working` session, a `working` session wins over a `reading` session, and a
// `reading` session wins over a `waiting` session (R-309, R-308).
const SESSION_STATE_GUARDS = Object.freeze({
  // @purity pure
  isAnySessionUnresponsive: (states) => [...states.values()].includes(UNRESPONSIVE),
  // @purity pure
  isAnySessionWorkingAndNoneUnresponsive: (states) => [...states.values()].includes("working") && ![...states.values()].includes(UNRESPONSIVE),
  // @purity pure
  isAnySessionReadingAndNoneUnresponsiveOrWorking: (states) => [...states.values()].includes("reading")
    && ![...states.values()].some((state) => state === UNRESPONSIVE || state === "working"),
  // @purity pure
  isNoSessionUnresponsiveReadingOrWorking: (states) => ![...states.values()].some((state) => state === UNRESPONSIVE || state === "reading" || state === "working"),
});

// @purity pure
function transitionRow(source, trigger, target, guard, effects) {
  return Object.freeze({ source, trigger, target, guard, effects: Object.freeze(effects) });
}

// @purity pure
function guardedRows(source, trigger, effectsOnChange, effectsOnStay) {
  const effectsTo = (target) => (target === source ? effectsOnStay : effectsOnChange);
  return [
    transitionRow(source, trigger, "Unresponsive", "isAnySessionUnresponsive", effectsTo("Unresponsive")),
    transitionRow(source, trigger, "Working", "isAnySessionWorkingAndNoneUnresponsive", effectsTo("Working")),
    transitionRow(source, trigger, "Reading", "isAnySessionReadingAndNoneUnresponsiveOrWorking", effectsTo("Reading")),
    transitionRow(source, trigger, "Waiting", "isNoSessionUnresponsiveReadingOrWorking", effectsTo("Waiting")),
  ];
}

const WATCHED_STATES = Object.freeze(["Waiting", "Reading", "Working", "Unresponsive"]);

// Spec: 4.4.11, ADR-54, FR-917
// Why: The table is the BoardSignalStateMachine of `docs/data/state-machines.json`, row for row; a pair that is not here is `error`.
// The effects run in the order of the row, so the state of the session changes before `signalChanged` goes out.
const BOARD_SIGNAL_STATE_MACHINE = Object.freeze({
  name: "BoardSignalStateMachine",
  initial: "Unwatched",
  states: Object.freeze(["Unwatched", ...WATCHED_STATES]),
  transitions: Object.freeze([
    ...guardedRows("Unwatched", "BoardWatched", ["sendSignalChanged"], ["sendSignalChanged"]),
    transitionRow("Unwatched", "ActivityPosted", "Unwatched", null, ["keepActivity"]),
    transitionRow("Unwatched", "AliveReplyMissed", "Unwatched", null, ["countUnresponsive"]),
    ...WATCHED_STATES.flatMap((source) => [
      ...guardedRows(source, "ActivityPosted", ["keepActivity", "sendSignalChanged"], ["keepActivity"]),
      ...guardedRows(source, "WatcherDropped", ["dropSessionState", "sendSignalChanged"], ["dropSessionState"]),
      source === "Unresponsive"
        ? transitionRow(source, "AliveReplyMissed", "Unresponsive", null, ["countUnresponsive"])
        : transitionRow(source, "AliveReplyMissed", "Unresponsive", null, ["countUnresponsive", "sendSignalChanged"]),
      transitionRow(source, "BoardUnwatched", "Unwatched", null, ["dropEverySessionState", "sendSignalChanged"]),
    ]),
  ]),
  errors: Object.freeze([
    Object.freeze({ source: "Unwatched", trigger: "BoardUnwatched" }),
    Object.freeze({ source: "Unwatched", trigger: "WatcherDropped" }),
    ...WATCHED_STATES.map((source) => Object.freeze({ source, trigger: "BoardWatched" })),
  ]),
});

// Summary: isActivity shall be true for `reading`, `working`, and `waiting`.
// Spec: FR-417
// @purity pure
function isActivity(value) {
  return ACTIVITIES.includes(value);
}

// Summary: signalOf shall return the Signal of a state: the state is the Signal (`unwatched`, `waiting`, `reading`, `working`,
// `unresponsive`).
// @purity pure
function signalOf(stateName) {
  return stateName.toLowerCase();
}

// Summary: sessionStatesAfter shall return the states of the sessions as they stand after the event, for the guards.
// @purity pure
function sessionStatesAfter(states, { trigger, session, activity }) {
  const next = new Map(states);
  if (trigger === "ActivityPosted") next.set(session, activity);
  if (trigger === "AliveReplyMissed") next.set(session, UNRESPONSIVE);
  if (trigger === "WatcherDropped") next.delete(session);
  if (trigger === "BoardUnwatched") next.clear();
  return next;
}

// Summary: transitionOf shall return the transition of the table for the state and the event whose guard holds, or null.
// @purity pure
function transitionOf(stateName, event, states) {
  const after = sessionStatesAfter(states, event);
  return BOARD_SIGNAL_STATE_MACHINE.transitions.find((row) => row.source === stateName && row.trigger === event.trigger
    && (row.guard === null || SESSION_STATE_GUARDS[row.guard](after))) || null;
}

// Summary: createBoardSignal shall return { dispatch, signal, state } of the BoardSignalStateMachine of one Loaded Board.
// Spec: IMPS-59, FR-418, FR-917, FR-1210, FR-1213
// Why: `onSignalChanged(signal)` sends `signalChanged` to the Pages; `onStateError(eventName, stateName)` gets an event that the
// table marks `error` (the state stays, FR-1054). An event is `{trigger, session?, activity?}`.
// Why: The dispatcher keeps a queue, so an event that comes during a transition runs after the transition (R4 run-to-completion).
// @purity non-pure
function createBoardSignal({ onSignalChanged, onStateError = () => {} }) {
  let currentBoardSignalState = BOARD_SIGNAL_STATE_MACHINE.initial;
  // Why: Map session -> the state of the session: the last activity, or `unresponsive` after AliveReplyMissed until the next post
  // (FR-1213); a session that never posted has no entry.
  const sessionStates = new Map();
  const queue = [];
  let isDispatching = false;

  // @purity non-pure
  function runEffect(effect, event) {
    switch (effect) {
      case "keepActivity": return sessionStates.set(event.session, event.activity);
      case "countUnresponsive": return sessionStates.set(event.session, UNRESPONSIVE);
      case "dropSessionState": return sessionStates.delete(event.session);
      case "dropEverySessionState": return sessionStates.clear();
      case "sendSignalChanged": return onSignalChanged(signalOf(currentBoardSignalState));
      default: throw new Error(`unknown effect ${effect}`);
    }
  }

  // @purity non-pure
  function step(event) {
    const transition = transitionOf(currentBoardSignalState, event, sessionStates);
    if (transition === null) {
      onStateError(event.trigger, currentBoardSignalState);
      return;
    }
    currentBoardSignalState = transition.target;
    for (const effect of transition.effects) runEffect(effect, event);
  }

  // Summary: dispatch shall move the machine by the table for one event, and for each event that came in the meantime.
  // @purity non-pure
  function dispatch(event) {
    queue.push(event);
    if (isDispatching) return;
    isDispatching = true;
    try {
      while (queue.length > 0) step(queue.shift());
    } finally {
      isDispatching = false;
    }
  }

  return Object.freeze({
    dispatch,
    // @purity semi-pure-mutable
    signal: () => signalOf(currentBoardSignalState),
    // @purity semi-pure-mutable
    state: () => currentBoardSignalState,
  });
}

// Section: the AliveCheckStateMachine (4.4.13)

// Spec: 4.4.13, IMPS-722, ADR-56
// Why: The table is the AliveCheckStateMachine of `docs/data/state-machines.json`, row for row. A pair that is not here is
// `ignore`; Ended is final, so a machine that reaches it leaves the Board, and the next post of the session makes a new one (IMPS-722).
const ALIVE_CHECK_STATE_MACHINE = Object.freeze({
  name: "AliveCheckStateMachine",
  initial: "Idle",
  states: Object.freeze(["Idle", "Counting", "Asking", "Unresponsive", "Ended"]),
  finalStates: Object.freeze(["Ended"]),
  transitions: Object.freeze([
    transitionRow("Idle", "BusyActivityPosted", "Counting", null, ["startAliveCheckTimer"]),
    transitionRow("Counting", "BusyActivityPosted", "Counting", null, ["startAliveCheckTimer"]),
    transitionRow("Asking", "BusyActivityPosted", "Counting", null, ["clearAliveReplyTimer", "startAliveCheckTimer"]),
    transitionRow("Unresponsive", "BusyActivityPosted", "Counting", null, ["startAliveCheckTimer"]),
    transitionRow("Counting", "WaitingActivityPosted", "Idle", null, ["clearAliveCheckTimer"]),
    transitionRow("Asking", "WaitingActivityPosted", "Idle", null, ["clearAliveReplyTimer"]),
    transitionRow("Unresponsive", "WaitingActivityPosted", "Idle", null, []),
    transitionRow("Counting", "AliveCheckTimerExpired", "Asking", null, ["writeCheckOnSessionStreams", "startAliveReplyTimer"]),
    transitionRow("Asking", "AliveReplyTimerExpired", "Unresponsive", null, ["raiseAliveReplyMissed"]),
    transitionRow("Asking", "SessionWatchOpened", "Asking", null, ["writeCheckOnNewStream"]),
    transitionRow("Unresponsive", "SessionWatchOpened", "Unresponsive", null, ["writeCheckOnNewStream"]),
    transitionRow("Idle", "SessionDropped", "Ended", null, []),
    transitionRow("Counting", "SessionDropped", "Ended", null, ["clearAliveCheckTimer"]),
    transitionRow("Asking", "SessionDropped", "Ended", null, ["clearAliveReplyTimer"]),
    transitionRow("Unresponsive", "SessionDropped", "Ended", null, []),
  ]),
});

// Summary: aliveCheckTransitionOf shall return the transition of the AliveCheckStateMachine for `state` and `trigger`, or null for
// `ignore` and for the final state.
// @purity pure
function aliveCheckTransitionOf(stateName, trigger) {
  return ALIVE_CHECK_STATE_MACHINE.transitions.find((row) => row.source === stateName && row.trigger === trigger) || null;
}

// Summary: aliveCheckEventOf shall return the event of the AliveCheckStateMachine for a posted activity.
// Spec: 4.4.13, FR-1208, FR-1213
// @purity pure
function aliveCheckEventOf(activity) {
  return activity === "waiting" ? "WaitingActivityPosted" : "BusyActivityPosted";
}

// Summary: createAliveChecks shall return { dispatch, dropAll, stateOf } that run one AliveCheckStateMachine per session of one
// Loaded Board.
// Spec: IMPS-722, IMPS-724, FR-1208, FR-1209, FR-1210
// Why: `writeCheckToSession(session)` writes `AliveCheckRequested` on every open watch stream of the session and nowhere else
// (IMPS-724); `writeCheckToStream(writeLine)` writes it on one new stream; `raiseAliveReplyMissed(session)` raises the event to
// the BoardSignalStateMachine. An event is `{trigger, session, writeLine?}`; SessionWatchOpened carries `writeLine`.
// Why: The dispatcher keeps a queue, so an event that comes during a transition runs after the transition (R4 run-to-completion).
// @purity non-pure
function createAliveChecks({
  clock, writeCheckToSession, writeCheckToStream, raiseAliveReplyMissed,
  aliveCheckAfterMs = ALIVE_CHECK_AFTER_MS, aliveReplyTimeoutMs = ALIVE_REPLY_TIMEOUT_MS,
}) {
  // Why: Map session -> { currentAliveCheckState, aliveCheckTimer, aliveReplyTimer }.
  const machines = new Map();
  const queue = [];
  let isDispatching = false;

  // Summary: machineFor shall return the machine of a session, and make one for a post when the session has none (IMPS-722).
  // @purity non-pure
  function machineFor(session, trigger) {
    if (machines.has(session)) return machines.get(session);
    if (trigger !== "BusyActivityPosted" && trigger !== "WaitingActivityPosted") return null;
    const machine = { currentAliveCheckState: ALIVE_CHECK_STATE_MACHINE.initial };
    machine.aliveCheckTimer = createTimer({ clock, durationMs: aliveCheckAfterMs, onExpired: () => dispatch({ trigger: "AliveCheckTimerExpired", session }) });
    machine.aliveReplyTimer = createTimer({ clock, durationMs: aliveReplyTimeoutMs, onExpired: () => dispatch({ trigger: "AliveReplyTimerExpired", session }) });
    machines.set(session, machine);
    return machine;
  }

  // @purity non-pure
  function runEffect(effect, machine, event) {
    switch (effect) {
      case "startAliveCheckTimer": return machine.aliveCheckTimer.start();
      case "clearAliveCheckTimer": return machine.aliveCheckTimer.clear();
      case "startAliveReplyTimer": return machine.aliveReplyTimer.start();
      case "clearAliveReplyTimer": return machine.aliveReplyTimer.clear();
      case "writeCheckOnSessionStreams": return writeCheckToSession(event.session);
      case "writeCheckOnNewStream": return writeCheckToStream(event.writeLine);
      case "raiseAliveReplyMissed": return raiseAliveReplyMissed(event.session);
      default: throw new Error(`unknown effect ${effect}`);
    }
  }

  // @purity non-pure
  function step(event) {
    const machine = machineFor(event.session, event.trigger);
    if (machine === null) return;
    const transition = aliveCheckTransitionOf(machine.currentAliveCheckState, event.trigger);
    if (transition === null) return;
    machine.currentAliveCheckState = transition.target;
    for (const effect of transition.effects) runEffect(effect, machine, event);
    if (ALIVE_CHECK_STATE_MACHINE.finalStates.includes(transition.target)) machines.delete(event.session);
  }

  // Summary: dispatch shall move the machine of the session of the event by the table, and each event that came in the meantime.
  // @purity non-pure
  function dispatch(event) {
    queue.push(event);
    if (isDispatching) return;
    isDispatching = true;
    try {
      while (queue.length > 0) step(queue.shift());
    } finally {
      isDispatching = false;
    }
  }

  return Object.freeze({
    dispatch,
    // Summary: dropAll shall end the machine of every session (the BoardUnwatched of the Board, or an unload).
    // @purity non-pure
    dropAll() {
      for (const session of [...machines.keys()]) dispatch({ trigger: "SessionDropped", session });
    },
    // Summary: stateOf shall return the state of the machine of a session, or Ended when the session has none.
    // @purity semi-pure-mutable
    stateOf: (session) => (machines.has(session) ? machines.get(session).currentAliveCheckState : "Ended"),
  });
}

module.exports = {
  ACTIVITIES, ALIVE_CHECK_AFTER_MS, ALIVE_CHECK_STATE_MACHINE, ALIVE_REPLY_TIMEOUT_MS, BOARD_SIGNAL_STATE_MACHINE, SESSION_STATE_GUARDS,
  aliveCheckEventOf, aliveCheckTransitionOf, createAliveChecks, createBoardSignal, isActivity, signalOf, transitionOf,
};
