"use strict";

// Summary: FileLock (Adapter) is a lock file that one process holds, and that another process takes over when its holder ended.
// Spec: IMPS-257, IMPS-264, IMPS-569, IMPS-575
// Why: `server.lock` and `migration.lock` follow the same rules, so both use this file.

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { AppError } = require("./app-error");
const { pauseMs } = require("./board-folder-file-store");
const { removeFile } = require("./file-tree");

// Why: A lock file with no JSON may be one that another process is writing at this moment.
const UNREADABLE_LOCK_GRACE_MS = 2000;
// Why: A folder that takes no write, or a lock that cannot be removed, may be so only while a virus scanner holds a file.
const FAULT_WAIT_MS = 3000;
// Why: `ps` gives whole seconds.
const START_TIME_MARGIN_MS = 2000;
// Why: A lock this young whose pid runs is held. Its holder can hardly have ended and left its pid to another program so soon, and
// the question about the start of a process takes a second or more on a busy computer, while such a lock lasts a moment.
const FRESH_LOCK_MS = 2000;
const ASK_TIMEOUT_MS = 10000;
const HASH_CHARS = 16;
// Why: Every lock starts with this text. A cut while it is written leaves a part of it, and a power cut may leave only zeros.
const LOCK_START = "{\"pid\":";
const NO_TEXT = /^\0*$/;

// Summary: isProcessAlive shall be true while a process with `pid` runs.
// Why: EPERM means that the process runs under another user.
// @purity semi-pure-mutable
function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === "EPERM");
  }
}

// Summary: bootTimeMs shall return the time at which this computer started.
// @purity semi-pure-mutable
function bootTimeMs() {
  return Date.now() - os.uptime() * 1000;
}

// Summary: processMarkOf shall return a text that only this run of the process `pid` has, or null where the system gives none.
// Spec: IMPS-264
// Why: Linux counts the start of a process from the start of the computer, so a step of the clock would move a start time.
// @purity semi-pure-mutable
function processMarkOf(pid) {
  if (process.platform !== "linux") return null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    // Why: The name of the program may hold spaces; the fields after its last bracket are plain, and the 20th is the start.
    const startTicks = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
    return `${startTicks}@${fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()}`;
  } catch (error) {
    return null;
  }
}

// Summary: processStartMs shall return the time at which the process `pid` started, or null when nobody can tell.
// Spec: IMPS-264
// Why: Node.js has no call for it. The question takes about a second, so it comes only for a lock whose pid is alive.
// Why: `PSModulePath` of a newer PowerShell would hide the modules of Windows PowerShell.
// @purity semi-pure-mutable
function processStartMs(pid) {
  if (!Number.isInteger(pid) || process.platform === "linux") return null;
  const env = { ...process.env, LC_ALL: "C" };
  for (const name of Object.keys(env)) if (name.toLowerCase() === "psmodulepath") delete env[name];
  const [command, args] = process.platform === "win32"
    ? [path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoProfile", "-NonInteractive", "-Command",
      `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [cultureinfo]::InvariantCulture)`]]
    : ["ps", ["-o", "lstart=", "-p", String(pid)]];
  const asked = spawnSync(command, args, { env, encoding: "utf8", windowsHide: true, timeout: ASK_TIMEOUT_MS });
  const startMs = Date.parse(String(asked.stdout || "").trim());
  return Number.isFinite(startMs) ? startMs : null;
}

// Summary: realLockPorts shall return the clock, the pid, and the questions about other processes; tests pass their own.
// @purity non-pure
function realLockPorts() {
  return { pid: process.pid, nowMs: Date.now, bootMs: bootTimeMs(), pauseMs, isProcessAlive, processStartMs, processMarkOf };
}

// Summary: readLock shall return { text, holder, ageMs } of a lock file, or null when nobody can read it.
// @purity semi-pure-mutable
function readLock(lockPath, nowMs) {
  let text;
  let mtimeMs;
  try {
    text = fs.readFileSync(lockPath, "utf8");
    mtimeMs = fs.statSync(lockPath).mtimeMs;
  } catch (error) {
    return null;
  }
  let holder = null;
  try {
    const data = JSON.parse(text);
    if (data && Number.isInteger(data.pid)) holder = { pid: data.pid, startedMs: data.startedMs, processMark: data.processMark };
  } catch (error) {
    holder = null;
  }
  return { text, holder, ageMs: nowMs - mtimeMs };
}

