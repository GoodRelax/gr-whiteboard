"use strict";

// Summary: BoardFolder (Adapter) keeps the paths of the Data Root, the Board Folders, the forwards, and the catalog of stored Boards.
// Spec: IMPS-536, IMPS-538, IMPS-274, IMPS-279, FR-208, IMPS-332, IMPS-333, ADR-013, ADR-021
// Why: `createBoardCatalog` is the one place that knows `meta.json` and `aliases.json`.
// Why: Every step is synchronous and never awaits, so two lifecycle requests never interleave (ADR-013).

const fs = require("fs");
const path = require("path");
const { AppError } = require("./app-error");
const {
  isUnsupportedVersion, keepBrokenFile, loadOrCreateToken, readVersionedJson, writeFileAtomic,
} = require("./data-files");

const META_FILE_VERSION = 1;
const ALIASES_FILE_VERSION = 1;
const DATA_VERSION = 2;
// Spec: IMPS-279
const FORWARD_LIFETIME_MS = 30 * 24 * 3600 * 1000;
// Why: In spike S7, a virus scanner held a file of the folder for up to 176 ms. Five tries cover 400 ms; three cover only 200 ms.
// Spec: IMPS-277, ADR-013
const FOLDER_MOVE_TRIES = 5;
// Spec: IMPS-277
const FOLDER_MOVE_GAP_MS = 100;
const LINE_HEIGHT_MIN = 1;
const LINE_HEIGHT_MAX = 3;

// Summary: boardFolderPaths shall return every path inside one Board Folder.
// Spec: FR-203
// @purity pure
function boardFolderPaths(folder) {
  return Object.freeze({
    folder,
    meta: path.join(folder, "meta.json"),
    token: path.join(folder, "token.txt"),
    board: path.join(folder, "board.json"),
    baseline: path.join(folder, "baseline.json"),
    sends: path.join(folder, "sends.json"),
    svgLinks: path.join(folder, "svg-links.json"),
    files: path.join(folder, "files"),
    snapshots: path.join(folder, "snapshots"),
    exports: path.join(folder, "exports"),
  });
}

// Summary: lanFolderPaths shall return the CA and certificate paths of the LAN folder (as 0.7.15).
// Spec: FR-155, IMPS-539
// @purity pure
function lanFolderPaths(folder) {
  return Object.freeze({
    folder,
    ca: path.join(folder, "ca.crt"),
    caKey: path.join(folder, "ca-key.pem"),
    cert: path.join(folder, "cert.pem"),
    key: path.join(folder, "key.pem"),
    certInfo: path.join(folder, "cert-info.json"),
  });
}

// Summary: dataLayout shall return every path of the Data Root in one place.
// Spec: IMPS-536, IMPS-538, IMPS-539, FR-287, FR-288
// @purity pure
function dataLayout(dataRoot) {
  const root = path.resolve(dataRoot);
  const boards = path.join(root, "boards");
  const archive = path.join(root, "archive");
  const trash = path.join(root, ".trash");
  const migrating = path.join(root, "migrating");
  return Object.freeze({
    root,
    dataVersion: path.join(root, "data-version.json"),
    migrationLock: path.join(root, "migration.lock"),
    migrating,
    migratingReady: path.join(migrating, "ready.json"),
    migratingBoards: path.join(migrating, "boards"),
    migratingLan: path.join(migrating, "lan"),
    trash,
    serverLog: path.join(root, "server.log"),
    debugLog: path.join(root, "debug.log"),
    debugLogOld: path.join(root, "debug.1.log"),
    aliases: path.join(root, "aliases.json"),
    lan: lanFolderPaths(path.join(root, "lan")),
    boards,
    archive,
    oldBoard: path.join(root, "board"),
    boardMigrated: path.join(root, "board.migrated"),
    // @purity pure
    boardFolder(id) {
      return path.join(boards, id);
    },
    // @purity pure
    archiveFolder(id) {
      return path.join(archive, id);
    },
    // @purity pure
    trashFolder(id, nowMs) {
      return path.join(trash, `${id}-${nowMs}`);
    },
  });
}

