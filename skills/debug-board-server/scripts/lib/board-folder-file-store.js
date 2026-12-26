"use strict";

// Summary: BoardFolderFileStore (Adapter) reads and writes the data files of one Board Folder.
// Spec: IMPS-414, IMPS-416, FR-045, IMPS-82, IMPS-143, IMPS-541, IMPS-345, IMPS-346
// Why: The paths of the Data Root live in board-folder.js (`dataRootPaths`); this file only knows file forms.
// Why: A file with neither `formatVersion` nor the former key `v` reads as version 1, and every file that this file writes carries `formatVersion` (R-277).

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { AppError } = require("./app-error");
const { isElement } = require("./element-shape");
const { removeFile } = require("./file-tree");
const { isUnloadCopyExpired, isUnloadCopyName } = require("./unload-copy-rules");

const BOARD_FILE_VERSION = 1;
const BASELINE_FILE_VERSION = 2;
const IMAGE_FILE_VERSION = 1;
const SNAPSHOT_FILE_VERSION = 2;
const LAST_OP_ID_FILE_VERSION = 1;
// Why: 5 tries over 400 ms are longer than a scan of one file, and short enough for a lifecycle step.
const READ_TRIES = 5;
const READ_GAP_MS = 100;
const TOKEN_BYTES = 18;
// Why: Only the user of this computer may read a private key or a Token. Windows takes the rights from the folder of the user instead.
const OWNER_ONLY_MODE = 0o600;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

// Summary: uniqueTempPathOf shall return a name for the temporary file of `filePath` that no other process and no other write uses.
// Spec: FR-155, FR-860, IMPS-741
// Why: Two runs of `setup.js --prepares-lan-mode` side by side must never write into one temporary file (R4 race, review N No 1).
// @purity semi-pure-mutable
function uniqueTempPathOf(filePath) {
  return `${filePath}.${process.pid}-${crypto.randomBytes(4).toString("hex")}.tmp`;
}

// Why: A temporary file first, so a crash never leaves half a file. The text reaches the disk before the rename, so a
// power cut leaves the old file or the new one (Node.js below 20.10 ignores `flush`).
// Why: `temp` is `<file>.tmp` unless the caller passes a unique name (uniqueTempPathOf).
// @purity non-pure
function writeFileAtomic(filePath, text, temp = `${filePath}.tmp`) {
  fs.writeFileSync(temp, text, { encoding: "utf8", flush: true });
  fs.renameSync(temp, filePath);
}

// Summary: writeSecretFile shall write a private key or a Token to a file that only its owner can read, from its first byte on.
// Spec: FR-155, FR-860, FR-045, FR-1041, IMPS-593
// Why: The mode counts only for a new file, so an old temporary file goes first.
// @purity non-pure
function writeSecretFile(filePath, text, temp = `${filePath}.tmp`) {
  removeFile(temp);
  fs.writeFileSync(temp, text, { encoding: "utf8", mode: OWNER_ONLY_MODE, flag: "wx", flush: true });
  fs.renameSync(temp, filePath);
}

// Summary: protectSecretFile shall take the rights of other users from a secret file that an earlier version wrote.
// Spec: FR-1041, IMPS-593
// @purity non-pure
function protectSecretFile(filePath) {
  if (fs.existsSync(filePath)) fs.chmodSync(filePath, OWNER_ONLY_MODE);
}

// @purity semi-pure-mutable
function readJsonOrNull(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    return null;
  }
}

// Summary: dataVersionOf shall return the `formatVersion` of a parsed data file, else its former key `v` (5.13), and 1 when both are missing (R-277).
// Spec: IMPS-541, IMPS-542, IMPS-345, IMPS-346, NFR-22
// Why: A version above `knownVersion` throws UnsupportedDataVersion, and the caller leaves the file as it is.
// Why: A version that is not a positive integer throws a plain Error, so the caller treats the file as broken.
// @purity pure
function dataVersionOf(data, knownVersion, fileName) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not a JSON object");
  const version = data.formatVersion !== undefined ? data.formatVersion : data.v;
  if (version === undefined) return 1;
  if (!Number.isInteger(version) || version < 1) throw new Error(`bad formatVersion ${JSON.stringify(version)}`);
  if (version > knownVersion) {
    throw new AppError("UnsupportedDataVersion", 500, `${fileName} has formatVersion ${version}; this version reads up to formatVersion ${knownVersion}`, {
      file: fileName, foundVersion: version, knownVersion,
    });
  }
  return version;
}

