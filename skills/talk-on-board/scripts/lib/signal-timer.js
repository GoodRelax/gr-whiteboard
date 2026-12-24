"use strict";

// Summary: SignalTimer (Entity) holds the AgentActivityStateMachine of 4.4.10 as a table, and runs one machine per Board.
// Spec: FR-180, FR-1113, FR-1114, FR-1207, FR-1211, NFR-39, IMPS-678, IMPS-679, IMPS-723, ADR-53, ADR-54, ADR-56
// Why: The ReadHoldTimer is a TimerStateMachine of its own (4.4.12); it only raises ReadHoldExpired to the machine of its Board.
// The machine posts the activity of the session; the Board Server owns the Signal and the alive check (4.4.13), so the MCP Server
// holds no timer for the end of the work: each tool call in Working posts `working` again as the sign of life (FR-1207).

// Spec: FR-1113
const READING_SIGNAL_HOLD_MS = 1000;

// Spec: FR-180
const READ_TOOL_NAMES = Object.freeze(["read_messages", "read_board", "take_screenshot"]);
// Why: These tools name no Board, so they send no event.
const BOARDLESS_TOOL_NAMES = Object.freeze(["list_boards"]);

// Spec: FR-1211, IMPS-723
// Why: The guards of ShowActivityCalled read the activity that the Agent asked for.
const ASKED_ACTIVITY_GUARDS = Object.freeze({
  // @purity pure
  isAskedWorking: (asked) => asked === "working",
  // @purity pure
  isAskedReading: (asked) => asked === "reading",
  // @purity pure
  isAskedWaiting: (asked) => asked === "waiting",
});

// @purity pure
function activityRow(source, trigger, target, effects, guard = null) {
  return Object.freeze({ source, trigger, target, guard, effects: Object.freeze(effects) });
}

// Summary: showActivityRows shall return the three rows of ShowActivityCalled from `source`: the machine goes to the asked activity.
// Why: The tool posts the asked activity itself, so a row only clears the ReadHoldTimer of Reading (IMPS-723).
// @purity pure
function showActivityRows(source) {
  const effects = source === "Reading" ? ["clearReadHoldTimer"] : [];
  return [
    activityRow(source, "ShowActivityCalled", "Working", effects, "isAskedWorking"),
    activityRow(source, "ShowActivityCalled", "Reading", effects, "isAskedReading"),
    activityRow(source, "ShowActivityCalled", "Waiting", effects, "isAskedWaiting"),
  ];
}

// Spec: 4.4.10, IMPS-678
// Why: The table of `docs/data/state-machines.json`, cell for cell. A cell that is not here is `ignore`; the table has no `error`
// cell. Each effect names one step: post an activity, or start or clear the ReadHoldTimer.
const AGENT_ACTIVITY_STATE_MACHINE = Object.freeze({
  name: "AgentActivityStateMachine",
  initial: "Waiting",
  states: Object.freeze(["Waiting", "Reading", "Working"]),
  events: Object.freeze(["ReadToolCalled", "ReadReplySent", "ReadHoldExpired", "OtherToolCalled", "AnswerWritten", "ShowActivityCalled"]),
  transitions: Object.freeze([
    activityRow("Waiting", "ReadToolCalled", "Reading", ["postReading"]),
    activityRow("Reading", "ReadToolCalled", "Reading", ["postReading", "clearReadHoldTimer"]),
    activityRow("Working", "ReadToolCalled", "Reading", ["postReading"]),
    activityRow("Reading", "ReadReplySent", "Reading", ["startReadHoldTimer"]),
    activityRow("Reading", "ReadHoldExpired", "Working", ["postWorking"]),
    activityRow("Reading", "OtherToolCalled", "Working", ["postWorking", "clearReadHoldTimer"]),
    activityRow("Working", "OtherToolCalled", "Working", ["postWorking"]),
    activityRow("Reading", "AnswerWritten", "Waiting", ["clearReadHoldTimer", "postWaiting"]),
    activityRow("Working", "AnswerWritten", "Waiting", ["postWaiting"]),
    ...showActivityRows("Waiting"),
    ...showActivityRows("Reading"),
    ...showActivityRows("Working"),
  ]),
});

// Summary: transitionOf shall return the transition of the table for `state` and `trigger` whose guard holds for the asked activity
// `askedActivity` (ShowActivityCalled only), or null for `ignore`.
// @purity pure
function transitionOf(state, trigger, askedActivity) {
  return AGENT_ACTIVITY_STATE_MACHINE.transitions.find((entry) => entry.source === state && entry.trigger === trigger
    && (entry.guard === null || ASKED_ACTIVITY_GUARDS[entry.guard](askedActivity))) || null;
}