// Summary: pauseMs shall block the thread for `ms` milliseconds with no busy loop.
// Why: A lifecycle step never awaits (ADR-013), so a wait between rename tries must be synchronous.
// @purity non-pure
function pauseMs(ms) {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Summary: moveBoardFolder shall rename the folder `from` to `to`, with up to FOLDER_MOVE_TRIES tries, FOLDER_MOVE_GAP_MS apart.
// Spec: IMPS-274, IMPS-277, ADR-013
// Why: A target that exists fails at once and is never overwritten; a missing source fails at once too.
// Why: The error is `FolderMoveFailed`; the caller maps it to its own code (for example `RenameFailed`).
// @purity non-pure
function moveBoardFolder(from, to, options = {}) {
  const rename = options.renameSync || fs.renameSync;
  const pause = options.pauseMs || pauseMs;
  const tries = options.tries || FOLDER_MOVE_TRIES;
  if (!fs.existsSync(from)) throw new AppError("FolderMoveFailed", 500, "the folder to move does not exist", { tries: 0 });
  if (fs.existsSync(to)) throw new AppError("FolderMoveFailed", 500, "the target folder exists", { tries: 0 });
  fs.mkdirSync(path.dirname(to), { recursive: true });
  let lastError = null;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    try {
      rename(from, to);
      return { tries: attempt };
    } catch (error) {
      lastError = error;
      if (attempt < tries) pause(FOLDER_MOVE_GAP_MS);
    }
  }
  throw new AppError("FolderMoveFailed", 500, `the folder could not be moved (${lastError && lastError.code})`, { tries });
}

// Summary: removeFolderQuietly shall remove a folder and report false instead of throwing.
// @purity non-pure
function removeFolderQuietly(folder) {
  try {
    fs.rmSync(folder, { recursive: true, force: true });
    return true;
  } catch (error) {
    return false;
  }
}

// Summary: metaRecord shall return the stored form of `meta.json` from a catalog entry.
// Spec: IMPS-536, IMPS-541
// @purity pure
function metaRecord(entry) {
  const meta = { v: META_FILE_VERSION, id: entry.id, title: entry.title, createdMs: entry.createdMs, lastUsedMs: entry.lastUsedMs };
  if (entry.lineHeight !== undefined) meta.lineHeight = entry.lineHeight;
  return meta;
}

// Summary: isLineHeight shall be true for a line height from 1.0 to 3.0.
// Spec: FR-319
// @purity pure
function isLineHeight(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= LINE_HEIGHT_MIN && value <= LINE_HEIGHT_MAX;
}

// Summary: metaFields shall return the good fields of a parsed `meta.json`, with the folder name as a fallback.
// @purity pure
function metaFields(data, id, nowMs) {
  const meta = data && typeof data === "object" ? data : {};
  const fields = {
    id,
    title: typeof meta.title === "string" && meta.title.length > 0 ? meta.title : id,
    createdMs: Number.isFinite(meta.createdMs) ? meta.createdMs : nowMs,
    lastUsedMs: Number.isFinite(meta.lastUsedMs) ? meta.lastUsedMs : nowMs,
  };
  if (isLineHeight(meta.lineHeight)) fields.lineHeight = meta.lineHeight;
  return fields;
}

// Summary: liveForwards shall return the forwards whose 30 days have not ended.
// Spec: FR-678
// @purity pure
function liveForwards(forwards, nowMs) {
  return forwards.filter((forward) => forward.expiresAtMs > nowMs);
}

// Summary: forwardsAfterRename shall return the forwards after a rename from `oldId` to `newId`.
// Spec: IMPS-273, FR-681
// Why: A chain a to b to c keeps only a to c, and a forward from the new ID goes, because the new ID is now a Board.
// @purity pure
function forwardsAfterRename(forwards, oldId, newId, nowMs) {
  const kept = forwards
    .filter((forward) => forward.oldId !== newId && forward.oldId !== oldId)
    .map((forward) => (forward.newId === oldId ? { ...forward, newId } : forward));
  kept.push({ oldId, newId, expiresAtMs: nowMs + FORWARD_LIFETIME_MS });
  return kept;
}

// Summary: isForwardRecord shall be true for a forward with two ID texts and a time.
// @purity pure
function isForwardRecord(forward) {
  return Boolean(forward) && typeof forward.oldId === "string" && typeof forward.newId === "string"
    && Number.isFinite(forward.expiresAtMs);
}

// Summary: listFolderNames shall return the names of the folders inside `parent`, or none when `parent` is missing.
// @purity semi-pure-mutable
function listFolderNames(parent) {
  try {
    return fs.readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name)
      .sort();
  } catch (error) {
    return [];
  }
}

