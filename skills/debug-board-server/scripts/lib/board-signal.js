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

const WATCHED_STATES = Object.freeze(["Waiting", "Reading", "Working", "Unresponsive"]);
const SIGNAL_PRIORITY = Object.freeze([UNRESPONSIVE, "working", "reading", "waiting"]);
const SESSION_DROP_TRIGGERS = Object.freeze(["WatcherDropped", "UnresponsiveSessionDropped"]);

// @purity pure
function transitionRow(source, trigger, target, guard, effects) {
  return Object.freeze({ source, trigger, target, guard, effect: effects.join(", "), effects: Object.freeze([...effects]) });
}

// @purity pure
function unhandledRow(source, trigger, handling, guard = null) {
  return Object.freeze({ source, trigger, handling, guard });
}

// @purity pure
function guardedRows(source, trigger, effects, guardPrefix = "") {
  return Object.freeze(WATCHED_STATES.map((target) => transitionRow(
    source, trigger, target, `${guardPrefix}highest priority is ${signalOf(target)}`,
    target === source ? effects : [...effects, "publish signal"],
  )));
}

// Spec: 4.4.11, ADR-54, FR-917, FR-1277, FR-1278
const BOARD_SIGNAL_STATE_MACHINE = Object.freeze({
  name: "BoardSignalStateMachine",
  initial: "Unwatched",
  states: Object.freeze(["Unwatched", ...WATCHED_STATES]),
  transitions: Object.freeze([
    ...guardedRows("Unwatched", "BoardWatched", []),
    transitionRow("Unwatched", "ActivityPosted", "Unwatched", null, ["keep post"]),
    transitionRow("Unwatched", "AliveReplyMissed", "Unwatched", "current post", ["apply missed reply"]),
    ...WATCHED_STATES.flatMap((source) => [
      ...guardedRows(source, "ActivityPosted", ["keep post"]),
      ...guardedRows(source, "WatcherDropped", ["drop session"]),
      ...(source === "Waiting" ? [] : guardedRows(source, "AliveReplyMissed", ["apply missed reply"], "current post and ")),
      transitionRow(source, "BoardUnwatched", "Unwatched", null, ["drop all sessions", "publish signal"]),
    ]),
    ...guardedRows("Unresponsive", "UnresponsiveSessionDropped", ["drop session"]),
  ]),
  unhandled: Object.freeze([
    unhandledRow("Unwatched", "BoardUnwatched", "error"),
    unhandledRow("Unwatched", "WatcherDropped", "error"),
    unhandledRow("Unwatched", "UnresponsiveSessionDropped", "ignore"),
    ...["Waiting", "Reading", "Working"].map((source) => unhandledRow(source, "UnresponsiveSessionDropped", "error")),
    ...WATCHED_STATES.map((source) => unhandledRow(source, "BoardWatched", "error")),
    unhandledRow("Waiting", "AliveReplyMissed", "ignore"),
    ...["Unwatched", "Reading", "Working", "Unresponsive"].map(
      (source) => unhandledRow(source, "AliveReplyMissed", "ignore", "superseded post"),
    ),
  ]),
});

// Spec: FR-417
// @purity pure
function isActivity(value) {
  return ACTIVITIES.includes(value);
}

// @purity pure
function signalOf(stateName) {
  return stateName.toLowerCase();
}

// @purity pure
function highestPriorityActivityOf(sessionStates) {
  const activities = new Set([...sessionStates.values()].map((sessionState) => sessionState.activity));
  return SIGNAL_PRIORITY.find((activity) => activities.has(activity)) ?? "waiting";
}

// @purity pure
function applyMissedReply(sessionStates, { session, disposition }) {
  const nextSessionStates = new Map(sessionStates);
  if (disposition === "remove") nextSessionStates.delete(session);
  else nextSessionStates.set(session, { activity: UNRESPONSIVE });
  return nextSessionStates;
}

// @purity pure
function sessionStatesAfter(sessionStates, event) {
  if (event.trigger === "AliveReplyMissed") return applyMissedReply(sessionStates, event);
  const nextSessionStates = new Map(sessionStates);
  if (event.trigger === "ActivityPosted") nextSessionStates.set(event.session, { activity: event.activity });
  if (SESSION_DROP_TRIGGERS.includes(event.trigger)) nextSessionStates.delete(event.session);
  return nextSessionStates;
}

