"use strict";

// Summary: Unit tests of BoardId: Board IDs, Watcher names, and the name a new Watcher gets.

const test = require("node:test");
const assert = require("node:assert/strict");
const { isMentionName, isBoardId, isWatcherName, resolveWatcherName, watcherNameOf } = require("../../skills/debug-board-server/scripts/lib/board-id");

// Spec: FR-201
test("isBoardId takes 1 to 32 of a-z, 0-9 and -, with no - at either end", () => {
  for (const id of ["a", "default", "team-b", "x1", "0", "a".repeat(32), "a-b-c"]) assert.equal(isBoardId(id), true, id);
  for (const id of ["", "-a", "a-", "A", "Team", "a_b", "a b", "a.b", "a".repeat(33), "\u65e5\u672c", null, 5, undefined]) {
    assert.equal(isBoardId(id), false, String(id));
  }
});

// Spec: FR-201
test("isBoardId refuses the device names of Windows, but not names that only start with one", () => {
  for (const id of ["con", "prn", "aux", "nul", "com1", "com9", "lpt1", "lpt9"]) assert.equal(isBoardId(id), false, id);
  for (const id of ["com0", "com10", "lpt10", "console", "nul-2", "aux1"]) assert.equal(isBoardId(id), true, id);
});

// Spec: FR-223, FR-706
test("isWatcherName takes 1 to 32 letters and digits of any script, _, - and .", () => {
  const japanese = ["\u65e5\u672c\u8a9e", "\u30c1\u30fc\u30e0-\uff21\uff11", "\u3042".repeat(32), "\u{20bb7}".repeat(32)];
  for (const name of ["wb-consult", "a", "x".repeat(32), "A.B_c", ...japanese, "\u0418\u0432\u0430\u043d", "\u0663"]) assert.equal(isWatcherName(name), true, name);
  for (const name of ["", "x".repeat(33), "\u3042".repeat(33), null, 1]) assert.equal(isWatcherName(name), false, String(name));
});

// Spec: FR-223, FR-706
test("isWatcherName refuses every quote, space, sign, and control character, also the ones that Unicode calls a letter", () => {
  const powerShellQuotes = ["'", "\"", "\u2018", "\u2019", "\u201a", "\u201b", "\u201c", "\u201d", "\u201e"];
  const otherQuotes = ["`", "\u00b4", "\u00ab", "\u00bb", "\u201f", "\u2039", "\u300c", "\u300d", "\uff02", "\uff07", "\u02b9", "\u02ba", "\u02bc", "\u02ee", "\ua78c"];
  const spaces = [" ", "\u00a0", "\u3000", "\u200b", "\u3164", "\uffa0", "\u2028"];
  const signs = ["=", ";", "$", "%", "&", "|", "<", ">", "(", "\\", "/", ":", ",", "*", "\uff1e", "\u2013", "\u2015", "\u3001"];
  for (const sign of [...powerShellQuotes, ...otherQuotes, ...spaces, ...signs, "\n", "\r", "\t", "\u0000", "\u007f", "\u0085", "\u202e"]) {
    for (const name of [`a${sign}b`, `\u592a\u90ce${sign}`, sign]) assert.equal(isWatcherName(name), false, JSON.stringify(name));
  }
});

// Spec: FR-223, FR-739
test("isMentionName takes 1 to 32 characters without white space, > or U+FF1E, also Japanese ones", () => {
  for (const name of ["wb-consult", "a", "x".repeat(32), "\u65e5\u672c\u8a9e", "\u3042".repeat(32), "A.B_c"]) {
    assert.equal(isMentionName(name), true, name);
  }
  for (const name of ["", "a b", "a\tb", "a>b", "a\uff1eb", "x".repeat(33), "\u3042".repeat(33), "a\u3000b", "a\u0000", null, 1]) {
    assert.equal(isMentionName(name), false, String(name));
  }
});

// Spec: IMPS-303, FR-224
test("resolveWatcherName adds -2, -3 to a name in use by another session, without regard to case", () => {
  assert.deepEqual(resolveWatcherName([], "bob", "s1"), { name: "bob", replaces: null });
  const watchers = [{ name: "Bob", session: "s1", asked: "Bob" }, { name: "bob-2", session: "s2", asked: "bob" }];
  assert.deepEqual(resolveWatcherName(watchers, "bob", "s3"), { name: "bob-3", replaces: null });
  assert.deepEqual(resolveWatcherName(["ann"], "ANN"), { name: "ANN-2", replaces: null });
});

// Spec: IMPS-300, IMPS-301
test("resolveWatcherName gives a stream of the same session and the same as the old name, and replaces the old Watcher", () => {
  const watchers = [{ name: "bob", session: "s1", asked: "bob" }, { name: "bob-2", session: "s2", asked: "bob" }];
  assert.deepEqual(resolveWatcherName(watchers, "BOB", "s2"), { name: "bob-2", replaces: "bob-2" });
  assert.deepEqual(resolveWatcherName(watchers, "bob", "s1"), { name: "bob", replaces: "bob" });
});

// Spec: FR-223, FR-1022
test("watcherNameOf gives one form (NFC) to a name that comes as letters and marks", () => {
  assert.equal(watcherNameOf("\u304b\u3099\u304f"), "\u304c\u304f", "Japanese in split form");
  assert.equal(watcherNameOf("\u0e19\u0e49\u0e33"), "\u0e19\u0e49\u0e33", "a Thai name has marks in every form");
  assert.equal(watcherNameOf("\u304b\u3099".repeat(32)), "\u304c".repeat(32));
  assert.equal(isWatcherName("\u304b\u3099"), false, "only the stored form counts as a name");
});

// Spec: FR-223, FR-224, FR-1023
test("given a name with a sign or a bad length in its NFC form, watcherNameOf refuses it with null", () => {
  for (const text of ["\u0301a", "a\u037eb", "a\u1fefb", "a\u0374b", "a\ufe0f", "\u3042".repeat(33), "a b", "", "a".repeat(1000), null, undefined, 1]) {
    assert.equal(watcherNameOf(text), null, JSON.stringify(text));
  }
});

// @purity pure
function watchersWithOneInGrace() {
  return [{ name: "bob", session: "s1", asked: "bob" }, { name: "bob-2", session: "s2", asked: "bob", isOn: false }];
}

// Spec: FR-230, FR-961, IMPS-300, FR-1028
test("given a name in its grace, resolveWatcherName gives it back to its own session", () => {
  const watchers = watchersWithOneInGrace();
  assert.deepEqual(resolveWatcherName(watchers, "Bob", "s2"), { name: "bob-2", replaces: "bob-2" });
});

// Spec: FR-230, FR-961, IMPS-303, FR-1029
test("given a name in its grace, resolveWatcherName gives it to another session only when that session asks for that name", () => {
  const watchers = watchersWithOneInGrace();
  assert.deepEqual(resolveWatcherName(watchers, "bob", "s3"), { name: "bob-3", replaces: null });
  assert.deepEqual(resolveWatcherName(watchers, "BOB-2", "s3"), { name: "bob-2", replaces: "bob-2" });
});

// Spec: IMPS-303
test("resolveWatcherName keeps a suffixed name within 32 characters", () => {
  const long = "a".repeat(32);
  const result = resolveWatcherName([long], long, "s9");
  assert.equal(result.name, `${"a".repeat(30)}-2`);
  assert.equal(isWatcherName(result.name), true);
});