// @purity pure
function isUnsupportedVersion(error) {
  return Boolean(error && error.code === "UnsupportedDataVersion");
}

// Summary: pauseMs shall block the thread for `ms` milliseconds with no busy loop.
// Why: A lifecycle step never awaits (ADR-013), so a wait between tries must be synchronous.
// @purity non-pure
function pauseMs(ms) {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Summary: unreadableFile shall return the error for a file that is there and cannot be read or kept aside.
// Spec: FR-041, FR-040, FR-1037, FR-1038
// Why: The caller must stop before it writes, because a save would overwrite good data.
// @purity pure
function unreadableFile(filePath, error) {
  const name = path.basename(filePath);
  return new AppError("FileUnreadable", 500, `${name} is there but cannot be read (${(error && error.code) || "error"}); nothing changed`, { file: name });
}

// @purity pure
function isUnreadableFile(error) {
  return Boolean(error && error.code === "FileUnreadable");
}

// Summary: readTextOrNull shall return the text of a file, null for a file that does not exist, and throw FileUnreadable otherwise.
// Spec: FR-041, FR-1037, IMPS-588
// Why: A virus scanner, a backup, or a sync program holds a file only for a moment, so it tries a few times.
// @purity non-pure
function readTextOrNull(filePath) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return fs.readFileSync(filePath, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      if (attempt >= READ_TRIES) throw unreadableFile(filePath, error);
      pauseMs(READ_GAP_MS);
    }
  }
}

// Summary: readVersionedJson shall return { data } for a good file, { data: null } for a file that does not exist, or { broken } for a bad file.
// Why: UnsupportedDataVersion is thrown, so a newer file is never renamed or overwritten (FR-771).
// Why: FileUnreadable is thrown too, because a locked file is not a missing one.
// Spec: FR-041, IMPS-345, IMPS-346
// @purity non-pure
function readVersionedJson(filePath, knownVersion) {
  const text = readTextOrNull(filePath);
  if (text === null) return { data: null };
  try {
    const data = JSON.parse(text);
    dataVersionOf(data, knownVersion, path.basename(filePath));
    return { data };
  } catch (error) {
    if (isUnsupportedVersion(error)) throw error;
    return { broken: error.message };
  }
}

// Summary: keepBrokenFile shall rename a file that cannot be read to <name>.broken-<ms> and return the new name.
// Spec: IMPS-154, IMPS-416, FR-041
// Why: A file that cannot be moved aside throws, because the next save would write over it.
// @purity non-pure
function keepBrokenFile(filePath, nowMs) {
  const keptAs = `${filePath}.broken-${nowMs}`;
  try {
    fs.renameSync(filePath, keptAs);
  } catch (error) {
    throw unreadableFile(filePath, error);
  }
  return path.basename(keptAs);
}

// Summary: withoutBadElements shall return { elements, warning } with only the Elements of a good shape, and keep the others in a file of their own.
// Spec: FR-041, FR-855, IMPS-27, FR-1039, FR-1040, IMPS-590
// Why: One bad Element must not stop the load of the Board; the copy comes first, so nothing is lost when a write fails.
// @purity non-pure
function withoutBadElements(filePath, list, nowMs) {
  const elements = list.filter(isElement);
  if (elements.length === list.length) return { elements, warning: null };
  const keptAs = `${filePath}.set-aside-${nowMs}`;
  try {
    writeFileAtomic(keptAs, JSON.stringify({ formatVersion: BOARD_FILE_VERSION, elements: list.filter((element) => !isElement(element)) }));
    saveBoard(filePath, elements);
  } catch (error) {
    throw unreadableFile(filePath, error);
  }
  return { elements, warning: `board.json held ${list.length - elements.length} elements with a wrong shape; kept as ${path.basename(keptAs)}` };
}

