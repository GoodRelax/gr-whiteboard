"use strict";

// Summary: Unit tests of ServerLock: one Board Server for one Data Root, in every race, and a way out of every fault.
// Why: The questions about other processes and the clock come through the ports, so no test starts a process or waits.
// Why: The test with a real other process and the stress test with racing processes are in test/integration/server-lock-process.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LOCK_FILE = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib", "server-lock.js");
const { LOCK_NAME, readServerLockHolder, takeServerLock } = require(LOCK_FILE);

const DEAD_PID = 99;

// @purity non-pure
function lockFolderWith(t, alivePids) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "grwb-lock-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  let now = 100000;
  const portsOf = (pid, extra = {}) => ({
    pid, isProcessAlive: (asked) => alivePids.includes(asked), processStartMs: () => null, processMarkOf: () => null, nowMs: () => now, bootMs: 0, waitMs: 300,
    pauseMs: (ms) => { now += ms; }, ...extra,
  });
  return { folder, portsOf, lockPath: path.join(folder, LOCK_NAME) };
}

// @purity pure
function lockText(pid, startedMs = 50000, extra = {}) {
  return JSON.stringify({ pid, startedMs, ...extra });
}

// Spec: FR-040, FR-1020, FR-1021, IMPS-569
test("given a running first Server, when a second Server takes the lock of the same Data Root, then it is refused with DataRootInUse", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11, 22]);
  takeServerLock(folder, portsOf(11));
  assert.deepEqual(JSON.parse(fs.readFileSync(lockPath, "utf8")), { pid: 11, startedMs: 100000 });
  assert.equal(readServerLockHolder(folder, portsOf(22)), 11);
  assert.throws(() => takeServerLock(folder, portsOf(22)), { code: "DataRootInUse" });
});

// Spec: FR-1020, IMPS-569, IMPS-574
test("given a first Server that released the lock, when a second Server takes it, then the second gets the Data Root", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11, 22]);
  takeServerLock(folder, portsOf(11)).release();
  assert.equal(fs.existsSync(lockPath), false);
  takeServerLock(folder, portsOf(22));
  assert.equal(readServerLockHolder(folder, portsOf(11)), 22);
});

// Spec: FR-1020, IMPS-574
test("given a newer Server that holds the lock, when an older Server releases its lock late, then the lock of the newer Server stays", (t) => {
  const { folder, portsOf } = lockFolderWith(t, [11, 22]);
  const first = takeServerLock(folder, portsOf(11));
  first.release();
  const second = takeServerLock(folder, portsOf(22));
  first.release();
  assert.equal(readServerLockHolder(folder, portsOf(11)), 22, "a late release keeps the lock of the newer Server");
  second.release();
  assert.deepEqual(fs.readdirSync(folder), [], "no file of a lock is left");
});

// Spec: FR-040, IMPS-575
test("given a lock of a process that ended, when a Server takes the lock, then it takes the lock over", (t) => {
  const { folder, portsOf } = lockFolderWith(t, [11]);
  takeServerLock(folder, portsOf(DEAD_PID));
  assert.equal(readServerLockHolder(folder, portsOf(22)), null);
  takeServerLock(folder, portsOf(11));
  assert.equal(readServerLockHolder(folder, portsOf(22)), 11);
});

// Spec: FR-040, IMPS-575
test("given a lock from before the start of the computer, when a Server takes the lock, then it takes the lock over", (t) => {
  const { folder, portsOf } = lockFolderWith(t, [11]);
  takeServerLock(folder, portsOf(11));
  takeServerLock(folder, portsOf(22, { bootMs: 200000 }));
  assert.deepEqual(fs.readdirSync(folder), [LOCK_NAME]);
});

// Spec: IMPS-264, IMPS-575
test("given a running holder that started before its lock, when the clock was wrong at its start, then the holder still holds the lock", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11]);
  fs.writeFileSync(lockPath, lockText(11));
  assert.equal(readServerLockHolder(folder, portsOf(22, { processStartMs: () => 49000, bootMs: 90000 })), 11);
  assert.throws(() => takeServerLock(folder, portsOf(22, { processStartMs: () => 49000, bootMs: 90000 })), { code: "DataRootInUse" });
});

// Spec: IMPS-264, IMPS-575
test("given a lock whose pid now belongs to a program that started after the lock, when a Server takes the lock, then it takes the lock over", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11]);
  fs.writeFileSync(lockPath, lockText(11));
  assert.equal(readServerLockHolder(folder, portsOf(22, { processStartMs: () => 60000 })), null);
  takeServerLock(folder, portsOf(22, { processStartMs: () => 60000 }));
  assert.equal(JSON.parse(fs.readFileSync(lockPath, "utf8")).pid, 22);
});

