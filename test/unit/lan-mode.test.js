"use strict";

// Summary: Tests of the LanModeStateMachine (4.4.14, lan-mode.js): the table against state-machines.json, one test per cell, and the
// deferred requests of `Starting`.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { AppError } = require(path.join(LIB, "app-error"));
const { LAN_MODE_STATE_MACHINE, createLanMode, lanModeTransitionOf } = require(path.join(LIB, "lan-mode"));
const { cellKeyOf, cellTitleOf, cellsOf, machineOf, pairsWithoutCellOf } = require("./state-machine-cells");

const SPEC_MACHINE = machineOf("LanModeStateMachine");
// Why: The words of the effects of the LanModeStateMachine, as state-machines.json writes them.
const EFFECT_TEXTS = Object.freeze({
  openLanPorts: "read the certificate files of LAN mode and listen on `--lan-port` and, with a CA, on `--ca-port`",
  deferRequest: "defer the request",
  replyLanModeOn: "reply isLanMode true",
  replyServerStopping: "reply 503 ServerStopping",
  sendLanModeStarted: "send LanModeStarted",
  sendLanModeChanged: "send lanModeChanged to every Page",
  addDeprecationNotice: "add the notice of FR-1219",
  closeLanPorts: "close the ports of LAN mode",
  replyRefusal: "reply the error of the reason",
  sendLanModeFailed: "send LanModeFailed",
  startServerCertEndTimer: "start the ServerCertEndTimer",
  clearServerCertEndTimer: "clear the ServerCertEndTimer",
  sendServerCertEnded: "send ServerCertEnded",
});
const CERT_END_MS = Date.UTC(2027, 0, 1);
const LISTENED = Object.freeze({
  caPort: 47832, addresses: ["10.0.0.2"], interfaces: [], routeAddress: null, isDeprecated: true, certEndMs: CERT_END_MS,
});
const REPLY = Object.freeze({ isLanMode: true, lanPort: 47833, caPort: 47832, lanAddressCount: 1 });

// Summary: flush shall resolve after the Promise jobs that are due now, so the result of an open of the ports reaches the machine.
// Why: No timer and no real wait: the fake open settles in the same turn.
// @purity non-pure
function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

// Summary: tracked shall return the Promise of a request with `settled`, which tells "pending", "resolved", or "rejected <code>".
// @purity non-pure
function tracked(promise) {
  const record = { promise, settled: "pending", value: null };
  promise.then((value) => {
    // @purity non-pure
    record.settled = "resolved";
    record.value = value;
  }, (error) => {
    // @purity non-pure
    record.settled = `rejected ${error.code}`;
  });
  return record;
}

// Summary: lanModeWithLog shall return a LanModeStateMachine whose ports record each call, and whose open waits for `settleOpen`.
// Why: `overrides` replaces ports, so a test can give an effect that throws.
// @purity non-pure
function lanModeWithLog(overrides = {}) {
  const heard = [];
  const opens = [];
  const machine = createLanMode({
    // @purity non-pure
    openLanPorts() {
      heard.push("open");
      return new Promise((resolve, reject) => opens.push({ resolve, reject }));
    },
    closeLanPorts: () => heard.push("close"),
    replyOf: (listened) => ({ isLanMode: true, lanPort: 47833, caPort: listened.caPort, lanAddressCount: listened.addresses.length }),
    sendLanModeStarted: (listened) => heard.push(`started ${listened.addresses.length}`),
    sendLanModeChanged: () => heard.push("links"),
    addDeprecationNotice: (listened) => heard.push(`notice ${listened.isDeprecated}`),
    sendLanModeFailed: (error) => heard.push(`failed ${error.code}`),
    startServerCertEndTimer: (listened) => heard.push(`timer start ${listened.certEndMs}`),
    clearServerCertEndTimer: () => heard.push("timer clear"),
    sendServerCertEnded: () => heard.push("cert ended"),
    onStateError: (eventName, stateName) => heard.push(`error ${eventName} ${stateName}`),
    onEffectError: (effectName, error) => heard.push(`effect error ${effectName} ${error.message}`),
    ...overrides,
  });
  return { machine, heard, opens };
}

// Section: the table

// Spec: FR-1222, R-315
test("should hold in the table of lan-mode.js the rows of the LanModeStateMachine of state-machines.json, with the effects", () => {
  const specRows = SPEC_MACHINE.transitions.filter((row) => row.source !== "initial")
    .map((row) => `${row.source} ${row.trigger} ${row.target} / ${row.effect || ""}`).sort();
  const codeRows = LAN_MODE_STATE_MACHINE.transitions
    .map((row) => `${row.source} ${row.trigger} ${row.target} / ${row.effects.map((effect) => EFFECT_TEXTS[effect]).join(", ")}`).sort();
  assert.deepEqual(codeRows, specRows);
  assert.deepEqual([...LAN_MODE_STATE_MACHINE.states].sort(), [...SPEC_MACHINE.states].sort());
  assert.equal(LAN_MODE_STATE_MACHINE.initial, SPEC_MACHINE.transitions.find((row) => row.source === "initial").target);
  const codeUnhandled = LAN_MODE_STATE_MACHINE.unhandled.map((cell) => `${cell.source} ${cell.trigger} ${cell.handling}`).sort();
  assert.deepEqual(codeUnhandled, SPEC_MACHINE.unhandled.map((cell) => `${cell.source} ${cell.trigger} ${cell.handling}`).sort());
  for (const cell of SPEC_MACHINE.unhandled) assert.equal(lanModeTransitionOf(cell.source, cell.trigger), null, cellKeyOf(cell));
});

