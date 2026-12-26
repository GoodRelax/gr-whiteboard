"use strict";

// Summary: TrackWatchers (Use Case) keeps the watch streams of one Loaded Board and tells who watches it.
// Spec: IMPS-299, IMPS-304, IMPS-309, FR-224, IMPS-323, ADR-014
// Why: The Server knows who watches because the stream is open; nothing else counts as a Watcher.
// Why: A Monitor ends at least every 30 minutes and starts again, so each Watcher that leaves keeps its name for the grace.

const { resolveWatcherName } = require("./board-id");
const { createTimer } = require("./timer-state-machine");

// Spec: IMPS-323
const WATCHER_GRACE_MS = 10000;

// Why: The guards of 4.4.6: "others remain" and "last one" count the open streams after a stream closed; "other names remain" and
// "last name" count the names in the grace after the timer of one name expired.
const PRESENCE_GUARDS = Object.freeze({
  // @purity pure
  isOtherStreamOpen: (facts) => facts.openStreamCount > 0,
  // @purity pure
  isLastStream: (facts) => facts.openStreamCount === 0,
  // @purity pure
  isOtherNameLeft: (facts) => facts.nameCount > 0,
  // @purity pure
  isLastName: (facts) => facts.nameCount === 0,
});

// @purity pure
function presenceRow(source, trigger, target, guard, effects) {
  return Object.freeze({ source, trigger, target, guard, effects: Object.freeze(effects) });
}

// Summary: WATCHER_PRESENCE_STATE_MACHINE is the WatcherPresenceStateMachine of 4.4.6, row for row as in `docs/data/state-machines.json`.
// Why: A pair that is not a row is `error`. A raise comes last in a row, so the BoardSignalStateMachine hears it after the transition.
const WATCHER_PRESENCE_STATE_MACHINE = Object.freeze({
  name: "WatcherPresenceStateMachine",
  initial: "Unwatched",
  states: Object.freeze(["Unwatched", "Watched", "GraceWaiting"]),
  transitions: Object.freeze([
    presenceRow("Unwatched", "WatcherJoined", "Watched", null, ["sendWatchers", "raiseBoardWatched"]),
    presenceRow("Watched", "WatcherJoined", "Watched", null, ["clearGraceTimer", "sendWatchersIfChanged"]),
    presenceRow("GraceWaiting", "WatcherJoined", "Watched", null, ["clearGraceTimer", "sendWatchersIfChanged"]),
    presenceRow("Watched", "WatcherLeft", "Watched", "isOtherStreamOpen", ["startGraceTimer"]),
    presenceRow("Watched", "WatcherLeft", "GraceWaiting", "isLastStream", ["startGraceTimer"]),
    presenceRow("Watched", "WatcherGraceTimerExpired", "Watched", null, ["sendWatchers", "raiseWatcherDropped"]),
    presenceRow("GraceWaiting", "WatcherGraceTimerExpired", "GraceWaiting", "isOtherNameLeft", ["sendWatchers", "raiseWatcherDropped"]),
    presenceRow("GraceWaiting", "WatcherGraceTimerExpired", "Unwatched", "isLastName", ["sendNoWatchers", "raiseBoardUnwatched"]),
  ]),
  errors: Object.freeze([
    Object.freeze({ source: "Unwatched", trigger: "WatcherLeft" }),
    Object.freeze({ source: "GraceWaiting", trigger: "WatcherLeft" }),
    Object.freeze({ source: "Unwatched", trigger: "WatcherGraceTimerExpired" }),
  ]),
});

// Summary: presenceTransitionOf shall return the row of the table for the state and the event whose guard holds, or null.
// @purity pure
function presenceTransitionOf(stateName, eventName, facts) {
  return WATCHER_PRESENCE_STATE_MACHINE.transitions.find((row) => row.source === stateName && row.trigger === eventName
    && (row.guard === null || PRESENCE_GUARDS[row.guard](facts))) || null;
}

