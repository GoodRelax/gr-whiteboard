// Summary: StreamConnection (Framework) shall keep the event stream of the Page to the Board Server open by the PageConnectionStateMachine.
// Spec: FR-745, FR-748, IMPS-21, IMPS-25, IMPS-53, IMPS-325, IMPS-326, IMPS-327
// Why: The table of the states stands in the Entity module connection-state.mjs; this module runs its effects.

import { nextConnectionState } from "./connection-state.mjs";

// Spec: IMPS-25, IMPS-325 (`pageRetryMs`)
const PAGE_RETRY_MS = 5000;
// Spec: FR-748
// Why: `streamStallMs` of the PageConnectionStateMachine.
// Why: The Server sends "heartbeatSent" every 20 s. A Page that slept, or whose network went away, gets no error, only silence.
const STREAM_STALL_MS = 50000;
const WATCH_STREAM_MS = 5000;

// Summary: createStreamConnection shall return the commands of the stream of one Page, through the ports of the Page.
// Why: `ports` holds what other parts of the Page own: `getBoardBase`, `boardToken`, `pageId`, `eventActions` (the action of each
// stream event), `scheduleFlush`, `abortStreamRequests`, `showPalette`, and `noteFailure`.
// @purity non-pure
export function createStreamConnection(ports) {
  let currentPageConnectionState = "Connecting";
  let currentClosedReason = null;
  let eventSource = null;
  let lastStreamEventMs = 0;
  let retryTimer = null;
  let stallTimer = null;

  // @purity semi-pure-mutable
  function isConnected() {
    return currentPageConnectionState === "Connected";
  }

  // @purity semi-pure-mutable
  function connectionState() {
    return currentPageConnectionState;
  }

  // @purity semi-pure-mutable
  function closedReason() {
    return currentClosedReason;
  }

  // Summary: onConnectionEvent shall move the PageConnectionStateMachine and run its effect.
  // Spec: FR-745, FR-748, IMPS-25, IMPS-325, IMPS-326, IMPS-327
  // Why: The effect `flush` sends after the action of `streamOpened` has brought the Page in step, so it runs at the next turn.
  // @purity non-pure
  function onConnectionEvent(trigger, reason = null) {
    const { target, effect } = nextConnectionState(currentPageConnectionState, trigger, reason);
    currentPageConnectionState = target;
    if (effect === "flush") {
      stopRetryTimer();
      startStallTimer();
      ports.scheduleFlush(0);
    } else if (effect === "startRetryTimer") startRetryTimer();
    else if (effect === "openStream") openStream();
    else if (effect === "showNotice") {
      stopRetryTimer();
      currentClosedReason = reason;
    } else if (effect === "error") console.error(`gr-whiteboard: ${trigger} in the state ${target}`);
    if (target !== "Connected") {
      stopStallTimer();
      ports.abortStreamRequests();
    }
    ports.showPalette();
  }

  // @purity non-pure
  function startRetryTimer() {
    stopRetryTimer();
    retryTimer = setTimeout(() => onConnectionEvent("RetryTimerExpired"), PAGE_RETRY_MS);
  }

  // @purity non-pure
  function stopRetryTimer() {
    clearTimeout(retryTimer);
    retryTimer = null;
  }

  // Summary: startStallTimer shall raise StreamStalled when `streamStallMs` pass with no line of the stream.
  // @purity non-pure
  function startStallTimer() {
    stopStallTimer();
    stallTimer = setTimeout(() => onConnectionEvent("StreamStalled"), STREAM_STALL_MS);
  }

  // @purity non-pure
  function stopStallTimer() {
    clearTimeout(stallTimer);
    stallTimer = null;
  }

  // @purity non-pure
  function noteStreamLine() {
    lastStreamEventMs = Date.now();
    if (stallTimer !== null) startStallTimer();
  }

  // Summary: openStream shall open the event stream of the Page and close the one before.
  // Spec: IMPS-21, IMPS-25, IMPS-53
  // Why: After a break, the browser tries again by itself once after 2 s. When that fails too, the timer of 5 s takes over.
  // @purity non-pure
  function openStream() {
    if (eventSource) eventSource.close();
    const query = new URLSearchParams({ boardToken: ports.boardToken, pageId: ports.pageId, isPageVisible: document.visibilityState === "visible" ? "1" : "0" });
    const current = new EventSource(`${ports.getBoardBase()}/api/stream?${query}`);
    eventSource = current;
    lastStreamEventMs = Date.now();
    for (const [type, action] of Object.entries(ports.eventActions)) {
      current.addEventListener(type, (event) => {
        // @purity non-pure
        if (current !== eventSource) return;
        noteStreamLine();
        let data;
        try {
          data = JSON.parse(event.data);
        } catch (error) {
          ports.noteFailure("stream", error);
          return;
        }
        if (data !== null && typeof data === "object") action(data);
      });
    }
    current.addEventListener("streamCloseAnnounced", (event) => {
      // @purity non-pure
      if (current !== eventSource) return;
      let reason = null;
      try {
        const data = JSON.parse(event.data);
        reason = data && typeof data.reason === "string" ? data.reason : null;
      } catch (error) {
        ports.noteFailure("stream", error);
      }
      current.close();
      onConnectionEvent("StreamClosingReceived", reason);
    });
    current.onerror = () => {
      // @purity non-pure
      if (current !== eventSource) return;
      if (!isConnected()) current.close();
      onConnectionEvent("StreamFailed");
    };
  }

  // Summary: checkStream shall notice a stream that broke without an error.
  // Spec: FR-748, IMPS-25
  // Why: After a sleep of the computer the timers of the Page may not have run yet, so a Page that wakes up looks at once.
  // @purity non-pure
  function checkStream() {
    if (!eventSource) return;
    if (Date.now() - lastStreamEventMs > STREAM_STALL_MS) onConnectionEvent("StreamStalled");
    else if (isConnected() && eventSource.readyState === EventSource.CLOSED) onConnectionEvent("StreamFailed");
  }

  // @purity non-pure
  function connect() {
    openStream();
    setInterval(checkStream, WATCH_STREAM_MS);
    for (const type of ["online", "pageshow", "focus"]) window.addEventListener(type, checkStream);
  }

  return Object.freeze({ isConnected, connectionState, closedReason, onConnectionEvent, openStream, checkStream, connect });
}