// Spec: FR-1222
test("should find a cell for every pair of a state and an event of the LanModeStateMachine", () => {
  assert.deepEqual(pairsWithoutCellOf(SPEC_MACHINE), []);
  assert.equal(cellsOf(SPEC_MACHINE).length, 20, "10 transitions, 6 error cells, and 4 ignore cells");
});

// Section: the cells

// Why: The steps that put the machine in each state; `first` is the request of the arrangement, when one runs.
const ARRANGE = Object.freeze({
  Off: () => null,
  Starting: async (fixture) => {
    const first = tracked(fixture.machine.request());
    await flush();
    return first;
  },
  On: async (fixture) => {
    const first = tracked(fixture.machine.request());
    await flush();
    fixture.opens.shift().resolve(LISTENED);
    await flush();
    return first;
  },
  Ending: (fixture) => {
    fixture.machine.dispatch({ trigger: "ServerStopStarted" });
    return null;
  },
});

// Summary: actOn shall raise the event of a cell: a result of the open from the pending open in `Starting`, else straight.
// @purity non-pure
async function actOn(fixture, trigger) {
  if (trigger === "LanModeRequested") {
    const acted = tracked(fixture.machine.request());
    await flush();
    return acted;
  }
  const pending = fixture.opens.shift();
  if (trigger === "LanListenCompleted" && pending) pending.resolve(LISTENED);
  else if (trigger === "LanModeStartFailed" && pending) pending.reject(new AppError("CertMissing", 409, "no certificate"));
  else if (trigger === "LanListenCompleted") fixture.machine.dispatch({ trigger, result: LISTENED });
  else if (trigger === "LanModeStartFailed") fixture.machine.dispatch({ trigger, error: new AppError("CertMissing", 409, "no certificate") });
  else fixture.machine.dispatch({ trigger });
  await flush();
  return null;
}

// Summary: expectedOf shall return what the effects of a cell leave: the calls of the ports, and how the requests end.
// @purity pure
function expectedOf(cell, hasFirst) {
  const heard = [];
  let first = hasFirst ? "pending" : null;
  let acted = cell.trigger === "LanModeRequested" ? "pending" : null;
  // Why: The words of the open hold a comma of their own, so they stand as one part.
  const parts = cell.effect === EFFECT_TEXTS.openLanPorts ? [cell.effect] : cell.effect.split(", ").filter((part) => part !== "");
  for (const part of parts) {
    if (part === EFFECT_TEXTS.openLanPorts) heard.push("open");
    else if (part === EFFECT_TEXTS.deferRequest) acted = "pending";
    else if (part === EFFECT_TEXTS.replyLanModeOn) {
      if (acted !== null) acted = "resolved";
      else first = "resolved";
    } else if (part === EFFECT_TEXTS.replyServerStopping) {
      if (acted !== null) acted = "rejected ServerStopping";
      else first = "rejected ServerStopping";
    } else if (part === EFFECT_TEXTS.sendLanModeStarted) heard.push("started 1");
    else if (part === EFFECT_TEXTS.sendLanModeChanged) heard.push("links");
    else if (part === EFFECT_TEXTS.addDeprecationNotice) heard.push("notice true");
    else if (part === EFFECT_TEXTS.closeLanPorts) heard.push("close");
    else if (part === EFFECT_TEXTS.replyRefusal) first = "rejected CertMissing";
    else if (part === EFFECT_TEXTS.sendLanModeFailed) heard.push("failed CertMissing");
    else if (part === EFFECT_TEXTS.startServerCertEndTimer) heard.push(`timer start ${CERT_END_MS}`);
    else if (part === EFFECT_TEXTS.clearServerCertEndTimer) heard.push("timer clear");
    else if (part === EFFECT_TEXTS.sendServerCertEnded) heard.push("cert ended");
    else assert.fail(`no check for the effect part "${part}"`);
  }
  if (cell.handling === "error") heard.push(`error ${cell.trigger} ${cell.source}`);
  return { heard, first, acted };
}

