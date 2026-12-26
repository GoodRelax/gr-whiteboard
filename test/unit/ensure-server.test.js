"use strict";

// Summary: Tests of EnsureServer: start, version, LAN mode on request, and a Server that stops, with a Control API that is a plain object.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createServerGate } = require("../../skills/talk-on-board/scripts/lib/ensure-server");
const { ToolError } = require("../../skills/talk-on-board/scripts/lib/tool-error");

// Why: `server.status` null means that nothing listens. Time passes only in `delay`.
// @purity non-pure
function makeGate(status, options = {}) {
  const server = { status, starts: [], stops: 0, setups: 0, lanRequests: 0, statusResetCount: 0 };
  let now = options.nowMs || 0;
  const control = {
    // @purity non-pure
    async call(method, urlPath) {
      if (urlPath === "/v1/status" && server.statusResetCount > 0) {
        server.statusResetCount -= 1;
        throw new ToolError("NetworkFailed", "\"read ECONNRESET\" code=ECONNRESET");
      }
      if (server.status === null) throw new ToolError("NoServer");
      if (urlPath === "/v1/start-lan-mode") {
        server.lanRequests += 1;
        if (options.lanRefusal) throw new ToolError(options.lanRefusal, "problemText=\"refused\"");
        server.status = { ...server.status, isLanMode: true, lanPort: 47833 };
        return { status: 200, json: { isLanMode: true, lanPort: 47833, lanAddressCount: 1 } };
      }
      if (urlPath === "/v1/stop") {
        server.stops += 1;
        server.status = { ...server.status, state: "Stopping" };
        server.exitAt = now + (options.exitAfterMs || 300);
        return { status: 202, json: {} };
      }
      assert.deepEqual([method, urlPath], ["GET", "/v1/status"]);
      return { status: 200, json: server.status };
    },
  };
  const clock = {
    now: () => now,
    monoNowMs: () => now,
    // @purity non-pure
    async delay(ms) {
      now += ms;
      if (server.exitAt !== undefined && now >= server.exitAt) server.status = null;
    },
  };
  // @purity non-pure
  const startServer = async () => {
    server.starts.push("start");
    if (options.failure) return { isOk: false, exitCode: 1, stderrLastLine: "", json: options.failure };
    server.exitAt = undefined;
    server.status = { controlApiVersion: 2, state: "Waiting", isLanMode: false, loadedCount: 0 };
    return { isOk: true, exitCode: 0, stderrLastLine: "", json: {} };
  };
  // @purity non-pure
  const setupLan = async () => {
    server.setups += 1;
    if (options.setupFailure) throw new ToolError("LanSetupFailed", "step=npm \"x\"");
  };
  return { server, gate: createServerGate({ control, startServer, setupLan, clock }), now: () => now };
}

const RUNNING = Object.freeze({ controlApiVersion: 2, state: "Serving", isLanMode: false, loadedCount: 1 });

// @purity pure
function isCode(code) {
  return (error) => error instanceof ToolError && error.code === code;
}

// Spec: FR-540, FR-773
test("given no Server, when a tool that may not start one calls, then it gets NoServer and no Server starts", async () => {
  const { server, gate } = makeGate(null);
  await assert.rejects(gate.ensure(), isCode("NoServer"));
  assert.deepEqual(server.starts, []);
});

// Spec: FR-773, FR-694, FR-698
test("given no Server, when a tool that may start one calls with no isLanMode, then a Server without LAN starts", async () => {
  const { server, gate } = makeGate(null);
  assert.equal((await gate.ensure({ mayStart: true })).isLanMode, false);
  assert.deepEqual(server.starts, ["start"]);
});

// Spec: FR-1230, FR-1231, IMPS-734
test("given no Server, when a tool calls withServer with isLanMode true, then a Server starts, setup.js runs, and LAN mode starts before the request", async () => {
  const { server, gate } = makeGate(null);
  const seen = await gate.withServer({ isLanMode: true }, async (status) => ({ isLanMode: status.isLanMode, setups: server.setups, lanRequests: server.lanRequests }));
  assert.deepEqual(seen, { isLanMode: true, setups: 1, lanRequests: 1 });
  assert.deepEqual(server.starts, ["start"]);
});