// Summary: isForeignLock shall be true for a file that no process of the whiteboard can have written.
// Spec: FR-1097, IMPS-649
// Why: The data folder may be a folder of the user, and a file of the user is never removed.
// @purity pure
function isForeignLock(lock) {
  return !NO_TEXT.test(lock.text) && !lock.text.startsWith(LOCK_START) && !LOCK_START.startsWith(lock.text);
}

// Summary: isStaleLock shall be true for a lock whose holder does not run any more, or a lock with no JSON for longer than the grace time.
// Spec: IMPS-264, IMPS-676
// Why: Another program may have the pid of the holder now. It started after the lock was written, and the holder before.
// Why: The start of the computer counts only when nobody can tell the start of the process, because a step of the clock moves it.
// @purity semi-pure-mutable
function isStaleLock(lock, ports) {
  const { holder } = lock;
  if (!holder) return !isForeignLock(lock) && lock.ageMs > UNREADABLE_LOCK_GRACE_MS;
  if (holder.pid === ports.pid || !ports.isProcessAlive(holder.pid)) return true;
  const mark = holder.processMark ? ports.processMarkOf(holder.pid) : null;
  if (mark !== null) return mark !== holder.processMark;
  if (!Number.isFinite(holder.startedMs)) return false;
  const lockAgeMs = ports.nowMs() - holder.startedMs;
  if (lockAgeMs >= 0 && lockAgeMs < FRESH_LOCK_MS && holder.startedMs >= ports.bootMs) return false;
  const startMs = ports.processStartMs(holder.pid);
  return startMs === null ? holder.startedMs < ports.bootMs : startMs > holder.startedMs + START_TIME_MARGIN_MS;
}

// Summary: withOneAnswer shall return `ports` that ask the system about each lock only once.
// @purity pure
function withOneAnswer(ports) {
  const starts = new Map();
  return {
    ...ports,
    // @purity semi-pure-mutable
    processStartMs(pid) {
      if (!starts.has(pid)) starts.set(pid, ports.processStartMs(pid));
      return starts.get(pid);
    },
  };
}

// Why: The text of a lock is never the same twice, because one process writes at most one lock in one millisecond.
// @purity semi-pure-mutable
function lockTextOf(ports) {
  const processMark = ports.processMarkOf ? ports.processMarkOf(ports.pid) : null;
  return JSON.stringify({ pid: ports.pid, startedMs: ports.nowMs(), ...(processMark ? { processMark } : {}) });
}

// @purity non-pure
function removeFileQuietly(filePath) {
  try {
    removeFile(filePath);
  } catch (error) {
    // Why: A rest of a lock names a process that ended, so the next start takes it over.
  }
}

