"use strict";

// Summary: WatcherRegistry (Use Case) keeps the watch streams of one Loaded Board and tells who watches it.
// Spec: IMPS-299, IMPS-304, IMPS-309, FR-224, IMPS-323, ADR-014
// Why: The Server knows who watches because the stream is open; nothing else counts as a Watcher.

const { eventLine } = require("./event-sink");
const { resolveWatcherName } = require("./board-id");

// Spec: IMPS-323
const WATCHER_GRACE_MS = 10000;

// Summary: WATCHER_PRESENCE_TABLE is the WatcherPresenceStateMachine of 4.4.6, one cell per event and state.
// Why: A cell is `{next, action}`, "ignore", or "error"; the tests walk every cell.
const WATCHER_PRESENCE_TABLE = Object.freeze({
  WatcherJoined: Object.freeze({
    Unwatched: Object.freeze({ next: "Watched", action: "sendWatchers" }),
    Watched: Object.freeze({ next: "Watched", action: "sendWatchers" }),
    GraceWaiting: Object.freeze({ next: "Watched", action: "stopTimerAndSendWatchers" }),
  }),
  WatcherLeft: Object.freeze({
    Unwatched: "error",
    Watched: Object.freeze({ next: "Watched", action: "sendWatchers" }),
    GraceWaiting: "error",
  }),
  LastWatcherLeft: Object.freeze({
    Unwatched: "error",
    Watched: Object.freeze({ next: "GraceWaiting", action: "startTimer" }),
    GraceWaiting: "error",
  }),
  WatcherGraceTimerExpired: Object.freeze({
    Unwatched: "ignore",
    Watched: "ignore",
    GraceWaiting: Object.freeze({ next: "Unwatched", action: "sendNoWatcher" }),
  }),
});

