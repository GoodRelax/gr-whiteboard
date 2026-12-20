"use strict";

// Summary: DataFiles (Adapter) reads and writes the data files of one Board Folder.
// Spec: IMPS-414, IMPS-416, FR-045, IMPS-82, IMPS-143, IMPS-541, IMPS-345, IMPS-346
// Why: The paths of the Data Root live in board-folder.js (`dataLayout`); this file only knows file forms.
// Why: A file with no `v` reads as version 1, and every file that this file writes carries `v` (R-277).

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { AppError } = require("./app-error");

const BOARD_FILE_VERSION = 1;
const BASELINE_FILE_VERSION = 1;
const IMAGE_FILE_VERSION = 1;
const SNAPSHOT_FILE_VERSION = 1;
const TOKEN_BYTES = 18;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

// Temporary: server.js, board.js and setup.js of 0.7.15 still read one flat folder.
// Until: wb-host moves them to `dataLayout` of board-folder.js (0.8.0 step 4a).
// @purity pure
function dataPaths(dataDir) {
  return Object.freeze({
    board: path.join(dataDir, "board.json"),
    token: path.join(dataDir, "token.txt"),
    baseline: path.join(dataDir, "baseline.json"),
    cert: path.join(dataDir, "cert.pem"),
    key: path.join(dataDir, "key.pem"),
    certInfo: path.join(dataDir, "cert-info.json"),
    ca: path.join(dataDir, "ca.crt"),
    caKey: path.join(dataDir, "ca-key.pem"),
    files: path.join(dataDir, "files"),
    snapshots: path.join(dataDir, "snapshots"),
  });
}

// Why: A temporary file first, so a crash never leaves half a file.
// @purity non-pure
function writeFileAtomic(filePath, text) {
  const temp = `${filePath}.tmp`;
  fs.writeFileSync(temp, text, "utf8");
  fs.renameSync(temp, filePath);
}

// @purity semi-pure-mutable
function readJsonOrNull(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    return null;
  }
}

// Summary: dataVersionOf shall return the `v` of a parsed data file, and 1 when `v` is missing (R-277).
// Spec: IMPS-542, IMPS-345, IMPS-346
// Why: A `v` above `knownVersion` throws UnsupportedDataVersion, and the caller leaves the file as it is.
// Why: A `v` that is not a positive integer throws a plain Error, so the caller treats the file as broken.
// @purity pure
function dataVersionOf(data, knownVersion, fileName) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not a JSON object");
  if (data.v === undefined) return 1;
  if (!Number.isInteger(data.v) || data.v < 1) throw new Error(`bad v ${JSON.stringify(data.v)}`);
  if (data.v > knownVersion) {
    throw new AppError("UnsupportedDataVersion", 500, `${fileName} has v ${data.v}; this version reads up to v ${knownVersion}`, {
      file: fileName, found: data.v, known: knownVersion,
    });
  }
  return data.v;
}

// @purity pure
function isUnsupportedVersion(error) {
  return Boolean(error && error.code === "UnsupportedDataVersion");
}

// Summary: readVersionedJson shall return { data } for a good file, { data: null } for a file it cannot open, or { broken } for a bad file.
// Why: UnsupportedDataVersion is thrown, so a newer file is never renamed or overwritten (FR-771).
// Spec: IMPS-345, IMPS-346
// @purity semi-pure-mutable
function readVersionedJson(filePath, knownVersion) {
  let text;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    return { data: null };
  }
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
// Spec: IMPS-154, IMPS-416
// @purity non-pure
function keepBrokenFile(filePath, nowMs) {
  const keptAs = `${filePath}.broken-${nowMs}`;
  try {
    fs.renameSync(filePath, keptAs);
  } catch (error) {
    return null;
  }
  return path.basename(keptAs);
}

// Summary: loadBoard shall return { elements, warning }; a broken file is kept aside, and the Board starts empty.
// Spec: IMPS-416, IMPS-417, IMPS-418, IMPS-345
// @purity non-pure
function loadBoard(filePath, nowMs) {
  const read = readVersionedJson(filePath, BOARD_FILE_VERSION);
  if (read.data === null) return { elements: [], warning: null };
  if (read.data && Array.isArray(read.data.elements)) return { elements: read.data.elements, warning: null };
  const reason = read.broken || "no elements array";
  const keptAs = keepBrokenFile(filePath, nowMs);
  return { elements: [], warning: `board.json could not be read (${reason}); kept as ${keptAs}` };
}

// Spec: IMPS-414, IMPS-541
// @purity non-pure
function saveBoard(filePath, elements) {
  writeFileAtomic(filePath, JSON.stringify({ v: BOARD_FILE_VERSION, elements }));
}

// Summary: loadBaseline shall return the items of baseline.json, or null when the file is missing or broken.
// Spec: IMPS-72
// @purity semi-pure-mutable
function loadBaseline(filePath) {
  const read = readVersionedJson(filePath, BASELINE_FILE_VERSION);
  return read.data && Array.isArray(read.data.items) ? read.data.items : null;
}

// Spec: IMPS-72, IMPS-541
// @purity non-pure
function saveBaseline(filePath, items) {
  writeFileAtomic(filePath, JSON.stringify({ v: BASELINE_FILE_VERSION, items }));
}