// Summary: loadBoard shall return { elements, warning }; a broken file is kept aside, and the Board starts empty.
// Spec: IMPS-416, IMPS-417, IMPS-418, IMPS-345
// @purity non-pure
function loadBoard(filePath, nowMs) {
  const read = readVersionedJson(filePath, BOARD_FILE_VERSION);
  if (read.data === null) return { elements: [], warning: null };
  if (read.data && Array.isArray(read.data.elements)) return withoutBadElements(filePath, read.data.elements, nowMs);
  const reason = read.broken || "no elements array";
  const keptAs = keepBrokenFile(filePath, nowMs);
  return { elements: [], warning: `board.json could not be read (${reason}); kept as ${keptAs}` };
}

// Spec: IMPS-414, IMPS-541
// @purity non-pure
function saveBoard(filePath, elements) {
  writeFileAtomic(filePath, JSON.stringify({ formatVersion: BOARD_FILE_VERSION, elements }));
}

// @purity pure
function isBaselineItem(item) {
  return item !== null && typeof item === "object" && typeof item.id === "string" && item.style !== null && typeof item.style === "object";
}

// Summary: loadBaseline shall return `{items, broken}`: the items of baseline.json or null, and why the file is no good or null.
// Spec: IMPS-72
// @purity non-pure
function loadBaseline(filePath) {
  const read = readVersionedJson(filePath, BASELINE_FILE_VERSION);
  if (read.data === null) return { items: null, broken: null };
  if (read.broken || !Array.isArray(read.data.items)) return { items: null, broken: read.broken || "no items array" };
  return { items: read.data.items.filter(isBaselineItem), broken: null };
}

// Spec: IMPS-72, IMPS-541
// @purity non-pure
function saveBaseline(filePath, items) {
  writeFileAtomic(filePath, JSON.stringify({ formatVersion: BASELINE_FILE_VERSION, items }));
}

// Why: The Token stays the same across restarts, so a page that is open can connect again.
// Why: A new one comes only for a file that is missing or has a wrong form; a locked file throws, so no link dies.
// Spec: FR-045, IMPS-420
// @purity non-pure
function loadOrCreateToken(filePath) {
  const kept = (readTextOrNull(filePath) || "").trim();
  if (TOKEN_PATTERN.test(kept)) {
    try {
      protectSecretFile(filePath);
    } catch (error) {
      // Why: The Token is good, so a Board opens also on a disk that takes no rights.
    }
    return kept;
  }
  return createToken(filePath);
}

// Spec: FR-045
// @purity non-pure
function createToken(filePath) {
  const token = crypto.randomBytes(TOKEN_BYTES).toString("base64url");
  writeSecretFile(filePath, token + "\n");
  return token;
}

// Summary: namesIn shall return the names in a folder, none for a folder that does not exist, and throw FileUnreadable otherwise.
// @purity semi-pure-mutable
function namesIn(folder) {
  try {
    return fs.readdirSync(folder);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw unreadableFile(folder, error);
  }
}

// Summary: loadFiles shall return every file object in `filesDir` without `formatVersion`, and the caller checks them (board-files.js).
// Spec: IMPS-83, IMPS-345, IMPS-634
// Why: A broken file is kept aside, and `tellSetAside(text)` tells it; a file that cannot be read throws, so no Board opens without its pictures.
// @purity non-pure
function loadFiles(filesDir, tellSetAside = () => undefined, nowMs = Date.now()) {
  const names = namesIn(filesDir).filter((name) => name.endsWith(".json"));
  const files = [];
  for (const name of names) {
    const filePath = path.join(filesDir, name);
    const read = readVersionedJson(filePath, IMAGE_FILE_VERSION);
    if (read.broken) tellSetAside(`the image file ${name} could not be read (${read.broken}); kept as ${keepBrokenFile(filePath, nowMs)}`);
    if (!read.data) continue;
    const file = { ...read.data };
    delete file.formatVersion;
    delete file.v;
    files.push(file);
  }
  return files;
}

