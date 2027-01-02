"use strict";

// Summary: Tests of the idle stop (BoardIdleStateMachine and TimerStateMachine, cell by cell from state-machines.json), the
// Excalidraw file of an unload, and the CA of LAN mode (the pure parts), with a fake clock.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { BOARD_IDLE_STATE_MACHINE, createIdleTimer, warnTimeOf } = require(path.join(LIB, "idle-timer"));
const { MAX_CLOCK_PART_MS, TIMER_STATE_MACHINE, createTimer } = require(path.join(LIB, "timer-state-machine"));
const { createEventDispatcher } = require(path.join(LIB, "event-dispatcher"));
const { toExcalidrawFile, exportFileName } = require(path.join(LIB, "excalidraw-file-codec"));
const { createBoardCa, createServerCert, isCaValidAt, isCertUsable, serverCertNotAfter } = require(path.join(LIB, "cert"));
const { CA_NOT_AFTER_MS, CERT_DEPRECATED_FROM_MS, isCertDeprecatedAt, isLanModeEndedAt } = require(path.join(LIB, "cert-lifetime"));
const { isPermittedAddress } = require(path.join(LIB, "lan"));
const { assertMachineCells, cellKeyOf, cellTitleOf, cellsOf, machineOf, pairsWithoutCellOf } = require("./state-machine-cells");

// Why: `scheduled` keeps every callback that the clock got, so a test can fire a cleared timer once more.
// @purity non-pure
function fakeClock() {
  let nowMs = 1000;
  let nextId = 1;
  const timers = new Map();
  const scheduled = [];
  return {
    timers,
    scheduled,
    now: () => nowMs,
    monoNowMs: () => nowMs,
    // @purity non-pure
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { callback, atMs: nowMs + ms });
      scheduled.push(callback);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    // @purity non-pure
    advance(ms) {
      const untilMs = nowMs + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.atMs <= untilMs).sort((a, b) => a[1].atMs - b[1].atMs)[0];
        if (!due) break;
        timers.delete(due[0]);
        nowMs = due[1].atMs;
        due[1].callback();
      }
      nowMs = untilMs;
    },
  };
}

// Section: BoardIdleStateMachine (4.4.7), cell by cell

const IDLE_MACHINE = machineOf("BoardIdleStateMachine");
const CELL_IDLE_MS = 1000;
const CELL_WARN_MS = 400;

// Summary: idleSetup makes a BoardIdleStateMachine of 1000 ms with the warning 400 ms before, and records its calls in `seen`.
// @purity non-pure
function idleSetup() {
  const clock = fakeClock();
  const seen = [];
  const idle = createIdleTimer({
    clock, idleMs: CELL_IDLE_MS, warnMs: CELL_WARN_MS, onWarn: (unloadAtMs) => seen.push(`warn ${unloadAtMs}`), onClear: () => seen.push("clear"),
    onIdle: () => seen.push("idle"), onStateError: (eventName, stateName) => seen.push(`error ${eventName} ${stateName}`),
  });
  return { clock, seen, idle };
}

// Summary: IDLE_ARRANGEMENTS puts the machine in each source state; IDLE_FIRES raises each event.
// Why: The timers raise WarnTimerExpired and IdleTimerExpired through the clock; where a timer cannot fire in the state (the
// WarnTimer fired already, or the IdleTimer comes after the warning), the test raises the event through the same dispatch.
const IDLE_ARRANGEMENTS = Object.freeze({
  Counting: () => {},
  Warned: (context) => context.clock.advance(CELL_IDLE_MS - CELL_WARN_MS),
});
const IDLE_FIRES = Object.freeze({
  Touched: (context) => context.idle.touch(),
  // @purity non-pure
  WarnTimerExpired(context, source) {
    if (source === "Counting") context.clock.advance(CELL_IDLE_MS - CELL_WARN_MS);
    else context.idle.expireWarn();
  },
  // @purity non-pure
  IdleTimerExpired(context, source) {
    if (source === "Warned") context.clock.advance(CELL_WARN_MS);
    else context.idle.expireIdle();
  },
  BoardUnloadStarted: (context) => context.idle.stop(),
});