// Why: The Token stays the same across restarts, so a page that is open can connect again.
// Spec: FR-045, IMPS-420
// @purity non-pure
function loadOrCreateToken(filePath) {
  try {
    const token = fs.readFileSync(filePath, "utf8").trim();
    if (TOKEN_PATTERN.test(token)) return token;
  } catch (error) {
    // Why: No Token yet; a new one is made below.
  }
  const token = crypto.randomBytes(TOKEN_BYTES).toString("base64url");
  writeFileAtomic(filePath, token + "\n");
  return token;
}

// Summary: loadFiles shall return every file object in `filesDir` without `v`, and the caller checks them (board-files.js).
// Spec: IMPS-83, IMPS-345
// Why: A broken file is skipped, as in 0.7.15.
// @purity semi-pure-mutable
function loadFiles(filesDir) {
  let names = [];
  try {
    names = fs.readdirSync(filesDir).filter((name) => name.endsWith(".json"));
  } catch (error) {
    return [];
  }
  const files = [];
  for (const name of names) {
    const read = readVersionedJson(path.join(filesDir, name), IMAGE_FILE_VERSION);
    if (!read.data) continue;
    const file = { ...read.data };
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
  writeFileAtomic(path.join(filesDir, `${file.id}.json`), JSON.stringify({ v: IMAGE_FILE_VERSION, ...file }));
}

// Summary: pathsOfInput shall turn a folder name of 0.7.15 or a `pathsOf` function into a `pathsOf` function.
// Temporary: server.js of 0.7.15 passes a folder name. Until: wb-host passes `pathsOf` (0.8.0 step 4a).
// @purity pure
function pathsOfInput(input, key) {
  if (typeof input === "function") return input;
  const fixed = Object.freeze({ [key]: input });
  return () => fixed;
}

// Summary: createFileStore shall read and write the image files of a Board through `pathsOf().files`.
// Spec: IMPS-82
// Why: The store reads the folder at each call, so a renamed Board Folder is used at once (ADR-013).
// @purity non-pure
function createFileStore(pathsOf) {
  const filesDirOf = pathsOfInput(pathsOf, "files");
  return Object.freeze({
    // @purity semi-pure-mutable
    readAll() {
      return loadFiles(filesDirOf().files);
    },
    // @purity non-pure
    write(file) {
      saveFile(filesDirOf().files, file);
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
  const snapshotsDirOf = pathsOfInput(pathsOf, "snapshots");
  const dirOf = () => snapshotsDirOf().snapshots;
  const fileOf = (opId) => path.join(dirOf(), `${opId}.json`);
  return Object.freeze({
    // @purity non-pure
    write(opId, data) {
      fs.mkdirSync(dirOf(), { recursive: true });
      writeFileAtomic(fileOf(opId), JSON.stringify({ v: SNAPSHOT_FILE_VERSION, ...data }));
    },
    // @purity semi-pure-mutable
    read(opId) {
      const data = JSON.parse(fs.readFileSync(fileOf(opId), "utf8"));
      dataVersionOf(data, SNAPSHOT_FILE_VERSION, `${opId}.json`);
      return data;
    },
    // @purity non-pure
    remove(opId) {
      fs.rmSync(fileOf(opId), { force: true });
    },
    // Why: The last opId given out, so an undone opId is not given again after a restart (R-023).
    // @purity semi-pure-mutable
    readLastOpId() {
      const data = readVersionedJson(path.join(dirOf(), LAST_OP_ID_NAME), SNAPSHOT_FILE_VERSION).data;
      return data && Number.isInteger(data.opId) && data.opId > 0 ? data.opId : 0;
    },
    // @purity non-pure
    writeLastOpId(opId) {
      fs.mkdirSync(dirOf(), { recursive: true });
      writeFileAtomic(path.join(dirOf(), LAST_OP_ID_NAME), JSON.stringify({ v: SNAPSHOT_FILE_VERSION, opId }));
    },
    // Summary: readAll shall rename a file that cannot be read to <name>.broken-<ms> (IMPS-151).
    // Why: A file of a newer version throws UnsupportedDataVersion and stays as it is (FR-771).
    // @purity non-pure
    readAll() {
      const snapshotsDir = dirOf();
      let names = [];
      try {
        names = fs.readdirSync(snapshotsDir).filter((name) => SNAPSHOT_NAME.test(name));
      } catch (error) {
        return { snapshots: [], warnings: [] };
      }
      const snapshots = [];
      const warnings = [];
      for (const name of names) {
        const filePath = path.join(snapshotsDir, name);
        try {
          const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
          dataVersionOf(data, SNAPSHOT_FILE_VERSION, name);
          const opId = Number(SNAPSHOT_NAME.exec(name)[1]);
          if (data.opId !== opId || !Array.isArray(data.elements) || !Array.isArray(data.changed)) {
            throw new Error("not a snapshot");
          }
          snapshots.push(data);
        } catch (error) {
          if (isUnsupportedVersion(error)) throw error;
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

module.exports = {
  BOARD_FILE_VERSION,
  TOKEN_PATTERN,
  createFileStore,
  createSnapshotStore,
  dataPaths,
  dataVersionOf,
  isUnsupportedVersion,
  keepBrokenFile,
  loadBaseline,
  loadBoard,
  loadFiles,
  loadOrCreateToken,
  readJsonOrNull,
  readVersionedJson,
  saveBaseline,
  saveBoard,
  saveFile,
  writeFileAtomic,
};
