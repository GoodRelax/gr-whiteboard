"use strict";

// Summary: TrackWatchers (Use Case) keeps the watch streams of one Loaded Board and tells who watches it.
// Spec: IMPS-299, IMPS-304, IMPS-309, FR-224, IMPS-323, ADR-014
// Why: The Server knows who watches because the stream is open; nothing else counts as a Watcher.
// Why: A Monitor ends at least every 30 minutes and starts again, so each Watcher that leaves keeps its name for the grace.

const { resolveWatcherName } = require("./board-id");
const { createEventDispatcher, dispatchRequest } = require("./event-dispatcher");
const { createTimer } = require("./timer-state-machine");

// Spec: IMPS-323
const WATCHER_GRACE_MS = 10000;

const PRESENCE_GUARDS = Object.freeze({
  "others remain": (facts) => facts.openStreamCount > 0,
  "last one": (facts) => facts.openStreamCount === 0,
  "other names remain": (facts) => facts.nameCount > 0,
  "last name": (facts) => facts.nameCount === 0,
});

const SEND_WATCHERS = "send `watchersChanged`";
const SEND_CHANGED_WATCHERS = "send `watchersChanged` if the names changed";
const SEND_NO_WATCHERS = "send `watchersChanged {count: 0}`";
const CLEAR_GRACE_TIMER = "clear the WatcherGraceTimer of the Watcher name";
const START_GRACE_TIMER = "start the WatcherGraceTimer of the Watcher";

// @purity pure
function presenceRow(source, trigger, target, guard, effects) {
  return Object.freeze({ source, trigger, target, guard, effect: effects.join(", "), effects: Object.freeze([...effects]) });
}

// Spec: IMPS-323, ADR-54
const WATCHER_PRESENCE_STATE_MACHINE = Object.freeze({
  name: "WatcherPresenceStateMachine",
  initial: "Unwatched",
  states: Object.freeze(["Unwatched", "Watched", "GraceWaiting"]),
  transitions: Object.freeze([
    presenceRow("Unwatched", "WatcherJoined", "Watched", null, [SEND_WATCHERS, "raise BoardWatched"]),
    presenceRow("Watched", "WatcherJoined", "Watched", null, [CLEAR_GRACE_TIMER, SEND_CHANGED_WATCHERS]),
    presenceRow("GraceWaiting", "WatcherJoined", "Watched", null, [CLEAR_GRACE_TIMER, SEND_CHANGED_WATCHERS]),
    presenceRow("Watched", "WatcherLeft", "Watched", "others remain", [START_GRACE_TIMER]),
    presenceRow("Watched", "WatcherLeft", "GraceWaiting", "last one", [START_GRACE_TIMER]),
    presenceRow("Watched", "WatcherGraceTimerExpired", "Watched", null, [SEND_WATCHERS, "raise WatcherDropped"]),
    presenceRow("GraceWaiting", "WatcherGraceTimerExpired", "GraceWaiting", "other names remain", [SEND_WATCHERS, "raise WatcherDropped"]),
    presenceRow("GraceWaiting", "WatcherGraceTimerExpired", "Unwatched", "last name", [SEND_NO_WATCHERS, "raise BoardUnwatched"]),
  ]),
  unhandled: Object.freeze([
    Object.freeze({ source: "Unwatched", trigger: "WatcherLeft", handling: "error" }),
    Object.freeze({ source: "GraceWaiting", trigger: "WatcherLeft", handling: "error" }),
    Object.freeze({ source: "Unwatched", trigger: "WatcherGraceTimerExpired", handling: "error" }),
  ]),
});

// @purity pure
function presenceTransitionOf(stateName, eventName, facts) {
  return WATCHER_PRESENCE_STATE_MACHINE.transitions.find((row) => row.source === stateName && row.trigger === eventName
    && (row.guard === null || PRESENCE_GUARDS[row.guard](facts))) ?? null;
}