// Summary: createWatcherRegistry shall return the Watchers of one Board and its presence state.
// Spec: IMPS-299, IMPS-309, IMPS-323, FR-742, FR-961
// Why: `onWatchers({count, names})` tells the Pages; `onGraceOver()` runs after the last Watcher stayed away for the grace.
// Why: `onStateError(eventName, stateName)` gets an event that the state cannot have (4.4: send BoardWarning, stay).
// @purity non-pure
function createWatcherRegistry({ clock, boardIdOf, onWatchers, onGraceOver, onStateError, graceMs = WATCHER_GRACE_MS }) {
  // Why: A Map keeps the order in which the Watchers came; the key is the name, and each name is there once.
  const watchers = new Map();
  let currentWatcherPresenceState = "Unwatched";
  let graceTimer = null;
  // Why: A name counts for an Address during the grace too (FR-224), so a re-armed Monitor makes no notice.
  let graceNames = [];
  // Why: What the Pages were told last; `hello` repeats it, so a new Page shows the same mark during the grace.
  let shown = Object.freeze({ count: 0, names: Object.freeze([]) });

  // @purity semi-pure-mutable
  function view() {
    return Object.freeze({ count: watchers.size, names: Object.freeze([...watchers.keys()]) });
  }

  // @purity non-pure
  function stopGraceTimer() {
    if (graceTimer !== null) clock.clearTimeout(graceTimer);
    graceTimer = null;
  }

  // @purity non-pure
  function tellWatchers() {
    shown = view();
    onWatchers(shown);
  }

  // Summary: dispatch shall move the state by one cell of the table and run the action of the cell.
  // @purity non-pure
  function dispatch(eventName) {
    const cell = WATCHER_PRESENCE_TABLE[eventName][currentWatcherPresenceState];
    if (cell === "ignore") return;
    if (cell === "error") {
      onStateError(eventName, currentWatcherPresenceState);
      return;
    }
    currentWatcherPresenceState = cell.next;
    if (cell.action === "startTimer") {
      graceTimer = clock.setTimeout(() => {
        graceTimer = null;
        dispatch("WatcherGraceTimerExpired");
      }, graceMs);
      return;
    }
    stopGraceTimer();
    graceNames = [];
    tellWatchers();
    if (cell.action === "sendNoWatcher") onGraceOver();
  }

  // Why: A broken stream must not stop the line for the other Watchers; its own `close` takes it off.
  // @purity non-pure
  function writeTo(watcher, line) {
    try {
      watcher.writeLine(line);
    } catch (error) {
      // Why: The HTTP adapter reports the broken stream with close().
    }
  }

  // @purity non-pure
  function endWith(watcher, line) {
    writeTo(watcher, line);
    try {
      watcher.endStream();
    } catch (error) {
      // Why: The stream is gone already.
    }
  }

  return Object.freeze({
    // Summary: join shall add one stream and return its name and `close`.
    // Spec: IMPS-300, IMPS-301, IMPS-302, IMPS-303
    // Why: The Control API writes the first line, WatchStarted, with the name that join returns (FR-716).
    // Why: `asked` must pass isWatcherName. The replaced stream of the same session ends with WatchReplaced and raises no WatcherLeft.
    // @purity non-pure
    join(asked, session, writeLine, endStream) {
      const list = [...watchers.values()].map(({ name, session: key, asked: wanted }) => ({ name, session: key, asked: wanted }));
      const { name, replaces } = resolveWatcherName(list, asked, session || null);
      const replaced = replaces === null ? null : watchers.get(replaces);
      const watcher = { name, session: session || null, asked, writeLine, endStream };
      watchers.set(name, watcher);
      if (replaced) endWith(replaced, eventLine({ event: "WatchReplaced", as: name }, boardIdOf(), clock.now()));
      dispatch("WatcherJoined");
      return Object.freeze({
        name,
        // Summary: close shall take the stream off after the client broke it, and do nothing for a replaced or ended stream.
        // @purity non-pure
        close() {
          if (watchers.get(name) !== watcher) return;
          watchers.delete(name);
          if (watchers.size === 0) graceNames = [name];
          dispatch(watchers.size === 0 ? "LastWatcherLeft" : "WatcherLeft");
        },
      });
    },
    // Summary: write shall send one Event line to every Watcher.
    // Spec: FR-715, FR-225
    // @purity non-pure
    write(line) {
      for (const watcher of [...watchers.values()]) writeTo(watcher, line);
    },
    // Summary: endAll shall write the last line to every Watcher, end each stream, and stop the grace timer.
    // Spec: IMPS-304
    // Why: The Board goes away with its machine, so no presence event follows.
    // @purity non-pure
    endAll(line) {
      stopGraceTimer();
      const ending = [...watchers.values()];
      watchers.clear();
      for (const watcher of ending) endWith(watcher, line);
    },
    // Summary: pause shall stop the grace timer, and resume shall start it again for an unload that failed.
    // Spec: IMPS-323
    // @purity non-pure
    pause() {
      stopGraceTimer();
    },
    // @purity non-pure
    resume() {
      if (currentWatcherPresenceState !== "GraceWaiting" || graceTimer !== null) return;
      graceTimer = clock.setTimeout(() => {
        graceTimer = null;
        dispatch("WatcherGraceTimerExpired");
      }, graceMs);
    },
    view,
    shown: () => shown,
    state: () => currentWatcherPresenceState,
    // Summary: nameOfSession shall return the name of a live Watcher of the session, or null.
    // Spec: FR-707
    // @purity semi-pure-mutable
    nameOfSession(session) {
      if (typeof session !== "string" || session === "") return null;
      for (const watcher of watchers.values()) if (watcher.session === session) return watcher.name;
      return null;
    },
    // Summary: unmatchedOf shall return the names that no Watcher has, without regard to case.
    // Spec: FR-224, FR-961, IMPS-318
    // @purity semi-pure-mutable
    unmatchedOf(names) {
      const known = new Set([...watchers.keys(), ...graceNames].map((name) => name.toLowerCase()));
      return names.filter((name) => !known.has(name.toLowerCase()));
    },
  });
}

module.exports = { WATCHER_GRACE_MS, WATCHER_PRESENCE_TABLE, createWatcherRegistry };
