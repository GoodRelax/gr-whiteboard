"use strict";

// Summary: ServerLock (Adapter) lets only one Board Server work on one Data Root.
// Spec: FR-040, FR-1020, FR-1021
// Why: The ports do not protect the files: two Servers on other ports would each save a whole Board, and the last one wins.

const fs = require("fs");
const path = require("path");
const { AppError } = require("./app-error");
const { readLockHolder, realLockPorts, takeFileLock } = require("./file-lock");

const LOCK_NAME = "server.lock";
// Why: A Server that just stopped may need a moment to end, so a restart does not fail at once.
const WAIT_MS = 3000;
const POLL_MS = 100;

// Summary: unwritableFolder shall return the error for a data folder that takes no file.
// Spec: IMPS-615
// @purity pure
function unwritableFolder(reason) {
  return new AppError("Internal", 500, `the data folder cannot be written (${reason}); check its rights and the free room of the disk, or choose another folder with GRWB_DATA_ROOT`);
}

// Summary: serverLockFailed shall turn the fault of the lock into an error that tells the user the way out.
// Spec: FR-1021, FR-1098, IMPS-615, IMPS-650
// @purity pure
function serverLockFailed(error) {
  if (error.code !== "LockFailed") return unwritableFolder(error.code || error.message);
  const { lockFault, pid, reason } = error.details;
  if (lockFault === "unwritable") return unwritableFolder(reason);
  if (lockFault === "foreign") {
    return new AppError("DataRootInUse", 500, `a file ${LOCK_NAME} that the whiteboard did not make lies in the data folder; nothing changed. Move it away, or set GRWB_DATA_ROOT to another folder`);
  }
  const text = lockFault === "stale"
    ? `the old lock file ${LOCK_NAME} in the data folder cannot be removed (${reason}); close the program that holds it, or delete the file`
    : `another Board Server (process ${pid === null ? "unknown" : pid}) works on this data folder; stop it first, or delete ${LOCK_NAME} when it does not run`;
  return new AppError("DataRootInUse", 500, text);
}

// Summary: readServerLockHolder shall return the pid of the Server that holds the Data Root, or null.
// @purity semi-pure-mutable
function readServerLockHolder(dataRoot, ports = realLockPorts()) {
  return readLockHolder(path.join(dataRoot, LOCK_NAME), ports);
}

// Summary: takeServerLock shall make the lock file and return { release }, or throw DataRootInUse while another Server runs on the folder.
// Spec: FR-1020, FR-1021, IMPS-569, IMPS-570, IMPS-575
// @purity non-pure
function takeServerLock(dataRoot, ports = realLockPorts()) {
  try {
    fs.mkdirSync(dataRoot, { recursive: true });
    return takeFileLock(path.join(dataRoot, LOCK_NAME), ports, { waitMs: ports.waitMs || WAIT_MS, pollMs: POLL_MS });
  } catch (error) {
    throw serverLockFailed(error);
  }
}

module.exports = { LOCK_NAME, readServerLockHolder, takeServerLock };
