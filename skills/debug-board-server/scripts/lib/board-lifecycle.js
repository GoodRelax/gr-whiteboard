"use strict";

// Summary: BoardLifecycle (Entity) runs the BoardLifecycleStateMachine (4.4.5) of one stored Board: one generic dispatcher over the
// table, with a queue of events, the deferred requests of the in-between states, and run-to-completion.
// Spec: ADR-013, FR-200, FR-675, FR-676, FR-1003, FR-1004
// Why: R4 asks for a generic routine that holds the table; the Host gives the guards and the effects, so this file reads no file.
// Why: An effect never waits. A read, a save, or a folder move raises its result as an event into the queue of the same Board,
// and the dispatcher takes the event after the effect ended (R4 Glitch: no guard reads the result of an effect).

const REQUESTS = Object.freeze([
  "LoadRequested", "UnloadRequested", "ArchiveRequested", "RestoreRequested", "DeleteRequested", "RenameRequested",
]);
const RESULTS = Object.freeze([
  "BoardFilesRead", "BoardFilesUnreadable", "UnloadForRoomFailed", "SaveSucceeded", "SaveFailed", "FolderMoved", "FolderMoveFailed",
  "FolderMoveRetryTimerExpired", "ServerStopStarted",
]);
const STABLE_STATES = Object.freeze(["Unloaded", "Loaded", "Archived"]);
const IN_BETWEEN_STATES = Object.freeze([
  "Loading", "Unloading", "Archiving", "Restoring", "Deleting", "DeletingFromArchive", "RenamingUnloaded", "RenamingLoaded",
]);
const FINAL_STATES = Object.freeze(["Removed"]);
const UNDER_TRY_LIMIT = "tries < `folderMoveTryCount`";
const AT_TRY_LIMIT = "tries = `folderMoveTryCount`";
const NEW_ID_FREE = "new ID free";
const NEW_ID_IN_USE = "new ID in use";
const NO_NEW_ID = "no new ID";
// Spec: IMPS-277, ADR-013
// Why: In spike S7, a virus scanner held a file of the folder for up to 176 ms. Five tries cover 400 ms; three cover only 200 ms.
// The guards UNDER_TRY_LIMIT and AT_TRY_LIMIT count against FOLDER_MOVE_TRIES (`folderMoveTryCount`).
const FOLDER_MOVE_TRIES = 5;
// Spec: IMPS-277
// Why: The time of the FolderMoveRetryTimer between two tries (4.4.12), also between the tries of one synchronous move.
const FOLDER_MOVE_GAP_MS = 100;

// @purity pure
function transition(source, trigger, target, effect, guard = "") {
  return Object.freeze({ source, trigger, guard, target, effect });
}

// Summary: folderMoveTransitionsOf shall return the transitions of one in-between state that moves a folder.
// Why: Each such state has the same five cells (4.4.5); only the end states and the effects differ. The stop goes back to the
// stable state where the request started, as a folder move that fails at the try limit does.
// @purity pure
function folderMoveTransitionsOf(source, { movedTarget, movedEffect, failedTarget, failedEffect, stopEffect = "stopFolderMove" }) {
  return [
    transition(source, "FolderMoved", movedTarget, movedEffect),
    transition(source, "FolderMoveFailed", source, "startFolderMoveRetryTimer", UNDER_TRY_LIMIT),
    transition(source, "FolderMoveFailed", failedTarget, failedEffect, AT_TRY_LIMIT),
    transition(source, "FolderMoveRetryTimerExpired", source, "moveFolderAgain"),
    transition(source, "ServerStopStarted", failedTarget, stopEffect),
  ];
}

// Summary: IGNORED_PAIRS are the pairs of a state and an event that the table marks "ignore" (4.4.5).
// Why: A stable state has nothing to stop, so the stop of the Board Server changes nothing there.
const IGNORED_PAIRS = Object.freeze(STABLE_STATES.map((source) => Object.freeze({ source, trigger: "ServerStopStarted" })));

// Summary: unhandledOf shall return the pairs of `states` and `triggers` that have no transition, each with the handling "ignore"
// when `ignored` names the pair, and "error" otherwise.
// @purity pure
function unhandledOf(states, triggers, transitions, ignored) {
  const isIgnored = (pair) => ignored.some((each) => each.source === pair.source && each.trigger === pair.trigger);
  return states.flatMap((source) => triggers.map((trigger) => ({ source, trigger })))
    .filter((pair) => !transitions.some((each) => each.source === pair.source && each.trigger === pair.trigger))
    .map((pair) => Object.freeze({ ...pair, handling: isIgnored(pair) ? "ignore" : "error" }));
}