// @purity pure
function boardSignalCellOf(stateName, event, sessionStates) {
  let guard;
  if (event.trigger === "AliveReplyMissed") {
    const isCurrentPost = event.postIdentity !== undefined && event.postIdentity === sessionStates.get(event.session)?.postIdentity;
    if (isCurrentPost) {
      guard = stateName === "Unwatched"
        ? "current post"
        : `current post and highest priority is ${highestPriorityActivityOf(sessionStatesAfter(sessionStates, event))}`;
    } else {
      guard = "superseded post";
    }
  } else if (["BoardWatched", "ActivityPosted", ...SESSION_DROP_TRIGGERS].includes(event.trigger)) {
    guard = `highest priority is ${highestPriorityActivityOf(sessionStatesAfter(sessionStates, event))}`;
  }
  const isMatchingRow = (row) => row.source === stateName && row.trigger === event.trigger
    && (row.guard === null || row.guard === guard);
  return BOARD_SIGNAL_STATE_MACHINE.transitions.find(isMatchingRow) ?? BOARD_SIGNAL_STATE_MACHINE.unhandled.find(isMatchingRow);
}

// @purity pure
function transitionOf(stateName, event, sessionStates) {
  const cell = boardSignalCellOf(stateName, event, sessionStates);
  return cell?.target ? cell : null;
}

// Spec: IMPS-59, FR-418, FR-917, FR-1210, FR-1213, FR-1278
// @purity non-pure
function createBoardSignal({ dispatcher, onSignalChanged, onStateError = () => {}, raiseToAliveChecks = () => {} }) {
  let currentBoardSignalState = BOARD_SIGNAL_STATE_MACHINE.initial;
  let lastPublishedSignal = signalOf(currentBoardSignalState);
  let sessionStates = new Map();

  // @purity non-pure
  function publishSignalIfChanged() {
    const signal = signalOf(currentBoardSignalState);
    if (signal === lastPublishedSignal) return;
    lastPublishedSignal = signal;
    onSignalChanged(signal);
  }

  // @purity non-pure
  function runEffect(effect, event, stageOutput) {
    const { session, activity } = event;
    switch (effect) {
      case "keep post": {
        const postIdentity = Symbol();
        sessionStates.set(session, { activity, postIdentity });
        const trigger = aliveCheckEventOf(activity);
        raiseToAliveChecks(trigger === "BusyActivityPosted" ? { trigger, session, postIdentity } : { trigger, session });
        break;
      }
      case "apply missed reply":
        sessionStates = applyMissedReply(sessionStates, event);
        break;
      case "drop session":
        if (session != null) {
          sessionStates.delete(session);
          if (event.trigger === "WatcherDropped") raiseToAliveChecks({ trigger: "SessionDropped", session });
        }
        break;
      case "drop all sessions": {
        const sessions = [...sessionStates.keys()];
        sessionStates.clear();
        for (const dropped of sessions) raiseToAliveChecks({ trigger: "SessionDropped", session: dropped });
        break;
      }
      case "publish signal":
        stageOutput(publishSignalIfChanged);
        break;
      default: throw new Error(`unknown effect ${effect}`);
    }
  }

  // @purity non-pure
  function receiveEvent(event, stageOutput) {
    const source = currentBoardSignalState;
    const cell = boardSignalCellOf(source, event, sessionStates);
    if (cell?.handling === "ignore") return;
    if (cell === undefined || cell.handling === "error") {
      stageOutput(() => onStateError(event.trigger, source));
      return;
    }
    currentBoardSignalState = cell.target;
    for (const effect of cell.effects) runEffect(effect, event, stageOutput);
  }

  return Object.freeze({
    dispatch: (event) => dispatcher.dispatchExternalEvent((stageOutput) => receiveEvent(event, stageOutput)),
    receiveEvent,
    signal: () => signalOf(currentBoardSignalState),
    state: () => currentBoardSignalState,
  });
}

// Section: the AliveCheckStateMachine (4.4.13)

const RETAIN_SESSION_GUARD = "open streams include the checked session or are empty";
const REMOVE_SESSION_GUARD = "open streams belong to other sessions only";
const HAS_OPEN_STREAM_GUARD = "the checked session has an open stream";
const LACKS_OPEN_STREAM_GUARD = "the checked session lacks an open stream";
const WRITE_CHECK_ON_SESSION_STREAMS = "write `AliveCheckRequested` on each open watch stream of the session";
const WRITE_CHECK_ON_NEW_STREAM = "write `AliveCheckRequested` on the new stream after `WatchStarted` and the lines of FR-1125";