// Spec: FR-773
test("given no Server, when two tool calls run side by side, then one Server starts", async () => {
  const { server, gate } = makeGate(null);
  await Promise.all([gate.ensure({ mayStart: true }), gate.ensure({ mayStart: true })]);
  assert.deepEqual(server.starts, ["start"]);
});

// Spec: IMPS-343, IMPS-344
test("given a Server of another Control API version or without the field, when any tool calls, then it gets ServerOutdated", async () => {
  for (const version of [undefined, 1, 3]) {
    const { gate } = makeGate({ ...RUNNING, controlApiVersion: version });
    await assert.rejects(gate.ensure(), isCode("ServerOutdated"));
    await assert.rejects(gate.ensure({ mayStart: true }), isCode("ServerOutdated"));
  }
});

// Spec: SC-192, SCN-238, FR-1222, FR-1223, FR-1230
test("SC-192: A LAN open after list_boards - a Server with LAN mode off and a Loaded Board starts LAN mode with no stop", async () => {
  const busy = makeGate(RUNNING);
  const status = await busy.gate.withServer({ isLanMode: true }, async (running) => running);
  assert.deepEqual([status.isLanMode, busy.server.stops, busy.server.starts, busy.server.setups, busy.server.lanRequests], [true, 0, [], 1, 1]);
});

// Spec: SCN-646, FR-1226, IMPS-734
test("SCN-646: given LAN mode on, when a tool calls with isLanMode true, then setup.js does not run and no request for LAN mode goes out", async () => {
  const lan = makeGate({ ...RUNNING, isLanMode: true });
  assert.equal((await lan.gate.withServer({ isLanMode: true }, async (status) => status)).isLanMode, true);
  assert.deepEqual([lan.server.setups, lan.server.lanRequests], [0, 0]);
});

// Spec: FR-698
test("given LAN mode on, when a tool calls with no isLanMode, then LAN mode stays as it is and nothing runs for it", async () => {
  const lan = makeGate({ ...RUNNING, isLanMode: true });
  assert.equal((await lan.gate.withServer({}, async (status) => status)).isLanMode, true);
  const local = makeGate(RUNNING);
  assert.equal((await local.gate.withServer({}, async (status) => status)).isLanMode, false);
  assert.deepEqual([local.server.setups, local.server.lanRequests], [0, 0]);
});

// Spec: SCN-647, FR-1232, FR-1233
for (const code of ["CertMissing", "PortInUse"]) {
  test(`given a Board Server that refuses LAN mode with ${code}, when a tool calls with isLanMode true, then it gets ${code} and the request of the tool never runs`, async () => {
    const refused = makeGate(RUNNING, { lanRefusal: code });
    let ranCount = 0;
    // @purity non-pure
    await assert.rejects(refused.gate.withServer({ isLanMode: true }, async () => { ranCount += 1; }), isCode(code));
    assert.equal(ranCount, 0);
  });
}

// Spec: SCN-652, FR-1232, FR-1233, IMPS-737
test("given a Board Server whose start of LAN mode fails with Internal, when a tool calls with isLanMode true, then it gets Internal with the next line of FR-1232", async () => {
  const refused = makeGate(RUNNING, { lanRefusal: "Internal" });
  await assert.rejects(refused.gate.withServer({ isLanMode: true }, async () => assert.fail("no request")),
    (error) => isCode("Internal")(error) && error.next === "tell the user; open_board without isLanMode opens the board on this computer");
});

// Spec: FR-1231, FR-047
test("given a setup.js that fails, when a tool calls with isLanMode true, then it gets LanSetupFailed and no request for LAN mode goes out", async () => {
  const failing = makeGate(RUNNING, { setupFailure: true });
  await assert.rejects(failing.gate.withServer({ isLanMode: true }, async () => assert.fail("no request")), isCode("LanSetupFailed"));
  assert.equal(failing.server.lanRequests, 0);
});