// Spec: IMPS-264
test("given a lock with the process mark of Linux, when the mark of the pid is the same or another, then the lock is held or stale with no clock", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11]);
  fs.writeFileSync(lockPath, lockText(11, 50000, { processMark: "7@boot" }));
  assert.equal(readServerLockHolder(folder, portsOf(22, { processMarkOf: () => "7@boot", processStartMs: () => 60000 })), 11, "the mark of Linux needs no clock");
  assert.equal(readServerLockHolder(folder, portsOf(22, { processMarkOf: () => "8@boot" })), null);
});

// Spec: IMPS-264
test("given a lock of a running program, when the program started after the lock was written, then the lock is stale", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11]);
  const programStartMs = 200000;
  fs.writeFileSync(lockPath, lockText(11, programStartMs - 60000));
  assert.equal(readServerLockHolder(folder, portsOf(22, { nowMs: () => programStartMs + 5000, processStartMs: () => programStartMs })), null);
});

// Spec: IMPS-264
test("given a lock of a running program, when the lock was written after the program started, then the program holds the lock", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11]);
  const programStartMs = 200000;
  fs.writeFileSync(lockPath, lockText(11, programStartMs + 1000));
  assert.equal(readServerLockHolder(folder, portsOf(22, { nowMs: () => programStartMs + 5000, processStartMs: () => programStartMs })), 11);
});

// Spec: SCN-568, FR-1021, IMPS-264, IMPS-570, IMPS-676
test("SCN-568: A young lock of a running process", (t) => {
  const { folder, portsOf } = lockFolderWith(t, [11]);
  const first = takeServerLock(folder, portsOf(11));
  let questionCount = 0;
  const waiter = portsOf(22, { processStartMs: () => { questionCount += 1; return null; } });
  const pauseOfWaiter = waiter.pauseMs;
  waiter.pauseMs = (ms) => { pauseOfWaiter(ms); first.release(); };
  takeServerLock(folder, waiter).release();
  assert.equal(questionCount, 0);
  assert.deepEqual(fs.readdirSync(folder), []);
});

// Spec: SCN-569, FR-1021, IMPS-264, IMPS-570, IMPS-677
test("SCN-569: A slow question at the end of the wait (the holder ends during the question)", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11]);
  fs.writeFileSync(lockPath, lockText(11));
  const waiter = portsOf(22);
  waiter.processStartMs = () => {
    // Why: On a busy computer the question takes longer than the wait of 300 ms, and the holder ends meanwhile.
    waiter.pauseMs(5000);
    fs.unlinkSync(lockPath);
    return null;
  };
  takeServerLock(folder, waiter);
  assert.equal(JSON.parse(fs.readFileSync(lockPath, "utf8")).pid, 22);
});

// Spec: SCN-569, FR-1021, IMPS-264, IMPS-570, IMPS-677
test("SCN-569: A slow question at the end of the wait (the holder stays)", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11]);
  fs.writeFileSync(lockPath, lockText(11));
  const slow = portsOf(22);
  slow.processStartMs = () => { slow.pauseMs(5000); return null; };
  assert.throws(() => takeServerLock(folder, slow), { code: "DataRootInUse" }, "a holder that stays is still refused");
});

// Summary: countedPortsOf shall return the ports of a process whose pauses are counted, and a function that makes a call of fs fail.
// Why: A fault that comes back after more than 1000 pauses fails the test, so a lock that never ends cannot keep the processor busy.
function countedPortsOf(t, portsOf) {
  let pauseCount = 0;
  const ports = portsOf(22);
  const counted = { ...ports, pauseMs: (ms) => { pauseCount += 1; ports.pauseMs(ms); } };
  const refuseCall = (name) => t.mock.method(fs, name, () => {
    if (pauseCount > 1000) throw new assert.AssertionError({ message: "no end" });
    if (name !== "unlinkSync") counted.pauseMs(1);
    throw Object.assign(new Error("EPERM"), { code: "EPERM" });
  });
  return { counted, refuseCall };
}

// Spec: IMPS-575, IMPS-615
test("given a stale lock that takes no removal, when a Server takes the lock, then it ends in time with DataRootInUse that names the way out", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, []);
  const { counted, refuseCall } = countedPortsOf(t, portsOf);
  fs.writeFileSync(lockPath, lockText(DEAD_PID));
  const removals = ["unlinkSync", "renameSync", "rmSync"].map(refuseCall);
  assert.throws(() => takeServerLock(folder, counted), (error) => {
    assert.equal(error.code, "DataRootInUse");
    assert.match(error.message, /server\.lock.*cannot be removed \(EPERM\).*delete the file/);
    return true;
  });
  // Why: The folder of the test goes away after the test, so the removal works again before that.
  for (const removal of removals) removal.mock.restore();
});

