"use strict";

// Summary: Tests of SessionState: the Current Board, the seen Sends over a rename and a restart of the count, and the hidden Tokens.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSessionState } = require("../../skills/talk-on-board/scripts/lib/session-state");

// Spec: FR-696, FR-201
test("resolveBoard takes the argument, else the Current Board, else refuses; a wrong ID never reaches a path", () => {
  const session = createSessionState("a1b2c3d4");
  assert.throws(() => session.resolveBoard({}), (error) => error.code === "NoBoard");
  session.bind("sales");
  assert.equal(session.resolveBoard({}), "sales");
  assert.equal(session.resolveBoard({ board: "other" }), "other");
  assert.equal(session.resolveBoard({}), "sales", "a call with board keeps the Current Board");
  for (const bad of ["", "../x", "A", "con", "a/b", "a".repeat(33)]) {
    assert.throws(() => session.resolveBoard({ board: bad }), (error) => error.code === "InvalidBoardId", bad);
  }
  session.unbind("other");
  assert.equal(session.resolveBoard({}), "sales");
  session.unbind("sales");
  assert.throws(() => session.resolveBoard({}), (error) => error.code === "NoBoard");
});

// Spec: FR-709
test("the Watcher name is the last as, else claude- and 4 characters of the session key", () => {
  const session = createSessionState("a1b2c3d4");
  assert.equal(session.takeWatcherName(undefined), "claude-a1b2");
  assert.equal(session.takeWatcherName("wb-sales"), "wb-sales");
  assert.equal(session.takeWatcherName(undefined), "wb-sales");
});

// Spec: FR-221, FR-727, FR-728, FR-729, FR-730, FR-760, FR-763
test("the seen count starts at the first reply, moves only with a read, and follows a rename", () => {
  const session = createSessionState("a1b2c3d4");
  assert.equal(session.unreadCount("a", 5), 0, "an unknown Board has no unread Send");
  session.bind("a");
  session.noteReply("a", 5);
  assert.equal(session.unreadCount("a", 5), 0);
  session.noteReply("a", 7);
  assert.equal(session.unreadCount("a", 7), 2);
  session.markRead("a", null, "m1");
  assert.equal(session.unreadCount("a", 7), 2, "a read by atMs leaves the count");
  session.noteReply("b", 8, "a");
  assert.equal(session.resolveBoard({}), "b", "the Current Board follows");
  assert.equal(session.unreadCount("b", 8), 3);
  assert.equal(session.answeredIdOf("b"), "m1");
  session.markRead("b", 8, null);
  assert.equal(session.unreadCount("b", 8), 0);
  assert.equal(session.answeredIdOf("b"), "m1", "a read with no Message keeps the id");
  session.noteReply("b", undefined);
  assert.equal(session.seenCountOf("b"), 8);
});

// Spec: FR-221, FR-959
test("a count below the seen count started again: the next Sends count as unread", () => {
  const session = createSessionState("a1b2c3d4");
  session.noteReply("a", 9);
  session.noteReply("a", 2);
  assert.equal(session.unreadCount("a", 2), 2);
  session.forget("a");
  session.noteReply("a", 1);
  assert.equal(session.unreadCount("a", 1), 0, "a deleted Board leaves nothing behind");
});

// Spec: FR-148, IMPS-190
test("redact hides every Token that the session saw, and every #t= value", () => {
  const session = createSessionState("a1b2c3d4");
  session.learnLinks(["http://127.0.0.1:1/b/a/#t=SECRETtoken01", "https://10.0.0.2:1/b/a/#t=OTHERtoken%2B2", null, "no link"]);
  const out = session.redact("x SECRETtoken01 OTHERtoken+2 OTHERtoken%2B2 http://h/#t=unseen&x=1 \"#t=q\"");
  assert.equal(out, "x [token] [token] [token] http://h/#t=[token]&x=1 \"#t=[token]\"");
});