// Summary: IDLE_EFFECT_CHECKS checks each effect of the JSON on the calls and on the timers after the event.
// @purity non-pure
function checkIdleEffect(context, cell, seen) {
  const startMs = context.clock.now();
  if (/clear the warning/.test(cell.effect)) assert.deepEqual(seen, ["clear"]);
  if (/send BoardUnloadScheduled/.test(cell.effect)) assert.deepEqual(seen, [`warn ${1000 + CELL_IDLE_MS}`]);
  if (/raise UnloadRequested/.test(cell.effect)) assert.deepEqual(seen, ["idle"]);
  if (/start the WarnTimer and the IdleTimer/.test(cell.effect)) {
    context.clock.advance(CELL_IDLE_MS - CELL_WARN_MS - 1);
    assert.equal(context.idle.state(), cell.target, "the WarnTimer started again from the event");
    context.clock.advance(1);
    assert.equal(context.idle.state(), "Warned");
    assert.equal(context.clock.now() - startMs, CELL_IDLE_MS - CELL_WARN_MS);
  }
  if (/clear the WarnTimer and the IdleTimer/.test(cell.effect)) {
    const count = context.seen.length;
    context.clock.advance(5 * CELL_IDLE_MS);
    assert.deepEqual(context.seen.slice(count), [], "no timer runs after the end");
  }
}

for (const cell of cellsOf(IDLE_MACHINE)) {
  // Spec: IMPS-200, IMPS-202, IMPS-204, FR-159, FR-160, FR-1054
  test(cellTitleOf("BoardIdleStateMachine", cell), () => {
    const context = idleSetup();
    IDLE_ARRANGEMENTS[cell.source](context);
    assert.equal(context.idle.state(), cell.source, "the arrangement reaches the source state");
    const count = context.seen.length;
    IDLE_FIRES[cell.trigger](context, cell.source);
    const seen = context.seen.slice(count);
    assert.equal(context.idle.state(), cell.target);
    if (cell.handling === "error") {
      assert.deepEqual(seen, [`error ${cell.trigger} ${cell.source}`]);
      return;
    }
    if (cell.handling === "ignore") {
      assert.deepEqual(seen, []);
      return;
    }
    checkIdleEffect(context, cell, seen);
  });
}

// Spec: IMPS-200
test("given the BoardIdleStateMachine of state-machines.json, when its states and events are paired, then every pair has a cell and a driver", () => {
  assert.deepEqual(pairsWithoutCellOf(IDLE_MACHINE), []);
  for (const cell of cellsOf(IDLE_MACHINE)) assert.ok(IDLE_ARRANGEMENTS[cell.source] && IDLE_FIRES[cell.trigger], cellKeyOf(cell));
});

for (const trigger of ["Touched", "WarnTimerExpired", "IdleTimerExpired", "BoardUnloadStarted"]) {
  // Spec: IMPS-200
  test(`given a BoardIdleStateMachine in its final state Stopped, when ${trigger} comes, then nothing happens`, () => {
    const context = idleSetup();
    context.idle.stop();
    IDLE_FIRES[trigger](context, "Stopped");
    assert.deepEqual([context.idle.state(), context.seen], ["Stopped", []]);
  });
}

// Spec: IMPS-200, IMPS-202
test("given the BoardIdleStateMachine at its start, when the idle time passes untouched, then the initial transition started both timers", () => {
  const { clock, seen } = idleSetup();
  clock.advance(CELL_IDLE_MS);
  assert.deepEqual(seen, [`warn ${1000 + CELL_IDLE_MS}`, "idle"]);
});

// Summary: hourSetup makes a BoardIdleStateMachine of 60 minutes with the warning 5 minutes before.
// @purity non-pure
function hourSetup() {
  const clock = fakeClock();
  const seen = [];
  const idleMs = 60 * 60000;
  const idle = createIdleTimer({
    clock, idleMs, warnMs: warnTimeOf(idleMs, 5 * 60000),
    onWarn: (unloadAtMs) => seen.push(["warn", unloadAtMs]), onClear: () => seen.push(["clear"]), onIdle: () => seen.push(["idle", clock.now()]),
  });
  idle.touch();
  return { clock, seen, idle, idleMs };
}

