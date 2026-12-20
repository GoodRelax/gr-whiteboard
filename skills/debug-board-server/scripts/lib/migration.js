"use strict";

// Summary: Migration (Adapter) moves a 0.7.x data folder `<Data Root>/board/` to the layout of 0.8.0, once, under a lock file.
// Spec: IMPS-256, IMPS-257, IMPS-258, IMPS-259, IMPS-260, IMPS-261, IMPS-262, IMPS-263, IMPS-264, IMPS-265, IMPS-266,
// IMPS-267, IMPS-268, IMPS-269, IMPS-270, IMPS-347, ADR-023
// Why: `ready.json` tells which side of a cut a crash fell on: before it the copies start again, after it the renames finish.
// Why: `board.migrated` is never deleted here (R-212).

const fs = require("fs");
const path = require("path");
const { AppError } = require("./app-error");
const { DATA_VERSION, dataLayout, moveBoardFolder, pauseMs, removeFolderQuietly } = require("./board-folder");
const { writeFileAtomic } = require("./data-files");

// Spec: IMPS-264
const MIGRATION_WAIT_LIMIT_MS = 120 * 1000;
const MIGRATION_POLL_MS = 200;
// Why: A lock file that holds no JSON yet may be one that another process is writing at this moment.
const UNREADABLE_LOCK_GRACE_MS = 2000;
const DEFAULT_BOARD_ID = "default";
// Why: The title is the Japanese text "default board", written with escapes so the code stays ASCII (FR-653).
const DEFAULT_BOARD_TITLE = "\u65e2\u5b9a\u306e\u30dc\u30fc\u30c9";
const LAN_FILE_NAMES = Object.freeze(["ca.crt", "ca-key.pem", "cert.pem", "key.pem", "cert-info.json"]);
const BOARD_ENTRY_NAMES = Object.freeze(["board.json", "token.txt", "baseline.json", "files", "snapshots", "exports"]);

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

// @purity pure
function migrationFailed(step, cause) {
  const reason = cause && (cause.code || cause.message) ? String(cause.code || cause.message) : "error";
  return new AppError("MigrationFailed", 500, `the data folder could not be migrated at step ${step} (${reason})`, { step });
}

// Summary: hasDataVersion shall be true when `data-version.json` exists, and throw MigrationFailed when its `v` is above DATA_VERSION.
// Spec: IMPS-347, FR-968, FR-969
// Why: A newer version of the plugin made the layout, so this version must not work in it. A file that is no JSON counts as version 2.
// @purity semi-pure-mutable
function hasDataVersion(layout) {
  if (!fs.existsSync(layout.dataVersion)) return false;
  let data = null;
  try {
    data = JSON.parse(fs.readFileSync(layout.dataVersion, "utf8"));
  } catch (error) {
    return true;
  }
  const found = data ? data.v : undefined;
  if (typeof found !== "number" || found <= DATA_VERSION) return true;
  throw new AppError("MigrationFailed", 500, `the data folder has version ${found}; this version reads up to version ${DATA_VERSION}`, {
    step: "version", found, known: DATA_VERSION,
  });
}

// Spec: IMPS-262, IMPS-540, IMPS-541
// @purity non-pure
function writeDataVersion(layout) {
  fs.mkdirSync(layout.root, { recursive: true });
  writeFileAtomic(layout.dataVersion, JSON.stringify({ v: DATA_VERSION }));
}

// Summary: readLockHolder shall return { text, holder, ageMs } of the lock file, or null when the lock is gone.
// @purity semi-pure-mutable
function readLockHolder(lockPath, nowMs) {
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
    if (data && Number.isInteger(data.pid)) holder = { pid: data.pid, startedMs: data.startedMs };
  } catch (error) {
    holder = null;
  }
  return { text, holder, ageMs: nowMs - mtimeMs };
}

