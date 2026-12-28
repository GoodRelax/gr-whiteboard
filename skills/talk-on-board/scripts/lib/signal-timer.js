"use strict";

// Spec: FR-039, FR-180, FR-1113, FR-1114, FR-1269 to FR-1276, IMPS-678, IMPS-723
const READING_SIGNAL_HOLD_MS = 3000;
const READ_TOOL_NAMES = Object.freeze(["read_messages", "read_board", "take_screenshot", "find_cell_at"]);
const WORK_TOOL_NAMES = Object.freeze([
  "draw_mermaid", "draw_skeletons", "draw_table", "draw_framework", "edit_items", "delete_items", "arrange_figures",
  "undo_operation", "import_png", "import_svg", "load_excalidraw", "save_excalidraw", "export_png", "export_svg", "scroll_view",
  "open_board", "create_board", "list_boards", "rename_board", "archive_board", "unarchive_board", "delete_board", "close_board",
]);

// Spec: FR-180, FR-1114, FR-1269, FR-1270, FR-1271
// @purity pure
function activityEventOf(toolName) {
  if (READ_TOOL_NAMES.includes(toolName)) return "ReadToolCalled";
  if (WORK_TOOL_NAMES.includes(toolName)) return "WorkToolCalled";
  if (toolName === "read_status") return "StatusToolCalled";
  if (toolName === "show_activity") return "ShowActivityCalled";
  return null;
}

// @purity pure
function transitionRow(source, trigger, target, effect, guard) {
  return Object.freeze({ source, trigger, target, effect, ...(guard ? { guard } : {}) });
}

// @purity pure
function ignoreRow(source, trigger, guard) {
  return Object.freeze({ source, trigger, handling: "ignore", ...(guard ? { guard } : {}) });
}

const ACTIVITY_STATES = Object.freeze(["Waiting", "Reading", "Working"]);
const START_READ_HOLD = "start the ReadHoldTimer";
const CLEAR_READ_HOLD = "clear the ReadHoldTimer";
const POST_READING = "post the activity `reading`";
const POST_WORKING = "post the activity `working`";
const POST_WAITING = "post the activity `waiting`";

// @purity pure
function showActivityRows(source) {
  return ["Working", "Reading", "Waiting"].map(
    // @purity pure
    (target) => {
    const askedActivity = target.toLowerCase();
    const effect = `the tool posts \`${askedActivity}\``;
    return transitionRow(source, "ShowActivityCalled", target,
      source === "Reading" ? `${CLEAR_READ_HOLD}, ${effect}` : effect, `the asked activity is \`${askedActivity}\``);
  });
}

// Spec: 4.4.10, IMPS-678
const AGENT_ACTIVITY_STATE_MACHINE = Object.freeze({
  name: "AgentActivityStateMachine",
  states: ACTIVITY_STATES,
  transitions: Object.freeze([
    Object.freeze({ source: "initial", target: "Waiting" }),
    transitionRow("Waiting", "ReadToolCalled", "Reading", POST_READING),
    transitionRow("Reading", "ReadToolCalled", "Reading", `${POST_READING}, ${CLEAR_READ_HOLD}`),
    transitionRow("Working", "ReadToolCalled", "Reading", POST_READING),
    transitionRow("Reading", "ReadReplySent", "Reading", START_READ_HOLD, "current post"),
    transitionRow("Reading", "ReadHoldExpired", "Working", POST_WORKING),
    transitionRow("Waiting", "WorkToolCalled", "Working", POST_WORKING),
    transitionRow("Reading", "WorkToolCalled", "Working", `${CLEAR_READ_HOLD}, ${POST_WORKING}`),
    transitionRow("Working", "WorkToolCalled", "Working", POST_WORKING),
    ...ACTIVITY_STATES.map((source) => transitionRow(source, "AnswerAccepted", "Waiting",
      source === "Reading" ? `${CLEAR_READ_HOLD}, ${POST_WAITING}` : POST_WAITING, "current post and work calls settled")),
    ...ACTIVITY_STATES.flatMap(showActivityRows),
  ]),
  unhandled: Object.freeze([
    ignoreRow("Waiting", "ReadReplySent"),
    ignoreRow("Working", "ReadReplySent"),
    ignoreRow("Waiting", "ReadHoldExpired"),
    ignoreRow("Working", "ReadHoldExpired"),
    ignoreRow("Reading", "ReadReplySent", "superseded post"),
    ...ACTIVITY_STATES.map((source) => ignoreRow(source, "AnswerAccepted", "current post and work call running")),
    ...ACTIVITY_STATES.map((source) => ignoreRow(source, "AnswerAccepted", "superseded post")),
    ...ACTIVITY_STATES.map((source) => ignoreRow(source, "StatusToolCalled")),
  ]),
});

