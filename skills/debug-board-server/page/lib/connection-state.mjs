// Summary: ConnectionState (Entity) shall hold the PageConnectionStateMachine (`currentPageConnectionState`).
// Spec: FR-748, FR-745, IMPS-25, IMPS-325, IMPS-326, IMPS-327

export const CONNECTION_STATES = Object.freeze(["Connecting", "Connected", "Retrying", "Closed"]);
export const CONNECTION_EVENTS = Object.freeze([
  "StreamOpenedReceived", "StreamFailed", "StreamStalled", "StreamClosingReceived", "RetryTimerExpired",
]);
// Why: After these reasons the Board never comes back under this address, so the Page stops trying.
const FINAL_REASONS = Object.freeze(["archived", "deleted"]);

const RETRY = Object.freeze({ target: "Retrying", effect: "startRetryTimer" });
const OPENED = Object.freeze({ target: "Connected", effect: "flush" });

// Why: A pair that is missing here is ignored: the state stays and nothing happens.
const TRANSITIONS = Object.freeze({
  StreamOpenedReceived: { Connecting: OPENED, Connected: OPENED, Retrying: OPENED },
  StreamFailed: { Connecting: RETRY, Connected: RETRY },
  StreamStalled: { Connecting: RETRY, Connected: RETRY },
  StreamClosingReceived: { Connecting: RETRY, Connected: RETRY },
  RetryTimerExpired: { Retrying: Object.freeze({ target: "Connecting", effect: "openStream" }) },
});

// Summary: nextConnectionState shall return `{target, effect}` for a trigger; `reason` is the reason of StreamClosingReceived.
// Spec: FR-745, FR-748, IMPS-326, IMPS-327
// Why: The effect is null, "flush", "startRetryTimer", "openStream", "showNotice", or "error" (a trigger that the state never gets).
// @purity pure
export function nextConnectionState(currentPageConnectionState, trigger, reason = null) {
  if (currentPageConnectionState === "Closed") {
    return { target: currentPageConnectionState, effect: trigger === "StreamOpenedReceived" ? "error" : null };
  }
  if (trigger === "StreamClosingReceived" && FINAL_REASONS.includes(reason)) return { target: "Closed", effect: "showNotice" };
  return (TRANSITIONS[trigger] && TRANSITIONS[trigger][currentPageConnectionState]) || { target: currentPageConnectionState, effect: null };
}
