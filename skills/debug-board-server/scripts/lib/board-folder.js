"use strict";

// Summary: BoardFolder (Adapter) keeps the paths of the Data Root, the Board Folders, the Board ID Redirects, and the catalog of stored Boards.
// Spec: IMPS-536, IMPS-538, IMPS-274, IMPS-279, FR-208, IMPS-332, IMPS-333, ADR-013, ADR-021
// Why: `createBoardCatalog` is the one place that knows `meta.json` and `board-id-redirects.json`.
// Why: Every step is synchronous and never awaits, so two lifecycle requests never interleave (ADR-013).

const fs = require("fs");
const path = require("path");
const { AppError } = require("./app-error");
const { isBoardId } = require("./board-id");
const { liveRedirects, redirectsAfterRename } = require("./board-id-redirect");
const { FOLDER_MOVE_GAP_MS, FOLDER_MOVE_TRIES } = require("./board-lifecycle");
const { isLineHeight } = require("./request-rules");
const {
  createToken, deleteExpiredUnloadCopies, isUnreadableFile, isUnsupportedVersion, keepBrokenFile, loadOrCreateToken, pauseMs,
  readVersionedJson, writeFileAtomic,
} = require("./board-folder-file-store");
const { removeTree } = require("./file-tree");

const META_FILE_VERSION = 1;
const REDIRECTS_FILE_VERSION = 1;
const DATA_VERSION = 2;
// Spec: IMPS-744
const CERT_RECORD_NAME = "cert-record.json";
const FORMER_CERT_RECORD_NAME = "cert-info.json";
// Why: A time in milliseconds has 13 digits until the year 2286, so a name with a year or a small number is of somebody else.
const DELETING_NAME = /^(.+)-[0-9]{13}$/;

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
    unloadCopies: path.join(folder, "unload-copies"),
  });
}

// Summary: lanFolderPaths shall return the CA and certificate paths of the LAN folder (as 0.7.15), with `cert-record.json`.
// Spec: FR-155, IMPS-539, IMPS-744, IMPS-746
// Why: `formerCertRecord` is the former name `cert-info.json` (0.7.x and the builds of 0.8.0 before the rename); a reader takes it
// only while `cert-record.json` is missing.
// @purity pure
function lanFolderPaths(folder) {
  return Object.freeze({
    folder,
    ca: path.join(folder, "ca.crt"),
    caKey: path.join(folder, "ca-key.pem"),
    cert: path.join(folder, "cert.pem"),
    key: path.join(folder, "key.pem"),
    certRecord: path.join(folder, CERT_RECORD_NAME),
    formerCertRecord: path.join(folder, FORMER_CERT_RECORD_NAME),
  });
}

// Summary: dataRootPaths shall return every path of the Data Root in one place.
// Spec: IMPS-536, IMPS-538, IMPS-539, FR-287, FR-288
// @purity pure
function dataRootPaths(dataRoot) {
  const root = path.resolve(dataRoot);
  const boards = path.join(root, "boards");
  const archive = path.join(root, "archive");
  const deleting = path.join(root, ".deleting");
  // Why: The Data Root may be a folder of the user, so the working folder has a name and a mark that only this plugin gives.
  const migrating = path.join(root, ".grwb-migrating");
  return Object.freeze({
    root,
    dataVersion: path.join(root, "data-version.json"),
    migrationLock: path.join(root, "migration.lock"),
    migrating,
    migratingMark: path.join(migrating, "made-by-gr-whiteboard"),
    migratingReady: path.join(migrating, "ready.json"),
    migratingBoards: path.join(migrating, "boards"),
    migratingLan: path.join(migrating, "lan"),
    deleting,
    serverLog: path.join(root, "server.log"),
    debugLog: path.join(root, "debug.log"),
    debugLogOld: path.join(root, "debug.1.log"),
    boardIdRedirects: path.join(root, "board-id-redirects.json"),
    lan: lanFolderPaths(path.join(root, "lan")),
    boards,
    archive,
    oldBoard: path.join(root, "board"),
    boardMigrated: path.join(root, "board.migrated"),
    // Spec: IMPS-754, IMPS-755
    vendor: path.join(root, "vendor"),
    // @purity pure
    boardFolder(id) {
      return path.join(boards, id);
    },
    // @purity pure
    archiveFolder(id) {
      return path.join(archive, id);
    },
    // @purity pure
    deletingFolder(id, nowMs) {
      return path.join(deleting, `${id}-${nowMs}`);
    },
  });
}

