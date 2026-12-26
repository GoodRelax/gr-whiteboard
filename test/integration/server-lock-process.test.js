"use strict";

// Summary: Tests of ServerLock with real processes: the start time that the system gives, and a stress test of racing processes.
// Why: The tests start child processes and ask the system about them, so they sit at the integration level (spec 6.1).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const fixtures = require("./board-server-fixtures");

const LOCK_FILE = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib", "server-lock.js");
const { LOCK_NAME, readServerLockHolder } = require(LOCK_FILE);
// Why: A racer ends in well under a second; the limit only ends a test that hangs.
const RACER_LIMIT_MS = 30000;

// Summary: lockText shall return the text of a lock file of `pid` written at `startedMs`.
function lockText(pid, startedMs) {
  return JSON.stringify({ pid, startedMs });
}

// Summary: startIdleProgram shall start a Node program that runs until the end of the test, and return it with its start time.
// Why: The start time is read after the spawn, so the real start of the process lies at most a few ms before it.
function startIdleProgram(t) {
  const program = fixtures.startProgram(t, "-e", ["setInterval(() => {}, 1000)"]);
  return { pid: program.child.pid, startMs: Date.now() };
}

// Spec: IMPS-264
test("given a lock that names a running program, when the program started after the lock was written, then the lock is stale", (t) => {
  const lockPath = path.join(fixtures.tempFolder(t, "lock-process"), LOCK_NAME);
  const program = startIdleProgram(t);
  // Why: Linux asks the process mark, not the start time, and a lock with no mark there counts by the start of the computer.
  if (process.platform === "linux") t.skip("the start time is not asked on Linux");
  fs.writeFileSync(lockPath, lockText(program.pid, program.startMs - 60000));
  assert.equal(readServerLockHolder(path.dirname(lockPath)), null);
});

// Spec: IMPS-264
test("given a lock that names a running program, when the lock was written after the program started, then the program holds the lock", (t) => {
  const lockPath = path.join(fixtures.tempFolder(t, "lock-process"), LOCK_NAME);
  const program = startIdleProgram(t);
  fs.writeFileSync(lockPath, lockText(program.pid, program.startMs + 1000));
  assert.equal(readServerLockHolder(path.dirname(lockPath)), program.pid);
});

// Summary: runRacers shall start `count` processes that take the lock at the same moment, hold it, and report each overlap.
async function runRacers(t, folder, count, goAtMs) {
  const source = `
    const fs = require("fs"), path = require("path");
    const [lib, folder, goAtMs] = process.argv.slice(1);
    const { takeServerLock } = require(lib);
    while (Date.now() < Number(goAtMs)) { /* Why: All of them start in the same millisecond. */ }
    let lock;
    try { lock = takeServerLock(folder); } catch (error) { process.stdout.write(error.code); process.exit(0); }
    let result = "held";
    const flag = path.join(folder, "holder");
    try { fs.writeFileSync(flag, "", { flag: "wx" }); } catch (error) { result = "OVERLAP"; }
    const untilMs = Date.now() + 15;
    while (Date.now() < untilMs) { /* Why: It holds the lock for a moment. */ }
    if (result === "held") fs.unlinkSync(flag);
    lock.release();
    process.stdout.write(result);`;
  return Promise.all(Array.from({ length: count }, () => new Promise((resolve) => {
    const child = spawn(process.execPath, ["-e", source, LOCK_FILE, folder, String(goAtMs)], { windowsHide: true });
    let printed = "";
    child.stdout.on("data", (chunk) => { printed += chunk; });
    child.on("close", () => resolve(printed));
  })).map((racer) => fixtures.withLimit(racer, "the end of a racer", RACER_LIMIT_MS)));
}

// Why: A stress test: the racers start at one moment on a shared computer, so a run shows the mutual exclusion under real scheduling.
// Spec: FR-1020, IMPS-575, IMPS-614
test("given many processes that find one stale lock at once, when each takes the lock, then never two hold the Data Root at the same time", async (t) => {
  const folder = fixtures.tempFolder(t, "lock-race");
  const lockPath = path.join(folder, LOCK_NAME);
  for (let round = 0; round < 12; round += 1) {
    fs.writeFileSync(lockPath, lockText(0, 1));
    const results = await runRacers(t, folder, 6, Date.now() + 500);
    assert.deepEqual(results.filter((result) => result !== "held"), [], `round ${round}: each one gets its turn`);
    assert.deepEqual(fs.readdirSync(folder), []);
  }
});
