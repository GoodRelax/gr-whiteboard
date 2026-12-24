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
// Why: A letter can come as up to 4 UTF-16 units before it gets its NFC form.
const MAX_RAW_NAME_UNITS = 4 * MAX_WATCHER_NAME_CHARS;
// Spec: FR-223, FR-706
// Why: The name stands in the `watch:` line. Letters, their marks, and digits of every script and these three signs mean the
// same in every shell. A mark never comes first, because it would join the space before it.
const WATCHER_NAME_PATTERN = /^(?!\p{M})[\p{L}\p{M}\p{N}_.-]{1,32}$/u;
// Why: Unicode counts some signs as letters: the ones that look like a quote or an accent of their own, and the ones that nobody can see.
const LETTER_LIKE_SIGN = /[\u02b0-\u02ff\u0374\u07f4\u07f5\ua78b\ua78c\p{Default_Ignorable_Code_Point}]/u;
// Why: The one text of the rule, for every refusal of a name.
const WATCHER_NAME_RULE = "1 to 32 letters or digits of any script, _, - and .";
// Why: White space and the Mention signs end a name in a Mention; a control character would break a line.
const MENTION_NAME_REFUSED = /[\s>\uff1e\u0000-\u001f\u007f]/u;

// Spec: FR-201
// @purity pure
function isBoardId(text) {
  return typeof text === "string" && BOARD_ID_PATTERN.test(text) && !WINDOWS_DEVICE_NAMES.has(text);
}

// Summary: isWatcherName shall be true for a Watcher name in its one stored form (Unicode NFC).
// Spec: FR-223, FR-706
// @purity pure
function isWatcherName(text) {
  return typeof text === "string" && WATCHER_NAME_PATTERN.test(text) && !LETTER_LIKE_SIGN.test(text) && text.normalize("NFC") === text;
}

// Summary: watcherNameOf shall return the Watcher name that a text asks for, in the form NFC, or null for a text that breaks the rule.
// Spec: FR-223, FR-224, FR-1022, FR-1023, FR-1024
// Why: Some devices write one letter as a letter and a mark; both forms look the same, so they must be the same name.
// Why: The check comes after the change of form, because NFC turns a few signs into `;` or a backtick.
// @purity pure
function watcherNameOf(text) {
  if (typeof text !== "string" || text.length > MAX_RAW_NAME_UNITS) return null;
  const name = text.normalize("NFC");
  return isWatcherName(name) ? name : null;
}

// Summary: isMentionName shall be true for a text that a Person may write as a name in a Mention.
// Spec: FR-223, FR-739
// Why: It is wider than a Watcher name, so a Person who writes a name that no Watcher can have still hears that nobody has it.
// Why: The length counts characters (code points), not UTF-16 units.
// @purity pure
function isMentionName(text) {
  if (typeof text !== "string" || text === "" || text.length > 2 * MAX_WATCHER_NAME_CHARS) return false;
  return [...text].length <= MAX_WATCHER_NAME_CHARS && !MENTION_NAME_REFUSED.test(text);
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

// Spec: IMPS-300, IMPS-301, IMPS-303, FR-224, FR-1028, FR-1029
// Why: `watchers` is the list of Watchers on the Board, each `{name, session, asked}` (`asked` is the `as`
// that the Watcher came with); a plain string counts as a name with no session. A stream of the same
// session that asks for the same `as` (without regard to case) takes the name of that Watcher and replaces
// it; any other taken name gets `-2`, `-3`, and so on. Returns `{name, replaces}`, where `replaces` is the
// name of the replaced Watcher or null. `wanted` must pass `isWatcherName`. A Watcher with `isOn: false` is in its
// grace: its session finds the name again, and another session may take the name only when it asks for that very name.
// @purity pure
function resolveWatcherName(watchers, wanted, session = null) {
  const entries = (Array.isArray(watchers) ? watchers : []).map((watcher) => (typeof watcher === "string"
    ? { name: watcher, session: null, asked: watcher, isOn: true }
    : { name: watcher.name, session: watcher.session || null, asked: watcher.asked || watcher.name, isOn: watcher.isOn !== false }));
  if (session !== null) {
    const own = entries.find((entry) => entry.session === session && nameKey(entry.asked) === nameKey(wanted));
    if (own) return Object.freeze({ name: own.name, replaces: own.name });
  }
  const taken = new Set(entries.map((entry) => nameKey(entry.name)));
  const holder = entries.find((entry) => nameKey(entry.name) === nameKey(wanted));
  if (!holder) return Object.freeze({ name: wanted, replaces: null });
  if (!holder.isOn) return Object.freeze({ name: holder.name, replaces: holder.name });
  for (let number = 2; ; number += 1) {
    const name = withSuffix(wanted, number);
    if (!taken.has(nameKey(name))) return Object.freeze({ name, replaces: null });
  }
}

module.exports = { isMentionName, isBoardId, isWatcherName, resolveWatcherName, watcherNameOf, MAX_RAW_NAME_UNITS, WATCHER_NAME_RULE };
