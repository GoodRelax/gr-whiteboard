// Summary: BoardApiClient (Adapter) shall send the requests of the Page to the Board API of the Board Server, with the debug record of the Page.
// Spec: IMPS-350, IMPS-354
// Why: The debug record goes out only with a request that the Page sends for another reason, so it waits here until then.

const POST_LIMIT_MS = 60000;
// Spec: IMPS-350
const MAX_DEBUG_EVENTS = 50;

// Summary: createBoardApiClient shall return the requests of one Page to the Board at the base path that `getBoardBase` returns now.
// Why: The base path changes when the Board gets a new ID (FR-671), so each request reads it again.
// @purity non-pure
export function createBoardApiClient({ getBoardBase, boardToken, pageId }) {
  let debugEvents = [];
  let keyCount = 0;
  let streamAbort = new AbortController();

  // Spec: IMPS-350, IMPS-354
  // @purity non-pure
  function noteDebug(entry) {
    debugEvents.push(entry);
    if (debugEvents.length > MAX_DEBUG_EVENTS) debugEvents.shift();
  }

  // Summary: noteFailure shall keep a failure that the Page handles, for the debug record and the console of the browser.
  // Spec: IMPS-350
  // Why: `where` names the place in the code from a fixed list, so the record holds no text from the Board.
  // @purity non-pure
  function noteFailure(where, error) {
    noteDebug({ event: "pageError", where, errorName: error && typeof error.name === "string" ? error.name.slice(0, 40) : "Unknown" });
    console.warn(`gr-whiteboard: ${where}`, error);
  }

  // Spec: IMPS-350
  // @purity non-pure
  function noteKeyPress() {
    keyCount += 1;
  }

  // @purity non-pure
  function takeDebugEvents() {
    if (keyCount > 0) noteDebug({ event: "keys", count: keyCount });
    keyCount = 0;
    const taken = debugEvents;
    debugEvents = [];
    return taken;
  }

  // Why: `isCutWithStream` ends a request when the stream breaks: after a sleep of the computer, its connection may never answer.
  // @purity non-pure
  async function post(name, body, { hasDebug = false, isCutWithStream = false } = {}) {
    const events = hasDebug ? takeDebugEvents() : [];
    const abort = new AbortController();
    const end = () => abort.abort();
    const limit = setTimeout(end, POST_LIMIT_MS);
    const streamSignal = isCutWithStream ? streamAbort.signal : null;
    if (streamSignal) streamSignal.addEventListener("abort", end);
    try {
      const res = await fetch(`${getBoardBase()}/api/${name}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-board-token": boardToken },
        body: JSON.stringify({ pageId, ...body, ...(events.length > 0 ? { debugEvents: events } : {}) }),
        signal: abort.signal,
      });
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(limit);
      if (streamSignal) streamSignal.removeEventListener("abort", end);
    }
  }

  // Summary: abortStreamRequests shall end each running request that was sent with `isCutWithStream`.
  // @purity non-pure
  function abortStreamRequests() {
    streamAbort.abort();
    streamAbort = new AbortController();
  }

  return Object.freeze({ noteDebug, noteFailure, noteKeyPress, post, abortStreamRequests });
}