// Summary: createBoardCatalog shall keep the `meta.json` and the Token of every stored Board in memory from the start.
// Spec: IMPS-332, IMPS-333, ADR-021
// Why: `clock` is a function that returns epoch ms; tests pass a fixed one.
// Why: Each change writes the file first and then the memory, in one synchronous step, so both always agree.
// @purity non-pure
function createBoardCatalog(dataRoot, clock, options = {}) {
  const layout = dataLayout(dataRoot);
  const moveOptions = options.moveOptions || {};
  const entries = new Map();
  const warnings = [];
  let forwards = [];

  // Spec: IMPS-538, IMPS-541
  // @purity non-pure
  function writeForwards(next) {
    fs.mkdirSync(layout.root, { recursive: true });
    writeFileAtomic(layout.aliases, JSON.stringify({ v: ALIASES_FILE_VERSION, forwards: next }));
    forwards = next;
  }

  // @purity non-pure
  function writeMeta(folder, entry) {
    writeFileAtomic(boardFolderPaths(folder).meta, JSON.stringify(metaRecord(entry)));
  }

  // Spec: IMPS-345, IMPS-346
  // @purity non-pure
  function readEntry(id, folder, archived) {
    const paths = boardFolderPaths(folder);
    const nowMs = clock();
    let data = null;
    let isUnsupported = false;
    try {
      const read = readVersionedJson(paths.meta, META_FILE_VERSION);
      if (read.broken) {
        const keptAs = keepBrokenFile(paths.meta, nowMs);
        warnings.push(`meta.json of board ${id} could not be read (${read.broken}); kept as ${keptAs}`);
      }
      data = read.data || null;
    } catch (error) {
      if (!isUnsupportedVersion(error)) throw error;
      isUnsupported = true;
      warnings.push(`board ${id} comes from a newer version (${error.message})`);
    }
    const fields = metaFields(data, id, nowMs);
    const isMetaMissing = data === null && !fs.existsSync(paths.meta);
    if (!isUnsupported && (isMetaMissing || (data !== null && data.id !== id))) {
      try {
        writeMeta(folder, fields);
      } catch (error) {
        warnings.push(`meta.json of board ${id} could not be written (${error.code || "error"})`);
      }
    }
    const token = loadOrCreateToken(paths.token);
    return Object.freeze({ ...fields, token, archived, folder, isUnsupported });
  }

  // Spec: IMPS-282
  // @purity non-pure
  function readForwards() {
    const read = readVersionedJson(layout.aliases, ALIASES_FILE_VERSION);
    if (read.broken) {
      const keptAs = keepBrokenFile(layout.aliases, clock());
      warnings.push(`aliases.json could not be read (${read.broken}); kept as ${keptAs}`);
      return [];
    }
    const list = read.data && Array.isArray(read.data.forwards) ? read.data.forwards : [];
    return list.filter(isForwardRecord).map((forward) => ({
      oldId: forward.oldId, newId: forward.newId, expiresAtMs: forward.expiresAtMs,
    }));
  }

  // Summary: purgeTrash shall remove the `.trash` folders that a delete could not finish (4.4.5 of the spec).
  // @purity non-pure
  function purgeTrash() {
    for (const name of listFolderNames(layout.trash)) removeFolderQuietly(path.join(layout.trash, name));
  }

  // @purity semi-pure-mutable
  function forwardOf(id, nowMs) {
    return liveForwards(forwards, nowMs).find((forward) => forward.oldId === id) || null;
  }

  // Summary: clashOf shall return the BoardExists details for an ID that a Board, an archived Board, or a live forward uses.
  // Spec: FR-208, IMPS-283, FR-681
  // @purity semi-pure-mutable
  function clashOf(id, exceptBoardId) {
    const entry = entries.get(id);
    if (entry && entry.id !== exceptBoardId) {
      return entry.archived ? { id, title: entry.title, archived: true } : { id, title: entry.title };
    }
    const forward = forwardOf(id, clock());
    if (forward && forward.newId !== exceptBoardId) {
      const target = entries.get(forward.newId);
      return { id, title: target ? target.title : forward.newId };
    }
    return null;
  }

  // @purity non-pure
  function throwIfClash(id, exceptBoardId) {
    const clash = clashOf(id, exceptBoardId);
    if (clash) throw new AppError("BoardExists", 409, `the id ${id} is in use`, clash);
  }

  // @purity semi-pure-mutable
  function entryOrThrow(id) {
    const entry = entries.get(id);
    if (!entry) throw new AppError("NoSuchBoard", 404, `no board ${id}`);
    return entry;
  }

  // @purity non-pure
  function loadAll() {
    purgeTrash();
    forwards = readForwards();
    try {
      dropExpired();
    } catch (error) {
      forwards = liveForwards(forwards, clock());
      warnings.push(`aliases.json could not be written (${error.code || "error"})`);
    }
    for (const id of listFolderNames(layout.boards)) entries.set(id, readEntry(id, layout.boardFolder(id), false));
    for (const id of listFolderNames(layout.archive)) {
      if (!entries.has(id)) entries.set(id, readEntry(id, layout.archiveFolder(id), true));
    }
  }

  // Summary: dropExpired shall remove the ended forwards from `aliases.json` (at the start and at each rename).
  // Spec: IMPS-282
  // @purity non-pure
  function dropExpired() {
    const live = liveForwards(forwards, clock());
    if (live.length === forwards.length) return 0;
    const dropped = forwards.length - live.length;
    writeForwards(live);
    return dropped;
  }

  loadAll();

  return Object.freeze({
    layout,
    // Summary: list shall return every stored and archived Board, sorted by ID, each with `archived`.
    // @purity semi-pure-mutable
    list() {
      return [...entries.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    // @purity semi-pure-mutable
    get(id) {
      return entries.get(id) || null;
    },
    // Summary: resolve shall return { entry, movedFrom } for an ID or a live forward, or null.
    // Spec: IMPS-279, FR-678
    // Why: A forward to an archived Board resolves to nothing; the archived ID itself resolves with `archived`.
    // @purity semi-pure-mutable
    resolve(id) {
      const entry = entries.get(id);
      if (entry) return { entry, movedFrom: null };
      const forward = forwardOf(id, clock());
      const target = forward ? entries.get(forward.newId) : null;
      if (!target || target.archived) return null;
      return { entry: target, movedFrom: id };
    },
    // Summary: pathsOf shall return the current paths of the Board Folder of `id`.
    // Spec: ADR-013
    // @purity semi-pure-mutable
    pathsOf(id) {
      return boardFolderPaths(entryOrThrow(id).folder);
    },
    // Summary: add shall make the Board Folder, the Token, and `meta.json` of a new Board, and keep the entry in memory.
    // Spec: FR-203, FR-208, IMPS-283
    // Why: The folder is made with `mkdirSync` without `recursive`, so a clash fails at once (4.4.5 of the spec).
    // Why: The caller checks the ID rule (FR-201) and the limit of 50 stored Boards (FR-685).
    // @purity non-pure
    add(meta) {
      const id = meta.id;
      throwIfClash(id, null);
      const nowMs = clock();
      const folder = layout.boardFolder(id);
      fs.mkdirSync(layout.boards, { recursive: true });
      fs.mkdirSync(folder);
      try {
        const fields = metaFields({ title: meta.title, lineHeight: meta.lineHeight, createdMs: nowMs, lastUsedMs: nowMs }, id, nowMs);
        const token = loadOrCreateToken(boardFolderPaths(folder).token);
        writeMeta(folder, fields);
        const entry = Object.freeze({ ...fields, token, archived: false, folder, isUnsupported: false });
        entries.set(id, entry);
        return entry;
      } catch (error) {
        removeFolderQuietly(folder);
        throw error;
      }
    },
    // Summary: update shall change `title`, `lastUsedMs`, or `lineHeight` of a Board in the file and in memory.
    // Spec: IMPS-333
    // @purity non-pure
    update(id, patch) {
      const entry = entryOrThrow(id);
      if (entry.isUnsupported) throw new AppError("UnsupportedDataVersion", 500, `board ${id} comes from a newer version`);
      const next = { ...entry };
      if (typeof patch.title === "string" && patch.title.length > 0) next.title = patch.title;
      if (Number.isFinite(patch.lastUsedMs)) next.lastUsedMs = patch.lastUsedMs;
      if (isLineHeight(patch.lineHeight)) next.lineHeight = patch.lineHeight;
      writeMeta(entry.folder, next);
      const frozen = Object.freeze(next);
      entries.set(id, frozen);
      return frozen;
    },
    // Summary: rename shall add the forward, move the Board Folder, and write `meta.json`, in one synchronous step.
    // Spec: IMPS-273, IMPS-274, FR-668, IMPS-277, FR-675, IMPS-278, FR-681, IMPS-345
    // Why: The caller saves the Board first (FR-206); a failed move takes the forward back and replies RenameFailed.
    // @purity non-pure
    rename(oldId, newId) {
      const entry = entryOrThrow(oldId);
      if (entry.archived) throw new AppError("NoSuchBoard", 404, `board ${oldId} is archived`);
      if (entry.isUnsupported) throw new AppError("UnsupportedDataVersion", 500, `board ${oldId} comes from a newer version`);
      if (oldId === newId) return entry;
      throwIfClash(newId, oldId);
      const before = forwards;
      const nowMs = clock();
      writeForwards(forwardsAfterRename(liveForwards(forwards, nowMs), oldId, newId, nowMs));
      const folder = layout.boardFolder(newId);
      try {
        moveBoardFolder(entry.folder, folder, moveOptions);
      } catch (error) {
        writeForwards(before);
        throw new AppError("RenameFailed", 500, "the board folder could not be renamed; nothing changed", error.details);
      }
      const next = Object.freeze({ ...entry, id: newId, folder });
      try {
        writeMeta(folder, next);
      } catch (error) {
        moveBoardFolder(folder, entry.folder, moveOptions);
        writeForwards(before);
        throw new AppError("RenameFailed", 500, "meta.json could not be written; nothing changed");
      }
      entries.delete(oldId);
      entries.set(newId, next);
      return next;
    },
    // Summary: archive shall move the Board Folder to `<Data Root>/archive/<id>/`.
    // Spec: FR-711
    // @purity non-pure
    archive(id) {
      const entry = entryOrThrow(id);
      if (entry.archived) return entry;
      const folder = layout.archiveFolder(id);
      moveBoardFolder(entry.folder, folder, moveOptions);
      const next = Object.freeze({ ...entry, archived: true, folder });
      entries.set(id, next);
      return next;
    },
    // Summary: restore shall move an archived Board Folder back to `<Data Root>/boards/<id>/`.
    // Spec: FR-216
    // Why: The caller checks the limit of 50 stored Boards (FR-685).
    // @purity non-pure
    restore(id) {
      const entry = entryOrThrow(id);
      if (!entry.archived) throw new AppError("BoardExists", 409, `board ${id} is not archived`, { id, title: entry.title });
      const folder = layout.boardFolder(id);
      moveBoardFolder(entry.folder, folder, moveOptions);
      const next = Object.freeze({ ...entry, archived: false, folder });
      entries.set(id, next);
      return next;
    },
    // Summary: remove shall move the Board Folder to `.trash/`, remove it, and drop the forwards to the Board.
    // Spec: IMPS-296, FR-712
    // Why: The move comes first, so a lock of another program leaves a whole Board, never a half-deleted one.
    // @purity non-pure
    remove(id) {
      const entry = entryOrThrow(id);
      const trashFolder = layout.trashFolder(id, clock());
      moveBoardFolder(entry.folder, trashFolder, moveOptions);
      entries.delete(id);
      const kept = forwards.filter((forward) => forward.newId !== id && forward.oldId !== id);
      if (kept.length !== forwards.length) {
        try {
          writeForwards(kept);
        } catch (error) {
          forwards = kept;
          warnings.push(`aliases.json could not be written after the delete of ${id}`);
        }
      }
      return { isRemovedNow: removeFolderQuietly(trashFolder) };
    },
    // Summary: addForward shall add a forward from `oldId` to `newId` for 30 days and write `aliases.json`.
    // Spec: IMPS-273, IMPS-538
    // @purity non-pure
    addForward(oldId, newId) {
      const nowMs = clock();
      writeForwards(forwardsAfterRename(liveForwards(forwards, nowMs), oldId, newId, nowMs));
    },
    // Summary: forwardsTo shall return the live forwards to `id`.
    // @purity semi-pure-mutable
    forwardsTo(id) {
      return liveForwards(forwards, clock()).filter((forward) => forward.newId === id);
    },
    dropExpired,
    // Summary: takeWarnings shall return and clear the warnings of the files that could not be read.
    // Why: The caller sends each one as BoardWarning (FR-855).
    // @purity non-pure
    takeWarnings() {
      return warnings.splice(0, warnings.length);
    },
  });
}

module.exports = {
  DATA_VERSION,
  FOLDER_MOVE_GAP_MS,
  FOLDER_MOVE_TRIES,
  FORWARD_LIFETIME_MS,
  boardFolderPaths,
  createBoardCatalog,
  dataLayout,
  forwardsAfterRename,
  lanFolderPaths,
  liveForwards,
  moveBoardFolder,
  pauseMs,
  removeFolderQuietly,
};
