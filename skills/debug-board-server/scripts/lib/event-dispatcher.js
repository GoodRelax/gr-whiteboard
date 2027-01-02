"use strict";

const { AppError } = require("./app-error");

const EVENT_QUEUE_MAX_COUNT = 10000;

// @purity non-pure
function createEventDispatcher({ reportError = () => {} } = {}) {
  const externalEvents = [];
  const raisedEvents = [];
  let waitingRequestCount = 0;
  let isDraining = false;

  // @purity non-pure
  function runSafely(run) {
    try {
      run();
    } catch (error) {
      try {
        reportError(error);
      } catch {
        // Why: A diagnostic failure must leave the rest of the drain runnable.
      }
    }
  }

  // @purity non-pure
  function drain() {
    if (isDraining) return;
    isDraining = true;
    try {
      while (externalEvents.length > 0 || raisedEvents.length > 0) {
        const outputs = [];
        const stageOutput = (output) => outputs.push(output);

        if (raisedEvents.length === 0) {
          const { run, isClockCallback } = externalEvents.shift();
          if (!isClockCallback) waitingRequestCount -= 1;
          runSafely(() => run(stageOutput));
        }
        while (raisedEvents.length > 0) {
          const run = raisedEvents.shift();
          runSafely(() => run(stageOutput));
        }
        for (const output of outputs) runSafely(output);
      }
    } finally {
      isDraining = false;
    }
  }

  // Spec: IMPS-769
  // @purity non-pure
  function dispatchExternalEvent(run, { isClockCallback = false } = {}) {
    if (!isClockCallback) {
      if (waitingRequestCount === EVENT_QUEUE_MAX_COUNT) throw new AppError("Internal", 500);
      waitingRequestCount += 1;
    }
    externalEvents.push({ run, isClockCallback });
    drain();
  }

  // @purity non-pure
  function raiseEvent(run) {
    raisedEvents.push(run);
    drain();
  }

  return Object.freeze({ dispatchExternalEvent, raiseEvent });
}

// @purity non-pure
function dispatchRequest(dispatcher, receiveEvent, replyOf = (value) => value) {
  let outcome;
  let resolveReply;
  let rejectReply;

  // @purity non-pure
  function refuseReply(error) {
    outcome = { error };
    rejectReply?.(error);
  }

  // @purity non-pure
  function prepareReply(requestValue) {
    try {
      const value = replyOf(requestValue);
      outcome = { value };
      resolveReply?.(value);
    } catch (error) {
      refuseReply(error);
    }
  }

  // @purity non-pure
  function receiveRequest(stageOutput) {
    try {
      const requestValue = receiveEvent(stageOutput);
      stageOutput(() => prepareReply(requestValue));
    } catch (error) {
      refuseReply(error);
    }
  }

  dispatcher.dispatchExternalEvent(receiveRequest);
  if (outcome === undefined) {
    return new Promise(
      // @purity non-pure
      (resolve, reject) => {
        resolveReply = resolve;
        rejectReply = reject;
      },
    );
  }
  if (Object.hasOwn(outcome, "error")) throw outcome.error;
  return outcome.value;
}

module.exports = { EVENT_QUEUE_MAX_COUNT, createEventDispatcher, dispatchRequest };
