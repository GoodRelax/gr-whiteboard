"use strict";

const { createTimer } = require("../../../debug-board-server/scripts/lib/timer-state-machine");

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
const ACTIVITY_COMPLETION_TRIGGERS = Object.freeze(["AnswerAccepted", "OpenToolFinished"]);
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
    },
  );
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
    ...ACTIVITY_COMPLETION_TRIGGERS.flatMap((trigger) => ACTIVITY_STATES.map((source) => transitionRow(source, trigger, "Waiting",
      source === "Reading" ? `${CLEAR_READ_HOLD}, ${POST_WAITING}` : POST_WAITING, "current post and work calls settled"))),
    // Spec: FR-1282
    transitionRow("Reading", "TurnEnded", "Waiting", `${CLEAR_READ_HOLD}, ${POST_WAITING}`, "work calls settled"),
    transitionRow("Working", "TurnEnded", "Waiting", POST_WAITING, "work calls settled"),
    ...ACTIVITY_STATES.flatMap(showActivityRows),
  ]),
  unhandled: Object.freeze([
    ignoreRow("Waiting", "ReadReplySent"),
    ignoreRow("Working", "ReadReplySent"),
    ignoreRow("Waiting", "ReadHoldExpired"),
    ignoreRow("Working", "ReadHoldExpired"),
    ignoreRow("Reading", "ReadReplySent", "superseded post"),
    ...ACTIVITY_COMPLETION_TRIGGERS.flatMap((trigger) => [
      ...ACTIVITY_STATES.map((source) => ignoreRow(source, trigger, "current post and work call running")),
      ...ACTIVITY_STATES.map((source) => ignoreRow(source, trigger, "superseded post")),
    ]),
    ignoreRow("Waiting", "TurnEnded"),
    ignoreRow("Reading", "TurnEnded", "work call running"),
    ignoreRow("Working", "TurnEnded", "work call running"),
    ...ACTIVITY_STATES.map((source) => ignoreRow(source, "StatusToolCalled")),
  ]),
});

// @purity pure
function activityCellOf(currentAgentActivityState, trigger, { isCurrentPost, workCallCount, askedActivity }) {
  const isEveryWorkCallSettled = workCallCount === 0;
  const guards = {
    "current post": isCurrentPost,
    "superseded post": !isCurrentPost,
    "current post and work calls settled": isCurrentPost && isEveryWorkCallSettled,
    "current post and work call running": isCurrentPost && workCallCount > 0,
    "work calls settled": isEveryWorkCallSettled,
    "work call running": workCallCount > 0,
    [`the asked activity is \`${askedActivity}\``]: true,
  };
  const isMatchingRow = (row) => row.source === currentAgentActivityState && row.trigger === trigger
    && (row.guard === undefined || guards[row.guard] === true);
  return AGENT_ACTIVITY_STATE_MACHINE.transitions.find(isMatchingRow)
    ?? AGENT_ACTIVITY_STATE_MACHINE.unhandled.find(isMatchingRow);
}

// Spec: FR-1271, FR-1272, FR-1273, FR-1274, IMPS-678, IMPS-679, IMPS-723, NFR-39
// Why: Calls and timer callbacks hold the instance as the Board ID changes.
// @purity non-pure
function createAgentActivityMachines({ clock, dispatcher, postActivity, readingSignalHoldMs = READING_SIGNAL_HOLD_MS }) {
  const machines = new Map();

  // @purity semi-pure-mutable
  function isCurrent(machine) {
    return machines.get(machine.boardId) === machine;
  }

  // @purity semi-pure-mutable
  function currentActivityMachines() {
    return [...machines.values()];
  }

  // @purity non-pure
  function machineOf(boardId) {
    if (machines.has(boardId)) return machines.get(boardId);
    const machine = {
      boardId,
      currentAgentActivityState: AGENT_ACTIVITY_STATE_MACHINE.transitions[0].target,
      postIdentity: null,
      promotedReadPostIdentity: undefined,
      readHoldTimer: createTimer({
        clock, dispatcher, durationMs: readingSignalHoldMs,
        onExpired: () => receiveEvent(machine, "ReadHoldExpired", {}, Symbol("ReadHoldExpired")),
      }),
    };
    machines.set(boardId, machine);
    return machine;
  }

  // @purity non-pure
  function disposeActivityMachine(boardId) {
    const machine = machines.get(boardId);
    if (machine === undefined) return;
    machines.delete(boardId);
    dispatcher.raiseEvent(() => machine.readHoldTimer.clear());
    return machine;
  }

  // @purity non-pure
  function moveActivityMachine(machine, newBoardId) {
    if (!isCurrent(machine) || machine.boardId === newBoardId) return;
    const supersededMachine = disposeActivityMachine(newBoardId);
    machines.delete(machine.boardId);
    machine.boardId = newBoardId;
    machines.set(newBoardId, machine);
    return supersededMachine;
  }

  // @purity non-pure
  function runEffect(machine, trigger, facts, nextPostIdentity, effect) {
    if (effect === START_READ_HOLD) return dispatcher.raiseEvent(() => machine.readHoldTimer.start());
    if (effect === CLEAR_READ_HOLD) return dispatcher.raiseEvent(() => machine.readHoldTimer.clear());
    const [, action, activity] = /^(post the activity|the tool posts) `(reading|working|waiting)`$/.exec(effect);
    machine.promotedReadPostIdentity = trigger === "ReadHoldExpired" ? machine.postIdentity : undefined;
    machine.postIdentity = nextPostIdentity;
    if (action === "the tool posts") return facts.postExplicitActivity(machine, activity);
    return postActivity(machine, activity);
  }

  // @purity non-pure
  function receiveEvent(machine, trigger, facts, nextPostIdentity) {
    if (!isCurrent(machine)) {
      facts.rejectExplicitPost?.();
      return;
    }
    const { postIdentity, workCallCount, askedActivity } = facts;
    const isCurrentPost = postIdentity !== undefined && (postIdentity === machine.postIdentity
      || (trigger === "AnswerAccepted" && postIdentity === machine.promotedReadPostIdentity));
    const cell = activityCellOf(machine.currentAgentActivityState, trigger, { isCurrentPost, workCallCount, askedActivity });
    if (cell === undefined || cell.handling === "ignore") return;
    machine.currentAgentActivityState = cell.target;
    for (const effect of cell.effect.split(", ")) runEffect(machine, trigger, facts, nextPostIdentity, effect);
  }

  // @purity non-pure
  function dispatch(machine, trigger, facts = {}) {
    const nextPostIdentity = Symbol(trigger);
    dispatcher.dispatchExternalEvent(() => receiveEvent(machine, trigger, facts, nextPostIdentity));
    return nextPostIdentity;
  }

  // @purity non-pure
  function raiseToActivityMachine(machine, trigger, facts = {}) {
    const nextPostIdentity = Symbol(trigger);
    dispatcher.raiseEvent(() => receiveEvent(machine, trigger, facts, nextPostIdentity));
    return nextPostIdentity;
  }

  return Object.freeze({
    machineOf,
    currentMachineOf: (boardId) => machines.get(boardId),
    currentActivityMachines,
    isCurrent,
    moveActivityMachine,
    disposeActivityMachine,
    dispatch,
    raiseToActivityMachine,
  });
}

module.exports = {
  AGENT_ACTIVITY_STATE_MACHINE, READ_TOOL_NAMES, WORK_TOOL_NAMES, READING_SIGNAL_HOLD_MS,
  activityEventOf, createAgentActivityMachines,
};
