"use strict";

// Summary: TimerStateMachine (Entity, 4.4.12) is one timer of the Board Server: it raises the event of its owner machine once its duration
// has passed after its last start.
// Spec: IMPS-200, IMPS-202
// Why: R4 asks for each timer as a state machine of its own, outside the effects of its owner machine.

const SET_CLOCK = "set the clock to the duration of the timer";
const RESET_CLOCK = "set the clock to the duration of the timer again";
const CLEAR_CLOCK = "clear the clock";
const RAISE_EXPIRY = "raise the event of the timer (4.4.12) to the owner machine";

// Why: The table follows TimerStateMachine in docs/data/state-machines.json.
const TIMER_STATE_MACHINE = Object.freeze({
  name: "TimerStateMachine",
  initial: "Idle",
  states: Object.freeze(["Idle", "Running"]),
  transitions: Object.freeze([
    Object.freeze({ source: "Idle", trigger: "TimerStarted", target: "Running", effect: SET_CLOCK }),
    Object.freeze({ source: "Running", trigger: "TimerStarted", target: "Running", effect: RESET_CLOCK }),
    Object.freeze({ source: "Running", trigger: "TimerCleared", target: "Idle", effect: CLEAR_CLOCK }),
    Object.freeze({ source: "Running", trigger: "DurationElapsed", target: "Idle", guard: "current start", effect: RAISE_EXPIRY }),
  ]),
  unhandled: Object.freeze([
    Object.freeze({ source: "Idle", trigger: "TimerCleared", handling: "ignore" }),
    Object.freeze({ source: "Idle", trigger: "DurationElapsed", handling: "ignore" }),
    Object.freeze({ source: "Running", trigger: "DurationElapsed", guard: "superseded start", handling: "ignore" }),
  ]),
});

// Spec: IMPS-742
// Why: `setTimeout` takes at most 2^31-1 ms and ends at once for a longer time, so a longer time runs in parts of this size.
const MAX_CLOCK_PART_MS = 2147483647;

// Summary: transitionOf shall return the transition of `machine` for the state and the event, or null for a pair that the table ignores.
// @purity pure
function transitionOf(machine, stateName, eventName, guard = "current start") {
  return machine.transitions.find((row) => row.source === stateName && row.trigger === eventName
    && (row.guard === undefined || row.guard === guard)) ?? null;
}

// Spec: IMPS-200, IMPS-742
// Why: `start(ms)` overrides `durationMs` for a timer whose duration comes from data.
// @purity non-pure
function createTimer({ clock, durationMs, onExpired, dispatcher }) {
  let currentTimerState = TIMER_STATE_MACHINE.initial;
  let currentStart;
  let handle = null;

  // @purity non-pure
  function clearClock() {
    currentStart = undefined;
    const previousHandle = handle;
    handle = null;
    if (previousHandle !== null) clock.clearTimeout(previousHandle);
  }

  // @purity non-pure
  function setClockPart(start, leftMs) {
    const partMs = Math.min(Math.max(0, leftMs), MAX_CLOCK_PART_MS);
    handle = clock.setTimeout(
      // @purity non-pure
      () => {
      // @purity non-pure
      const completePart = (stageOutput) => {
        if (start === currentStart && leftMs > partMs) {
          const remainingMs = start.deadlineMs === undefined ? leftMs - partMs : start.deadlineMs - clock.monoNowMs();
          if (remainingMs > 0) {
            setClockPart(start, remainingMs);
            return;
          }
        }
        dispatch("DurationElapsed", { start, stageOutput });
      };
      if (dispatcher === undefined) completePart();
      else {
        dispatcher.enqueue(completePart);
        dispatcher.drain();
      }
    }, partMs);
  }

  // @purity non-pure
  function dispatch(trigger, { start, startDurationMs, stageOutput } = {}) {
    const guard = start !== undefined && start === currentStart ? "current start" : "superseded start";
    const transition = transitionOf(TIMER_STATE_MACHINE, currentTimerState, trigger, guard);
    if (transition === null) return;
    currentTimerState = transition.target;
    switch (transition.effect) {
      case SET_CLOCK:
      case RESET_CLOCK: {
        const duration = startDurationMs === undefined ? durationMs : startDurationMs;
        const startedAtMs = clock.monoNowMs?.();
        clearClock();
        currentStart = { deadlineMs: startedAtMs === undefined ? undefined : startedAtMs + duration };
        setClockPart(currentStart, duration);
        break;
      }
      case CLEAR_CLOCK: clearClock(); break;
      case RAISE_EXPIRY:
        currentStart = undefined;
        handle = null;
        if (stageOutput === undefined) onExpired();
        else onExpired(stageOutput);
        break;
    }
  }

  return Object.freeze({
    start: (startDurationMs) => dispatch("TimerStarted", { startDurationMs }),
    clear: () => dispatch("TimerCleared"),
    state: () => currentTimerState,
  });
}

module.exports = { MAX_CLOCK_PART_MS, TIMER_STATE_MACHINE, createTimer, transitionOf };