// Summary: activityEventOf shall return the event that a call of the tool `toolName` sends before it runs, or null for no event.
// Spec: FR-180, FR-1114, FR-039
// @purity pure
function activityEventOf(toolName) {
  if (BOARDLESS_TOOL_NAMES.includes(toolName)) return null;
  if (READ_TOOL_NAMES.includes(toolName)) return "ReadToolCalled";
  if (toolName === "write_answer") return "AnswerWritten";
  if (toolName === "show_activity") return "ShowActivityCalled";
  return "OtherToolCalled";
}

// Summary: createOneShotTimer shall return { start, clear } of one TimerStateMachine (4.4.12) that raises `onExpired()` once `delayMs` after its last start.
// Why: `currentTimerHandle` is null in Idle and holds the clock handle in Running; TimerCleared and DurationElapsed in Idle are ignored.
// @purity pure
function createOneShotTimer(clock, delayMs, onExpired) {
  let currentTimerHandle = null;
  return Object.freeze({
    // @purity non-pure
    start() {
      if (currentTimerHandle !== null) clock.clearTimeout(currentTimerHandle);
      currentTimerHandle = clock.setTimeout(() => {
        // @purity non-pure
        currentTimerHandle = null;
        onExpired();
      }, delayMs);
    },
    // @purity non-pure
    clear() {
      if (currentTimerHandle === null) return;
      clock.clearTimeout(currentTimerHandle);
      currentTimerHandle = null;
    },
  });
}

// Summary: createAgentActivityMachines shall return { dispatch, currentStateOf } that run one AgentActivityStateMachine per Board.
// Spec: IMPS-678, IMPS-679, IMPS-723, NFR-39
// Why: `postActivity(boardId, activity)` sends the activity and returns at once; nobody waits for its reply (NFR-39). `clock` gives
// setTimeout and clearTimeout, so a test runs the timer with a fake clock. `dispatch(boardId, trigger, askedActivity)` takes the
// activity of `show_activity` for ShowActivityCalled.
// Why: The dispatcher keeps a queue, so an event that comes during a transition runs after the transition (R4).
// @purity pure
function createAgentActivityMachines({ clock, postActivity, readingSignalHoldMs = READING_SIGNAL_HOLD_MS }) {
  const machines = new Map();
  const queue = [];
  let isDispatching = false;

  // @purity non-pure
  function machineOf(boardId) {
    if (!machines.has(boardId)) {
      machines.set(boardId, {
        currentAgentActivityState: AGENT_ACTIVITY_STATE_MACHINE.initial,
        readHoldTimer: createOneShotTimer(clock, readingSignalHoldMs, () => dispatch(boardId, "ReadHoldExpired")),
      });
    }
    return machines.get(boardId);
  }

  // @purity non-pure
  function runEffect(boardId, machine, effect) {
    switch (effect) {
      case "postReading": return postActivity(boardId, "reading");
      case "postWorking": return postActivity(boardId, "working");
      case "postWaiting": return postActivity(boardId, "waiting");
      case "startReadHoldTimer": return machine.readHoldTimer.start();
      case "clearReadHoldTimer": return machine.readHoldTimer.clear();
      default: throw new Error(`unknown effect ${effect}`);
    }
  }

  // @purity non-pure
  function dispatch(boardId, trigger, askedActivity) {
    queue.push({ boardId, trigger, askedActivity });
    if (isDispatching) return;
    isDispatching = true;
    try {
      while (queue.length > 0) {
        const next = queue.shift();
        const machine = machineOf(next.boardId);
        const transition = transitionOf(machine.currentAgentActivityState, next.trigger, next.askedActivity);
        if (transition === null) continue;
        machine.currentAgentActivityState = transition.target;
        for (const effect of transition.effects) runEffect(next.boardId, machine, effect);
      }
    } finally {
      isDispatching = false;
    }
  }

  return Object.freeze({
    dispatch,
    // @purity semi-pure-mutable
    currentStateOf(boardId) {
      return machines.has(boardId) ? machines.get(boardId).currentAgentActivityState : AGENT_ACTIVITY_STATE_MACHINE.initial;
    },
  });
}

module.exports = {
  AGENT_ACTIVITY_STATE_MACHINE, ASKED_ACTIVITY_GUARDS, READ_TOOL_NAMES, READING_SIGNAL_HOLD_MS,
  transitionOf, activityEventOf, createOneShotTimer, createAgentActivityMachines,
};