// Spec: FR-160, IMPS-202
test("given an idle time of 60 minutes, when 55 minutes pass untouched, then the warning names the time of the unload, and not 1 minute before", () => {
  const { clock, seen, idle, idleMs } = hourSetup();
  clock.advance(54 * 60000);
  assert.deepEqual(seen, []);
  clock.advance(60000);
  assert.deepEqual(seen, [["warn", 1000 + idleMs]]);
  assert.equal(idle.warnedUnloadAtMs(), 1000 + idleMs);
});

// Spec: FR-160, IMPS-204
test("given a warned Board, when it is touched, then the warning is cleared and no unload time stays", () => {
  const { clock, seen, idle } = hourSetup();
  clock.advance(55 * 60000);
  idle.touch();
  assert.deepEqual(seen.at(-1), ["clear"]);
  assert.equal(idle.warnedUnloadAtMs(), null);
});

// Spec: FR-159, IMPS-200
test("given a Board touched again and again, when the idle time passes after the last touch, then it unloads then and not before", () => {
  const { clock, seen, idle } = hourSetup();
  clock.advance(55 * 60000);
  idle.touch();
  clock.advance(59 * 60000);
  idle.touch();
  clock.advance(59 * 60000);
  assert.equal(seen.filter(([kind]) => kind === "idle").length, 0, "every touch starts the time again");
  clock.advance(60000);
  assert.deepEqual(seen.at(-1), ["idle", 1000 + 55 * 60000 + 59 * 60000 + 60 * 60000]);
});

// Spec: FR-160
test("given a short idle time, when the warning time is chosen, then it is half of the idle time", () => {
  assert.equal(warnTimeOf(4000, 300000), 2000);
});

// Section: TimerStateMachine (4.4.12), cell by cell

const TIMER_MACHINE = machineOf("TimerStateMachine");
const TIMER_MS = 100;

// Summary: timerSetup makes a TimerStateMachine of 100 ms whose expiry counts in `expiredCount`.
// @purity non-pure
function timerSetup() {
  const clock = fakeClock();
  const context = { clock, expiredCount: 0 };
  context.timer = createTimer({ clock, durationMs: TIMER_MS, onExpired: () => { context.expiredCount += 1; } });
  return context;
}

// Summary: TIMER_FIRES raises each event of the TimerStateMachine.
// Why: DurationElapsed in Idle comes from a clock callback of a cleared timer that fires late; the test calls that callback.
const TIMER_FIRES = Object.freeze({
  TimerStarted: (context) => context.timer.start(),
  TimerCleared: (context) => context.timer.clear(),
  // @purity non-pure
  DurationElapsed(context, cell) {
    if (cell.source === "Idle") context.clock.scheduled.at(-1)();
    else if (cell.guard === "superseded start") context.clock.scheduled[0]();
    else context.clock.advance(TIMER_MS);
  },
});

for (const cell of cellsOf(TIMER_MACHINE)) {
  // Spec: IMPS-200, FR-237, FR-1027
  test(cellTitleOf("TimerStateMachine", cell), () => {
    const context = timerSetup();
    // Why: Idle is reached after a start and a clear, so the clock holds a callback for a late DurationElapsed.
    context.timer.start();
    if (cell.source === "Idle") context.timer.clear();
    else context.clock.advance(TIMER_MS / 2);
    if (cell.guard === "superseded start") context.timer.start();
    assert.equal(context.timer.state(), cell.source, "the arrangement reaches the source state");
    TIMER_FIRES[cell.trigger](context, cell);
    assert.equal(context.timer.state(), cell.target);
    const isRaising = /raise the event of the timer/.test(cell.effect);
    assert.equal(context.expiredCount, isRaising ? 1 : 0);
    if (/set the clock/.test(cell.effect)) {
      context.clock.advance(TIMER_MS - 1);
      assert.equal(context.expiredCount, 0, "the clock runs the whole duration from the event");
      context.clock.advance(1);
      assert.equal(context.expiredCount, 1);
    }
    if (cell.guard === "superseded start") {
      context.clock.advance(TIMER_MS - 1);
      assert.equal(context.expiredCount, 0);
      context.clock.advance(1);
      assert.equal(context.expiredCount, 1, "the replacement expires at its own deadline");
    } else if (/clear the clock/.test(cell.effect) || cell.handling !== null) {
      context.clock.advance(5 * TIMER_MS);
      assert.equal(context.expiredCount, 0, "no clock runs");
    }
  });
}

