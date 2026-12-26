"use strict";

// Summary: Tests of WatchClientStateMachine: the cell of a pair of a state and an event, and the choice of the missed Sends.
// Why: The walk over every cell of the table against state-machines.json is in watch-client.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const { missedSendsOf, watchClientStateCellOf } = require("../../skills/talk-on-board/scripts/lib/watch-client-state-machine");

// Spec: FR-219, IMPS-305
test("given each kind of pair, when the watch looks up the cell, then it gets the transition, ignore, or error", () => {
  assert.deepEqual(watchClientStateCellOf("Connecting", "StreamOpened"), { source: "Connecting", trigger: "StreamOpened", target: "Streaming", effect: "printWatchStartedLine" });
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