// Spec: 4.4.13, IMPS-722, ADR-56
const ALIVE_CHECK_STATE_MACHINE = Object.freeze({
  name: "AliveCheckStateMachine",
  initial: "Idle",
  states: Object.freeze(["Idle", "Scheduled", "Asking", "Unresponsive", "Ended"]),
  finalStates: Object.freeze(["Ended"]),
  transitions: Object.freeze([
    transitionRow("Idle", "BusyActivityPosted", "Scheduled", null, ["start the AliveCheckTimer"]),
    transitionRow("Scheduled", "BusyActivityPosted", "Scheduled", null, ["start the AliveCheckTimer again"]),
    transitionRow("Asking", "BusyActivityPosted", "Scheduled", null, ["clear the AliveReplyTimer", "start the AliveCheckTimer"]),
    transitionRow("Unresponsive", "BusyActivityPosted", "Scheduled", null, ["start the AliveCheckTimer"]),
    transitionRow("Scheduled", "WaitingActivityPosted", "Idle", null, ["clear the AliveCheckTimer"]),
    transitionRow("Asking", "WaitingActivityPosted", "Idle", null, ["clear the AliveReplyTimer"]),
    transitionRow("Unresponsive", "WaitingActivityPosted", "Idle", null, []),
    transitionRow("Scheduled", "AliveCheckTimerExpired", "Asking", null, ["start the AliveReplyTimer", WRITE_CHECK_ON_SESSION_STREAMS]),
    transitionRow("Asking", "AliveReplyTimerExpired", "Unresponsive", RETAIN_SESSION_GUARD, ["raise AliveReplyMissed with retain"]),
    transitionRow("Asking", "AliveReplyTimerExpired", "Ended", REMOVE_SESSION_GUARD, ["raise AliveReplyMissed with remove"]),
    transitionRow("Asking", "SessionWatchOpened", "Asking", null, [WRITE_CHECK_ON_NEW_STREAM]),
    transitionRow("Unresponsive", "SessionWatchOpened", "Unresponsive", null, [WRITE_CHECK_ON_NEW_STREAM]),
    transitionRow("Unresponsive", "OtherSessionWatchOpened", "Ended", LACKS_OPEN_STREAM_GUARD, ["raise UnresponsiveSessionDropped"]),
    transitionRow("Idle", "SessionDropped", "Ended", null, []),
    transitionRow("Scheduled", "SessionDropped", "Ended", null, ["clear the AliveCheckTimer"]),
    transitionRow("Asking", "SessionDropped", "Ended", null, ["clear the AliveReplyTimer"]),
    transitionRow("Unresponsive", "SessionDropped", "Ended", null, []),
  ]),
  unhandled: Object.freeze([
    unhandledRow("Idle", "WaitingActivityPosted", "ignore"),
    ...["Idle", "Asking", "Unresponsive"].map((source) => unhandledRow(source, "AliveCheckTimerExpired", "ignore")),
    ...["Idle", "Scheduled", "Unresponsive"].map((source) => unhandledRow(source, "AliveReplyTimerExpired", "ignore")),
    ...["Idle", "Scheduled"].map((source) => unhandledRow(source, "SessionWatchOpened", "ignore")),
    ...["Idle", "Scheduled", "Asking"].map((source) => unhandledRow(source, "OtherSessionWatchOpened", "ignore")),
    unhandledRow("Unresponsive", "OtherSessionWatchOpened", "ignore", HAS_OPEN_STREAM_GUARD),
  ]),
});

// @purity pure
function aliveCheckTransitionOf(stateName, trigger, openSessionKeys, session) {
  let guard;
  if (trigger === "AliveReplyTimerExpired") {
    guard = openSessionKeys?.size > 0 && !openSessionKeys.has(session) ? REMOVE_SESSION_GUARD : RETAIN_SESSION_GUARD;
  } else if (trigger === "OtherSessionWatchOpened") {
    guard = openSessionKeys?.has(session) ? HAS_OPEN_STREAM_GUARD : LACKS_OPEN_STREAM_GUARD;
  }
  return ALIVE_CHECK_STATE_MACHINE.transitions.find((row) => row.source === stateName && row.trigger === trigger
    && (row.guard === null || row.guard === guard)) ?? null;
}

// Spec: 4.4.13, FR-1208, FR-1213
// @purity pure
function aliveCheckEventOf(activity) {
  return activity === "waiting" ? "WaitingActivityPosted" : "BusyActivityPosted";
}

