"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EVENT_QUEUE_MAX_COUNT, createEventDispatcher, dispatchRequest } = require("../../skills/debug-board-server/scripts/lib/event-dispatcher");

test("raised events finish before outputs and the next external event", () => {
  const dispatcher = createEventDispatcher();
  const seen = [];
  dispatcher.dispatchExternalEvent((stageOutput) => {
    seen.push("first");
    dispatcher.dispatchExternalEvent(() => seen.push("second"));
    dispatcher.raiseEvent((stageRaisedOutput) => {
      seen.push("raised");
      dispatcher.raiseEvent(() => seen.push("raised again"));
      stageRaisedOutput(() => seen.push("raised output"));
    });
    stageOutput(() => {
      seen.push("first output");
      dispatcher.dispatchExternalEvent(() => seen.push("third"));
    });
  });
  assert.deepEqual(seen, ["first", "raised", "raised again", "first output", "raised output", "second", "third"]);
});

// Spec: IMPS-769
test("a full external request queue refuses the next request without dropping queued work or clock callbacks", () => {
  const dispatcher = createEventDispatcher();
  const seen = [];
  assert.equal(EVENT_QUEUE_MAX_COUNT, 10000);
  dispatcher.dispatchExternalEvent(() => {
    for (let requestIndex = 0; requestIndex < EVENT_QUEUE_MAX_COUNT - 1; requestIndex += 1) {
      dispatcher.dispatchExternalEvent(() => seen.push(requestIndex));
    }
    dispatcher.dispatchExternalEvent(() => seen.push("clock"), { isClockCallback: true });
    dispatcher.dispatchExternalEvent(() => seen.push("last request"));
    assert.throws(() => dispatchRequest(dispatcher, () => seen.push("refused")), { code: "Internal", status: 500 });
  });
  assert.deepEqual(seen, [...Array.from({ length: EVENT_QUEUE_MAX_COUNT - 1 }, (_, index) => index), "clock", "last request"]);
  assert.equal(dispatchRequest(dispatcher, () => "next reply"), "next reply");
});

test("faults in external events, raised events, outputs and diagnostics leave the rest of the drain runnable", () => {
  const seen = [];
  const dispatcher = createEventDispatcher({
    reportError(error) {
      seen.push(error.message);
      throw new Error("diagnostic failed");
    },
  });
  dispatcher.dispatchExternalEvent((stageOutput) => {
    dispatcher.dispatchExternalEvent(() => seen.push("later event"));
    dispatcher.raiseEvent(() => { throw new Error("raised event failed"); });
    dispatcher.raiseEvent(() => seen.push("later raised event"));
    stageOutput(() => { throw new Error("output failed"); });
    stageOutput(() => seen.push("later output"));
    throw new Error("external event failed");
  });
  assert.deepEqual(seen, ["external event failed", "raised event failed", "later raised event", "output failed", "later output", "later event"]);
});

test("an immediate request and a request from an output each compute their reply after their own raised events", async () => {
  const dispatcher = createEventDispatcher();
  let signal = "unwatched";
  let queuedReply;
  const receiveActivity = (nextSignal) => dispatcher.raiseEvent(() => { signal = nextSignal; });
  const signalReply = () => ({ signal });
  const reply = dispatchRequest(dispatcher, (stageOutput) => {
    receiveActivity("working");
    stageOutput(() => {
      queuedReply = dispatchRequest(dispatcher, () => receiveActivity("reading"), signalReply);
    });
  }, signalReply);
  assert.deepEqual(reply, { signal: "working" });
  assert.ok(queuedReply instanceof Promise);
  assert.deepEqual(await queuedReply, { signal: "reading" });
});

test("request errors are thrown for an immediate request and reject a queued request", async () => {
  const dispatcher = createEventDispatcher();
  const failure = new Error("request failed");
  const refuse = () => { throw failure; };
  assert.throws(() => dispatchRequest(dispatcher, refuse), failure);
  let queuedReply;
  dispatcher.dispatchExternalEvent(() => { queuedReply = dispatchRequest(dispatcher, refuse); });
  await assert.rejects(queuedReply, failure);
});
