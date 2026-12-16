"use strict";

// Summary: BoardId (Entity) holds the rules for a Board ID and a Watcher name.

const BOARD_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
// Why: Windows cannot make a folder with a device name, whatever the case (FR-201).
const WINDOWS_DEVICE_NAMES = Object.freeze(new Set([
  "con", "prn", "aux", "nul",
  "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
  "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
]));
const MAX_WATCHER_NAME_CHARS = 32;
// Why: White space and the Address signs would break the Address of FR-223; control characters
// would break the one-line output of the watch stream.
const WATCHER_NAME_REFUSED = /[\s>\uff1e\u0000-\u001f\u007f]/u;

// Spec: FR-201
// @purity pure
function isBoardId(text) {
  return typeof text === "string" && BOARD_ID_PATTERN.test(text) && !WINDOWS_DEVICE_NAMES.has(text);
}

// Spec: FR-218, FR-223
// Why: The length counts characters (code points), not UTF-16 units, so a Japanese name gets 32 characters.
// @purity pure
function isWatcherName(text) {
  if (typeof text !== "string" || text === "") return false;
  return [...text].length <= MAX_WATCHER_NAME_CHARS && !WATCHER_NAME_REFUSED.test(text);
}

// @purity pure
function nameKey(name) {
  return String(name).toLowerCase();
}

// @purity pure
function withSuffix(wanted, number) {
  const suffix = `-${number}`;
  return [...wanted].slice(0, MAX_WATCHER_NAME_CHARS - suffix.length).join("") + suffix;
}

// Spec: FR-717, FR-718, FR-720, FR-224
// Why: `watchers` is the list of Watchers on the Board, each `{name, session, asked}` (`asked` is the `as`
// that the Watcher came with); a plain string counts as a name with no session. A stream of the same
// session that asks for the same `as` (without regard to case) takes the name of that Watcher and replaces
// it; any other taken name gets `-2`, `-3`, and so on. Returns `{name, replaces}`, where `replaces` is the
// name of the replaced Watcher or null. `wanted` must pass `isWatcherName`.
// @purity pure
function resolveWatcherName(watchers, wanted, session = null) {
  const entries = (Array.isArray(watchers) ? watchers : []).map((watcher) => (typeof watcher === "string"
    ? { name: watcher, session: null, asked: watcher }
    : { name: watcher.name, session: watcher.session || null, asked: watcher.asked || watcher.name }));
  if (session !== null) {
    const own = entries.find((entry) => entry.session === session && nameKey(entry.asked) === nameKey(wanted));
    if (own) return Object.freeze({ name: own.name, replaces: own.name });
  }
  const taken = new Set(entries.map((entry) => nameKey(entry.name)));
  if (!taken.has(nameKey(wanted))) return Object.freeze({ name: wanted, replaces: null });
  for (let number = 2; ; number += 1) {
    const name = withSuffix(wanted, number);
    if (!taken.has(nameKey(name))) return Object.freeze({ name, replaces: null });
  }
}

module.exports = { isBoardId, isWatcherName, resolveWatcherName, MAX_WATCHER_NAME_CHARS };