const LIFECYCLE_TRANSITIONS = Object.freeze([
  transition("Unloaded", "LoadRequested", "Loading", "readBoardFiles"),
  transition("Unloaded", "UnloadRequested", "Unloaded", "replyNotLoaded"),
  transition("Unloaded", "ArchiveRequested", "Archiving", "moveIntoArchive"),
  transition("Unloaded", "RestoreRequested", "Unloaded", "replyBoardExists"),
  transition("Unloaded", "DeleteRequested", "Deleting", "moveIntoDeleting", "isDeletionPermitted"),
  transition("Unloaded", "DeleteRequested", "Unloaded", "replyPermissionNeeded", "no isDeletionPermitted"),
  transition("Unloaded", "RenameRequested", "RenamingUnloaded", "addRedirectAndMoveFolder", NEW_ID_FREE),
  transition("Unloaded", "RenameRequested", "Unloaded", "replyIdInUse", NEW_ID_IN_USE),
  transition("Unloaded", "RenameRequested", "Unloaded", "writeTitleAndReply", NO_NEW_ID),
  transition("Loaded", "LoadRequested", "Loaded", "touchAndReplyOpen"),
  transition("Loaded", "UnloadRequested", "Unloading", "saveForUnload"),
  transition("Loaded", "ArchiveRequested", "Unloading", "saveForUnloadAndDefer"),
  transition("Loaded", "RestoreRequested", "Loaded", "replyBoardExists"),
  transition("Loaded", "DeleteRequested", "Unloading", "saveForUnloadAndDefer", "isDeletionPermitted"),
  transition("Loaded", "DeleteRequested", "Loaded", "replyPermissionNeeded", "no isDeletionPermitted"),
  transition("Loaded", "RenameRequested", "RenamingLoaded", "saveAddRedirectAndMoveFolder", NEW_ID_FREE),
  transition("Loaded", "RenameRequested", "Loaded", "replyIdInUse", NEW_ID_IN_USE),
  transition("Loaded", "RenameRequested", "Loaded", "writeTitleAndReply", NO_NEW_ID),
  transition("Archived", "LoadRequested", "Archived", "replyBoardIsArchived"),
  transition("Archived", "UnloadRequested", "Archived", "replyUnknownBoard"),
  transition("Archived", "ArchiveRequested", "Archived", "replyUnknownBoard"),
  transition("Archived", "RestoreRequested", "Restoring", "moveOutOfArchive", "stored Boards < `maxStoredBoardCount`"),
  transition("Archived", "RestoreRequested", "Archived", "replyTooManyBoards", "stored Boards >= `maxStoredBoardCount`"),
  transition("Archived", "DeleteRequested", "DeletingFromArchive", "moveIntoDeleting", "isDeletionPermitted"),
  transition("Archived", "DeleteRequested", "Archived", "replyPermissionNeeded", "no isDeletionPermitted"),
  transition("Archived", "RenameRequested", "Archived", "replyUnknownBoard"),
  transition("Loading", "BoardFilesRead", "Loaded", "startLoadedBoard"),
  transition("Loading", "BoardFilesUnreadable", "Unloaded", "replyUnreadable"),
  transition("Loading", "UnloadForRoomFailed", "Unloaded", "replyNoRoom"),
  transition("Unloading", "SaveSucceeded", "Unloaded", "finishUnload"),
  transition("Unloading", "SaveFailed", "Loaded", "resumeAfterSaveFailed"),
  ...folderMoveTransitionsOf("Archiving", {
    movedTarget: "Archived", movedEffect: "replyArchived", failedTarget: "Unloaded", failedEffect: "replyFolderMoveFailed",
  }),
  ...folderMoveTransitionsOf("Restoring", {
    movedTarget: "Unloaded", movedEffect: "replyRestored", failedTarget: "Archived", failedEffect: "replyFolderMoveFailed",
  }),
  ...folderMoveTransitionsOf("Deleting", {
    movedTarget: "Removed", movedEffect: "removeFolder", failedTarget: "Unloaded", failedEffect: "replyFolderMoveFailed",
  }),
  ...folderMoveTransitionsOf("DeletingFromArchive", {
    movedTarget: "Removed", movedEffect: "removeFolder", failedTarget: "Archived", failedEffect: "replyFolderMoveFailed",
  }),
  ...folderMoveTransitionsOf("RenamingUnloaded", {
    movedTarget: "Unloaded", movedEffect: "finishRenameUnloaded", failedTarget: "Unloaded", failedEffect: "dropRedirectAndReplyRenameFailed",
    stopEffect: "stopRename",
  }),
  ...folderMoveTransitionsOf("RenamingLoaded", {
    movedTarget: "Loaded", movedEffect: "finishRenameLoaded", failedTarget: "Loaded", failedEffect: "dropRedirectAndReplyRenameFailed",
    stopEffect: "stopRename",
  }),
  transition("RenamingLoaded", "SaveFailed", "Loaded", "dropRedirectAndReplySaveFailed"),
  ...IN_BETWEEN_STATES.flatMap((source) => REQUESTS.map((trigger) => transition(source, trigger, source, "deferRequest"))),
]);

