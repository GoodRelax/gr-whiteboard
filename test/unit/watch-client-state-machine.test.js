"use strict";

// Summary: Tests of WatchClientStateMachine: the cell of a pair of a state and an event, and the choice of the missed Sends.
// Why: The walk over every cell of the table against state-machines.json is in watch-client.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const { missedSendsOf, replayedSendOf, watchClientStateCellOf } = require("../../skills/talk-on-board/scripts/lib/watch-client-state-machine");

// Spec: FR-219, IMPS-305
test("given each kind of pair, when the watch looks up the cell, then it gets the transition, ignore, or error", () => {
  assert.deepEqual(watchClientStateCellOf("Connecting", "StreamOpened"), { source: "Connecting", trigger: "StreamOpened", target: "Streaming", effect: "print WatchStarted" });
  assert.equal(watchClientStateCellOf("Streaming", "RetryDelayExpired"), "ignore");
  assert.equal(watchClientStateCellOf("Streaming", "StreamOpened"), "error");
  assert.equal(watchClientStateCellOf("Ended", "StreamBroken"), "ignore");
});

// Spec: FR-715, IMPS-579
test("given kept Sends around a broken time, when the watch picks the missed Sends, then only those after the start and up to the open stay", () => {
  const records = [{ atMs: 10, sentContent: { id: "a" } }, { atMs: 20, sentContent: { id: "b" } }, { atMs: 30, sentContent: { id: "c" } }, { atMs: 31 }];
  assert.deepEqual(missedSendsOf(records, 10, 30).map((record) => record.atMs), [20, 30]);
  assert.deepEqual(missedSendsOf([], 0, 100), []);
});

// Spec: FR-1030, FR-1125, IMPS-579
test("given identical kept Sends, each stream copy consumes one key", () => {
  const event = { atMs: 5, messages: [{ text: "a" }], boardChanges: [] };
  const emptyRecovery = { streamSendKeys: [], keptSendKeys: [] };
  const firstKept = replayedSendOf(event, emptyRecovery, false);
  const secondKept = replayedSendOf(event, firstKept, false);
  const firstReplay = replayedSendOf(event, secondKept, true);
  const secondReplay = replayedSendOf(event, firstReplay, true);
  assert.deepEqual(emptyRecovery, { streamSendKeys: [], keptSendKeys: [] });
  assert.deepEqual([firstKept.keptSendKeys.length, secondKept.keptSendKeys.length], [1, 2]);
  assert.deepEqual([firstReplay.keptSendKeys.length, secondReplay.keptSendKeys.length], [1, 0]);
  assert.deepEqual([firstKept.isFirstCopy, secondKept.isFirstCopy, firstReplay.isFirstCopy, secondReplay.isFirstCopy], [true, true, false, false]);
});
