"use strict";

// Summary: Tests of SessionState: the Current Board, the seen Sends over a rename and a restart of the count, and the hidden Tokens.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSessionState } = require("../../skills/talk-on-board/scripts/lib/session-state");

const SESSION_KEY = "a1b2c3d4";

// Spec: FR-696, FR-201
test("given no Current Board, when resolveBoard runs with no board, then it refuses with NoCurrentBoard", () => {
  const session = createSessionState(SESSION_KEY);
  assert.throws(() => session.resolveBoard({}), (error) => error.code === "NoCurrentBoard");
});

// Spec: FR-696, FR-201
test("given a Current Board, when resolveBoard runs with and without a board, then the argument wins and the Current Board stays", () => {
  const session = createSessionState(SESSION_KEY);
  session.bind("sales");
  assert.equal(session.resolveBoard({}), "sales");
  assert.equal(session.resolveBoard({ board: "other" }), "other");
  assert.equal(session.resolveBoard({}), "sales", "a call with board keeps the Current Board");
});

// Spec: FR-696, FR-201
test("given a board that is no Board ID, when resolveBoard runs, then it refuses with InvalidBoardId, so a wrong ID never reaches a path", () => {
  const session = createSessionState(SESSION_KEY);
  session.bind("sales");
  for (const bad of ["", "../x", "A", "con", "a/b", "a".repeat(33)]) {
    assert.throws(() => session.resolveBoard({ board: bad }), (error) => error.code === "InvalidBoardId", bad);
  }
});

// Spec: FR-696, FR-201
test("given a Current Board, when another Board and then the Current Board are unbound, then the Current Board stays until it is unbound itself", () => {
  const session = createSessionState(SESSION_KEY);
  session.bind("sales");
  session.unbind("other");
  assert.equal(session.resolveBoard({}), "sales");
  session.unbind("sales");
  assert.throws(() => session.resolveBoard({}), (error) => error.code === "NoCurrentBoard");
});

// Spec: FR-709
test("given calls with and without as, when the Watcher name is taken, then it is the last as, else claude- and 4 characters of the session key", () => {
  const session = createSessionState(SESSION_KEY);
  assert.equal(session.takeWatcherName(undefined), "claude-a1b2");
  assert.equal(session.takeWatcherName("wb-sales"), "wb-sales");
  assert.equal(session.takeWatcherName(undefined), "wb-sales");
});

// Summary: sessionAfterTwoReplies shall bind the Board a, note the replies with the counts 5 and 7, and read a page after the first with the Message m1.
// @purity non-pure
function sessionAfterTwoReplies() {
  const session = createSessionState(SESSION_KEY);
  session.bind("a");
  session.noteReply("a", 5);
  session.noteReply("a", 7);
  session.markRead("a", null, "m1");
  return session;
}

// Spec: FR-221, FR-727, FR-728, FR-729
test("given a Board, when the first reply and a later reply come and a page after the first is read, then the seen count starts at the first reply and the page leaves it", () => {
  const session = createSessionState(SESSION_KEY);
  assert.equal(session.unreadCount("a", 5), 0, "an unknown Board has no unread Send");
  session.bind("a");
  session.noteReply("a", 5);
  assert.equal(session.unreadCount("a", 5), 0);
  session.noteReply("a", 7);
  assert.equal(session.unreadCount("a", 7), 2);
  session.markRead("a", null, "m1");
  assert.equal(session.unreadCount("a", 7), 2, "a page after the first leaves the count");
});

// Spec: FR-730, FR-760, FR-763
test("given a seen count of the Board a, when a reply tells that a became b, then the Current Board, the count, and the answered Message follow the rename", () => {
  const session = sessionAfterTwoReplies();
  session.noteReply("b", 8, "a");
  assert.equal(session.resolveBoard({}), "b", "the Current Board follows");
  assert.equal(session.unreadCount("b", 8), 3);
  assert.equal(session.answeredIdOf("b"), "m1");
});

// Spec: FR-221, FR-727, FR-729
test("given unread Sends, when a read of the first page comes, then the seen count moves to the count of the reply and the answered Message stays", () => {
  const session = sessionAfterTwoReplies();
  session.noteReply("b", 8, "a");
  session.markRead("b", 8, null);
  assert.equal(session.unreadCount("b", 8), 0);
  assert.equal(session.answeredIdOf("b"), "m1", "a read with no Message keeps the id");
  session.noteReply("b", undefined);
  assert.equal(session.seenCountOf("b"), 8);
});

// Summary: sessionWithUnreadStart shall note a reply of the Board a with the count 6 and the start from which nobody has read: 2, with 4 and 5 shown.
// @purity non-pure
function sessionWithUnreadStart() {
  const session = createSessionState(SESSION_KEY);
  session.noteReply("a", 6, undefined, { seenCount: 2, shownSeqs: [4, 5] });
  return session;
}

// Spec: FR-727, FR-1104, IMPS-656
test("given a new session and a start from which nobody has read, when the first reply comes, then the session counts the Sends that nobody has read", () => {
  const session = sessionWithUnreadStart();
  assert.deepEqual([session.unreadCount("a", 6), session.seenCountOf("a"), session.readAheadOf("a")], [2, 2, [4, 5]]);
});

