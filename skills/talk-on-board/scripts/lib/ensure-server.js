"use strict";

// Summary: EnsureServer (Use Case) is the one step before every tool call: a running Server of the right version and state, and LAN mode
// when the tool asks for it.
// Spec: IMPS-343, FR-1230, ADR-57
// Why: The processes and the clock come in as ports (`startServer`, `setupLan`, `clock`), so a test needs neither. No tool stops a Board
// Server for a mode: LAN mode starts beside the local address (R-315).

const { isLanModeEndedAt } = require("../../../debug-board-server/scripts/lib/cert-lifetime");
const { ToolError } = require("./tool-error");

// Spec: IMPS-344
const CONTROL_API_VERSION = 2;
// Spec: IMPS-437
const EXIT_WAIT_MS = 5000;
const EXIT_POLL_MS = 100;
// Why: Each round ends in an answer or in one change of the Server (a start, or a stop); 4 rounds cover a stop,
// a start, and one race with another session.
const MAX_ROUNDS = 4;
// Why: A Server that ended between the status and the request is replaced by a new one, which lives on for a minute with no Board.
const MAX_REQUEST_TRIES = 3;
const ENDED_CODES = Object.freeze(["NoServer", "ServerStopping"]);
// Spec: FR-1232, IMPS-737
// Why: `Internal` has a general `next:` line; a refusal of LAN mode tells the Agent that the board still opens on this computer.
const LAN_REFUSAL_NEXT = "tell the user; open_board without isLanMode opens the board on this computer";

// @purity pure
function isStopping(status) {
  return String(status.state).toLowerCase() === "stopping";
}

// Summary: scriptProblemText shall return the text that tells why a run of a script of the Server failed.
// Spec: FR-144
// Why: `run` is { isOk, exitCode, stderrLastLine, json? }; a run without its JSON line still names its exit code and stderr.
// @purity pure
function scriptProblemText(run, fallback) {
  if (run.json && run.json.problemText) return String(run.json.problemText);
  if (run.json) return fallback;
  return `exitCode=${run.exitCode} stderr=${run.stderrLastLine || "(empty)"}`;
}

