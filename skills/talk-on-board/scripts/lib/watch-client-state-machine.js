"use strict";

// Summary: WatchClientStateMachine (Entity) holds the state transition table (4.4.9) of one `client.js watch`, the
// cell of each pair of a state and an event, and the choice of the Sends that a broken stream missed.
// Spec: FR-219, FR-723, FR-715, IMPS-305, IMPS-306, IMPS-307, IMPS-308, IMPS-579
// Why: The rules of the watch have no I/O, so they live in this Entity; client.js (Framework) keeps the stream, the
// timers, and the printing.

const { transitionOf } = require("../../../debug-board-server/scripts/lib/timer-state-machine");

// Spec: FR-219, FR-723, IMPS-305, IMPS-306, IMPS-307, IMPS-308
// Why: The table is the WatchClientStateMachine of `docs/data/state-machines.json` (4.4.9). `ignored` pairs change
// nothing; `errors` are pairs that cannot come there, so they write a warning and change nothing.
const WATCH_CLIENT_STATE_MACHINE = Object.freeze({
  name: "WatchClientStateMachine",
  initial: "Connecting",
  transitions: Object.freeze([
    Object.freeze({ source: "Connecting", trigger: "StreamOpened", target: "Streaming", effect: "printWatchStartedLine" }),
    Object.freeze({ source: "Retrying", trigger: "StreamOpened", target: "Streaming", effect: "clearRetryTimer" }),
    Object.freeze({ source: "Streaming", trigger: "LastLineReceived", target: "Ended", effect: "exitOk" }),
    Object.freeze({ source: "Connecting", trigger: "StreamBroken", target: "Retrying", effect: "startBothTimers" }),
    Object.freeze({ source: "Streaming", trigger: "StreamBroken", target: "Retrying", effect: "startBothTimers" }),
    Object.freeze({ source: "Retrying", trigger: "StreamBroken", target: "Retrying", effect: "startDelayTimer" }),
    Object.freeze({ source: "Connecting", trigger: "ConnectRefused", target: "Ended", effect: "printRefusal" }),
    Object.freeze({ source: "Retrying", trigger: "ConnectRefused", target: "Ended", effect: "printLost" }),
    Object.freeze({ source: "Retrying", trigger: "WatchRetryTimerExpired", target: "Ended", effect: "printLost" }),
    Object.freeze({ source: "Retrying", trigger: "RetryDelayExpired", target: "Retrying", effect: "openStreamAgain" }),
  ]),
  ignored: Object.freeze([
    Object.freeze({ source: "Connecting", trigger: "WatchRetryTimerExpired" }),
    Object.freeze({ source: "Streaming", trigger: "WatchRetryTimerExpired" }),
    Object.freeze({ source: "Connecting", trigger: "RetryDelayExpired" }),
    Object.freeze({ source: "Streaming", trigger: "RetryDelayExpired" }),
  ]),
  errors: Object.freeze([
    Object.freeze({ source: "Streaming", trigger: "StreamOpened" }),
    Object.freeze({ source: "Connecting", trigger: "LastLineReceived" }),
    Object.freeze({ source: "Retrying", trigger: "LastLineReceived" }),
    Object.freeze({ source: "Streaming", trigger: "ConnectRefused" }),
  ]),
});

// Summary: watchClientStateCellOf shall return the transition `{source, trigger, target, effect}` of the pair, "ignore" for an
// ignored pair or any event in the final state `Ended`, or "error" for a pair that cannot come there.
// @purity pure
function watchClientStateCellOf(stateName, eventName) {
  if (stateName === "Ended") return "ignore";
  const transition = transitionOf(WATCH_CLIENT_STATE_MACHINE, stateName, eventName);
  if (transition !== null) return transition;
  const isError = WATCH_CLIENT_STATE_MACHINE.errors.some((each) => each.source === stateName && each.trigger === eventName);
  return isError ? "error" : "ignore";
}

// Summary: missedSendsOf shall return the kept Sends after `fromMs` up to `untilMs` (the time at which the stream opened
// again), in the order of the records.
// Spec: FR-715, FR-1030, IMPS-579
// @purity pure
function missedSendsOf(records, fromMs, untilMs) {
  return records.filter(({ atMs }) => atMs > fromMs && atMs <= untilMs);
}

module.exports = { WATCH_CLIENT_STATE_MACHINE, missedSendsOf, watchClientStateCellOf };