// Spec: IMPS-722, IMPS-724, FR-1208, FR-1209, FR-1210, FR-1277
// @purity non-pure
function createAliveChecks({
  clock, dispatcher, writeCheckToSession, writeCheckToStream, raiseToBoardSignal,
  readOpenSessionKeys = () => new Set(),
  aliveCheckAfterMs = ALIVE_CHECK_AFTER_MS, aliveReplyTimeoutMs = ALIVE_REPLY_TIMEOUT_MS,
}) {
  const machines = new Map();

  // @purity non-pure
  function machineFor(session, trigger) {
    if (machines.has(session)) return machines.get(session);
    if (trigger !== "BusyActivityPosted" && trigger !== "WaitingActivityPosted") return null;
    const machine = { currentAliveCheckState: ALIVE_CHECK_STATE_MACHINE.initial };
    machine.aliveCheckTimer = createTimer({
      clock, dispatcher, durationMs: aliveCheckAfterMs,
      onExpired: (stageOutput) => receiveEvent({ trigger: "AliveCheckTimerExpired", session }, stageOutput),
    });
    machine.aliveReplyTimer = createTimer({
      clock, dispatcher, durationMs: aliveReplyTimeoutMs,
      onExpired: (stageOutput) => receiveEvent({
        trigger: "AliveReplyTimerExpired", session, openSessionKeys: readOpenSessionKeys(),
      }, stageOutput),
    });
    machines.set(session, machine);
    return machine;
  }

  // @purity non-pure
  function receiveEvent(event, stageOutput) {
    const { session, trigger } = event;
    const machine = machineFor(session, trigger);
    if (machine === null) return;
    const transition = aliveCheckTransitionOf(machine.currentAliveCheckState, trigger, event.openSessionKeys, session);
    if (transition === null) return;

    if (trigger === "BusyActivityPosted") machine.postIdentity = event.postIdentity;
    const { postIdentity } = machine;
    const { target, effects } = transition;
    machine.currentAliveCheckState = target;
    if (target !== "Scheduled" && target !== "Asking") delete machine.postIdentity;
    if (target === "Ended") machines.delete(session);

    for (const effect of effects) {
      switch (effect) {
        case "start the AliveCheckTimer":
        case "start the AliveCheckTimer again": machine.aliveCheckTimer.start(); break;
        case "clear the AliveCheckTimer": machine.aliveCheckTimer.clear(); break;
        case "start the AliveReplyTimer": machine.aliveReplyTimer.start(); break;
        case "clear the AliveReplyTimer": machine.aliveReplyTimer.clear(); break;
        case WRITE_CHECK_ON_SESSION_STREAMS: stageOutput(() => writeCheckToSession(session)); break;
        case WRITE_CHECK_ON_NEW_STREAM: stageOutput(() => writeCheckToStream(event.writeLine)); break;
        case "raise AliveReplyMissed with retain":
          raiseToBoardSignal({ trigger: "AliveReplyMissed", session, postIdentity, disposition: "retain" });
          break;
        case "raise AliveReplyMissed with remove":
          raiseToBoardSignal({ trigger: "AliveReplyMissed", session, postIdentity, disposition: "remove" });
          break;
        case "raise UnresponsiveSessionDropped":
          raiseToBoardSignal({ trigger: "UnresponsiveSessionDropped", session });
          break;
        default: throw new Error(`unknown effect ${effect}`);
      }
    }
  }

  return Object.freeze({
    dispatch: (event) => dispatcher.dispatchExternalEvent((stageOutput) => receiveEvent(event, stageOutput)),
    receiveEvent,
    // Spec: FR-1277
    // @purity non-pure
    raiseOtherSessionWatchOpened(openedSession, openSessionKeys) {
      for (const session of [...machines.keys()]) {
        if (session === openedSession) continue;
        const event = { trigger: "OtherSessionWatchOpened", session, openSessionKeys };
        dispatcher.raiseEvent((stageOutput) => receiveEvent(event, stageOutput));
      }
    },
    // @purity non-pure
    dropAll() {
      for (const session of [...machines.keys()]) {
        dispatcher.raiseEvent((stageOutput) => receiveEvent({ trigger: "SessionDropped", session }, stageOutput));
      }
    },
    stateOf: (session) => machines.get(session)?.currentAliveCheckState ?? "Ended",
  });
}

module.exports = {
  ACTIVITIES, ALIVE_CHECK_AFTER_MS, ALIVE_CHECK_STATE_MACHINE, ALIVE_REPLY_TIMEOUT_MS, BOARD_SIGNAL_STATE_MACHINE,
  aliveCheckEventOf, aliveCheckTransitionOf, createAliveChecks, createBoardSignal, isActivity, signalOf, transitionOf,
};