// Spec: IMPS-200
test("given a 3000 ms timer, when the callback runs at 2999 ms, then the timer reserves the last millisecond", () => {
  const clock = fakeClock();
  let expiredCount = 0;
  const timer = createTimer({ clock, durationMs: 3000, onExpired: () => { expiredCount += 1; } });
  timer.start();
  const [clockHandle] = clock.timers.keys();
  clock.advance(2999);
  clock.clearTimeout(clockHandle);
  clock.scheduled[0]();

  assert.deepEqual([timer.state(), expiredCount], ["Running", 0]);
  assert.deepEqual([...clock.timers.values()].map(({ atMs }) => atMs - clock.now()), [1]);
  clock.advance(1);
  assert.deepEqual([timer.state(), expiredCount, clock.timers.size], ["Idle", 1, 0]);
});

// Spec: IMPS-742, FR-1238
test("given a start with a time above 2^31-1 ms, when the time passes, then the clock of the runtime runs in parts that fit setTimeout and the timer ends once at the end", () => {
  const clock = fakeClock();
  let expiredCount = 0;
  const timer = createTimer({ clock, durationMs: TIMER_MS, onExpired: () => { expiredCount += 1; } });
  const longMs = 300 * 86400000;
  timer.start(longMs);
  assert.ok([...clock.timers.values()].every((each) => each.atMs - clock.now() <= MAX_CLOCK_PART_MS), "no part ends at once in setTimeout");
  clock.advance(longMs - 1);
  assert.deepEqual([expiredCount, timer.state()], [0, "Running"]);
  clock.advance(1);
  assert.deepEqual([expiredCount, timer.state()], [1, "Idle"]);
  timer.start();
  clock.advance(TIMER_MS);
  assert.equal(expiredCount, 2, "a start without a time takes durationMs again");
});

// Spec: IMPS-200, IMPS-742
test("given a replaced split timer, when its old callback runs before and after clear, then it reserves no part", () => {
  const { clock, timer, expiredCount } = timerSetup();
  timer.start(MAX_CLOCK_PART_MS + 100);
  const supersededPart = clock.scheduled[0];
  timer.start();
  supersededPart();
  assert.equal(clock.scheduled.length, 2);
  assert.equal(clock.timers.size, 1);
  timer.clear();
  supersededPart();
  clock.scheduled[1]();
  assert.deepEqual([timer.state(), clock.timers.size, expiredCount], ["Idle", 0, 0]);
});

// Spec: IMPS-200, IMPS-770
test("a failed clock reservation reports the error and preserves Idle or the original Running timer", () => {
  const clock = fakeClock();
  const reserveClock = clock.setTimeout;
  const errors = [];
  const failure = new Error("clock reservation failed");
  let canReserveClock = false;
  clock.setTimeout = (callback, durationMs) => {
    if (!canReserveClock) throw failure;
    return reserveClock(callback, durationMs);
  };
  const dispatcher = createEventDispatcher({ reportError: (error) => errors.push(error) });
  let expiredCount = 0;
  const timer = createTimer({ clock, dispatcher, durationMs: TIMER_MS, onExpired: () => { expiredCount += 1; } });

  timer.start();
  assert.deepEqual([timer.state(), clock.timers.size, errors], ["Idle", 0, [failure]]);
  canReserveClock = true;
  timer.start();
  clock.advance(TIMER_MS - 1);

  canReserveClock = false;
  timer.start(2 * TIMER_MS);
  assert.deepEqual([timer.state(), clock.timers.size, errors], ["Running", 1, [failure, failure]]);
  clock.advance(1);
  assert.deepEqual([timer.state(), expiredCount], ["Idle", 1]);
});