// Summary: BOARD_LIFECYCLE_STATE_MACHINE is the BoardLifecycleStateMachine of `docs/data/state-machines.json` (4.4.5).
// Why: The effects are names of the effects of the Host; `deferRequest` is the effect of this dispatcher itself.
// Why: Every pair with no transition but the IGNORED_PAIRS is "error": the result events come only from the step of their own
// in-between state, and the read and the save of Loading and Unloading end in the step that started them, before any stop.
const BOARD_LIFECYCLE_STATE_MACHINE = Object.freeze({
  name: "BoardLifecycleStateMachine",
  states: Object.freeze([...STABLE_STATES, ...IN_BETWEEN_STATES, ...FINAL_STATES]),
  finalStates: FINAL_STATES,
  inBetweenStates: IN_BETWEEN_STATES,
  transitions: LIFECYCLE_TRANSITIONS,
  unhandled: Object.freeze(unhandledOf([...STABLE_STATES, ...IN_BETWEEN_STATES], [...REQUESTS, ...RESULTS], LIFECYCLE_TRANSITIONS, IGNORED_PAIRS)),
});

// Summary: cellsOf shall return the transitions and the unhandled pair of a state and an event.
// @purity pure
function cellsOf(machine, stateName, trigger) {
  return {
    transitions: machine.transitions.filter((each) => each.source === stateName && each.trigger === trigger),
    unhandled: machine.unhandled.find((each) => each.source === stateName && each.trigger === trigger) || null,
  };
}

// Summary: createBoardLifecycle shall return the machine of one Board in `initialState`.
// Spec: ADR-013, FR-200
// Why: `guards[name](event)` and `effects[name](event, machine)` come from the Host. `onStateError(trigger, stateName)` gets a pair
// that the table marks "error", and a final state that gets an event; `onEffectError(error, event, homeState)` gets an error that
// an effect threw: the machine then stands in `homeState`, the stable state before the in-between state, so it never sticks.
// Why: An event is `{trigger, ...fields}`. `dispatch` returns after the queue is empty; an effect raises with `raise`.
// @purity non-pure
function createBoardLifecycle({ initialState, guards, effects, onStateError, onEffectError }) {
  let currentBoardLifecycleState = initialState;
  let homeState = initialState;
  let isRunning = false;
  const queue = [];
  const deferred = [];

  // Summary: branchOf shall return the one transition whose guard holds, or null when none holds or more than one holds.
  // @purity semi-pure-mutable
  function branchOf(transitions, event) {
    const holding = transitions.filter((each) => each.guard === "" || guards[each.guard](event));
    return holding.length === 1 ? holding[0] : null;
  }

  // @purity non-pure
  function step(event) {
    const sourceState = currentBoardLifecycleState;
    const { transitions, unhandled } = cellsOf(BOARD_LIFECYCLE_STATE_MACHINE, sourceState, event.trigger);
    const branch = branchOf(transitions, event);
    if (branch === null) {
      if (!unhandled || unhandled.handling === "error") onStateError(event.trigger, sourceState);
      return;
    }
    if (STABLE_STATES.includes(sourceState)) homeState = sourceState;
    currentBoardLifecycleState = branch.target;
    try {
      if (branch.effect === "deferRequest") deferred.push(event);
      else effects[branch.effect](event, machine);
    } catch (error) {
      currentBoardLifecycleState = homeState;
      queue.length = 0;
      onEffectError(error, event, homeState);
    }
    // Why: An in-between state defers the requests until it ends; then they come first, before any later event (4.4.5).
    if (!IN_BETWEEN_STATES.includes(currentBoardLifecycleState)) queue.unshift(...deferred.splice(0));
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
    // Summary: raise shall put a result event into the queue; an effect calls it, and the event runs after the effect.
    // @purity non-pure
    raise(event) {
      queue.push(event);
    },
    // Summary: defer shall keep a request until the in-between state ends (the effect "defer the ArchiveRequested" of 4.4.5).
    // @purity non-pure
    defer(event) {
      deferred.push(event);
    },
    // Summary: takeDeferred shall remove and return the deferred requests for which `isTaken(event)` holds.
    // @purity non-pure
    takeDeferred(isTaken) {
      const taken = deferred.filter(isTaken);
      for (const event of taken) deferred.splice(deferred.indexOf(event), 1);
      return taken;
    },
    // @purity semi-pure-mutable
    state: () => currentBoardLifecycleState,
    // @purity semi-pure-mutable
    isInBetween: () => IN_BETWEEN_STATES.includes(currentBoardLifecycleState),
  });
  return machine;
}

module.exports = {
  AT_TRY_LIMIT, BOARD_LIFECYCLE_STATE_MACHINE, FOLDER_MOVE_GAP_MS, FOLDER_MOVE_TRIES, NEW_ID_FREE, NEW_ID_IN_USE, NO_NEW_ID, UNDER_TRY_LIMIT,
  createBoardLifecycle,
};
