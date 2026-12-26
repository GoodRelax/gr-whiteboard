"use strict";

// Summary: Tests of SentMessages: the Messages of a Send and the choice of the Sends that a read shows.
// Why: The reads through the tool read_messages are in mcp-tools.test.js; these tests check the pure rules alone.

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  messagesOf, newestMessageId, sendsInReadRange, shownSeqsOf, textOfMessage, unreadSendsOf,
} = require("../../skills/talk-on-board/scripts/lib/sent-messages");

const SENDS = Object.freeze([
  { seq: 1, sentContent: { messages: [{ id: "m1", text: "one" }] } },
  { seq: 2, sentContent: { id: "m2", text: "wrapped\ntext", originalText: "wrapped text" } },
  { seq: 3, sentContent: { messages: [] } },
]);

// Spec: FR-299, FR-254
test("given Sends of both forms, when the Messages are read, then a single Message counts and the newest Message is the last one", () => {
  assert.equal(messagesOf(SENDS[1].sentContent).length, 1);
  assert.deepEqual(messagesOf({}), []);
  assert.equal(newestMessageId(SENDS), "m2");
  assert.equal(newestMessageId([]), null);
});

// Spec: FR-388, FR-1119
test("given the id of a Message, when its whole text is read, then the text of the Person comes back, and an unknown id is refused", () => {
  assert.equal(textOfMessage(SENDS, "m2"), "wrapped text");
  assert.throws(() => textOfMessage(SENDS, "m9"), { code: "UnknownItem" });
});

// Spec: FR-757, FR-759, FR-390, FR-1102
test("given read Sends, a read range, and shown parts, when the read chooses its Sends, then only the unread, the ranged, and the wholly shown ones stay", () => {
  const found = { sends: SENDS, expiredSendCount: 2, sendCount: 3 };
  assert.deepEqual(unreadSendsOf(found, [1]).sends.map((record) => record.seq), [2, 3]);
  assert.deepEqual(unreadSendsOf(found, [1, 2, 3]), found);
  const ranged = sendsInReadRange(found, { since: 0, until: 2, seqs: [2, 3], expiredSendCount: 0 });
  assert.deepEqual([ranged.sends.map((record) => record.seq), ranged.expiredSendCount], [[2], 0]);
  assert.deepEqual(shownSeqsOf(SENDS, [[1], [1, 2], [2]], new Set([1])), [1]);
});
