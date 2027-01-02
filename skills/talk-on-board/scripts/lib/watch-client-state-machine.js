"use strict";

// Spec: FR-219, FR-723, IMPS-305, IMPS-306, IMPS-307, IMPS-308
const WATCH_CLIENT_STATE_MACHINE = Object.freeze({
  name: "WatchClientStateMachine",
  initial: "Connecting",
  states: Object.freeze(["Connecting", "Streaming", "Retrying", "Ended"]),
  finalStates: Object.freeze(["Ended"]),
  transitions: Object.freeze([
    Object.freeze({ source: "Connecting", trigger: "StreamOpened", target: "Streaming", effect: "print WatchStarted" }),
    Object.freeze({ source: "Retrying", trigger: "StreamOpened", target: "Streaming", effect: "clear the WatchRetryTimer" }),
    Object.freeze({ source: "Streaming", trigger: "LastLineReceived", target: "Ended", effect: "print the last line, exit 0" }),
    Object.freeze({ source: "Connecting", trigger: "StreamBroken", target: "Retrying", effect: "start the WatchRetryTimer and the RetryDelayTimer" }),
    Object.freeze({ source: "Streaming", trigger: "StreamBroken", target: "Retrying", effect: "start the WatchRetryTimer and the RetryDelayTimer" }),
    Object.freeze({ source: "Retrying", trigger: "StreamBroken", target: "Retrying", effect: "start the RetryDelayTimer" }),
    Object.freeze({ source: "Connecting", trigger: "ConnectRefused", target: "Ended", effect: "print the error line, exit 1" }),
    Object.freeze({ source: "Retrying", trigger: "ConnectRefused", target: "Ended", effect: "print WatchLost, exit 1" }),
    Object.freeze({ source: "Retrying", trigger: "WatchRetryTimerExpired", target: "Ended", effect: "print WatchLost, exit 1" }),
    Object.freeze({ source: "Retrying", trigger: "RetryDelayExpired", target: "Retrying", effect: "open the stream again" }),
  ]),
  unhandled: Object.freeze([
    Object.freeze({ source: "Streaming", trigger: "StreamOpened", handling: "error" }),
    Object.freeze({ source: "Connecting", trigger: "LastLineReceived", handling: "error" }),
    Object.freeze({ source: "Retrying", trigger: "LastLineReceived", handling: "error" }),
    Object.freeze({ source: "Streaming", trigger: "ConnectRefused", handling: "error" }),
    Object.freeze({ source: "Connecting", trigger: "WatchRetryTimerExpired", handling: "ignore" }),
    Object.freeze({ source: "Streaming", trigger: "WatchRetryTimerExpired", handling: "ignore" }),
    Object.freeze({ source: "Connecting", trigger: "RetryDelayExpired", handling: "ignore" }),
    Object.freeze({ source: "Streaming", trigger: "RetryDelayExpired", handling: "ignore" }),
  ]),
});

// @purity pure
function watchClientStateCellOf(stateName, eventName) {
  if (WATCH_CLIENT_STATE_MACHINE.finalStates.includes(stateName)) return "ignore";
  const isMatchingRow = (row) => row.source === stateName && row.trigger === eventName;
  return WATCH_CLIENT_STATE_MACHINE.transitions.find(isMatchingRow)
    ?? WATCH_CLIENT_STATE_MACHINE.unhandled.find(isMatchingRow)?.handling
    ?? "error";
}

// Summary: missedSendsOf shall return the kept Sends after `fromMs` up to `untilMs` (the time at which the stream opened
// again), in the order of the records.
// Spec: FR-715, FR-1030, IMPS-579
// @purity pure
function missedSendsOf(records, fromMs, untilMs) {
  return records.filter(({ atMs }) => atMs > fromMs && atMs <= untilMs);
}

// Spec: FR-1030, FR-1125, IMPS-579
// Why: A stream Send carries no sequence number, so matching uses time and content and consumes one copy.
// @purity pure
function replayedSendOf(event, { streamSendKeys, keptSendKeys }, comesFromStream) {
  const sendKey = JSON.stringify([event.atMs, event.messages, event.boardChanges]);
  const otherSendKeys = comesFromStream ? keptSendKeys : streamSendKeys;
  const matchIndex = otherSendKeys.indexOf(sendKey);
  if (matchIndex >= 0) {
    const remainingSendKeys = [...otherSendKeys.slice(0, matchIndex), ...otherSendKeys.slice(matchIndex + 1)];
    return {
      streamSendKeys: comesFromStream ? streamSendKeys : remainingSendKeys,
      keptSendKeys: comesFromStream ? remainingSendKeys : keptSendKeys,
      isFirstCopy: false,
    };
  }

  return {
    streamSendKeys: comesFromStream ? [...streamSendKeys, sendKey] : streamSendKeys,
    keptSendKeys: comesFromStream ? keptSendKeys : [...keptSendKeys, sendKey],
    isFirstCopy: true,
  };
}

module.exports = { WATCH_CLIENT_STATE_MACHINE, missedSendsOf, replayedSendOf, watchClientStateCellOf };
