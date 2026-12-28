"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createEventDispatcher } = require("../../skills/debug-board-server/scripts/lib/event-dispatcher");

test("given queued events, when an output enqueues another event and drains, then the current outputs finish and events run in order", () => {
  const dispatcher = createEventDispatcher();
  const seen = [];
  dispatcher.enqueue((stageOutput) => {
    seen.push("first");
    stageOutput(() => {
      seen.push("first output");
      dispatcher.enqueue(() => seen.push("third"));
      dispatcher.drain();
    });
    stageOutput(() => seen.push("second output"));
  });
  dispatcher.enqueue(() => seen.push("second"));
  assert.deepEqual(seen, []);
  dispatcher.drain();
  dispatcher.drain();
  assert.deepEqual(seen, ["first", "first output", "second output", "second", "third"]);
});

test("given throwing events and outputs, when the dispatcher drains, then it reports both errors and continues", () => {
  const seen = [];
  const dispatcher = createEventDispatcher({
    reportError(error) {
      seen.push(error.message);
      throw new Error("diagnostic failed");
    },
  });
  dispatcher.enqueue((stageOutput) => {
    stageOutput(() => { throw new Error("output failed"); });
    stageOutput(() => seen.push("later output"));
    throw new Error("event failed");
  });
  dispatcher.enqueue(() => seen.push("later event"));
  dispatcher.drain();
  assert.deepEqual(seen, ["event failed", "output failed", "later output", "later event"]);
});
