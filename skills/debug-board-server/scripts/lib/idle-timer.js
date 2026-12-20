"use strict";

// Summary: IdleTimer (Entity with a clock) tells when nobody used one Loaded Board for `idleMs`.
// Spec: IMPS-200, IMPS-202, FR-161, IMPS-204
// Why: `warnMs` before the end it warns the Pages once, and any touch starts the time again (R-039, R-216).
// Why: The IdleTimerStateMachine of 4.4.7 has the states Counting, Warned, and Stopped; Stopped is final.

// @purity pure
function warnTimeOf(idleMs, defaultWarnMs) {
  return Math.min(defaultWarnMs, Math.floor(idleMs / 2));
}

// Summary: createIdleTimer shall call onWarn(stopAtMs), onClear() (a touch after a warning), and onIdle() (the time is over).
// Spec: IMPS-200, IMPS-202
// Why: `idleMs` 0 turns the timer off. `onStateError(eventName, stateName)` gets an event that the state cannot have.
// @purity non-pure
function createIdleTimer({ clock, idleMs, warnMs, onWarn, onClear, onIdle, onStateError = () => {} }) {
  let warnTimer = null;
  let idleTimer = null;
  let currentIdleTimerState = "Counting";
  let stopAtMs = null;

  // @purity non-pure
  function clear() {
    if (warnTimer !== null) clock.clearTimeout(warnTimer);
    if (idleTimer !== null) clock.clearTimeout(idleTimer);
    warnTimer = null;
    idleTimer = null;
  }

  // @purity non-pure
  function start() {
    clear();
    if (!(idleMs > 0)) return;
    stopAtMs = clock.now() + idleMs;
    warnTimer = clock.setTimeout(expireWarn, idleMs - warnMs);
    idleTimer = clock.setTimeout(expireIdle, idleMs);
  }

  // Summary: expireWarn shall run the event WarnTimerExpired.
  // @purity non-pure
  function expireWarn() {
    warnTimer = null;
    if (currentIdleTimerState !== "Counting") return;
    currentIdleTimerState = "Warned";
    onWarn(stopAtMs);
  }

  // Summary: expireIdle shall run the event IdleTimerExpired.
  // Why: Counting cannot have it, because the warning comes first; the time starts again, so the Board still unloads later.
  // @purity non-pure
  function expireIdle() {
    idleTimer = null;
    if (currentIdleTimerState === "Stopped") return;
    if (currentIdleTimerState === "Counting") {
      onStateError("IdleTimerExpired", currentIdleTimerState);
      start();
      return;
    }
    onIdle();
  }

  return Object.freeze({
    // Summary: touch shall start the time again, because a Page or the Agent did something.
    // Spec: IMPS-200, IMPS-204
    // @purity non-pure
    touch() {
      if (currentIdleTimerState === "Stopped") return;
      if (currentIdleTimerState === "Warned") {
        currentIdleTimerState = "Counting";
        onClear();
      }
      start();
    },
    // Summary: stop shall end the timer for good (the event BoardUnloading).
    // @purity non-pure
    stop() {
      clear();
      currentIdleTimerState = "Stopped";
    },
    expireWarn,
    expireIdle,
    state: () => currentIdleTimerState,
    // Why: The time when the Board unloads, while a warning is shown; else null.
    warningStopAtMs: () => (currentIdleTimerState === "Warned" ? stopAtMs : null),
  });
}

module.exports = { createIdleTimer, warnTimeOf };