// Spec: SCN-641, SCN-644, FR-1216, IMPS-727
test("SCN-641: given the clock at 2036-01-01, when a tool calls with isLanMode true, then neither setup.js nor the request runs, and the status says that LAN mode has ended", async () => {
  const late = makeGate(RUNNING, { nowMs: Date.parse("2036-01-01T00:00:00Z") });
  const status = await late.gate.withServer({ isLanMode: true }, async (running) => running);
  assert.deepEqual([status.isLanMode, status.isLanModeEndedAt, late.server.setups, late.server.lanRequests], [false, true, 0, 0]);
  const plain = makeGate(RUNNING, { nowMs: Date.parse("2040-01-01T00:00:00Z") });
  const local = await plain.gate.withServer({}, async (running) => running);
  assert.deepEqual([local.isLanMode, local.isLanModeEndedAt], [false, undefined], "SCN-644: without isLanMode nothing changes");
});

// Spec: FR-1216, FR-1217, IMPS-727
test("given a Board Server that still runs LAN mode after caNotAfter, when a tool calls with isLanMode true, then the status says that LAN mode has ended and nothing runs", async () => {
  const late = makeGate({ ...RUNNING, isLanMode: true }, { nowMs: Date.parse("2036-01-01T00:00:00Z") });
  const status = await late.gate.withServer({ isLanMode: true }, async (running) => running);
  assert.deepEqual([status.isLanModeEndedAt, late.server.setups, late.server.lanRequests], [true, 0, 0]);
});

// Spec: FR-1230, FR-1231, IMPS-734
test("given LAN mode off, when two tool calls with isLanMode true run side by side, then setup.js runs once and one request for LAN mode goes out", async () => {
  const { server, gate } = makeGate(RUNNING);
  const seen = await Promise.all([1, 2].map(() => gate.withServer({ isLanMode: true }, async (status) => status.isLanMode)));
  assert.deepEqual([seen, server.setups, server.lanRequests], [[true, true], 1, 1]);
});

const STOPPING = Object.freeze({ ...RUNNING, state: "Stopping" });

// Spec: SC-197, FR-298, IMPS-437, IMPS-438
test("SC-197: An open during a stop", async () => {
  const ends = makeGate(STOPPING);
  ends.server.exitAt = 400;
  await ends.gate.ensure({ mayStart: true });
  assert.deepEqual(ends.server.starts, ["start"]);
});

// Spec: SC-197, FR-298, IMPS-438
test("given a Server that stays Stopping, when an open waits for its exit, then it gets ServerStopping after 5 s and starts nothing", async () => {
  const hangs = makeGate(STOPPING);
  await assert.rejects(hangs.gate.ensure({ mayStart: true }), isCode("ServerStopping"));
  assert.ok(hangs.now() >= 5000 && hangs.now() < 5500, `${hangs.now()}`);
  assert.deepEqual(hangs.server.starts, []);
});

// Spec: FR-298, IMPS-437
test("given a Server that stops, when a tool that may not start one calls, then it gets ServerStopping at once", async () => {
  const stopping = makeGate(STOPPING);
  await assert.rejects(stopping.gate.ensure(), isCode("ServerStopping"));
  assert.equal(stopping.now(), 0);
});

// Spec: FR-773, FR-665
test("given a start that fails with a code, when a tool starts the Server, then it gets the code of the start", async () => {
  const failed = makeGate(null, { failure: { errorCode: "MigrationFailed", problemText: "m" } });
  await assert.rejects(failed.gate.ensure({ mayStart: true }), isCode("MigrationFailed"));
});

// Spec: FR-773, FR-665
test("given a start that fails with no code, when a tool starts the Server, then it gets StartFailed", async () => {
  const silent = makeGate(null, { failure: {} });
  await assert.rejects(silent.gate.ensure({ mayStart: true }), isCode("StartFailed"));
});

// Spec: FR-773
test("given a failed start, when another session has started a Server meanwhile, then the tool uses that Server", async () => {
  let callCount = 0;
  const race = createServerGate({
    control: {
      // @purity non-pure
      async call() {
        callCount += 1;
        if (callCount === 1) throw new ToolError("NoServer");
        return { status: 200, json: RUNNING };
      },
    },
    startServer: async () => ({ isOk: false, exitCode: 1, stderrLastLine: "", json: { errorCode: "PortInUse" } }),
    clock: { now: () => 0, monoNowMs: () => 0, delay: async () => undefined },
  });
  assert.equal(await race.ensure({ mayStart: true }), RUNNING);
});

