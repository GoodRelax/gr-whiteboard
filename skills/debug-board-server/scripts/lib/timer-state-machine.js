"use strict";

const { createEventDispatcher } = require("./event-dispatcher");

const SET_CLOCK = "set the clock to the duration of the timer";
const RESET_CLOCK = "set the clock to the duration of the timer again";
const CLEAR_CLOCK = "clear the clock";
const RAISE_EXPIRY = "raise the event of the timer (4.4.12) to the owner machine";

// Spec: IMPS-200, IMPS-202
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

// @purity pure
function transitionOf(machine, stateName, eventName, guard = "current start") {
  return machine.transitions.find((row) => row.source === stateName && row.trigger === eventName
    && (row.guard === undefined || row.guard === guard)) ?? null;
}

// Spec: IMPS-200, IMPS-742
// @purity non-pure
function createTimer({ clock, durationMs: timerDurationMs, onExpired, dispatcher: sharedDispatcher }) {
  const dispatcher = sharedDispatcher ?? createEventDispatcher({ reportError: (error) => clock.reportError?.(error) });
  const raiseExpiry = sharedDispatcher === undefined ? () => onExpired() : onExpired;
  let currentTimerState = TIMER_STATE_MACHINE.initial;
  let currentStart;

  // @purity non-pure
  function reserveClockPart(timerStart, remainingMs) {
    const partMs = Math.min(Math.max(0, remainingMs), MAX_CLOCK_PART_MS);
    return clock.setTimeout(() => dispatcher.dispatchExternalEvent(
      () => completeClockPart(timerStart, remainingMs, partMs),
      { isClockCallback: true },
    ), partMs);
  }

  // @purity non-pure
  function completeClockPart(timerStart, remainingMs, partMs) {
    if (timerStart === currentStart) {
      const nextRemainingMs = timerStart.deadlineMs === undefined
        ? remainingMs - partMs : timerStart.deadlineMs - clock.monoNowMs();
      if (nextRemainingMs > 0) {
        try {
          timerStart.clockHandle = reserveClockPart(timerStart, nextRemainingMs);
        } catch (error) {
          dispatcher.raiseEvent(() => receiveEvent("TimerCleared"));
          throw error;
        }
        return;
      }
    }
    receiveEvent("DurationElapsed", { timerStart });
  }

  // Spec: IMPS-770
  // @purity non-pure
  function receiveEvent(trigger, { timerStart, startDurationMs = timerDurationMs } = {}) {
    const guard = timerStart !== undefined && timerStart === currentStart ? "current start" : "superseded start";
    const transition = transitionOf(TIMER_STATE_MACHINE, currentTimerState, trigger, guard);
    if (transition === null) return;
    const previousStart = currentStart;
    let nextStart;
    if (transition.effect === SET_CLOCK || transition.effect === RESET_CLOCK) {
      const startedAtMs = clock.monoNowMs?.();
      nextStart = { deadlineMs: startedAtMs === undefined ? undefined : startedAtMs + startDurationMs };
      nextStart.clockHandle = reserveClockPart(nextStart, startDurationMs);
    }

    currentStart = nextStart;
    currentTimerState = transition.target;
    if (transition.effect === RAISE_EXPIRY) dispatcher.raiseEvent(raiseExpiry);
    else if (previousStart !== undefined) clock.clearTimeout(previousStart.clockHandle);
  }

  return Object.freeze({
    start: (startDurationMs) => dispatcher.raiseEvent(() => receiveEvent("TimerStarted", { startDurationMs })),
    clear: () => dispatcher.raiseEvent(() => receiveEvent("TimerCleared")),
    state: () => currentTimerState,
  });
}

module.exports = { MAX_CLOCK_PART_MS, TIMER_STATE_MACHINE, createTimer, transitionOf };