// Spec: IMPS-615
test("given a data folder that takes no file, when a Server takes the lock, then it ends in time with Internal that names the way out", (t) => {
  const { folder, portsOf } = lockFolderWith(t, []);
  const { counted, refuseCall } = countedPortsOf(t, portsOf);
  refuseCall("writeFileSync");
  assert.throws(() => takeServerLock(folder, counted), (error) => {
    assert.equal(error.code, "Internal");
    assert.match(error.message, /^the data folder cannot be written \(EPERM\); check its rights.*GRWB_DATA_ROOT$/);
    return true;
  });
});

// Spec: IMPS-615
test("given a Data Root below a file, when a Server takes the lock, then it ends with the text that the data folder cannot be written", (t) => {
  const { folder, portsOf } = lockFolderWith(t, []);
  const { counted } = countedPortsOf(t, portsOf);
  const file = path.join(folder, "a-file");
  fs.writeFileSync(file, "");
  assert.throws(() => takeServerLock(path.join(file, "data"), counted), /the data folder cannot be written/);
});

// Spec: FR-1020, IMPS-575, IMPS-614
test("given a process that judged an old lock stale, when a faster process takes the lock meanwhile, then the lock of the faster process never moves", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, [11]);
  fs.writeFileSync(lockPath, lockText(DEAD_PID));
  let isTakenByOther = false;
  let lostCount = 0;
  const slow = portsOf(22);
  slow.isProcessAlive = (pid) => {
    if (pid === DEAD_PID && !isTakenByOther) {
      isTakenByOther = true;
      takeServerLock(folder, portsOf(11));
    }
    return pid === 11;
  };
  const existsBeforeMock = fs.existsSync;
  for (const name of ["renameSync", "unlinkSync", "rmSync", "linkSync", "writeFileSync"]) {
    const realCall = fs[name];
    t.mock.method(fs, name, (...args) => {
      const result = realCall(...args);
      if (isTakenByOther && existsBeforeMock(folder) && !fs.existsSync(lockPath) && args.includes(lockPath) && name === "renameSync") lostCount += 1;
      return result;
    });
  }
  assert.throws(() => takeServerLock(folder, slow), { code: "DataRootInUse" });
  assert.deepEqual([lostCount, JSON.parse(fs.readFileSync(lockPath, "utf8")).pid], [0, 11]);
});

// Spec: IMPS-575, IMPS-614
test("given the claim of a process that died while it removed a stale lock, when another process takes the lock, then it gets the lock", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, []);
  fs.writeFileSync(lockPath, lockText(DEAD_PID));
  const dying = t.mock.method(fs, "unlinkSync", () => { throw Object.assign(new Error("gone"), { code: "EGONE" }); });
  assert.throws(() => takeServerLock(folder, portsOf(33)), { code: "DataRootInUse" });
  dying.mock.restore();
  assert.ok(fs.readdirSync(folder).length > 1, "the claim of the dead process is there");
  takeServerLock(folder, portsOf(22));
  assert.equal(JSON.parse(fs.readFileSync(lockPath, "utf8")).pid, 22);
});

// Spec: FR-1097, FR-1098, IMPS-649, IMPS-650
test("given a file server.lock of the user, when a Server takes the lock, then it names the file at once and leaves it", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, []);
  for (const text of ["# mine", "{\"name\":1}", "lockfileVersion: 5"]) {
    fs.writeFileSync(lockPath, text);
    fs.utimesSync(lockPath, 1, 1);
    const ports = { ...portsOf(22), pauseMs: () => assert.fail("there is nothing to wait for") };
    assert.throws(() => takeServerLock(folder, ports), (error) => error.code === "DataRootInUse" && /did not make.*Move it away/.test(error.message));
    assert.equal(fs.readFileSync(lockPath, "utf8"), text);
  }
});

// Spec: IMPS-575, IMPS-649
test("given the rest of a cut write of a lock, when a Server takes the lock, then it takes the stale lock over", (t) => {
  const { folder, portsOf, lockPath } = lockFolderWith(t, []);
  for (const text of ["", "\0\0\0", "{\"pi", "{\"pid\":12"]) {
    fs.writeFileSync(lockPath, text);
    fs.utimesSync(lockPath, 1, 1);
    takeServerLock(folder, portsOf(22)).release();
    assert.equal(fs.existsSync(lockPath), false, JSON.stringify(text));
  }
});
