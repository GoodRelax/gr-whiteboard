"use strict";

// Summary: BoardSignal (Entity) runs the BoardSignalStateMachine (4.4.11) of one Loaded Board, the one owner of its Signal, and the
// AliveCheckStateMachine (4.4.13) of each session of the Board.
// Spec: IMPS-59, FR-227, FR-417, FR-418, FR-742, FR-917, FR-1208, FR-1209, FR-1210, FR-1213, IMPS-722, IMPS-724, ADR-54, ADR-56
// Why: Each session posts only its own activity, and the WatcherPresenceStateMachine only raises BoardWatched, WatcherDropped, and
// BoardUnwatched; the machine alone derives the Signal from them, so no writer hides the activity of another session (R4).
// Why: The MCP Server cannot speak to the Agent before the next tool call, so the Board Server asks the Agent through the watch
// stream of the session (ADR-56).

const { createEventDispatcher } = require("./event-dispatcher");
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

// @purity pure
function transitionRow(source, trigger, target, guard, effects) {
  return Object.freeze({ source, trigger, target, guard, effect: effects.join(", "), effects: Object.freeze(effects) });
}

// @purity pure
function unhandledRow(source, trigger, handling, guard = null) {
  return Object.freeze({ source, trigger, handling, guard });
}

// @purity pure
function guardedRows(source, trigger, effects, guardPrefix = "") {
  return WATCHED_STATES.map((target) => transitionRow(
    source, trigger, target, `${guardPrefix}highest priority is ${signalOf(target)}`,
    target === source ? effects : [...effects, "publish signal"],
  ));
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
  ]),
  unhandled: Object.freeze([
    unhandledRow("Unwatched", "BoardUnwatched", "error"),
    unhandledRow("Unwatched", "WatcherDropped", "error"),
    ...WATCHED_STATES.map((source) => unhandledRow(source, "BoardWatched", "error")),
    unhandledRow("Waiting", "AliveReplyMissed", "ignore"),
    ...["Unwatched", "Reading", "Working", "Unresponsive"].map(
      (source) => unhandledRow(source, "AliveReplyMissed", "ignore", "superseded post"),
    ),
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

// @purity pure
function highestPriorityOf(entries) {
  const activities = new Set([...entries.values()].map((entry) => entry.activity));
  return SIGNAL_PRIORITY.find((activity) => activities.has(activity)) ?? "waiting";
}

// @purity pure
function applyMissedReply(entries, { session, disposition }) {
  if (disposition === "remove") entries.delete(session);
  else entries.set(session, { activity: UNRESPONSIVE });
}

// @purity pure
function sessionStatesAfter(entries, event) {
  const next = new Map(entries);
  if (event.trigger === "ActivityPosted") next.set(event.session, { activity: event.activity });
  if (event.trigger === "AliveReplyMissed") applyMissedReply(next, event);
  if (event.trigger === "WatcherDropped") next.delete(event.session);
  return next;
}

// @purity pure
function boardSignalCellOf(stateName, event, entries) {
  let guard;
  if (event.trigger === "AliveReplyMissed") {
    const isCurrentPost = event.postIdentity !== undefined && event.postIdentity === entries.get(event.session)?.postIdentity;
    if (isCurrentPost) {
      guard = stateName === "Unwatched"
        ? "current post"
        : `current post and highest priority is ${highestPriorityOf(sessionStatesAfter(entries, event))}`;
    } else {
      guard = "superseded post";
    }
  } else if (["BoardWatched", "ActivityPosted", "WatcherDropped"].includes(event.trigger)) {
    guard = `highest priority is ${highestPriorityOf(sessionStatesAfter(entries, event))}`;
  }
  const matches = (row) => row.source === stateName && row.trigger === event.trigger
    && (row.guard === null || row.guard === guard);
  return BOARD_SIGNAL_STATE_MACHINE.transitions.find(matches) ?? BOARD_SIGNAL_STATE_MACHINE.unhandled.find(matches);
}

// @purity pure
function transitionOf(stateName, event, entries) {
  const cell = boardSignalCellOf(stateName, event, entries);
  return cell?.target ? cell : null;
}

// Spec: IMPS-59, FR-418, FR-917, FR-1210, FR-1213, FR-1278
// @purity non-pure
function createBoardSignal({
  onSignalChanged, onStateError = () => {}, raiseToAliveChecks = () => {}, dispatcher = createEventDispatcher(),
}) {
  let currentBoardSignalState = BOARD_SIGNAL_STATE_MACHINE.initial;
  const entries = new Map();

  // @purity non-pure
  function runEffect(effect, event, stageOutput) {
    const { session, activity } = event;
    switch (effect) {
      case "keep post": {
        const postIdentity = Symbol();
        entries.set(session, { activity, postIdentity });
        const trigger = aliveCheckEventOf(activity);
        const raised = trigger === "BusyActivityPosted" ? { trigger, session, postIdentity } : { trigger, session };
        raiseToAliveChecks(raised, stageOutput);
        break;
      }
      case "apply missed reply":
        applyMissedReply(entries, event);
        break;
      case "drop session":
        if (session != null) {
          entries.delete(session);
          raiseToAliveChecks({ trigger: "SessionDropped", session }, stageOutput);
        }
        break;
      case "drop all sessions": {
        const sessions = [...entries.keys()];
        entries.clear();
        for (const dropped of sessions) raiseToAliveChecks({ trigger: "SessionDropped", session: dropped }, stageOutput);
        break;
      }
      case "publish signal": {
        const signal = signalOf(currentBoardSignalState);
        stageOutput(() => onSignalChanged(signal));
        break;
      }
      default: throw new Error(`unknown effect ${effect}`);
    }
  }

  // Why: Raised events use the same output staging as the event that raised them.
  // @purity non-pure
  function receive(event, stageOutput) {
    const source = currentBoardSignalState;
    const cell = boardSignalCellOf(source, event, entries);
    if (cell?.handling === "ignore") return;
    if (cell === undefined || cell.handling === "error") {
      stageOutput(() => onStateError(event.trigger, source));
      return;
    }
    currentBoardSignalState = cell.target;
    for (const effect of cell.effects) runEffect(effect, event, stageOutput);
  }

  return Object.freeze({
    // @purity non-pure
    dispatch(event) {
      dispatcher.enqueue((stageOutput) => receive(event, stageOutput));
      dispatcher.drain();
    },
    receive,
    signal: () => signalOf(currentBoardSignalState),
    state: () => currentBoardSignalState,
  });
}

// Section: the AliveCheckStateMachine (4.4.13)

const RETAIN_SESSION_GUARD = "open streams include the checked session or are empty";
const REMOVE_SESSION_GUARD = "open streams belong to other sessions only";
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
  ]),
});