// Summary: createLockFile shall make the lock file with its whole text in one step and return true, or false when the file exists.
// Spec: IMPS-257, IMPS-569, IMPS-613
// Why: A hard link to a finished file never shows a lock with half a text. A disk with no hard links gets a plain new file.
// @purity non-pure
function createLockFile(lockPath, text, ports) {
  const draftPath = `${lockPath}.${ports.pid}-${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(draftPath, text, { flag: "wx" });
    try {
      fs.linkSync(draftPath, lockPath);
    } catch (error) {
      if (error.code === "EEXIST") return false;
      fs.writeFileSync(lockPath, text, { flag: "wx" });
    }
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  } finally {
    removeFileQuietly(draftPath);
  }
}

// Summary: removeStaleLock shall remove the stale lock file `stalePath` and return true, or return false while another process does it.
// Spec: IMPS-264, IMPS-575, IMPS-614
// Why: Only the holder of the claim for this very text removes it. So a process that read an old lock never takes the lock of a newer
// holder away, and a lock that stands under a claim cannot change. A claim is a lock too, so a claim of a dead process goes the same way.
// @purity non-pure
function removeStaleLock(lockPath, stalePath, lock, ports) {
  const claimPath = `${lockPath}.claim-${crypto.createHash("sha256").update(lock.text).digest("hex").slice(0, HASH_CHARS)}`;
  if (!createLockFile(claimPath, lockTextOf(ports), ports)) {
    const claim = readLock(claimPath, ports.nowMs());
    return claim !== null && isStaleLock(claim, ports) && removeStaleLock(lockPath, claimPath, claim, ports);
  }
  try {
    const now = readLock(stalePath, ports.nowMs());
    if (now !== null && now.text === lock.text) removeFile(stalePath);
    return true;
  } finally {
    removeFileQuietly(claimPath);
  }
}

// @purity pure
function lockFailed(lockFault, pid, cause) {
  const reason = cause ? String(cause.code || cause.message) : "none";
  return new AppError("LockFailed", 500, `the lock could not be taken (${lockFault}, ${reason})`, { lockFault, pid, reason });
}

// Summary: takeFileLock shall return { release } for the one holder of `lockPath`, null when `isDone()` came true first, or throw LockFailed.
// Spec: IMPS-257, IMPS-264, IMPS-569, IMPS-570, FR-1097, IMPS-615, IMPS-677
// Why: `lockFault` of the error is `held` (a running process has the lock), `stale` (an old lock cannot be removed), `foreign` (a file
// of somebody else has the name), or `unwritable`.
// Why: Each round removes a stale lock, or waits, so a lock or a folder that takes no change never keeps the processor busy.
// Why: A refusal needs a look at the lock that is at most one poll old. A slow question can outlast a holder, so one more look follows.
// @purity non-pure
function takeFileLock(lockPath, givenPorts, { waitMs, pollMs, isDone = () => false }) {
  const ports = withOneAnswer(givenPorts);
  const deadlineMs = ports.nowMs() + waitMs;
  let faultSinceMs = null;
  let isLastLook = false;
  for (;;) {
    const lookedAtMs = ports.nowMs();
    const lock = readLock(lockPath, lookedAtMs);
    if (lock !== null && isForeignLock(lock)) throw lockFailed("foreign", null, null);
    let failure = null;
    try {
      const text = lockTextOf(ports);
      if (lock === null && createLockFile(lockPath, text, ports)) return heldLock(lockPath, text);
    } catch (error) {
      failure = lockFailed("unwritable", null, error);
    }
    if (isDone()) return null;
    const isStale = lock !== null && isStaleLock(lock, ports);
    if (isStale) {
      try {
        if (removeStaleLock(lockPath, lockPath, lock, ports)) continue;
      } catch (error) {
        failure = lockFailed("stale", null, error);
      }
    }
    if (failure === null) faultSinceMs = null;
    else if (faultSinceMs === null) faultSinceMs = ports.nowMs();
    if (failure !== null && ports.nowMs() - faultSinceMs >= Math.min(FAULT_WAIT_MS, waitMs)) throw failure;
    if (ports.nowMs() >= deadlineMs) {
      if (failure !== null || isLastLook || ports.nowMs() - lookedAtMs <= pollMs) {
        throw failure || lockFailed("held", lock && lock.holder && !isStale ? lock.holder.pid : null, null);
      }
      isLastLook = true;
      continue;
    }
    ports.pauseMs(pollMs);
  }
}

// Summary: heldLock shall return the lock that this process holds.
// @purity pure
function heldLock(lockPath, text) {
  return Object.freeze({
    // Why: Only the own lock goes away, so a late release never frees the lock of a newer holder.
    // @purity non-pure
    release() {
      const lock = readLock(lockPath, 0);
      if (lock !== null && lock.text === text) removeFileQuietly(lockPath);
    },
  });
}

// Summary: readLockHolder shall return the pid of the running process that holds the lock, or null.
// @purity semi-pure-mutable
function readLockHolder(lockPath, ports) {
  const lock = readLock(lockPath, ports.nowMs());
  return lock !== null && lock.holder && !isStaleLock(lock, ports) ? lock.holder.pid : null;
}

module.exports = { isProcessAlive, readLockHolder, processStartMs, realLockPorts, takeFileLock };