// @purity pure
function transitionOf(state, trigger, { isCurrentPost, workCallCount, askedActivity }) {
  const isSupersededPost = isCurrentPost === false;
  const areWorkCallsSettled = workCallCount === 0;
  const isWorkCallRunning = workCallCount > 0;
  const guards = {
    "current post": isCurrentPost,
    "superseded post": isSupersededPost,
    "current post and work calls settled": isCurrentPost && areWorkCallsSettled,
    "current post and work call running": isCurrentPost && isWorkCallRunning,
    [`the asked activity is \`${askedActivity}\``]: true,
  };
  return AGENT_ACTIVITY_STATE_MACHINE.transitions.find((row) => row.source === state && row.trigger === trigger
    && (row.guard === undefined || guards[row.guard] === true));
}

const SET_CLOCK = "set the clock to the duration of the timer";
const RESET_CLOCK = "set the clock to the duration of the timer again";
const CLEAR_CLOCK = "clear the clock";
const RAISE_EXPIRY = "raise the event of the timer (4.4.12) to the owner machine";
const MAX_TIMEOUT_MS = 2147483647;

// Spec: IMPS-723
const TIMER_STATE_MACHINE = Object.freeze({
  name: "TimerStateMachine",
  states: Object.freeze(["Idle", "Running"]),
  transitions: Object.freeze([
    Object.freeze({ source: "initial", target: "Idle" }),
    transitionRow("Idle", "TimerStarted", "Running", SET_CLOCK),
    transitionRow("Running", "TimerStarted", "Running", RESET_CLOCK),
    transitionRow("Running", "TimerCleared", "Idle", CLEAR_CLOCK),
    transitionRow("Running", "DurationElapsed", "Idle", RAISE_EXPIRY, "current start"),
  ]),
  unhandled: Object.freeze([
    ignoreRow("Idle", "TimerCleared"),
    ignoreRow("Idle", "DurationElapsed"),
    ignoreRow("Running", "DurationElapsed", "superseded start"),
  ]),
});

// @purity pure
function createOneShotTimer(clock, delayMs, onExpired) {
  let currentTimerState = TIMER_STATE_MACHINE.transitions[0].target;
  let currentStart = null;

  // @purity non-pure
  function setClockPart(start) {
    const remainingMs = Math.max(0, start.deadlineMs - clock.monoNowMs());
    start.handle = clock.setTimeout(() => {
      // @purity non-pure
      if (currentStart === start && clock.monoNowMs() < start.deadlineMs) setClockPart(start);
      else dispatch("DurationElapsed", start);
    }, Math.min(MAX_TIMEOUT_MS, remainingMs));
  }

  // @purity non-pure
  function clearClock() {
    const start = currentStart;
    currentStart = null;
    if (start !== null) clock.clearTimeout(start.handle);
  }

  // @purity non-pure
  function dispatch(trigger, elapsedStart) {
    const guard = elapsedStart === currentStart ? "current start" : "superseded start";
    const row = TIMER_STATE_MACHINE.transitions.find((entry) => entry.source === currentTimerState && entry.trigger === trigger
      && (entry.guard === undefined || entry.guard === guard));
    if (row === undefined) return;
    currentTimerState = row.target;
    switch (row.effect) {
      case SET_CLOCK:
      case RESET_CLOCK:
        clearClock();
        currentStart = { deadlineMs: clock.monoNowMs() + delayMs };
        setClockPart(currentStart);
        break;
      case CLEAR_CLOCK:
        clearClock();
        break;
      case RAISE_EXPIRY:
        currentStart = null;
        onExpired();
        break;
    }
  }

  return Object.freeze({
    start: () => dispatch("TimerStarted"),
    clear: () => dispatch("TimerCleared"),
  });
}

