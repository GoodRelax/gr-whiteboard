"use strict";

// Summary: IdleTimer (Entity with a clock) runs the BoardIdleStateMachine (4.4.7) of one Loaded Board: it warns the Pages
// `warnMs` before the end and asks for the unload when nobody touched the Board for `idleMs`.
// Spec: IMPS-200, IMPS-202, FR-159, FR-160, FR-161, IMPS-204
// Why: The WarnTimer and the IdleTimer are TimerStateMachines of their own (4.4.12), and any touch starts both again (R-039, R-216).

const { createTimer, transitionOf } = require("./timer-state-machine");

// Why: The table is the BoardIdleStateMachine of `docs/data/state-machines.json`; Stopped is final, so it has no row.
const BOARD_IDLE_STATE_MACHINE = Object.freeze({
  name: "BoardIdleStateMachine",
  initial: "Counting",
  transitions: Object.freeze([
    Object.freeze({ source: "Counting", trigger: "Touched", target: "Counting", effect: "startTimers" }),
    Object.freeze({ source: "Warned", trigger: "Touched", target: "Counting", effect: "clearWarningAndStartTimers" }),
    Object.freeze({ source: "Counting", trigger: "WarnTimerExpired", target: "Warned", effect: "sendWarning" }),
    Object.freeze({ source: "Warned", trigger: "IdleTimerExpired", target: "Warned", effect: "requestUnload" }),
    Object.freeze({ source: "Counting", trigger: "BoardUnloadStarted", target: "Stopped", effect: "clearTimers" }),
    Object.freeze({ source: "Warned", trigger: "BoardUnloadStarted", target: "Stopped", effect: "clearTimers" }),
  ]),
  ignored: Object.freeze([Object.freeze({ source: "Warned", trigger: "WarnTimerExpired" })]),
  errors: Object.freeze([Object.freeze({ source: "Counting", trigger: "IdleTimerExpired" })]),
  finalStates: Object.freeze(["Stopped"]),
});

// @purity pure
function warnTimeOf(idleMs, defaultWarnMs) {
  return Math.min(defaultWarnMs, Math.floor(idleMs / 2));
}

// Summary: createIdleTimer shall call onWarn(unloadAtMs), onClear() (a touch after a warning), and onIdle() (the time is over).
// Spec: IMPS-200, IMPS-202
// Why: `onStateError(eventName, stateName)` gets an event that the table marks `error`.
// @purity non-pure
function createIdleTimer({ clock, idleMs, warnMs, onWarn, onClear, onIdle, onStateError = () => {} }) {
  let currentBoardIdleState = BOARD_IDLE_STATE_MACHINE.initial;
  let unloadAtMs = null;
  const warnTimer = createTimer({ clock, durationMs: idleMs - warnMs, onExpired: () => dispatch("WarnTimerExpired") });
  const idleTimer = createTimer({ clock, durationMs: idleMs, onExpired: () => dispatch("IdleTimerExpired") });

  // @purity non-pure
  function startTimers() {
    // Why: `unloadAtMs` goes to the Pages, so it is a wall-clock time; the timers themselves measure the duration.
    unloadAtMs = clock.now() + idleMs;
    warnTimer.start();
    idleTimer.start();
  }

  const effects = Object.freeze({
    startTimers,
    // @purity non-pure
    clearWarningAndStartTimers() {
      onClear();
      startTimers();
    },
    sendWarning: () => onWarn(unloadAtMs),
    requestUnload: () => onIdle(),
    // @purity non-pure
    clearTimers() {
      warnTimer.clear();
      idleTimer.clear();
    },
  });

  // Summary: dispatch shall move the machine by the table and run the effect after the state changed.
  // Why: Counting cannot get IdleTimerExpired, because the warning comes first; the timers start again, so the Board still unloads.
  // @purity non-pure
  function dispatch(eventName) {
    if (BOARD_IDLE_STATE_MACHINE.finalStates.includes(currentBoardIdleState)) return;
    const transition = transitionOf(BOARD_IDLE_STATE_MACHINE, currentBoardIdleState, eventName);
    if (transition === null) {
      if (BOARD_IDLE_STATE_MACHINE.errors.some((each) => each.source === currentBoardIdleState && each.trigger === eventName)) {
        onStateError(eventName, currentBoardIdleState);
        startTimers();
      }
      return;
    }
    currentBoardIdleState = transition.target;
    effects[transition.effect]();
  }

  startTimers();

  return Object.freeze({
    // Spec: IMPS-200, IMPS-204
    touch: () => dispatch("Touched"),
    stop: () => dispatch("BoardUnloadStarted"),
    expireWarn: () => dispatch("WarnTimerExpired"),
    expireIdle: () => dispatch("IdleTimerExpired"),
    state: () => currentBoardIdleState,
    // Why: The time when the Board unloads, while a warning is shown; else null.
    warnedUnloadAtMs: () => (currentBoardIdleState === "Warned" ? unloadAtMs : null),
  });
}

module.exports = { BOARD_IDLE_STATE_MACHINE, createIdleTimer, warnTimeOf };