// Spec: FR-1222, FR-1224, FR-1225, FR-1226, FR-1227, FR-1228, FR-1229, FR-1219, FR-1238, FR-1239, FR-1240, IMPS-553, IMPS-732, IMPS-733
for (const cell of cellsOf(SPEC_MACHINE)) {
  test(cellTitleOf("LanModeStateMachine", cell), async () => {
    const fixture = lanModeWithLog();
    const first = await ARRANGE[cell.source](fixture);
    assert.equal(fixture.machine.state(), cell.source, "the arrangement reaches the source state");
    fixture.heard.splice(0);
    const acted = await actOn(fixture, cell.trigger);
    assert.equal(fixture.machine.state(), cell.target);
    const expected = expectedOf(cell, first !== null && first.settled === "pending");
    assert.deepEqual(fixture.heard, expected.heard);
    if (expected.first !== null) assert.equal(first.settled, expected.first, "the request of the arrangement");
    if (acted !== null) assert.equal(acted.settled, expected.acted, "the request of the cell");
    if (acted !== null && acted.settled === "resolved") assert.deepEqual(acted.value, REPLY);
  });
}

// Section: the deferred requests

// Spec: FR-1226, 4.4.14
test("LanModeStateMachine: given two requests in Starting, when the ports listen, then both get the reply of On and the ports opened once", async () => {
  const fixture = lanModeWithLog();
  const first = tracked(fixture.machine.request());
  const second = tracked(fixture.machine.request());
  await flush();
  fixture.opens.shift().resolve(LISTENED);
  await flush();
  assert.deepEqual([first.settled, second.settled, fixture.machine.state()], ["resolved", "resolved", "On"]);
  assert.deepEqual([first.value, second.value], [REPLY, REPLY]);
  assert.deepEqual(fixture.heard, ["open", "started 1", "links", "notice true", `timer start ${CERT_END_MS}`]);
  assert.deepEqual(fixture.machine.listened(), LISTENED);
});

// Spec: FR-1227, 4.4.14
test("LanModeStateMachine: given a deferred request, when the start fails, then the first request gets 409 and the deferred one starts a new try", async () => {
  const fixture = lanModeWithLog();
  const first = tracked(fixture.machine.request());
  const second = tracked(fixture.machine.request());
  await flush();
  fixture.opens.shift().reject(new AppError("PortInUse", 409, "in use"));
  await flush();
  assert.deepEqual([first.settled, second.settled, fixture.machine.state()], ["rejected PortInUse", "pending", "Starting"]);
  assert.deepEqual(fixture.heard, ["open", "close", "failed PortInUse", "open"]);
  assert.equal(fixture.machine.listened(), null, "LAN mode stays off after a failure");
});

// Spec: FR-1229, IMPS-435, 4.4.14
test("LanModeStateMachine: given a deferred request, when the Board Server stops in Starting, then both requests get 503 and a later bind is ignored", async () => {
  const fixture = lanModeWithLog();
  const first = tracked(fixture.machine.request());
  const second = tracked(fixture.machine.request());
  await flush();
  fixture.machine.dispatch({ trigger: "ServerStopStarted" });
  await flush();
  assert.deepEqual([first.settled, second.settled, fixture.machine.state()], ["rejected ServerStopping", "rejected ServerStopping", "Ending"]);
  fixture.opens.shift().resolve(LISTENED);
  await flush();
  assert.deepEqual([fixture.machine.state(), fixture.machine.listened()], ["Ending", null]);
  assert.deepEqual(fixture.heard, ["open"]);
});

// Section: the end of the server certificate

// Spec: FR-1238, FR-1239, 4.4.14
test("LanModeStateMachine: given LAN mode on, when the ServerCertEndTimer expires, then the listen result is gone before the Pages hear of it, and a new request opens again", async () => {
  const seen = [];
  const fixture = lanModeWithLog({
    // @purity non-pure
    sendLanModeChanged: () => seen.push(fixture.machine.listened()),
  });
  tracked(fixture.machine.request());
  await flush();
  fixture.opens.shift().resolve(LISTENED);
  await flush();
  fixture.machine.dispatch({ trigger: "ServerCertEndTimerExpired" });
  assert.deepEqual([fixture.machine.state(), fixture.machine.listened(), seen], ["Off", null, [LISTENED, null]]);
  const again = tracked(fixture.machine.request());
  await flush();
  assert.deepEqual([fixture.machine.state(), again.settled, fixture.heard.filter((word) => word === "open").length], ["Starting", "pending", 2]);
});

// Section: an effect that throws

// Spec: FR-1226, 4.4.14
test("LanModeStateMachine: given an effect of the start that throws, when the ports listen, then both requests get the reply of On and the error goes to the log", async () => {
  const fixture = lanModeWithLog({
    // @purity non-pure
    sendLanModeStarted() {
      throw new Error("broken sink");
    },
  });
  const first = tracked(fixture.machine.request());
  await flush();
  const second = tracked(fixture.machine.request());
  fixture.opens.shift().resolve(LISTENED);
  await flush();
  assert.deepEqual([first.settled, second.settled, fixture.machine.state()], ["resolved", "resolved", "On"]);
  assert.deepEqual(fixture.heard, ["open", "effect error sendLanModeStarted broken sink", "links", "notice true", `timer start ${CERT_END_MS}`]);
});