// Spec: IMPS-742
test("a failed reservation for a later clock part clears the timer and reports the fault without expiring", () => {
  const clock = fakeClock();
  const errors = [];
  const failure = new Error("clock reservation failed");
  const dispatcher = createEventDispatcher({ reportError: (error) => errors.push(error) });
  let expiredCount = 0;
  const timer = createTimer({ clock, dispatcher, durationMs: MAX_CLOCK_PART_MS + TIMER_MS, onExpired: () => { expiredCount += 1; } });

  timer.start();
  clock.setTimeout = () => { throw failure; };
  clock.advance(MAX_CLOCK_PART_MS);
  assert.deepEqual([timer.state(), clock.timers.size, expiredCount, errors], ["Idle", 0, 0, [failure]]);
});

// Summary: codeTableOf shall return the transitions and the ignore and error pairs of a table of the code as sorted texts.
// @purity pure
function codeTableOf(machine) {
  const rows = machine.transitions.map((each) => `${each.source} ${each.trigger} ${each.target}`).sort();
  const unhandled = [...(machine.ignored || []).map((each) => `${each.source} ${each.trigger} ignore`), ...(machine.errors || []).map((each) => `${each.source} ${each.trigger} error`)].sort();
  return [rows, unhandled];
}

// Summary: specTableOf shall return the same texts for a machine of state-machines.json.
// @purity pure
function specTableOf(machine) {
  const cells = cellsOf(machine);
  return [
    cells.filter((cell) => cell.handling === null).map((cell) => `${cell.source} ${cell.trigger} ${cell.target}`).sort(),
    cells.filter((cell) => cell.handling !== null).map((cell) => `${cell.source} ${cell.trigger} ${cell.handling}`).sort(),
  ];
}

// Spec: IMPS-200, IMPS-202
test("given the tables of the BoardIdleStateMachine and the TimerStateMachine in the code, when they are compared with state-machines.json, then they are the same", () => {
  assert.deepEqual(codeTableOf(BOARD_IDLE_STATE_MACHINE), specTableOf(IDLE_MACHINE));
  assertMachineCells(assert, TIMER_STATE_MACHINE);
});

// Section: the Excalidraw file and the CA

