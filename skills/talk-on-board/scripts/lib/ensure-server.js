"use strict";

// Summary: EnsureServer (Use Case) is the one step before every tool call: a running Server of the right version, mode, and state.
// Spec: IMPS-343
// Why: The processes and the clock come in as ports (`startServer`, `clock`), so a test needs neither.

const { ToolError } = require("./control-client");

// Spec: IMPS-344
const CONTROL_API_VERSION = 2;
// Spec: IMPS-437
const EXIT_WAIT_MS = 5000;
const EXIT_POLL_MS = 100;
// Why: Each round ends in an answer or in one change of the Server (a start, or a stop); 4 rounds cover a stop,
// a start, and one race with another session.
const MAX_ROUNDS = 4;

// Why: `loaded` of the status is a number of Boards; a list counts by its length.
// @purity pure
function loadedCount(status) {
  return Array.isArray(status.loaded) ? status.loaded.length : Number(status.loaded) || 0;
}

// @purity pure
function isStopping(status) {
  return String(status.state).toLowerCase() === "stopping";
}

// Summary: createServerGate shall return { ensure, readStatus, stopServer }.
// Why: `startServer(isLan)` resolves to { ok, json } of `board.js start`, and throws a ToolError when the LAN setup fails.
// @purity pure
function createServerGate({ control, startServer, clock }) {
  let starting = null;

  // Spec: IMPS-343
  // Why: null means that nothing listens on the Control port; any other error goes to the caller.
  // @purity non-pure
  async function readStatus() {
    try {
      return (await control.call("GET", "/v1/status")).json;
    } catch (error) {
      if (error instanceof ToolError && error.code === "NoServer") return null;
      throw error;
    }
  }

  // Spec: IMPS-292, IMPS-437
  // @purity non-pure
  async function waitForExit() {
    const deadline = clock.now() + EXIT_WAIT_MS;
    for (;;) {
      if (await readStatus() === null) return true;
      if (clock.now() >= deadline) return false;
      await clock.delay(EXIT_POLL_MS);
    }
  }

  // Spec: FR-694, FR-701, FR-773, IMPS-438
  // Why: Tool calls run side by side, so a second call waits for the start of the first.
  // Why: A start that fails while a Server answers lost a race with another session; `ensure` then checks that Server.
  // @purity non-pure
  async function startOnce(isLan) {
    if (!starting) {
      starting = startServer(isLan).finally(() => {
        // @purity non-pure
        starting = null;
      });
    }
    const started = await starting;
    if (started.ok || await readStatus() !== null) return;
    const { error, message } = started.json || {};
    throw new ToolError(error || "StartFailed", JSON.stringify(String(message || "the board did not start").slice(0, 200)),
      error === "MigrationFailed" ? undefined : "tell the user; the log is server.log in the data folder");
  }

  // Spec: FR-699, IMPS-292
  // @purity non-pure
  async function stopServer() {
    await control.call("POST", "/v1/stop");
    if (!(await waitForExit())) throw new ToolError("ServerStopping", "the server did not stop in time");
  }

  // Summary: ensure shall return the status of a Server that the tool can use, or throw a ToolError.
  // Spec: FR-298, FR-694, FR-698, FR-699, FR-701, FR-703, FR-773, IMPS-174, IMPS-293, IMPS-343, IMPS-344, IMPS-437, IMPS-438
  // Why: With `mayStart` it starts a Server, and it takes `lan` as the mode asked for (undefined: the running mode).
  // @purity non-pure
  async function ensure({ mayStart = false, lan } = {}) {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const status = await readStatus();
      if (status === null) {
        if (!mayStart) throw new ToolError("NoServer", "the board is not running");
        await startOnce(lan === true);
        continue;
      }
      if (status.controlApiVersion !== CONTROL_API_VERSION) {
        throw new ToolError("ServerOutdated", `controlApiVersion=${Number(status.controlApiVersion) || "none"} needed=${CONTROL_API_VERSION}`);
      }
      if (isStopping(status)) {
        if (!mayStart || !(await waitForExit())) throw new ToolError("ServerStopping", "the server is stopping");
        continue;
      }
      if (!mayStart || lan === undefined || status.lan === lan) return status;
      if (loadedCount(status) > 0) throw new ToolError("RunningInOtherMode", `the board runs with lan=${status.lan === true}`);
      await stopServer();
    }
    throw new ToolError("ServerStopping", "the server changes its state");
  }

  return Object.freeze({ ensure, readStatus, stopServer });
}

// Summary: createBoardClient shall return the calls of one tool call to its Board, and keep the Board and count of the last reply.
// Spec: FR-221, FR-729, IMPS-343
// Why: One object per tool call, so two tool calls side by side never mix their `unread`.
// @purity pure
function createBoardClient({ control, session, gate }) {
  const last = { board: null, sendCount: null };

  // @purity non-pure
  function note(askedId, json) {
    const id = typeof json.board === "string" ? json.board : askedId;
    session.noteReply(id, json.sendCount, json.movedFrom);
    last.board = id;
    if (Number.isInteger(json.sendCount)) last.sendCount = json.sendCount;
  }

  // Why: For a tool that ran `gate.ensure` itself.
  // @purity non-pure
  async function send(id, method, route, body, timeoutMs) {
    try {
      const reply = await control.call(method, `/v1/boards/${id}${route}`, body, timeoutMs);
      note(id, reply.json);
      return reply;
    } catch (error) {
      if (error instanceof ToolError && error.code === "NoSuchBoard") session.unbind(id);
      else if (error instanceof ToolError && error.reply) note(id, error.reply);
      throw error;
    }
  }

  return Object.freeze({
    last,
    send,
    // @purity non-pure
    async call(args, method, route, body, timeoutMs) {
      const id = session.resolveBoard(args);
      await gate.ensure();
      return send(id, method, route, body, timeoutMs);
    },
  });
}

module.exports = { CONTROL_API_VERSION, createServerGate, createBoardClient };