// Summary: isStaleLock shall be true for a lock whose `pid` no longer runs, or a lock with no JSON for longer than the grace time.
// Spec: IMPS-264
// @purity semi-pure-mutable
function isStaleLock(lock, ports) {
  if (!lock.holder) return lock.ageMs > UNREADABLE_LOCK_GRACE_MS;
  if (lock.holder.pid === ports.pid) return true;
  return !ports.isProcessAlive(lock.holder.pid);
}

// Summary: dropStaleLock shall move the stale lock aside and remove it, and put back a lock that another process took meanwhile.
// Why: Two processes may judge one lock stale at once; the rename lets only one of them move it.
// @purity non-pure
function dropStaleLock(layout, lock, ports) {
  const aside = `${layout.migrationLock}.stale-${ports.pid}-${ports.nowMs()}`;
  try {
    fs.renameSync(layout.migrationLock, aside);
  } catch (error) {
    return;
  }
  let movedText = null;
  try {
    movedText = fs.readFileSync(aside, "utf8");
  } catch (error) {
    movedText = null;
  }
  if (movedText === lock.text || fs.existsSync(layout.migrationLock)) {
    fs.rmSync(aside, { force: true });
    return;
  }
  try {
    fs.renameSync(aside, layout.migrationLock);
  } catch (error) {
    fs.rmSync(aside, { force: true });
  }
}

// Summary: takeLock shall return "taken" when this process holds the lock, or "doneByOther" when another process finished.
// Spec: IMPS-257, IMPS-264
// @purity non-pure
function takeLock(layout, ports) {
  fs.mkdirSync(layout.root, { recursive: true });
  const deadlineMs = ports.nowMs() + ports.waitLimitMs;
  for (;;) {
    try {
      fs.writeFileSync(layout.migrationLock, JSON.stringify({ pid: ports.pid, startedMs: ports.nowMs() }), { flag: "wx" });
      return "taken";
    } catch (error) {
      if (!error || error.code !== "EEXIST") throw migrationFailed("lock", error);
    }
    if (hasDataVersion(layout)) return "doneByOther";
    const lock = readLockHolder(layout.migrationLock, ports.nowMs());
    if (lock && isStaleLock(lock, ports)) {
      dropStaleLock(layout, lock, ports);
      continue;
    }
    if (ports.nowMs() >= deadlineMs) throw migrationFailed("wait", new Error("another process held the lock for 120 s"));
    ports.pauseMs(ports.pollMs);
  }
}

// Spec: IMPS-263, IMPS-269
// @purity non-pure
function releaseLock(layout) {
  try {
    fs.rmSync(layout.migrationLock, { force: true });
  } catch (error) {
    // Why: A lock left behind names a dead pid, so the next start takes it over (IMPS-264).
  }
}

// Summary: buildCopies shall copy `board/` into `migrating/boards/default/` and `migrating/lan/`, then write `ready.json`.
// Spec: IMPS-258, IMPS-259, FR-953
// @purity non-pure
function buildCopies(layout, ports) {
  const boardFolder = path.join(layout.migratingBoards, DEFAULT_BOARD_ID);
  fs.mkdirSync(boardFolder, { recursive: true });
  fs.mkdirSync(layout.migratingLan, { recursive: true });
  for (const name of LAN_FILE_NAMES) {
    const from = path.join(layout.oldBoard, name);
    if (fs.existsSync(from)) ports.copySync(from, path.join(layout.migratingLan, name), { recursive: true });
  }
  for (const name of BOARD_ENTRY_NAMES) {
    const from = path.join(layout.oldBoard, name);
    if (fs.existsSync(from)) ports.copySync(from, path.join(boardFolder, name), { recursive: true });
  }
  const nowMs = ports.nowMs();
  writeFileAtomic(path.join(boardFolder, "meta.json"), JSON.stringify({
    v: 1, id: DEFAULT_BOARD_ID, title: DEFAULT_BOARD_TITLE, createdMs: nowMs, lastUsedMs: nowMs,
  }));
  writeFileAtomic(path.join(boardFolder, "sends.json"), JSON.stringify({ v: 1, sendCount: 0, sends: [] }));
  writeFileAtomic(layout.migratingReady, JSON.stringify({ v: 1, readyMs: nowMs }));
}