// Summary: excalidrawFileOf makes the Excalidraw file of one shape, one deleted text, and one image whose file has an extra key.
// @purity pure
function excalidrawFileOf() {
  const elements = new Map([
    ["a", { id: "a", type: "rectangle" }],
    ["gone", { id: "gone", type: "text", isDeleted: true }],
    ["img", { id: "img", type: "image", fileId: "f1" }],
  ]);
  const files = new Map([["f1", { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AA", created: 5, extra: 1 }], ["f2", { id: "f2" }]]);
  return toExcalidrawFile(elements, files);
}

// Spec: FR-161, IMPS-380
test("given a Board with a deleted Element and an unused file, when its Excalidraw file is made, then it holds only the live Elements and their files", () => {
  const file = excalidrawFileOf();
  assert.deepEqual([file.type, file.version, file.elements.map((each) => each.id), Object.keys(file.files)], ["excalidraw", 2, ["a", "img"], ["f1"]]);
});

// Spec: FR-161, IMPS-380
test("given a file with a key outside the Excalidraw form, when the Excalidraw file is made, then the file keeps only the keys of the form", () => {
  assert.deepEqual(excalidrawFileOf().files.f1, { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AA", created: 5 });
});

// Spec: FR-273
test("given a local time, when the export file is named, then the name is whiteboard-YYYYMMDD-HHMMSS.excalidraw", () => {
  assert.equal(exportFileName(new Date(2026, 10, 1, 9, 5, 7)), "whiteboard-20261101-090507.excalidraw");
});

// Spec: FR-155, FR-860
test("given addresses, when the CA checks whether it may sign for them, then only localhost and private addresses pass", () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.254", "192.168.10.3"]) assert.equal(isPermittedAddress(address), true, address);
  for (const address of ["172.15.0.1", "172.32.0.1", "100.64.1.2", "8.8.8.8", "192.169.0.1", "fe80::1"]) assert.equal(isPermittedAddress(address), false, address);
});

// Spec: FR-1214, FR-1216, FR-1218, FR-1219, ADR-55, R-314
test("given the times of 5.1, when the end of LAN mode and the deprecated years are checked, then LAN mode ends after 2035-12-31T23:59:59Z and the deprecated years start at 2031-01-01", () => {
  assert.deepEqual([CA_NOT_AFTER_MS, CERT_DEPRECATED_FROM_MS], [Date.parse("2035-12-31T23:59:59Z"), Date.parse("2031-01-01T00:00:00Z")]);
  assert.deepEqual([isLanModeEndedAt(CA_NOT_AFTER_MS), isLanModeEndedAt(CA_NOT_AFTER_MS + 1)], [false, true]);
  assert.deepEqual([CERT_DEPRECATED_FROM_MS - 1, CERT_DEPRECATED_FROM_MS, CA_NOT_AFTER_MS, CA_NOT_AFTER_MS + 1].map(isCertDeprecatedAt), [false, true, true, false]);
});

const CERT_NOW_MS = Date.UTC(2026, 10, 1);
let madeCa = null;

// Summary: caOf shall return a CA and a server certificate for 192.168.10.3 and 100.64.1.2 made with node-forge, or null when
// node-forge is not installed (it comes with setup.js --prepares-lan-mode).
// Why: An RSA 3072 key takes seconds to make, so the tests share one CA; no test changes it.
// @purity non-pure
function caOf() {
  if (madeCa !== null) return madeCa;
  let forge;
  try {
    forge = require(require.resolve("node-forge", { paths: [path.join(__dirname, "..", "..", "skills", "debug-board-server")] }));
  } catch (error) {
    return null;
  }
  const ca = createBoardCa(forge, { nowMs: CERT_NOW_MS });
  const made = createServerCert(forge, { caCertPem: ca.caCertPem, caKeyPem: ca.caKeyPem, lanAddresses: ["192.168.10.3", "100.64.1.2"], nowMs: CERT_NOW_MS });
  const [leafPem] = made.certPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
  madeCa = { forge, ca, made, leaf: new crypto.X509Certificate(leafPem), caCert: new crypto.X509Certificate(ca.caCertPem) };
  return madeCa;
}

// Summary: withCa shall run `check` with the shared CA, or skip the test without node-forge.
// @purity non-pure
function withCa(t, check) {
  const fixture = caOf();
  if (fixture === null) {
    t.skip("node-forge is not installed (it comes with setup.js --prepares-lan-mode)");
    return;
  }
  check(fixture);
}

// Spec: FR-155, FR-156
test("given a new CA, when it signs a server certificate, then the certificate is issued by the CA and its chain ends with the CA", (t) => {
  withCa(t, ({ made, leaf, caCert, ca }) => {
    assert.equal(caCert.ca, true);
    assert.equal(leaf.checkIssued(caCert), true);
    assert.equal(leaf.verify(caCert.publicKey), true);
    assert.equal(made.certPem.endsWith(ca.caCertPem), true);
  });
});

// Spec: FR-155
test("given a private and a public LAN address, when the server certificate is made, then it names localhost and the private address only", (t) => {
  withCa(t, ({ leaf }) => {
    assert.equal(leaf.subjectAltName, "DNS:localhost, IP Address:127.0.0.1, IP Address:192.168.10.3");
  });
});

// Spec: FR-155, FR-860
test("given a new CA, when its name constraints are read, then they are critical and permit only localhost and the private ranges", (t) => {
  withCa(t, ({ forge, ca }) => {
    const constraints = forge.pki.certificateFromPem(ca.caCertPem).extensions.find((each) => each.id === "2.5.29.30");
    assert.equal(constraints.critical, true);
    const der = Buffer.from(constraints.value, "binary").toString("hex");
    for (const hex of ["82096c6f63616c686f7374", "8708c0a80000ffff0000", "ac100000fff00000", "0a000000ff000000", "7f000000ff000000"]) assert.ok(der.includes(hex), hex);
  });
});

// Spec: FR-156
test("given a server certificate, when the Board Server checks whether it can use it, then only a certificate of the same CA, the same addresses, and enough time passes", (t) => {
  withCa(t, ({ made, ca }) => {
    assert.equal(isCertUsable(made.certRecord, ["192.168.10.3"], CERT_NOW_MS, ca.serial), true);
    assert.equal(isCertUsable(made.certRecord, ["192.168.10.3"], CERT_NOW_MS, "other"), false, "a certificate of another CA (or self-signed, 0.6.0)");
    assert.equal(isCertUsable({ formatVersion: 2, lanAddresses: ["192.168.10.3"], notAfterMs: CERT_NOW_MS + 30 * 86400000 }, ["192.168.10.3"], CERT_NOW_MS, ca.serial), false);
  });
});

// Spec: FR-558, ADR-55
test("given a new CA in 2026, when it signs a server certificate, then the certificate lasts 397 days", (t) => {
  withCa(t, ({ leaf }) => {
    assert.equal(Math.round((leaf.validToDate - CERT_NOW_MS) / 86400000), 397);
  });
});

// Spec: FR-155, ADR-55
test("given a new CA, when its key and end are read, then the key has caKeyBits 3072 and the end is caNotAfter", (t) => {
  withCa(t, ({ caCert }) => {
    assert.equal(caCert.publicKey.asymmetricKeyDetails.modulusLength, 3072);
    assert.equal(caCert.validToDate.getTime(), Date.parse("2035-12-31T23:59:59Z"));
  });
});

// Spec: FR-558, ADR-55
test("given a CA that ends in less than 397 days, when it signs a server certificate, then the certificate ends with the CA", (t) => {
  withCa(t, ({ forge, ca }) => {
    const late = createServerCert(forge, { caCertPem: ca.caCertPem, caKeyPem: ca.caKeyPem, lanAddresses: ["192.168.10.3"], nowMs: Date.UTC(2035, 5, 1) });
    assert.equal(late.certRecord.notAfterMs, CA_NOT_AFTER_MS);
  });
});

// Spec: FR-155, FR-1202, ADR-55
test("given the end of a CA, when its validity is checked, then it is valid until 1 ms before the end, also a CA of an earlier version", () => {
  assert.equal(CA_NOT_AFTER_MS, Date.parse("2035-12-31T23:59:59Z"));
  assert.equal(isCaValidAt(CA_NOT_AFTER_MS, CA_NOT_AFTER_MS - 1), true);
  assert.equal(isCaValidAt(CA_NOT_AFTER_MS, CA_NOT_AFTER_MS), false);
  assert.equal(isCaValidAt(Date.UTC(2036, 9, 30), Date.UTC(2026, 11, 24)), true, "a CA of an earlier version (3650 days) stays valid");
});

// Spec: FR-558, ADR-55
test("given the time of a signing, when the end of a server certificate is chosen, then it is 397 days later or the end of the CA, whichever comes first", () => {
  assert.equal(serverCertNotAfter(Date.UTC(2026, 11, 24), CA_NOT_AFTER_MS).getTime(), Date.UTC(2028, 0, 25));
  assert.equal(serverCertNotAfter(Date.UTC(2035, 5, 1), CA_NOT_AFTER_MS).getTime(), CA_NOT_AFTER_MS);
});

// Spec: FR-558, SCN-639, ADR-55, R-314
test("SCN-639: given a CA of an earlier version which ends in 2036 and the clock at 2035-06-01, when the end of a new server certificate is chosen, then it is caNotAfter", () => {
  const formerCaEndMs = Date.UTC(2036, 9, 30);
  assert.equal(serverCertNotAfter(Date.UTC(2035, 5, 1), formerCaEndMs).getTime(), Date.parse("2035-12-31T23:59:59Z"));
  assert.equal(serverCertNotAfter(Date.UTC(2026, 11, 24), formerCaEndMs).getTime(), Date.UTC(2028, 0, 25), "397 days come first before 2035");
});
