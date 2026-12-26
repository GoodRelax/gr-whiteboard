"use strict";

// Summary: TimerStateMachine (Entity, 4.4.12) is one timer of the Board Server: it raises the event of its owner machine once its duration
// has passed after its last start.
// Spec: IMPS-200, IMPS-202
// Why: R4 asks for each timer as a state machine of its own, outside the effects of its owner machine.

// Why: The table is the TimerStateMachine of `docs/data/state-machines.json`; `ignore` marks the pairs that change nothing.
const TIMER_STATE_MACHINE = Object.freeze({
  name: "TimerStateMachine",
  initial: "Idle",
  transitions: Object.freeze([
    Object.freeze({ source: "Idle", trigger: "TimerStarted", target: "Running", effect: "setClock" }),
    Object.freeze({ source: "Running", trigger: "TimerStarted", target: "Running", effect: "setClock" }),
    Object.freeze({ source: "Running", trigger: "TimerCleared", target: "Idle", effect: "clearClock" }),
    Object.freeze({ source: "Running", trigger: "DurationElapsed", target: "Idle", effect: "raiseExpired" }),
  ]),
  ignored: Object.freeze([
    Object.freeze({ source: "Idle", trigger: "TimerCleared" }),
    Object.freeze({ source: "Idle", trigger: "DurationElapsed" }),
  ]),
});

// Spec: IMPS-742
// Why: `setTimeout` takes at most 2^31-1 ms and ends at once for a longer time, so a longer time runs in parts of this size.
const MAX_CLOCK_PART_MS = 2147483647;

// Summary: transitionOf shall return the transition of `machine` for the state and the event, or null for a pair that the table ignores.
// @purity pure
function transitionOf(machine, stateName, eventName) {
  return machine.transitions.find((each) => each.source === stateName && each.trigger === eventName) || null;
}

// Summary: createTimer shall return { start, clear, state } of one TimerStateMachine that calls `onExpired()` `durationMs` after its last start.
// Spec: IMPS-200, IMPS-742
// Why: `start(ms)` gives the duration of this start in place of `durationMs`, for a timer whose time comes from data (the
// ServerCertEndTimer counts to the end of a certificate).
// @purity non-pure
function createTimer({ clock, durationMs, onExpired }) {
  let currentTimerState = TIMER_STATE_MACHINE.initial;
  let handle = null;
  let startedDurationMs = durationMs;

  // Summary: setClockPart shall set the clock of the runtime for the time that is left, in parts of at most MAX_CLOCK_PART_MS.
  // @purity non-pure
  function setClockPart(leftMs) {
    const partMs = Math.min(Math.max(0, leftMs), MAX_CLOCK_PART_MS);
    handle = clock.setTimeout(() => (leftMs > partMs ? setClockPart(leftMs - partMs) : dispatch("DurationElapsed")), partMs);
  }

  // @purity non-pure
  function clearClock() {
    if (handle !== null) clock.clearTimeout(handle);
    handle = null;
  }

  const effects = Object.freeze({
    // @purity non-pure
    setClock() {
      clearClock();
      setClockPart(startedDurationMs);
    },
    clearClock,
    // @purity non-pure
    raiseExpired() {
      handle = null;
      onExpired();
    },
  });

  // Summary: dispatch shall move the timer by the table and run the effect of the transition after the state changed.
  // @purity non-pure
  function dispatch(eventName, eventDurationMs) {
    if (eventName === "TimerStarted") startedDurationMs = eventDurationMs === undefined ? durationMs : eventDurationMs;
    const transition = transitionOf(TIMER_STATE_MACHINE, currentTimerState, eventName);
    if (transition === null) return;
    currentTimerState = transition.target;
    effects[transition.effect]();
  }

  return Object.freeze({
    start: (startDurationMs) => dispatch("TimerStarted", startDurationMs),
    clear: () => dispatch("TimerCleared"),
    state: () => currentTimerState,
  });
}

module.exports = { MAX_CLOCK_PART_MS, TIMER_STATE_MACHINE, createTimer, transitionOf };
