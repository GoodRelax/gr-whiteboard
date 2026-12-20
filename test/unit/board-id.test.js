"use strict";

// Summary: Unit tests of BoardId: Board IDs, Watcher names, and the name a new Watcher gets.

const test = require("node:test");
const assert = require("node:assert/strict");
const { isBoardId, isWatcherName, resolveWatcherName } = require("../../skills/debug-board-server/scripts/lib/board-id");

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

// Spec: FR-223
test("isWatcherName takes 1 to 32 characters without white space, > or U+FF1E", () => {
  for (const name of ["wb-consult", "a", "x".repeat(32), "\u65e5\u672c\u8a9e", "\u3042".repeat(32), "A.B_c"]) {
    assert.equal(isWatcherName(name), true, name);
  }
  for (const name of ["", "a b", "a\tb", "a>b", "a\uff1eb", "x".repeat(33), "\u3042".repeat(33), "a\u3000b", "a\u0000", null, 1]) {
    assert.equal(isWatcherName(name), false, String(name));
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

// Spec: IMPS-303
test("resolveWatcherName keeps a suffixed name within 32 characters", () => {
  const long = "a".repeat(32);
  const result = resolveWatcherName([long], long, "s9");
  assert.equal(result.name, `${"a".repeat(30)}-2`);
  assert.equal(isWatcherName(result.name), true);
});
