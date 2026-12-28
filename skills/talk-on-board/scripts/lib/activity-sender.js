"use strict";

const { ToolError } = require("./tool-error");

const ACTIVITY_QUEUE_MAX_COUNT = 100;
const AUTOMATIC_ACTIVITY_TIMEOUT_MS = 2000;
const QUIET_ACTIVITY_CODES = Object.freeze(["NoServer", "ServerStopping", "BoardNotLoaded", "UnknownBoard"]);
const SEND_OLDEST_POST = "send the oldest queued post";
const DROP_OLDEST_AUTOMATIC_POST = "drop the oldest automatic post when the queue is over its limit";
const DROP_QUEUED_POSTS = "reject and drop all queued posts";

// Spec: FR-1276, IMPS-678, IMPS-679
const ACTIVITY_SENDER_STATE_MACHINE = Object.freeze({
  name: "ActivitySenderStateMachine",
  initial: "Idle",
  states: Object.freeze(["Idle", "Sending"]),
  transitions: Object.freeze([
    Object.freeze({ source: "Idle", trigger: "PostQueued", target: "Sending", effect: SEND_OLDEST_POST }),
    Object.freeze({ source: "Sending", trigger: "PostQueued", target: "Sending", effect: DROP_OLDEST_AUTOMATIC_POST }),
    Object.freeze({ source: "Sending", trigger: "PostSettled", guard: "a queued post remains", target: "Sending", effect: SEND_OLDEST_POST }),
    Object.freeze({ source: "Sending", trigger: "PostSettled", guard: "the queue is empty", target: "Idle" }),
    Object.freeze({ source: "Sending", trigger: "BoardLeft", target: "Sending", effect: DROP_QUEUED_POSTS }),
  ]),
  unhandled: Object.freeze([
    Object.freeze({ source: "Idle", trigger: "PostSettled", handling: "error" }),
    Object.freeze({ source: "Idle", trigger: "BoardLeft", handling: "ignore" }),
  ]),
});

// @purity pure
function activitySenderCellOf(currentActivitySenderState, trigger, hasQueuedPosts) {
  const guard = hasQueuedPosts ? "a queued post remains" : "the queue is empty";
  const isMatchingRow = (row) => row.source === currentActivitySenderState && row.trigger === trigger
    && (row.guard === undefined || row.guard === guard);
  return ACTIVITY_SENDER_STATE_MACHINE.transitions.find(isMatchingRow)
    ?? ACTIVITY_SENDER_STATE_MACHINE.unhandled.find(isMatchingRow);
}

// Spec: IMPS-771
// @purity pure
function overflowPostIndexOf(queuedPosts) {
  return queuedPosts.length > ACTIVITY_QUEUE_MAX_COUNT
    ? queuedPosts.findIndex((post) => post.explicitPost === undefined)
    : -1;
}

// @purity non-pure
function createActivitySender({ sendPost }) {
  const queuedPosts = [];
  let currentActivitySenderState = ACTIVITY_SENDER_STATE_MACHINE.initial;

  // @purity non-pure
  function stageOldestPost(stageOutput) {
    const post = queuedPosts[0];
    const isOldestPost = () => queuedPosts[0] === post;

    // @purity non-pure
    function removeOldestPost() {
      if (isOldestPost()) queuedPosts.shift();
    }

    stageOutput(() => sendPost(post, { isOldestPost, removeOldestPost }));
  }

  // @purity non-pure
  function receiveEvent(trigger, post, stageOutput) {
    const cell = activitySenderCellOf(currentActivitySenderState, trigger, queuedPosts.length > 0);
    if (cell === undefined || cell.handling === "error") {
      throw new ToolError("Internal", `${trigger} in ${currentActivitySenderState}`);
    }
    if (cell.handling === "ignore") return;
    if (trigger === "PostQueued") queuedPosts.push(post);
    currentActivitySenderState = cell.target;
    switch (cell.effect) {
      case SEND_OLDEST_POST:
        stageOldestPost(stageOutput);
        break;
      case DROP_OLDEST_AUTOMATIC_POST: {
        const overflowPostIndex = overflowPostIndexOf(queuedPosts);
        if (overflowPostIndex >= 0) queuedPosts.splice(overflowPostIndex, 1);
        break;
      }
      case DROP_QUEUED_POSTS:
        for (const { explicitPost } of queuedPosts.splice(0)) {
          if (explicitPost) stageOutput(() => explicitPost.reject(new ToolError("BoardNotLoaded")));
        }
        break;
    }
  }

  return Object.freeze({ receiveEvent, state: () => currentActivitySenderState });
}