// Spec: IMPS-299, IMPS-309, IMPS-323, FR-742, FR-961, ADR-54
// @purity non-pure
function createTrackWatchers({
  clock, boardIdOf, eventLine, onWatchers, raiseToBoardSignal, onStateError,
  dispatcher = createEventDispatcher(), graceMs = WATCHER_GRACE_MS,
}) {
  // Why: A Watcher in grace keeps its place and still counts for a Mention.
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
    watcher.graceTimer = createTimer({
      clock, dispatcher, durationMs: graceMs, onExpired: (stageOutput) => endGrace(watcher, stageOutput),
    });
    return watcher;
  }

  // Summary: endGrace shall take the name of a Watcher whose grace is over off the list, and raise WatcherGraceTimerExpired.
  // Spec: FR-1027
  // @purity non-pure
  function endGrace(watcher, stageOutput) {
    if (watchers.get(watcher.name) !== watcher) return;
    watchers.delete(watcher.name);
    receiveEvent("WatcherGraceTimerExpired", { watcher }, stageOutput);
  }

  // Summary: tellWatchers shall tell the Pages the Watchers, also those in their grace, when the names changed.
  // Spec: IMPS-309, FR-230
  // @purity non-pure
  function tellWatchers(stageOutput) {
    const next = viewOf([...watchers.values()]);
    if (next.names.length === shown.names.length && next.names.every((name, index) => name === shown.names[index])) return;
    shown = next;
    stageOutput(() => onWatchers(next));
  }

  // @purity non-pure
  function runEffect(effect, { watcher, replaced }, stageOutput) {
    switch (effect) {
      case SEND_WATCHERS:
      case SEND_CHANGED_WATCHERS:
      case SEND_NO_WATCHERS: return tellWatchers(stageOutput);
      case CLEAR_GRACE_TIMER: return replaced?.graceTimer.clear();
      case START_GRACE_TIMER: return watcher.graceTimer.start();
      case "raise BoardWatched": return raiseToBoardSignal("BoardWatched", null);
      case "raise WatcherDropped": return raiseToBoardSignal("WatcherDropped", watcher.session);
      case "raise BoardUnwatched": return raiseToBoardSignal("BoardUnwatched", null);
      default: throw new Error(`unknown effect ${effect}`);
    }
  }

  // Consistency: Watcher membership after the stream closed or the grace name was removed.
  // @purity non-pure
  function receiveEvent(eventName, context, stageOutput) {
    const facts = { openStreamCount: watchersOn().length, nameCount: watchers.size };
    const source = currentWatcherPresenceState;
    const transition = presenceTransitionOf(source, eventName, facts);
    if (transition === null) {
      stageOutput(() => onStateError(eventName, source));
      return;
    }
    currentWatcherPresenceState = transition.target;
    for (const effect of transition.effects) runEffect(effect, context, stageOutput);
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

  // @purity non-pure
  function leaveWatcher(watcher, stageOutput) {
    if (watchers.get(watcher.name) !== watcher || !watcher.isOn) return false;
    watcher.isOn = false;
    receiveEvent("WatcherLeft", { watcher }, stageOutput);
    return true;
  }

  // @purity non-pure
  function closeWatcher(watcher, stageOutput) {
    if (stageOutput !== undefined) return leaveWatcher(watcher, stageOutput);
    return dispatchRequest(dispatcher, (stageLeaveOutput) => leaveWatcher(watcher, stageLeaveOutput));
  }

  // @purity non-pure
  function registerWatcher(asked, session, writeLine, endStream, stageOutput) {
    const { name, replaces } = resolveWatcherName([...watchers.values()], asked, session);
    const replaced = replaces === null ? null : watchers.get(replaces);
    const watcher = newWatcher(name, session, asked, writeLine, endStream);
    watchers.set(name, watcher);
    if (replaced?.isOn) {
      const line = eventLine({ event: "WatchReplaced", watcherName: name }, boardIdOf(), clock.now());
      stageOutput(() => endWith(replaced, line));
    }
    receiveEvent("WatcherJoined", { watcher, replaced }, stageOutput);
    return Object.freeze({ name, close: (stageLeaveOutput) => closeWatcher(watcher, stageLeaveOutput) });
  }

  // Spec: IMPS-300, IMPS-301, IMPS-302, IMPS-303
  // @purity non-pure
  function join(asked, session, writeLine, endStream, stageOutput) {
    const sessionKey = session || null;
    if (stageOutput !== undefined) return registerWatcher(asked, sessionKey, writeLine, endStream, stageOutput);
    return dispatchRequest(dispatcher, (stageJoinOutput) => registerWatcher(asked, sessionKey, writeLine, endStream, stageJoinOutput));
  }

  // @purity non-pure
  function clearGraceTimers() {
    for (const watcher of [...watchers.values()]) watcher.graceTimer.clear();
  }

  return Object.freeze({
    join,
    // Spec: FR-1210, FR-1277
    readOpenSessionKeys: () => new Set(watchersOn().map((watcher) => watcher.session).filter((session) => session !== null)),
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
      clearGraceTimers();
      watchers.clear();
      for (const watcher of ending) endWith(watcher, line);
    },
    clearGraceTimers,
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