// Why: `file` was checked (board-files.js), so its id is safe as a file name.
// Spec: IMPS-82, IMPS-541
// @purity non-pure
function saveFile(filesDir, file) {
  fs.mkdirSync(filesDir, { recursive: true });
  writeFileAtomic(path.join(filesDir, `${file.id}.json`), JSON.stringify({ formatVersion: IMAGE_FILE_VERSION, ...file }));
}

// Summary: createFileStore shall read and write the image files of a Board through `pathsOf().files`.
// Spec: IMPS-82
// Why: The store reads the folder at each call, so a renamed Board Folder is used at once (ADR-013).
// @purity non-pure
function createFileStore(pathsOf) {
  return Object.freeze({
    // @purity semi-pure-mutable
    readAll(tellSetAside) {
      return loadFiles(pathsOf().files, tellSetAside);
    },
    // @purity non-pure
    write(file) {
      saveFile(pathsOf().files, file);
    },
  });
}

const SNAPSHOT_NAME = /^([1-9][0-9]{0,15})\.json$/;
const LAST_OP_ID_NAME = "last-op-id.json";

// Summary: createSnapshotStore shall be the Snapshot file port of OperationLog through `pathsOf().snapshots`.
// Spec: IMPS-143, IMPS-151
// Why: `nowMs()` names broken files.
// @purity non-pure
function createSnapshotStore(pathsOf, nowMs) {
  const dirOf = () => pathsOf().snapshots;
  const fileOf = (opId) => path.join(dirOf(), `${opId}.json`);
  return Object.freeze({
    // @purity non-pure
    write(opId, data) {
      fs.mkdirSync(dirOf(), { recursive: true });
      writeFileAtomic(fileOf(opId), JSON.stringify({ formatVersion: SNAPSHOT_FILE_VERSION, ...data }));
    },
    // @purity semi-pure-mutable
    read(opId) {
      const data = JSON.parse(fs.readFileSync(fileOf(opId), "utf8"));
      dataVersionOf(data, SNAPSHOT_FILE_VERSION, `${opId}.json`);
      return data;
    },
    // @purity non-pure
    remove(opId) {
      removeFile(fileOf(opId));
    },
    // Why: The last opId given out, so an undone opId is not given again after a restart (R-023).
    // @purity semi-pure-mutable
    readLastOpId() {
      const data = readVersionedJson(path.join(dirOf(), LAST_OP_ID_NAME), LAST_OP_ID_FILE_VERSION).data;
      return data && Number.isInteger(data.opId) && data.opId > 0 ? data.opId : 0;
    },
    // @purity non-pure
    writeLastOpId(opId) {
      fs.mkdirSync(dirOf(), { recursive: true });
      writeFileAtomic(path.join(dirOf(), LAST_OP_ID_NAME), JSON.stringify({ formatVersion: LAST_OP_ID_FILE_VERSION, opId }));
    },
    // Summary: readAll shall rename a file that cannot be read to <name>.broken-<ms> (IMPS-151).
    // Spec: FR-771, IMPS-151, IMPS-589
    // Why: A file of a newer version throws UnsupportedDataVersion and stays as it is (FR-771).
    // @purity non-pure
    readAll() {
      const snapshotsDir = dirOf();
      let names = [];
      try {
        names = namesIn(snapshotsDir).filter((name) => SNAPSHOT_NAME.test(name));
      } catch (error) {
        return { snapshots: [], warnings: [error.message] };
      }
      const snapshots = [];
      const warnings = [];
      for (const name of names) {
        const filePath = path.join(snapshotsDir, name);
        try {
          const text = readTextOrNull(filePath);
          if (text === null) continue;
          const data = JSON.parse(text);
          dataVersionOf(data, SNAPSHOT_FILE_VERSION, name);
          const opId = Number(SNAPSHOT_NAME.exec(name)[1]);
          if (data.opId !== opId || !Array.isArray(data.elements) || !Array.isArray(data.changedElements)) {
            throw new Error("not a snapshot");
          }
          snapshots.push(data);
        } catch (error) {
          if (isUnsupportedVersion(error)) throw error;
          if (isUnreadableFile(error)) {
            warnings.push(error.message);
            continue;
          }
          const keptAs = `${filePath}.broken-${nowMs()}`;
          try {
            fs.renameSync(filePath, keptAs);
          } catch (renameError) {
            // Why: Left as it is; it is read again at the next start.
          }
          warnings.push(`snapshot ${name} could not be read (${error.message}); kept as ${path.basename(keptAs)}`);
        }
      }
      return { snapshots, warnings };
    },
  });
}