// @purity non-pure
function createActivitySenders({ dispatcher, sessionKey, ensureServer, postAutomaticActivity, noteActivityReply, log }) {
  const senders = new WeakMap();
  const outstandingRequests = new Map();

  // Why: A replacement at the same ID must wait for a request issued by the disposed instance.
  // @purity non-pure
  function retainOutstandingRequest(boardId, settlement) {
    outstandingRequests.set(boardId, settlement);
    void settlement.then(
      // @purity non-pure
      () => {
        if (outstandingRequests.get(boardId) === settlement) outstandingRequests.delete(boardId);
      },
    );
  }

  // @purity non-pure
  function moveOutstandingRequests(formerBoardId, newBoardId) {
    const formerRequest = outstandingRequests.get(formerBoardId);
    const destinationRequest = outstandingRequests.get(newBoardId);
    if (formerRequest && formerRequest !== destinationRequest) {
      retainOutstandingRequest(newBoardId, destinationRequest ? Promise.all([formerRequest, destinationRequest]) : formerRequest);
    }
  }

  // @purity non-pure
  function reportPostFailure(activity, boardId, error) {
    if (error instanceof ToolError && QUIET_ACTIVITY_CODES.includes(error.code)) return;
    try {
      log(`the activity ${activity} of ${boardId} was not posted: ${error && (error.code || error.message)}`);
    } catch {
      // Why: A diagnostic sink failure must leave the next post deliverable.
    }
  }

  // Spec: FR-1276, NFR-39
  // @purity non-pure
  async function sendActivity(machine, sender, { activity, explicitPost }, { isOldestPost, removeOldestPost }) {
    let boardId = machine.boardId;
    let settleRequest;
    try {
      if (explicitPost) await ensureServer();
      while (isOldestPost() && outstandingRequests.has(machine.boardId)) {
        await outstandingRequests.get(machine.boardId);
      }
      if (!isOldestPost()) return;
      removeOldestPost();
      boardId = machine.boardId;
      const settlement = new Promise((resolve) => { settleRequest = resolve; });
      retainOutstandingRequest(boardId, settlement);
      const body = { session: sessionKey, activity };
      const reply = await (explicitPost
        ? explicitPost.send(boardId, "POST", "/activity", body)
        : postAutomaticActivity(boardId, body, AUTOMATIC_ACTIVITY_TIMEOUT_MS));
      if (explicitPost) explicitPost.resolve(reply);
      else noteActivityReply(machine, boardId, reply.json);
    } catch (error) {
      removeOldestPost();
      if (explicitPost) explicitPost.reject(error);
      else {
        noteActivityReply(machine, boardId, error?.reply);
        reportPostFailure(activity, boardId, error);
      }
    } finally {
      settleRequest?.();
      dispatcher.dispatchExternalEvent((stageOutput) => sender.receiveEvent("PostSettled", undefined, stageOutput));
    }
  }

  // Spec: IMPS-771
  // @purity non-pure
  function senderOf(machine) {
    if (senders.has(machine)) return senders.get(machine);
    const sender = createActivitySender({ sendPost: (post, queueHead) => sendActivity(machine, sender, post, queueHead) });
    senders.set(machine, sender);
    return sender;
  }

  // @purity non-pure
  function raisePostQueued(machine, activity, explicitPost) {
    dispatcher.raiseEvent((stageOutput) => senderOf(machine).receiveEvent("PostQueued", { activity, explicitPost }, stageOutput));
  }

  // @purity non-pure
  function raiseBoardLeft(machine) {
    const sender = senders.get(machine);
    if (sender) dispatcher.raiseEvent((stageOutput) => sender.receiveEvent("BoardLeft", undefined, stageOutput));
  }

  return Object.freeze({ raisePostQueued, raiseBoardLeft, moveOutstandingRequests });
}

module.exports = { ACTIVITY_QUEUE_MAX_COUNT, ACTIVITY_SENDER_STATE_MACHINE, createActivitySender, createActivitySenders };