// Summary: createServerGate shall return { ensure, readStatus, startLanModeIfOff, stopServer, withServer }.
// Why: `startServer()` resolves to { isOk, exitCode, stderrLastLine, json? } of `board.js start`. `setupLan()` runs `setup.js --prepares-lan-mode` and
// throws a ToolError when the setup fails. `clock.now()` is the wall clock for the end of LAN mode (IMPS-730).
// @purity pure
function createServerGate({ control, startServer, setupLan, clock }) {
  let startPromise = null;
  let lanStartPromise = null;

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

  // Spec: IMPS-437
  // @purity non-pure
  async function waitForExit() {
    const deadlineMs = clock.monoNowMs() + EXIT_WAIT_MS;
    for (;;) {
      if (await readStatus() === null) return true;
      if (clock.monoNowMs() >= deadlineMs) return false;
      await clock.delay(EXIT_POLL_MS);
    }
  }

  // Spec: FR-694, FR-773, IMPS-438
  // Why: Tool calls run side by side, so a second call waits for the start of the first.
  // Why: A start that fails while a Server answers lost a race with another session; `ensure` then checks that Server.
  // @purity non-pure
  async function startOnce() {
    if (!startPromise) {
      startPromise = startServer().finally(() => {
        // @purity non-pure
        startPromise = null;
      });
    }
    const started = await startPromise;
    if (started.isOk || await readStatus() !== null) return;
    const { errorCode } = started.json || {};
    throw new ToolError(errorCode || "StartFailed", JSON.stringify(scriptProblemText(started, "the board did not start").slice(0, 200)),
      errorCode === "MigrationFailed" ? undefined : "tell the user; the log is server.log in the data folder");
  }

  // Summary: stopServer shall stop the running Server and wait for its exit; close_board stops a Server of another Control API version.
  // Spec: FR-884, FR-967, IMPS-437
  // @purity non-pure
  async function stopServer() {
    await control.call("POST", "/v1/stop");
    if (!(await waitForExit())) throw new ToolError("ServerStopping", "the server did not stop in time");
  }

  // Summary: ensure shall return the status of a Server that the tool can use, or throw a ToolError.
  // Spec: FR-298, FR-694, FR-698, FR-773, IMPS-174, IMPS-343, IMPS-344, IMPS-437, IMPS-438
  // Why: With `mayStart` it starts a Server when none runs. A running Server keeps LAN mode as LAN mode is (FR-698).
  // @purity non-pure
  async function ensure({ mayStart = false } = {}) {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const status = await readStatus();
      if (status === null) {
        if (!mayStart) throw new ToolError("NoServer", "the board is not running");
        await startOnce();
        continue;
      }
      if (status.controlApiVersion !== CONTROL_API_VERSION) {
        throw new ToolError("ServerOutdated", `controlApiVersion=${Number(status.controlApiVersion) || "none"} needed=${CONTROL_API_VERSION}`);
      }
      if (isStopping(status)) {
        if (!mayStart || !(await waitForExit())) throw new ToolError("ServerStopping", "the server is stopping");
        continue;
      }
      return status;
    }
    throw new ToolError("ServerStopping", "the server changes its state");
  }

  // Summary: startLanModeIfOff shall return the status of the Server with LAN mode on, after `setup.js --prepares-lan-mode` and `POST /v1/start-lan-mode`
  // when LAN mode is off, or the status with `isLanModeEndedAt: true` after `caNotAfter`; it throws the ToolError of a refusal.
  // Spec: FR-1216, FR-1217, FR-1230, FR-1231, FR-1232, FR-1233, IMPS-727, IMPS-734
  // Why: After `caNotAfter` the Board opens on this computer only, with neither the setup nor the request (ADR-55). A refusal ends the call
  // before the open of the Board (FR-1233); the ToolError carries the `next:` line of FR-1232.
  // Why: The end of LAN mode comes first, also while a Board Server that started LAN mode before `caNotAfter` still runs it, so the user
  // hears of the end (review N No 7).
  // Why: Tool calls run side by side, so a second call waits for the setup and the request of the first one, and setup.js never runs twice
  // at once from one MCP Server (R4 race, review N No 1).
  // @purity non-pure
  async function startLanModeIfOff(status) {
    if (isLanModeEndedAt(clock.now())) return { ...status, isLanModeEndedAt: true };
    if (status.isLanMode === true) return status;
    if (!lanStartPromise) {
      lanStartPromise = setupAndRequestLanMode().finally(() => {
        // @purity non-pure
        lanStartPromise = null;
      });
    }
    await lanStartPromise;
    return { ...status, ...(await readStatus()), isLanMode: true };
  }

  // Spec: FR-1230, FR-1231, FR-1232, IMPS-737
  // @purity non-pure
  async function setupAndRequestLanMode() {
    await setupLan();
    try {
      await control.call("POST", "/v1/start-lan-mode", {});
    } catch (error) {
      if (error instanceof ToolError && error.code === "Internal") throw new ToolError(error.code, error.detail, LAN_REFUSAL_NEXT, error.reply);
      throw error;
    }
  }

  // Summary: withServer shall ensure a Server, starting one when needed, start LAN mode when `isLanMode` is true, and return what
  // `run(status)` gives.
  // Spec: FR-694, FR-1230, IMPS-437, IMPS-438, IMPS-635
  // Why: Another session may close the last Board between the status and the request, and then the Server ends. Such a request did
  // nothing, so it goes to the next Server, at most MAX_REQUEST_TRIES times; `ensure` waits for the end of the old one.
  // @purity non-pure
  async function withServer({ isLanMode } = {}, run) {
    for (let attempt = 1; ; attempt += 1) {
      const ensured = await ensure({ mayStart: true });
      const status = isLanMode === true ? await startLanModeIfOff(ensured) : ensured;
      try {
        return await run(status);
      } catch (error) {
        if (!(error instanceof ToolError) || attempt >= MAX_REQUEST_TRIES || !(await hasServerEnded(error))) throw error;
      }
    }
  }

  // Summary: hasServerEnded shall be true when the refusal of a request shows that the Server ended or stops.
  // Spec: IMPS-635, IMPS-174, IMPS-437
  // Why: A Server that ends while it reads a request resets the connection (NetworkFailed). A reset alone is no proof of an end,
  // so the status decides: nothing listens, or the Server stops. The same end may reset the status request too (SC-197 failed so
  // once in a full run), so a reset status request is asked again until EXIT_WAIT_MS has passed; any other error decides no end.
  // @purity non-pure
  async function hasServerEnded(error) {
    if (ENDED_CODES.includes(error.code)) return true;
    if (error.code !== "NetworkFailed") return false;
    const deadlineMs = clock.monoNowMs() + EXIT_WAIT_MS;
    for (;;) {
      try {
        const after = await readStatus();
        return after === null || isStopping(after);
      } catch (statusError) {
        const isReset = statusError instanceof ToolError && statusError.code === "NetworkFailed";
        if (!isReset || clock.monoNowMs() >= deadlineMs) return false;
      }
      await clock.delay(EXIT_POLL_MS);
    }
  }

  return Object.freeze({ ensure, readStatus, startLanModeIfOff, stopServer, withServer });
}

// Summary: createBoardClient shall return the calls of one tool call to its Board, and keep the Board and count of the last reply.
// Spec: FR-221, FR-729, IMPS-343
// Why: One object per tool call, so two tool calls side by side never mix their `unreadSendCount`.
// @purity non-pure
function createBoardClient({ control, session, gate, activityHooks, isBoardReplyCurrent = () => true }) {
  const last = { board: null, sendCount: null };

  // @purity non-pure
  function noteBoardReply(askedId, json, confirmsBoardId = true) {
    const id = typeof json.board === "string" ? json.board : askedId;
    const isCurrentReply = isBoardReplyCurrent(askedId);
    if (isCurrentReply && (json.oldBoardId || (confirmsBoardId && typeof json.board === "string"))) {
      activityHooks?.moveActivityMachine({ oldBoardId: json.oldBoardId || id, newBoardId: id });
    }
    session.noteReply(id, json.sendCount, isCurrentReply ? json.oldBoardId : undefined, json.unreadStartPoint);
    last.board = id;
    if (Number.isInteger(json.sendCount)) last.sendCount = json.sendCount;
  }

  // Why: For a tool that ran `gate.ensure` itself.
  // @purity non-pure
  async function send(id, method, route, body, timeoutMs) {
    try {
      const reply = await control.call(method, `/v1/boards/${id}${route}`, body, timeoutMs);
      noteBoardReply(id, reply.json);
      return reply;
    } catch (error) {
      if (error instanceof ToolError && error.code === "UnknownBoard") session.unbind(id);
      else if (error instanceof ToolError && error.reply) {
        // Why: A direct reply to this rename confirms a move back to the requested ID only on success.
        const confirmsBoardId = route !== "/rename" || body?.newBoardId !== id;
        noteBoardReply(id, error.reply, confirmsBoardId);
      }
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

module.exports = { CONTROL_API_VERSION, createServerGate, createBoardClient, scriptProblemText };