// Summary: writePictureFile shall write a picture, given as base64, to `filePath`, after it makes the folder of the file.
// Spec: IMPS-41
// @purity non-pure
function writePictureFile(filePath, base64) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.from(base64, "base64"));
}

// Summary: filePathIn shall return the path of the file `fileName` in `folder`.
// Why: The Use Cases join no path themselves (CA: a Use Case imports no Node I/O module); they get this function as a port.
// @purity pure
function filePathIn(folder, fileName) {
  return path.join(folder, fileName);
}

// Summary: writePictureFileIn shall write a picture, given as base64, to the file `fileName` in `folder`, and return its path.
// Spec: IMPS-41
// @purity non-pure
function writePictureFileIn(folder, fileName, base64) {
  const filePath = filePathIn(folder, fileName);
  writePictureFile(filePath, base64);
  return filePath;
}

// Summary: mtimeMsOrNull shall return the modified time of `filePath` in ms, or null when the file does not exist (any more).
// @purity non-pure
function mtimeMsOrNull(filePath) {
  try {
    return fs.statSync(filePath).mtimeMs;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Summary: readUnloadCopyFolder shall make `folder` and return every name in it, the copies in it with their modified times, and
// the modified time of `boardPath`, or null when `boardPath` does not exist.
// Spec: FR-161, IMPS-592, IMPS-761
// Why: It reads everything once, before the caller decides, so the decision sees one state of the disk. `names` holds the other
// files too, so a new copy never takes the name of a file of the user.
// @purity non-pure
function readUnloadCopyFolder(folder, boardPath) {
  fs.mkdirSync(folder, { recursive: true });
  const names = namesIn(folder);
  const copies = names.filter(isUnloadCopyName)
    .map((name) => ({ name, mtimeMs: mtimeMsOrNull(path.join(folder, name)) }))
    .filter((copy) => copy.mtimeMs !== null);
  return { names, copies, boardMtimeMs: mtimeMsOrNull(boardPath) };
}

// Summary: deleteExpiredUnloadCopies shall delete the copies in `folder` that are older than 14 days at `nowMs`, and return the
// names of the copies that it could not delete.
// Spec: FR-1252, IMPS-762
// Why: A copy that the system cannot delete now (a scanner or an editor holds it) stays until the next write or start; one such
// copy never stops the other deletions, the write of the new copy, or the start.
// @purity non-pure
function deleteExpiredUnloadCopies(folder, nowMs) {
  const undeletedNames = [];
  for (const name of namesIn(folder).filter(isUnloadCopyName)) {
    const filePath = path.join(folder, name);
    try {
      const mtimeMs = mtimeMsOrNull(filePath);
      if (mtimeMs !== null && isUnloadCopyExpired({ mtimeMs, nowMs })) removeFile(filePath);
    } catch {
      undeletedNames.push(name);
    }
  }
  return undeletedNames;
}

module.exports = {
  BOARD_FILE_VERSION,
  TOKEN_PATTERN,
  createFileStore,
  createSnapshotStore,
  createToken,
  dataVersionOf,
  deleteExpiredUnloadCopies,
  filePathIn,
  isUnreadableFile,
  isUnsupportedVersion,
  keepBrokenFile,
  loadBaseline,
  loadBoard,
  loadFiles,
  loadOrCreateToken,
  namesIn,
  pauseMs,
  protectSecretFile,
  readJsonOrNull,
  readTextOrNull,
  readUnloadCopyFolder,
  readVersionedJson,
  saveBaseline,
  saveBoard,
  saveFile,
  uniqueTempPathOf,
  writeFileAtomic,
  writePictureFile,
  writePictureFileIn,
  writeSecretFile,
};