// Summary: moveIntoPlace shall rename `boards` and `lan` into place, rename `board/` to `board.migrated`, and write `data-version.json`.
// Spec: IMPS-260, IMPS-261, IMPS-262, IMPS-266, IMPS-267, IMPS-268
// Why: Each rename skips a target that exists or a source that is gone, so a second run after a crash finishes the rest.
// Why: A failure takes back the renames of this run in reverse order, so `board/` stands as it was.
// @purity non-pure
function moveIntoPlace(layout, ports) {
  const steps = [
    [layout.migratingBoards, layout.boards],
    [layout.migratingLan, layout.lan.folder],
    [layout.oldBoard, layout.boardMigrated],
  ];
  const moveOptions = { renameSync: ports.renameSync, pauseMs: ports.pauseMs };
  const done = [];
  try {
    for (const [from, to] of steps) {
      if (!fs.existsSync(from) || fs.existsSync(to)) continue;
      moveBoardFolder(from, to, moveOptions);
      done.push([from, to]);
    }
    ports.writeDataVersion(layout);
  } catch (error) {
    for (const [from, to] of done.reverse()) {
      try {
        moveBoardFolder(to, from, moveOptions);
      } catch (backError) {
        // Why: Nothing more can be done here; MigrationFailed below tells the caller.
      }
    }
    throw error;
  }
}

// Summary: migrateIfNeeded shall bring the Data Root to version 2 before anything reads it, and return { migrated, state }.
// Spec: IMPS-256, IMPS-270
// Why: `state` is one of "Done", "Fresh", "Migrated", or "DoneByOther"; a failure throws MigrationFailed (exit code 7 at the caller).
// Why: `options` injects the clock, the pid, the process check, the pause, and the file calls, for tests.
// @purity non-pure
function migrateIfNeeded(dataRoot, options = {}) {
  const ports = {
    nowMs: Date.now,
    pid: process.pid,
    isProcessAlive,
    pauseMs,
    waitLimitMs: MIGRATION_WAIT_LIMIT_MS,
    pollMs: MIGRATION_POLL_MS,
    renameSync: fs.renameSync,
    copySync: fs.cpSync,
    writeDataVersion,
    ...options,
  };
  const layout = dataLayout(dataRoot);
  if (hasDataVersion(layout)) return { migrated: false, state: "Done" };
  if (!fs.existsSync(layout.oldBoard) && !fs.existsSync(layout.migratingReady)) {
    try {
      writeDataVersion(layout);
    } catch (error) {
      throw migrationFailed("version", error);
    }
    return { migrated: false, state: "Fresh" };
  }
  if (takeLock(layout, ports) === "doneByOther") return { migrated: false, state: "DoneByOther" };
  let step = "check";
  try {
    if (hasDataVersion(layout)) return { migrated: false, state: "DoneByOther" };
    if (!fs.existsSync(layout.migratingReady)) {
      if (!fs.existsSync(layout.oldBoard)) {
        step = "version";
        writeDataVersion(layout);
        return { migrated: false, state: "Fresh" };
      }
      step = "copy";
      removeFolderQuietly(layout.migrating);
      buildCopies(layout, ports);
    }
    step = "rename";
    moveIntoPlace(layout, ports);
    return { migrated: true, state: "Migrated" };
  } catch (error) {
    if (error.code === "MigrationFailed") throw error;
    throw migrationFailed(step, error);
  } finally {
    removeFolderQuietly(layout.migrating);
    releaseLock(layout);
  }
}

module.exports = {
  DEFAULT_BOARD_ID,
  DEFAULT_BOARD_TITLE,
  MIGRATION_WAIT_LIMIT_MS,
  isProcessAlive,
  migrateIfNeeded,
};