// Summary: createTrackWatchers shall return the Watchers of one Board and its presence state.
// Spec: IMPS-299, IMPS-309, IMPS-323, FR-742, FR-961, ADR-54
// Why: `onWatchers({count, names})` tells the Pages. `raiseToBoardSignal(eventName, session)` raises BoardWatched, WatcherDropped
// (with the session of the Watcher name), and BoardUnwatched to the BoardSignalStateMachine (4.4.11).
// Why: `onStateError(eventName, stateName)` gets an event that the state cannot have (4.4: a line in debug.log, stay).
// Why: The port `eventLine(event, board, atMs)` (event-sink.js) gives the line of WatchReplaced, which goes only to the replaced stream.
// @purity non-pure
function createTrackWatchers({ clock, boardIdOf, eventLine, onWatchers, raiseToBoardSignal, onStateError, graceMs = WATCHER_GRACE_MS }) {
  // Why: A Map keeps the order in which the Watchers came; the key is the name, and each name is there once.
  // Why: A Watcher in its grace stays here with `isOn: false`, so it keeps its place, and its name counts for a Mention (FR-224).
  const watchers = new Map();
  let currentWatcherPresenceState = WATCHER_PRESENCE_STATE_MACHINE.initial;
  // Why: What the Pages were told last; `streamOpened` repeats it, so a new Page shows the same mark during the grace.
  let shown = Object.freeze({ count: 0, names: Object.freeze([]) });

  // Spec: IMPS-578
  // @purity semi-pure-mutable
  function watchersOn() {
    return [...watchers.values()].filter((watcher) => watcher.isOn);
  }

  // @purity pure
  function viewOf(list) {
    return Object.freeze({ count: list.length, names: Object.freeze(list.map((watcher) => watcher.name)) });
  }

  // Summary: newWatcher shall return the record of one Watcher with its own WatcherGraceTimer (4.4.12).
  // Spec: FR-230, IMPS-323
  // @purity non-pure
  function newWatcher(name, session, asked, writeLine, endStream) {
    const watcher = { name, session, asked, writeLine, endStream, isOn: true };
    watcher.graceTimer = createTimer({ clock, durationMs: graceMs, onExpired: () => endGrace(watcher) });
    return watcher;
  }

  // Summary: endGrace shall take the name of a Watcher whose grace is over off the list, and raise WatcherGraceTimerExpired.
  // Spec: FR-1027
  // @purity non-pure
  function endGrace(watcher) {
    if (watchers.get(watcher.name) === watcher) watchers.delete(watcher.name);
    dispatch("WatcherGraceTimerExpired", { watcher });
  }

  // Summary: tellWatchers shall tell the Pages the Watchers, also those in their grace, when the names changed.
  // Spec: IMPS-309, FR-230
  // @purity non-pure
  function tellWatchers() {
    const next = viewOf([...watchers.values()]);
    if (next.names.length === shown.names.length && next.names.every((name, index) => name === shown.names[index])) return;
    shown = next;
    onWatchers(shown);
  }

  // Why: `context` is `{watcher, replaced?}`: the Watcher of the event, and the record of the same name that a join replaces.
  // @purity non-pure
  function runEffect(effect, context) {
    switch (effect) {
      case "sendWatchers":
      case "sendWatchersIfChanged":
      case "sendNoWatchers": return tellWatchers();
      case "clearGraceTimer": return context.replaced ? context.replaced.graceTimer.clear() : undefined;
      case "startGraceTimer": return context.watcher.graceTimer.start();
      case "raiseBoardWatched": return raiseToBoardSignal("BoardWatched", null);
      case "raiseWatcherDropped": return raiseToBoardSignal("WatcherDropped", context.watcher.session);
      case "raiseBoardUnwatched": return raiseToBoardSignal("BoardUnwatched", null);
      default: throw new Error(`unknown effect ${effect}`);
    }
  }

  // Summary: dispatch shall move the state by the row of the table whose guard holds, and run the effects of the row in order.
  // Why: The guards read the facts after the event: the stream is closed, or the name is off the list.
  // @purity non-pure
  function dispatch(eventName, context) {
    const facts = { openStreamCount: watchersOn().length, nameCount: watchers.size };
    const transition = presenceTransitionOf(currentWatcherPresenceState, eventName, facts);
    if (transition === null) {
      onStateError(eventName, currentWatcherPresenceState);
      return;
    }
    currentWatcherPresenceState = transition.target;
    for (const effect of transition.effects) runEffect(effect, context);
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
    // Why: A Watcher that comes back in its grace takes its old name and its old place, so the Pages hear nothing.
    // @purity non-pure
    join(asked, session, writeLine, endStream) {
      const { name, replaces } = resolveWatcherName([...watchers.values()], asked, session || null);
      const replaced = replaces === null ? null : watchers.get(replaces);
      const watcher = newWatcher(name, session || null, asked, writeLine, endStream);
      watchers.set(name, watcher);
      if (replaced && replaced.isOn) endWith(replaced, eventLine({ event: "WatchReplaced", watcherName: name }, boardIdOf(), clock.now()));
      dispatch("WatcherJoined", { watcher, replaced });
      return Object.freeze({
        name,
        // Summary: close shall take the stream off after the client broke it and return true, and return false for a
        // replaced or ended stream.
        // @purity non-pure
        close() {
          if (watchers.get(name) !== watcher || !watcher.isOn) return false;
          watcher.isOn = false;
          dispatch("WatcherLeft", { watcher });
          return true;
        },
      });
    },
    // Summary: write shall send one Event line to every Watcher.
    // Spec: FR-715, FR-225
    // @purity non-pure
    write(line) {
      for (const watcher of watchersOn()) writeTo(watcher, line);
    },
    // Summary: writeToSession shall send one Event line only to the open streams of the session `session`.
    // Spec: IMPS-724
    // @purity non-pure
    writeToSession(session, line) {
      for (const watcher of watchersOn()) if (watcher.session === session) writeTo(watcher, line);
    },
    // Summary: endAll shall write the last line to every Watcher, end each stream, and stop every grace timer.
    // Spec: IMPS-304
    // Why: The Board goes away with its machine, so no presence event follows.
    // @purity non-pure
    endAll(line) {
      const ending = watchersOn();
      for (const watcher of watchers.values()) watcher.graceTimer.clear();
      watchers.clear();
      for (const watcher of ending) endWith(watcher, line);
    },
    // Summary: pause shall stop every grace timer, and resume shall start each one again for an unload that failed.
    // Spec: IMPS-323
    // @purity non-pure
    pause() {
      for (const watcher of watchers.values()) watcher.graceTimer.clear();
    },
    // @purity non-pure
    resume() {
      for (const watcher of watchers.values()) if (!watcher.isOn && watcher.graceTimer.state() === "Idle") watcher.graceTimer.start();
    },
    // Summary: view shall return the Watchers whose stream is open now; `shown` is what the Pages were told last.
    // @purity semi-pure-mutable
    view: () => viewOf(watchersOn()),
    shown: () => shown,
    state: () => currentWatcherPresenceState,
    // Summary: nameOfSession shall return the name of a live Watcher of the session, or null.
    // Spec: FR-707
    // @purity semi-pure-mutable
    nameOfSession(session) {
      if (typeof session !== "string" || session === "") return null;
      const own = watchersOn().find((watcher) => watcher.session === session);
      return own ? own.name : null;
    },
    // Summary: unmatchedOf shall return the names that no Watcher has, without regard to case.
    // Spec: FR-224, FR-961, IMPS-318
    // @purity semi-pure-mutable
    unmatchedOf(names) {
      const known = new Set([...watchers.keys()].map((name) => name.toLowerCase()));
      return names.filter((name) => !known.has(name.toLowerCase()));
    },
  });
}

module.exports = { WATCHER_GRACE_MS, WATCHER_PRESENCE_STATE_MACHINE, createTrackWatchers, presenceTransitionOf };
