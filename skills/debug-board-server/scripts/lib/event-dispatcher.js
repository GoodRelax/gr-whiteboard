"use strict";

// @purity non-pure
function createEventDispatcher({ reportError = () => {} } = {}) {
  const queue = [];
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
      for (let index = 0; index < queue.length; index += 1) {
        const runEvent = queue[index];
        const outputs = [];
        runSafely(() => runEvent((output) => outputs.push(output)));
        for (const output of outputs) runSafely(output);
      }
    } finally {
      queue.length = 0;
      isDraining = false;
    }
  }

  return Object.freeze({ enqueue: (runEvent) => { queue.push(runEvent); }, drain });
}

// Summary: A request made by an output callback receives its reply when its queued event runs.
// @purity non-pure
function dispatchRequest(dispatcher, receive) {
  let outcome;
  let resolveReply;
  let rejectReply;
  dispatcher.enqueue(
    // @purity non-pure
    (stageOutput) => {
    try {
      const value = receive(stageOutput);
      outcome = { value };
      resolveReply?.(value);
    } catch (error) {
      outcome = { error };
      rejectReply?.(error);
    }
  });
  dispatcher.drain();
  if (outcome === undefined) {
    return new Promise(
      // @purity non-pure
      (resolve, reject) => {
      resolveReply = resolve;
      rejectReply = reject;
    });
  }
  if (Object.hasOwn(outcome, "error")) throw outcome.error;
  return outcome.value;
}

module.exports = { createEventDispatcher, dispatchRequest };