// Spec: FR-1271, FR-1272, FR-1273, FR-1274, IMPS-678, IMPS-679, IMPS-723, NFR-39
// Why: Calls and timer callbacks hold the instance as the Board ID changes. Every event runs to completion before the next event.
// @purity pure
function createAgentActivityMachines({ clock, postActivity, readingSignalHoldMs = READING_SIGNAL_HOLD_MS }) {
  const machines = new Map();
  const queue = [];
  let isDispatching = false;

  // @purity non-pure
  function machineOf(boardId) {
    if (machines.has(boardId)) return machines.get(boardId);
    const machine = {
      boardId,
      currentAgentActivityState: AGENT_ACTIVITY_STATE_MACHINE.transitions[0].target,
      postIdentity: null,
      promotedReadPostIdentity: undefined,
      readHoldTimer: createOneShotTimer(clock, readingSignalHoldMs, () => dispatch(machine, "ReadHoldExpired")),
    };
    machines.set(boardId, machine);
    return machine;
  }

  // @purity semi-pure-mutable
  function isCurrent(machine) {
    return machines.get(machine.boardId) === machine;
  }

  // @purity non-pure
  function disposeBoard(boardId) {
    const machine = machines.get(boardId);
    if (machine === undefined) return;
    machines.delete(boardId);
    machine.readHoldTimer.clear();
    return machine;
  }

  // @purity non-pure
  function moveBoard(machine, newBoardId) {
    if (!isCurrent(machine) || machine.boardId === newBoardId) return;
    const superseded = disposeBoard(newBoardId);
    machines.delete(machine.boardId);
    machine.boardId = newBoardId;
    machines.set(newBoardId, machine);
    return superseded;
  }

  // @purity non-pure
  function runEffect({ machine, trigger, nextPostIdentity, facts }, effect) {
    if (effect === START_READ_HOLD) return machine.readHoldTimer.start();
    if (effect === CLEAR_READ_HOLD) return machine.readHoldTimer.clear();
    const [, action, activity] = /^(post the activity|the tool posts) `(reading|working|waiting)`$/.exec(effect);
    machine.promotedReadPostIdentity = trigger === "ReadHoldExpired" ? machine.postIdentity : undefined;
    machine.postIdentity = nextPostIdentity;
    if (action === "the tool posts") return facts.postExplicitActivity(machine, activity);
    return postActivity(machine, activity);
  }

  // @purity non-pure
  function dispatch(machine, trigger, facts = {}) {
    const nextPostIdentity = Symbol(trigger);
    queue.push({ machine, trigger, facts, nextPostIdentity });
    if (isDispatching) return nextPostIdentity;
    isDispatching = true;
    try {
      while (queue.length > 0) {
        const next = queue.shift();
        const owner = next.machine;
        if (!isCurrent(owner)) continue;
        const { postIdentity, workCallCount, askedActivity } = next.facts;
        const isCurrentPost = postIdentity !== undefined && (postIdentity === owner.postIdentity
          || (next.trigger === "AnswerAccepted" && postIdentity === owner.promotedReadPostIdentity));
        const row = transitionOf(owner.currentAgentActivityState, next.trigger, { isCurrentPost, workCallCount, askedActivity });
        if (row === undefined) continue;
        owner.currentAgentActivityState = row.target;
        for (const effect of row.effect.split(", ")) runEffect(next, effect);
      }
    } finally {
      isDispatching = false;
    }
    return nextPostIdentity;
  }

  return Object.freeze({
    machineOf,
    currentMachineOf: (boardId) => machines.get(boardId),
    isCurrent,
    moveBoard,
    disposeBoard,
    dispatch,
  });
}

module.exports = {
  AGENT_ACTIVITY_STATE_MACHINE, TIMER_STATE_MACHINE, READ_TOOL_NAMES, WORK_TOOL_NAMES, READING_SIGNAL_HOLD_MS,
  activityEventOf, createOneShotTimer, createAgentActivityMachines,
};