// @purity pure
function aliveCheckTransitionOf(stateName, trigger, openSessionKeys, session) {
  const guard = openSessionKeys?.size > 0 && !openSessionKeys.has(session) ? REMOVE_SESSION_GUARD : RETAIN_SESSION_GUARD;
  return ALIVE_CHECK_STATE_MACHINE.transitions.find((row) => row.source === stateName && row.trigger === trigger
    && (row.guard === null || row.guard === guard)) ?? null;
}

// Summary: aliveCheckEventOf shall return the event of the AliveCheckStateMachine for a posted activity.
// Spec: 4.4.13, FR-1208, FR-1213
// @purity pure
function aliveCheckEventOf(activity) {
  return activity === "waiting" ? "WaitingActivityPosted" : "BusyActivityPosted";
}

// Spec: IMPS-722, IMPS-724, FR-1208, FR-1209, FR-1210, FR-1277
// @purity non-pure
function createAliveChecks({
  clock, writeCheckToSession, writeCheckToStream, raiseAliveReplyMissed,
  openSessionKeys = () => new Set(), dispatcher = createEventDispatcher(),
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
      onExpired: (stageOutput) => receive({ trigger: "AliveCheckTimerExpired", session }, stageOutput),
    });
    machine.aliveReplyTimer = createTimer({
      clock, dispatcher, durationMs: aliveReplyTimeoutMs,
      onExpired: (stageOutput) => receive({
        trigger: "AliveReplyTimerExpired", session, openSessionKeys: openSessionKeys(),
      }, stageOutput),
    });
    machines.set(session, machine);
    return machine;
  }

  // @purity non-pure
  function receive(event, stageOutput) {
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
        case "raise AliveReplyMissed with retain": raiseAliveReplyMissed(session, postIdentity, "retain", stageOutput); break;
        case "raise AliveReplyMissed with remove": raiseAliveReplyMissed(session, postIdentity, "remove", stageOutput); break;
        default: throw new Error(`unknown effect ${effect}`);
      }
    }
  }

  return Object.freeze({
    // @purity non-pure
    dispatch(event) {
      dispatcher.enqueue((stageOutput) => receive(event, stageOutput));
      dispatcher.drain();
    },
    receive,
    // @purity non-pure
    dropAll() {
      for (const session of machines.keys()) receive({ trigger: "SessionDropped", session });
    },
    stateOf: (session) => machines.get(session)?.currentAliveCheckState ?? "Ended",
  });
}

module.exports = {
  ACTIVITIES, ALIVE_CHECK_AFTER_MS, ALIVE_CHECK_STATE_MACHINE, ALIVE_REPLY_TIMEOUT_MS, BOARD_SIGNAL_STATE_MACHINE,
  aliveCheckEventOf, aliveCheckTransitionOf, createAliveChecks, createBoardSignal, isActivity, signalOf, transitionOf,
};
