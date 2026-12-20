"use strict";

// Summary: Tests of EnsureServer: start, version, mode, and a Server that stops, with a Control API that is a plain object.

const test = require("node:test");
const assert = require("node:assert/strict");
const { createServerGate } = require("../../skills/talk-on-board/scripts/lib/ensure-server");
const { ToolError } = require("../../skills/talk-on-board/scripts/lib/control-client");

// Why: `server.status` null means that nothing listens. Time passes only in `delay`.
// @purity non-pure
function makeGate(status, options = {}) {
  const server = { status, starts: [], stops: 0 };
  let now = 0;
  const control = {
    // @purity non-pure
    async call(method, urlPath) {
      if (server.status === null) throw new ToolError("NoServer");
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
    // @purity non-pure
    async delay(ms) {
      now += ms;
      if (server.exitAt !== undefined && now >= server.exitAt) server.status = null;
    },
  };
  const startServer = async (isLan) => {
    server.starts.push(isLan);
    if (options.failure) return { ok: false, json: options.failure };
    server.exitAt = undefined;
    server.status = { controlApiVersion: 2, state: "Waiting", lan: isLan, loaded: 0 };
    return { ok: true, json: {} };
  };
  return { server, gate: createServerGate({ control, startServer, clock }), now: () => now };
}

const RUNNING = Object.freeze({ controlApiVersion: 2, state: "Serving", lan: false, loaded: 1 });

// @purity pure
function isCode(code) {
  return (error) => error instanceof ToolError && error.code === code;
}

// Spec: FR-540, FR-773, FR-694, FR-698
test("with no Server, only a tool that may start one does so; an omitted lan starts without LAN", async () => {
  const { server, gate } = makeGate(null);
  await assert.rejects(gate.ensure(), isCode("NoServer"));
  assert.deepEqual(server.starts, []);
  assert.equal((await gate.ensure({ mayStart: true })).lan, false);
  assert.deepEqual(server.starts, [false]);
  const lan = makeGate(null);
  assert.equal((await lan.gate.ensure({ mayStart: true, lan: true })).lan, true);
});

// Spec: FR-773
test("two tool calls side by side start one Server", async () => {
  const { server, gate } = makeGate(null);
  await Promise.all([gate.ensure({ mayStart: true }), gate.ensure({ mayStart: true })]);
  assert.deepEqual(server.starts, [false]);
});

// Spec: IMPS-343, IMPS-344
test("another Control API version gives ServerOutdated for every tool, also for a Server without the field", async () => {
  for (const version of [undefined, 1, 3]) {
    const { gate } = makeGate({ ...RUNNING, controlApiVersion: version });
    await assert.rejects(gate.ensure(), isCode("ServerOutdated"));
    await assert.rejects(gate.ensure({ mayStart: true }), isCode("ServerOutdated"));
  }
});

// Spec: FR-698, FR-699, IMPS-292, FR-701, IMPS-293, FR-703, SC-192
test("another mode: restart with no Loaded Board, RunningInOtherMode with one, and nothing for an omitted lan", async () => {
  const empty = makeGate({ ...RUNNING, loaded: 0 });
  assert.equal((await empty.gate.ensure({ mayStart: true, lan: true })).lan, true);
  assert.deepEqual([empty.server.stops, empty.server.starts], [1, [true]]);
  const busy = makeGate(RUNNING);
  await assert.rejects(busy.gate.ensure({ mayStart: true, lan: true }), isCode("RunningInOtherMode"));
  assert.deepEqual([busy.server.stops, busy.server.starts], [0, []]);
  const lan = makeGate({ ...RUNNING, lan: true });
  assert.equal((await lan.gate.ensure({ mayStart: true })).lan, true);
  assert.equal((await lan.gate.ensure({ mayStart: true, lan: true })).lan, true);
});

// Spec: FR-298, IMPS-437, IMPS-438, SC-197
test("a Server that stops: an open waits for the exit, at most 5 s, and starts a new one; other tools do not wait", async () => {
  const stopping = { ...RUNNING, state: "Stopping" };
  const ends = makeGate(stopping);
  ends.server.exitAt = 400;
  await ends.gate.ensure({ mayStart: true });
  assert.deepEqual(ends.server.starts, [false]);
  const hangs = makeGate(stopping);
  await assert.rejects(hangs.gate.ensure({ mayStart: true }), isCode("ServerStopping"));
  assert.ok(hangs.now() >= 5000 && hangs.now() < 5500, `${hangs.now()}`);
  assert.deepEqual(hangs.server.starts, []);
  await assert.rejects(makeGate(stopping).gate.ensure(), isCode("ServerStopping"));
});

// Spec: FR-773, FR-665
test("a failed start gives the code of the start, unless another session has started a Server meanwhile", async () => {
  const failed = makeGate(null, { failure: { error: "MigrationFailed", message: "m" } });
  await assert.rejects(failed.gate.ensure({ mayStart: true }), isCode("MigrationFailed"));
  const silent = makeGate(null, { failure: {} });
  await assert.rejects(silent.gate.ensure({ mayStart: true }), isCode("StartFailed"));
  let calls = 0;
  const race = createServerGate({
    control: {
      // @purity non-pure
      async call() {
        calls += 1;
        if (calls === 1) throw new ToolError("NoServer");
        return { status: 200, json: RUNNING };
      },
    },
    startServer: async () => ({ ok: false, json: { error: "PortInUse" } }),
    clock: { now: () => 0, delay: async () => undefined },
  });
  assert.equal(await race.ensure({ mayStart: true }), RUNNING);
});