// Spec: FR-727, FR-1104, IMPS-656
test("given a session that counts from a start, when a later reply brings another start, then the start of the session does not move", () => {
  const session = sessionWithUnreadStart();
  session.noteReply("a", 7, undefined, { seenCount: 6, shownSeqs: [] });
  assert.equal(session.unreadCount("a", 7), 3, "another session read some, and this one still has its own count");
  session.markSendRead("a", 3);
  assert.deepEqual([session.unreadCount("a", 7), session.seenCountOf("a")], [2, 5]);
});

// Spec: FR-1104, IMPS-656
test("given a start whose seenCount is no number, when the first reply comes, then no Send counts as unread", () => {
  const session = createSessionState(SESSION_KEY);
  session.noteReply("b", 3, undefined, { seenCount: "x" });
  assert.equal(session.unreadCount("b", 3), 0);
});

// Summary: sessionWithNextSendRead shall make a session that read the Send 1, got a reply with the count 5, and then read the Send 6.
// @purity non-pure
function sessionWithNextSendRead() {
  const session = createSessionState(SESSION_KEY);
  session.markSendRead("a", 1);
  session.noteReply("a", 5);
  session.markSendRead("a", 6);
  return session;
}

// Summary: sessionWithReadsAfterRename shall read the Send 9 ahead, follow the rename of a to b, and then read the Sends 8 and 7.
// @purity non-pure
function sessionWithReadsAfterRename() {
  const session = sessionWithNextSendRead();
  session.markSendRead("a", 9);
  session.noteReply("b", 9, "a");
  for (const seq of [8, 7]) session.markSendRead("b", seq);
  return session;
}

// Spec: FR-221, FR-729, FR-1101
test("given a seen count of 5, when the next Send 6 is read, then the seen count moves to 6", () => {
  const session = createSessionState(SESSION_KEY);
  session.markSendRead("a", 1);
  session.noteReply("a", 5);
  assert.equal(session.unreadCount("a", 9), 4);
  session.markSendRead("a", 6);
  assert.deepEqual([session.unreadCount("a", 9), session.seenCountOf("a")], [3, 6]);
});

// Spec: FR-729, FR-1101
test("given a seen count of 6, when an old Send, the same Send, or a Send with no number is read, then nothing changes", () => {
  const session = sessionWithNextSendRead();
  for (const seq of [6, 3, undefined]) session.markSendRead("a", seq);
  assert.equal(session.unreadCount("a", 9), 3, "a read again, and a Send with no number, change nothing");
});

// Spec: FR-729, FR-763, FR-959, FR-1101
test("given a later Send read before the older ones, when the older ones are read after a rename, then the seen count moves past all of them", () => {
  const session = sessionWithNextSendRead();
  session.markSendRead("a", 9);
  session.markSendRead("a", 9);
  assert.deepEqual([session.unreadCount("a", 9), session.seenCountOf("a"), session.readAheadOf("a")], [2, 6, [9]]);
  session.noteReply("b", 9, "a");
  assert.equal(session.unreadCount("b", 9), 2, "it follows a rename");
  for (const seq of [8, 7]) session.markSendRead("b", seq);
  assert.deepEqual([session.unreadCount("b", 9), session.seenCountOf("b"), session.readAheadOf("b")], [0, 9, []]);
});

// Spec: FR-221, FR-959
test("given reads ahead of the seen count, when the count of the Board starts again below the seen count, then every read is forgotten", () => {
  const session = sessionWithReadsAfterRename();
  session.markSendRead("b", 11);
  session.noteReply("b", 2);
  assert.equal(session.unreadCount("b", 2), 2, "a count that started again forgets every read");
});

// Spec: FR-221, FR-959
test("given a seen count of 9, when a reply brings the count 2, then the count started again and the next Sends count as unread", () => {
  const session = createSessionState(SESSION_KEY);
  session.noteReply("a", 9);
  session.noteReply("a", 2);
  assert.equal(session.unreadCount("a", 2), 2);
});

// Spec: FR-221, FR-959
test("given a Board that the session forgets, when a reply with the count 1 comes, then nothing of the deleted Board is left behind", () => {
  const session = createSessionState(SESSION_KEY);
  session.noteReply("a", 9);
  session.noteReply("a", 2);
  session.forget("a");
  session.noteReply("a", 1);
  assert.equal(session.unreadCount("a", 1), 0, "a deleted Board leaves nothing behind");
});

// Spec: FR-148, IMPS-190
test("given links whose Tokens the session saw, when redact runs on a text, then every seen Token and every #t= value is hidden", () => {
  const session = createSessionState(SESSION_KEY);
  session.learnLinks(["http://127.0.0.1:1/b/a/#t=SECRETtoken01", "https://10.0.0.2:1/b/a/#t=OTHERtoken%2B2", null, "no link"]);
  const redacted = session.redact("x SECRETtoken01 OTHERtoken+2 OTHERtoken%2B2 http://h/#t=unseen&x=1 \"#t=q\"");
  assert.equal(redacted, "x [token] [token] [token] http://h/#t=[token]&x=1 \"#t=[token]\"");
});