// Summary: moveBoardFolder shall rename the folder `from` to `to`, with up to FOLDER_MOVE_TRIES tries, FOLDER_MOVE_GAP_MS apart.
// Spec: IMPS-274, IMPS-277, ADR-013, FR-1003, FR-1004, IMPS-556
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

// Summary: removeBoardFolder shall remove a Board Folder and return `{isRemoved: true}`, or `{isRemoved: false, errorCode}`
// with the code of the error that stopped the removal; it never throws.
// Spec: FR-712, FR-1085, IMPS-668
// Why: `token.txt` goes last, so the rest of a removal that was cut still shows that it is of a Board, and the next
// start removes the rest (IMPS-652); the caller tells the code of the cut.
// @purity non-pure
function removeBoardFolder(folder) {
  try {
    const { token } = boardFolderPaths(folder);
    const others = fs.existsSync(folder) ? fs.readdirSync(folder).map((name) => path.join(folder, name)).filter((each) => each !== token) : [];
    for (const each of others) removeTree(each);
    removeTree(folder);
    return { isRemoved: true };
  } catch (error) {
    return { isRemoved: false, errorCode: (error && error.code) || "Error" };
  }
}

// Summary: metaRecord shall return the stored form of `meta.json` from a catalog entry.
// Spec: IMPS-536, IMPS-541
// @purity pure
function metaRecord(entry) {
  const meta = { formatVersion: META_FILE_VERSION, id: entry.id, title: entry.title, createdMs: entry.createdMs, lastUsedMs: entry.lastUsedMs };
  if (entry.lineHeight !== undefined) meta.lineHeight = entry.lineHeight;
  return meta;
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

// Summary: isRedirectRecord shall be true for a redirect with two ID texts and a time.
// @purity pure
function isRedirectRecord(redirect) {
  return Boolean(redirect) && typeof redirect.oldBoardId === "string" && typeof redirect.newBoardId === "string"
    && Number.isFinite(redirect.expiresAtMs);
}

// Summary: listFolderNames shall return the names of the folders inside `parent`, none when `parent` is missing, and
// throw FileUnreadable with the code of the error when `parent` is there but cannot be read.
// Why: An unreadable `boards/` is not a Data Root with no Board (R3: only ENOENT means "missing").
// @purity semi-pure-mutable
function listFolderNames(parent) {
  let entries;
  try {
    entries = fs.readdirSync(parent, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    const name = path.basename(parent);
    throw new AppError("FileUnreadable", 500, `the folder ${name} is there but cannot be read (${error.code})`, { file: name });
  }
  return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort();
}

// Summary: deleteExpiredUnloadCopiesOfDataRoot shall delete the copies older than 14 days at `nowMs` in `unload-copies/` of every
// Board Folder and every archived Board Folder of the Data Root, and return the count of the copies that it could not delete.
// Spec: FR-1252, IMPS-762
// Why: A Board that never loads again still loses its old copies, at the next start of the Board Server. A folder that cannot be
// read is left for the next start; the start goes on.
// @purity non-pure
function deleteExpiredUnloadCopiesOfDataRoot(dataRoot, nowMs) {
  const paths = dataRootPaths(dataRoot);
  let undeletedCount = 0;
  for (const parent of [paths.boards, paths.archive]) {
    let names = [];
    try {
      names = listFolderNames(parent);
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        undeletedCount += deleteExpiredUnloadCopies(boardFolderPaths(path.join(parent, name)).unloadCopies, nowMs).length;
      } catch {
        undeletedCount += 1;
      }
    }
  }
  return undeletedCount;
}

// Summary: createBoardCatalog shall keep the `meta.json` and the Token of every stored Board in memory from the start.
// Spec: IMPS-332, IMPS-333, ADR-021
// Why: `clock` is a function that returns epoch ms; tests pass a fixed one.
// Why: Each change writes the file first and then the memory, in one synchronous step, so both always agree.
// @purity non-pure
function createBoardCatalog(dataRoot, clock, options = {}) {
  const pathsOfDataRoot = dataRootPaths(dataRoot);
  // Why: One try per call; the BoardLifecycleStateMachine counts the tries and waits with the FolderMoveRetryTimer (ADR-013).
  const oneTry = { ...(options.moveOptions || {}), tries: 1 };
  const entries = new Map();
  const warnings = [];
  let redirects = [];
  // Why: True while `board-id-redirects.json` is there and cannot be read; a write would then lose the redirects in it.
  let areRedirectsUnread = false;
  // Why: The Boards whose `meta.json` named another ID: a person copied or renamed the folder by hand.
  const handMadeIds = new Set();

  // Spec: IMPS-538, IMPS-541, FR-041
  // @purity non-pure
  function writeRedirects(wanted) {
    let next = wanted;
    if (areRedirectsUnread) {
      const found = readRedirects();
      if (areRedirectsUnread) throw new AppError("FileUnreadable", 500, "board-id-redirects.json cannot be read; nothing changed");
      next = [...found.filter((redirect) => !wanted.some((each) => each.oldBoardId === redirect.oldBoardId)), ...wanted];
    }
    fs.mkdirSync(pathsOfDataRoot.root, { recursive: true });
    writeFileAtomic(pathsOfDataRoot.boardIdRedirects, JSON.stringify({ formatVersion: REDIRECTS_FILE_VERSION, redirects: next }));
    redirects = next;
  }

  // @purity non-pure
  function writeMeta(folder, entry) {
    writeFileAtomic(boardFolderPaths(folder).meta, JSON.stringify(metaRecord(entry)));
  }

  // Summary: readEntry shall return the entry of one Board Folder; it never throws, so one Board cannot stop the start.
  // Spec: IMPS-345, IMPS-346, FR-041, FR-045, FR-1037, FR-1038
  // Why: An entry with `isUnreadable` has no Token and its files stay as they are; `refresh` reads it again at the next open.
  // @purity non-pure
  function readEntry(id, folder, isArchived) {
    const paths = boardFolderPaths(folder);
    const nowMs = clock();
    let data = null;
    let isUnsupported = false;
    let isUnreadable = false;
    let token = null;
    try {
      const read = readVersionedJson(paths.meta, META_FILE_VERSION);
      if (read.broken) {
        const keptAs = keepBrokenFile(paths.meta, nowMs);
        warnings.push(`meta.json of board ${id} could not be read (${read.broken}); kept as ${keptAs}`);
      }
      data = read.data || null;
    } catch (error) {
      isUnsupported = isUnsupportedVersion(error);
      isUnreadable = !isUnsupported;
      warnings.push(isUnsupported ? `board ${id} comes from a newer version (${error.message})` : `board ${id}: ${error.message}`);
    }
    if (data !== null && data.id !== id) handMadeIds.add(id);
    const fields = metaFields(data, id, nowMs);
    const isMetaMissing = data === null && !fs.existsSync(paths.meta);
    if (!isUnsupported && !isUnreadable && (isMetaMissing || (data !== null && data.id !== id))) {
      try {
        writeMeta(folder, fields);
      } catch (error) {
        warnings.push(`meta.json of board ${id} could not be written (${error.code || "error"})`);
      }
    }
    try {
      token = loadOrCreateToken(paths.token);
    } catch (error) {
      isUnreadable = true;
      warnings.push(`token.txt of board ${id} could not be read (${error.code || "error"})`);
    }
    return Object.freeze({ ...fields, token, isArchived, folder, isUnsupported, isUnreadable });
  }

  // Summary: withOwnToken shall return the entry with a new Token when another Board has its Token already.
  // Spec: FR-1069, FR-1070, IMPS-637
  // Why: A copied folder has the Token of its original, so one link would open two Boards.
  // Why: Without a new Token the Board stays closed, as a Board whose Token cannot be read.
  // @purity non-pure
  function withOwnToken(entry) {
    const owner = entry.token === null ? undefined : [...entries.values()].find((each) => each.id !== entry.id && each.token === entry.token);
    if (!owner) return entry;
    try {
      const token = createToken(boardFolderPaths(entry.folder).token);
      warnings.push(`board ${entry.id} had the link of board ${owner.id}, as a copied folder has; board ${entry.id} has a link of its own now`);
      return Object.freeze({ ...entry, token });
    } catch (error) {
      warnings.push(`board ${entry.id} has the link of board ${owner.id}, and no new token.txt could be written (${error.code || "error"})`);
      return Object.freeze({ ...entry, token: null, isUnreadable: true });
    }
  }

  // Spec: IMPS-282
  // @purity non-pure
  function readRedirects() {
    let read;
    try {
      read = readVersionedJson(pathsOfDataRoot.boardIdRedirects, REDIRECTS_FILE_VERSION);
      if (read.broken) {
        const keptAs = keepBrokenFile(pathsOfDataRoot.boardIdRedirects, clock());
        warnings.push(`board-id-redirects.json could not be read (${read.broken}); kept as ${keptAs}`);
      }
      areRedirectsUnread = false;
    } catch (error) {
      if (!isUnreadableFile(error) && !isUnsupportedVersion(error)) throw error;
      areRedirectsUnread = true;
      warnings.push(error.message);
      return [];
    }
    const list = read.data && Array.isArray(read.data.redirects) ? read.data.redirects : [];
    const good = list.filter(isRedirectRecord);
    // Why: A redirect of a wrong form leads nowhere, so it is left out, and the warning tells it (R3: no silent drop).
    if (good.length < list.length) {
      warnings.push(`board-id-redirects.json had ${list.length - good.length} redirects of a wrong form; they were left out`);
    }
    return good.map((redirect) => ({ oldBoardId: redirect.oldBoardId, newBoardId: redirect.newBoardId, expiresAtMs: redirect.expiresAtMs }));
  }

  // Summary: purgeDeleting shall remove the `.deleting` folders that a delete could not finish (4.4.5 of the spec).
  // Spec: FR-1085, IMPS-652
  // Why: Only a delete gives the name `<Board ID>-<ms>` to a folder with a file of a Board. Any other folder is of somebody else and stays.
  // Why: The rest of a cut delete stays when the folder cannot be read or removed now; the warning tells the code.
  // @purity non-pure
  function purgeDeleting() {
    let names;
    try {
      names = listFolderNames(pathsOfDataRoot.deleting);
    } catch (error) {
      warnings.push(error.message);
      return;
    }
    for (const name of names) {
      const [, id] = DELETING_NAME.exec(name) || [];
      const folder = path.join(pathsOfDataRoot.deleting, name);
      if (!(isBoardId(id) && (isBoardFolder(folder) || isEmptyFolder(folder)))) continue;
      const removal = removeBoardFolder(folder);
      if (!removal.isRemoved) warnings.push(`the rest of the deleted board ${id} could not be removed (${removal.errorCode}); the next start tries again`);
    }
  }

  // @purity semi-pure-mutable
  function redirectOf(id, nowMs) {
    return liveRedirects(redirects, nowMs).find((redirect) => redirect.oldBoardId === id) || null;
  }

  // Summary: clashOf shall return the BoardExists details for an ID that a Board, an archived Board, or a live redirect uses.
  // Spec: FR-208, IMPS-283, FR-681
  // @purity semi-pure-mutable
  function clashOf(id, exceptBoardId) {
    const entry = entries.get(id);
    if (entry && entry.id !== exceptBoardId) {
      return entry.isArchived ? { id, title: entry.title, isArchived: true } : { id, title: entry.title };
    }
    const redirect = redirectOf(id, clock());
    if (redirect && redirect.newBoardId !== exceptBoardId) {
      const target = entries.get(redirect.newBoardId);
      return { id, title: target ? target.title : redirect.newBoardId };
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
    if (!entry) throw new AppError("UnknownBoard", 404, `no board ${id}`);
    return entry;
  }

  // Spec: IMPS-636
  // @purity non-pure
  function loadAll() {
    purgeDeleting();
    redirects = readRedirects();
    try {
      dropExpired();
    } catch (error) {
      redirects = liveRedirects(redirects, clock());
      warnings.push(`board-id-redirects.json could not be written (${error.code || "error"})`);
    }
    const found = new Map();
    for (const id of boardIdsIn(pathsOfDataRoot.boards)) found.set(id, readEntry(id, pathsOfDataRoot.boardFolder(id), false));
    for (const id of boardIdsIn(pathsOfDataRoot.archive)) {
      if (!found.has(id)) found.set(id, readEntry(id, pathsOfDataRoot.archiveFolder(id), true));
    }
    // Why: The originals come first, so the copy gets the new Token and the links of the original live on.
    const originalsFirst = [...found.values()].sort((a, b) => Number(handMadeIds.has(a.id)) - Number(handMadeIds.has(b.id)));
    for (const entry of originalsFirst) entries.set(entry.id, withOwnToken(entry));
  }

  // Summary: isBoardFolder shall be true for a folder with at least one file that only a Board has.
  // Spec: FR-1093
  // @purity semi-pure-mutable
  function isBoardFolder(folder) {
    const paths = boardFolderPaths(folder);
    return [paths.meta, paths.token, paths.board].some((filePath) => fs.existsSync(filePath));
  }

  // @purity semi-pure-mutable
  function isEmptyFolder(folder) {
    try {
      return fs.readdirSync(folder).length === 0;
    } catch (error) {
      return false;
    }
  }

  // Summary: boardIdsIn shall return the names of the Board Folders in `parent`, and warn of every other folder.
  // Spec: FR-201, FR-1092, FR-1093, FR-1094, FR-1095
  // Why: No tool can name a Board with another name, so a copied folder would fill a place of the 50 for ever.
  // Why: A folder of the user in the same place gets no file of a Board, so no tool can delete it as a Board.
  // Why: An empty folder is the rest of a cut, and the next Board with this ID takes it.
  // @purity non-pure
  function boardIdsIn(parent) {
    return listFolderNames(parent).filter((name) => {
      // @purity non-pure
      const folder = path.join(parent, name);
      if (isBoardId(name) && isBoardFolder(folder)) return true;
      const reason = isBoardId(name) ? "holds no board" : "has no Board ID as its name";
      if (!isEmptyFolder(folder)) warnings.push(`the folder ${JSON.stringify(name)} in ${path.basename(parent)} ${reason} and was left out`);
      return false;
    });
  }

  // Summary: dropExpired shall remove the ended redirects from `board-id-redirects.json` (at the start and at each rename).
  // Spec: IMPS-282
  // @purity non-pure
  function dropExpired() {
    const live = liveRedirects(redirects, clock());
    if (live.length === redirects.length) return 0;
    const dropped = redirects.length - live.length;
    writeRedirects(live);
    return dropped;
  }

  loadAll();

  const catalog = Object.freeze({
    pathsOfDataRoot,
    // Summary: list shall return every stored and archived Board, sorted by ID, each with `isArchived`.
    // @purity semi-pure-mutable
    list() {
      return [...entries.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    // @purity semi-pure-mutable
    get(id) {
      return entries.get(id) || null;
    },
    // Summary: refresh shall read an entry again that could not be read before, and return it.
    // Spec: FR-041, FR-045
    // @purity non-pure
    refresh(id) {
      const entry = entryOrThrow(id);
      if (entry.isUnreadable) entries.set(id, withOwnToken(readEntry(id, entry.folder, entry.isArchived)));
      return entries.get(id);
    },
    // Summary: resolve shall return { entry } for an ID, { entry, oldBoardId } for a live redirect, or null.
    // Spec: IMPS-279, FR-678
    // Why: A redirect to an archived Board resolves to nothing; the archived ID itself resolves with `isArchived`.
    // @purity semi-pure-mutable
    resolve(id) {
      const entry = entries.get(id);
      if (entry) return { entry };
      const redirect = redirectOf(id, clock());
      const target = redirect ? entries.get(redirect.newBoardId) : null;
      if (!target || target.isArchived) return null;
      return { entry: target, oldBoardId: id };
    },
    // Summary: pathsOf shall return the current paths of the Board Folder of `id`.
    // Spec: ADR-013
    // @purity semi-pure-mutable
    pathsOf(id) {
      return boardFolderPaths(entryOrThrow(id).folder);
    },
    // Summary: add shall make the Board Folder, the Token, and `meta.json` of a new Board, and keep the entry in memory.
    // Spec: FR-203, FR-208, IMPS-283, FR-1096, IMPS-653, IMPS-654
    // Why: The folder is made with `mkdirSync` without `recursive`, so a clash fails at once (4.4.5 of the spec). An empty folder is no clash.
    // Why: The caller checks the ID rule (FR-201) and the limit of 50 stored Boards (FR-685).
    // @purity non-pure
    add(meta) {
      const id = meta.id;
      throwIfClash(id, null);
      const nowMs = clock();
      const folder = pathsOfDataRoot.boardFolder(id);
      fs.mkdirSync(pathsOfDataRoot.boards, { recursive: true });
      if (!isEmptyFolder(folder)) {
        if (fs.existsSync(folder)) throw new AppError("BoardExists", 409, `a folder ${id} that holds no board is in the folder boards`, { id, title: id });
        fs.mkdirSync(folder);
      }
      try {
        const fields = metaFields({ title: meta.title, lineHeight: meta.lineHeight, createdMs: nowMs, lastUsedMs: nowMs }, id, nowMs);
        const token = loadOrCreateToken(boardFolderPaths(folder).token);
        writeMeta(folder, fields);
        const entry = Object.freeze({ ...fields, token, isArchived: false, folder, isUnsupported: false, isUnreadable: false });
        entries.set(id, entry);
        return entry;
      } catch (error) {
        // Why: The error of the add is the one that the caller gets, so the result of this cleanup stays out of it.
        removeBoardFolder(folder);
        throw error;
      }
    },
    // Summary: update shall change `title`, `lastUsedMs`, or `lineHeight` of a Board in the file and in memory.
    // Spec: IMPS-333
    // @purity non-pure
    update(id, patch) {
      const entry = entryOrThrow(id);
      if (entry.isUnsupported) throw new AppError("UnsupportedDataVersion", 500, `board ${id} comes from a newer version`);
      if (entry.isUnreadable) throw new AppError("FileUnreadable", 500, `the files of board ${id} cannot be read; nothing changed`);
      const next = { ...entry };
      if (typeof patch.title === "string" && patch.title.length > 0) next.title = patch.title;
      if (Number.isFinite(patch.lastUsedMs)) next.lastUsedMs = patch.lastUsedMs;
      if (isLineHeight(patch.lineHeight)) next.lineHeight = patch.lineHeight;
      writeMeta(entry.folder, next);
      const frozen = Object.freeze(next);
      entries.set(id, frozen);
      return frozen;
    },
    // Summary: addRenameRedirect shall check a rename and add the redirect from `oldBoardId` to `newBoardId`; it returns the
    // redirects from before, for `restoreRedirects`.
    // Spec: IMPS-273, FR-681, IMPS-345
    // @purity non-pure
    addRenameRedirect(oldBoardId, newBoardId) {
      const entry = entryOrThrow(oldBoardId);
      if (entry.isArchived) throw new AppError("UnknownBoard", 404, `board ${oldBoardId} is archived`);
      if (entry.isUnsupported) throw new AppError("UnsupportedDataVersion", 500, `board ${oldBoardId} comes from a newer version`);
      if (entry.isUnreadable) throw new AppError("FileUnreadable", 500, `the files of board ${oldBoardId} cannot be read; nothing changed`);
      throwIfClash(newBoardId, oldBoardId);
      const before = redirects;
      const nowMs = clock();
      writeRedirects(redirectsAfterRename(liveRedirects(redirects, nowMs), oldBoardId, newBoardId, nowMs));
      return before;
    },
    // Summary: moveRenamedFolder shall try once to move the Board Folder of `oldBoardId` to the folder of `newBoardId`, and
    // keep the entry under the new ID; a failed try throws FolderMoveFailed and changes nothing.
    // Spec: IMPS-274, FR-667, FR-675, ADR-013
    // Why: The BoardLifecycleStateMachine counts the tries and waits between them with the FolderMoveRetryTimer (4.4.5).
    // @purity non-pure
    moveRenamedFolder(oldBoardId, newBoardId) {
      const entry = entryOrThrow(oldBoardId);
      const folder = pathsOfDataRoot.boardFolder(newBoardId);
      moveBoardFolder(entry.folder, folder, oneTry);
      entries.delete(oldBoardId);
      entries.set(newBoardId, Object.freeze({ ...entry, id: newBoardId, folder }));
    },
    // Summary: writeRenamedMeta shall write `meta.json` with the new ID; a failed write becomes a warning, because the next start
    // reads the ID from the folder name anyway (IMPS-345).
    // Spec: IMPS-345
    // @purity non-pure
    writeRenamedMeta(id) {
      const entry = entryOrThrow(id);
      try {
        writeMeta(entry.folder, entry);
      } catch (error) {
        warnings.push(`meta.json of board ${id} could not be written after the rename (${error.code || "error"}); the next start writes it`);
      }
    },
    // Summary: restoreRedirects shall write the redirects from before a rename again (FR-675: the rename leaves nothing behind).
    // Spec: IMPS-277
    // @purity non-pure
    restoreRedirects(before) {
      writeRedirects(before);
    },
    // Summary: rename shall add the redirect, move the Board Folder with one try, and write `meta.json`, in one synchronous step.
    // Spec: IMPS-273, IMPS-274, FR-668, IMPS-277, FR-675, IMPS-278, FR-681, IMPS-345
    // Why: A failed move takes the redirect back and throws RenameFailed. The Host does not call it: the Host runs the steps one by
    // one in the BoardLifecycleStateMachine, with the FolderMoveRetryTimer between two tries.
    // @purity non-pure
    rename(oldBoardId, newBoardId) {
      if (oldBoardId === newBoardId) return entryOrThrow(oldBoardId);
      const before = catalog.addRenameRedirect(oldBoardId, newBoardId);
      try {
        catalog.moveRenamedFolder(oldBoardId, newBoardId);
      } catch (error) {
        writeRedirects(before);
        throw new AppError("RenameFailed", 500, "the board folder could not be renamed; nothing changed", error.details);
      }
      catalog.writeRenamedMeta(newBoardId);
      return entries.get(newBoardId);
    },
    // Summary: archive shall try once to move the Board Folder to `<Data Root>/archive/<id>/`; a failed try throws FolderMoveFailed.
    // Spec: FR-711, FR-1003, FR-1004
    // @purity non-pure
    archive(id) {
      const entry = entryOrThrow(id);
      if (entry.isArchived) return entry;
      const folder = pathsOfDataRoot.archiveFolder(id);
      moveBoardFolder(entry.folder, folder, oneTry);
      const next = Object.freeze({ ...entry, isArchived: true, folder });
      entries.set(id, next);
      return next;
    },
    // Summary: restore shall try once to move an archived Board Folder back to `<Data Root>/boards/<id>/`.
    // Spec: FR-216, FR-1003, FR-1004
    // Why: The caller checks the limit of 50 stored Boards (FR-685).
    // @purity non-pure
    restore(id) {
      const entry = entryOrThrow(id);
      if (!entry.isArchived) throw new AppError("BoardExists", 409, `board ${id} is not archived`, { id, title: entry.title });
      const folder = pathsOfDataRoot.boardFolder(id);
      moveBoardFolder(entry.folder, folder, oneTry);
      const next = Object.freeze({ ...entry, isArchived: false, folder });
      entries.set(id, next);
      return next;
    },
    // Summary: moveIntoDeleting shall try once to move the Board Folder to `.deleting/`; a failed try throws FolderMoveFailed.
    // Spec: IMPS-296, FR-1003, FR-1004
    // Why: The move comes first, so a lock of another program leaves a whole Board, never a half-deleted one.
    // @purity non-pure
    moveIntoDeleting(id) {
      const entry = entryOrThrow(id);
      const deletingFolder = pathsOfDataRoot.deletingFolder(id, clock());
      moveBoardFolder(entry.folder, deletingFolder, oneTry);
      entries.set(id, Object.freeze({ ...entry, folder: deletingFolder }));
    },
    // Summary: dropRemoved shall remove the folder that `moveIntoDeleting` moved, forget the Board, and drop its redirects.
    // Spec: FR-712, IMPS-668
    // @purity non-pure
    dropRemoved(id) {
      const { folder } = entryOrThrow(id);
      entries.delete(id);
      const kept = redirects.filter((redirect) => redirect.newBoardId !== id && redirect.oldBoardId !== id);
      if (kept.length !== redirects.length) {
        try {
          writeRedirects(kept);
        } catch (error) {
          redirects = kept;
          warnings.push(`board-id-redirects.json could not be written after the delete of ${id}`);
        }
      }
      const removal = removeBoardFolder(folder);
      if (!removal.isRemoved) warnings.push(`the folder of the deleted board ${id} could not be removed now (${removal.errorCode}); the next start removes it`);
      return { isRemovedNow: removal.isRemoved };
    },
    // Summary: remove shall move the Board Folder to `.deleting/` with one try, remove it, and drop the redirects to the Board.
    // Spec: IMPS-296, FR-712, FR-1003, FR-1004
    // @purity non-pure
    remove(id) {
      catalog.moveIntoDeleting(id);
      return catalog.dropRemoved(id);
    },
    // Summary: addRedirect shall add a redirect from `oldBoardId` to `newBoardId` (board-id-redirect.js) and write `board-id-redirects.json`.
    // Spec: IMPS-273, IMPS-538
    // @purity non-pure
    addRedirect(oldBoardId, newBoardId) {
      const nowMs = clock();
      writeRedirects(redirectsAfterRename(liveRedirects(redirects, nowMs), oldBoardId, newBoardId, nowMs));
    },
    // Summary: redirectsTo shall return the live redirects to `id`.
    // @purity semi-pure-mutable
    redirectsTo(id) {
      return liveRedirects(redirects, clock()).filter((redirect) => redirect.newBoardId === id);
    },
    dropExpired,
    // Summary: clashOf shall return the BoardExists details for an ID in use, or null for a free ID (the guards "free ID", "clash").
    // Spec: FR-208, FR-681
    clashOf,
    // Summary: takeWarnings shall return and clear the warnings of the files that could not be read.
    // Why: The caller sends each one as BoardFileSetAside (FR-855).
    // @purity non-pure
    takeWarnings() {
      return warnings.splice(0, warnings.length);
    },
  });
  return catalog;
}

module.exports = {
  CERT_RECORD_NAME,
  DATA_VERSION,
  FORMER_CERT_RECORD_NAME,
  boardFolderPaths,
  createBoardCatalog,
  dataRootPaths,
  deleteExpiredUnloadCopiesOfDataRoot,
  lanFolderPaths,
  moveBoardFolder,
  pauseMs,
  removeBoardFolder,
};