// Spec: FR-694, IMPS-437, IMPS-438, IMPS-635
for (const code of ["NoServer", "ServerStopping"]) {
  test(`given a Server that ends between the status and the request, when the request gets ${code}, then the request goes to a new Server`, async () => {
    const { server, gate } = makeGate(RUNNING);
    let requestCount = 0;
    const got = await gate.withServer({}, async (status) => {
      requestCount += 1;
      if (requestCount > 1) return status.state;
      server.status = code === "NoServer" ? null : { ...RUNNING, state: "Stopping" };
      server.exitAt = 400;
      throw new ToolError(code);
    });
    assert.deepEqual([got, requestCount, server.starts], ["Waiting", 2, ["start"]]);
  });
}

// Summary: failingRequest shall return a request that always throws a ToolError of `code`, and the count of its tries.
function failingRequest(code) {
  const counter = { tryCount: 0 };
  // @purity non-pure
  counter.request = async () => {
    counter.tryCount += 1;
    throw new ToolError(code);
  };
  return counter;
}

// Spec: FR-694, IMPS-635
test("given a request that gets NoServer each time, when withServer runs it, then it tries 3 times and gives NoServer", async () => {
  const failing = failingRequest("NoServer");
  await assert.rejects(makeGate(RUNNING).gate.withServer({}, failing.request), isCode("NoServer"));
  assert.equal(failing.tryCount, 3);
});

// Spec: FR-694, IMPS-635
test("given a request that gets another refusal, when withServer runs it, then it tries once and gives the refusal", async () => {
  const failing = failingRequest("UnknownBoard");
  await assert.rejects(makeGate(RUNNING).gate.withServer({}, failing.request), isCode("UnknownBoard"));
  assert.equal(failing.tryCount, 1, "any other refusal is an answer");
});

// Spec: FR-694, IMPS-635, IMPS-174
test("given a Server that ends while it reads the request, when the connection resets, then the request goes to a new Server", async () => {
  const { server, gate } = makeGate(RUNNING);
  let requestCount = 0;
  const got = await gate.withServer({}, async (status) => {
    requestCount += 1;
    if (requestCount > 1) return status.state;
    server.status = null;
    throw new ToolError("NetworkFailed", "\"read ECONNRESET\" code=ECONNRESET");
  });
  assert.deepEqual([got, requestCount, server.starts], ["Waiting", 2, ["start"]]);
});

// Spec: FR-694, IMPS-635, IMPS-174, IMPS-437
test("given a Server that ends while it reads the request and the next status request, when both connections reset, then the request goes to a new Server", async () => {
  const { server, gate } = makeGate(RUNNING);
  let requestCount = 0;
  const got = await gate.withServer({}, async (status) => {
    requestCount += 1;
    if (requestCount > 1) return status.state;
    server.status = { ...RUNNING, state: "Stopping" };
    server.exitAt = 300;
    server.statusResetCount = 1;
    throw new ToolError("NetworkFailed", "\"read ECONNRESET\" code=ECONNRESET");
  });
  assert.deepEqual([got, requestCount, server.starts], ["Waiting", 2, ["start"]]);
});

// Spec: IMPS-174, IMPS-635
test("given a Server whose status requests keep resetting, when the request resets, then the reply is NetworkFailed after 5 s and no Server starts", async () => {
  const { server, gate, now } = makeGate(RUNNING);
  await assert.rejects(gate.withServer({}, async () => {
    server.statusResetCount = 1000;
    throw new ToolError("NetworkFailed", "\"read ECONNRESET\" code=ECONNRESET");
  }), isCode("NetworkFailed"));
  assert.deepEqual([now(), server.starts], [5000, []]);
});

// Spec: IMPS-174, IMPS-635
test("given a Server that still serves, when the connection resets, then the reply is NetworkFailed and no Server starts", async () => {
  const { server, gate } = makeGate(RUNNING);
  let requestCount = 0;
  await assert.rejects(gate.withServer({}, async () => {
    requestCount += 1;
    throw new ToolError("NetworkFailed", "\"read ECONNRESET\" code=ECONNRESET");
  }), isCode("NetworkFailed"));
  assert.deepEqual([requestCount, server.starts], [1, []]);
});
