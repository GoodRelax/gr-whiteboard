"use strict";

// Summary: Migration (Adapter) moves the data of 0.7.x to the layout of 0.8.0, once, under a lock file, and brings in the work that 0.7.x
// did after that as a Board of its own.
// Spec: IMPS-256, IMPS-257, IMPS-258, IMPS-259, IMPS-260, IMPS-261, IMPS-262, IMPS-263, IMPS-264, IMPS-265, IMPS-266,
// IMPS-267, IMPS-268, IMPS-269, IMPS-270, IMPS-347, IMPS-566, IMPS-567, IMPS-744, IMPS-745, ADR-023
// Why: While the folder of 0.7.x is there, it holds the newest data, because 0.7.x may have worked on after a cut; so the copies start again.
// Why: `ready.json` holds the plan of a run: what it copied and where the originals go. So the next run can finish it, or take it back.
// Why: Nothing here deletes or merges the work of a user; the originals stay in `board.migrated` (R-212).
// Why: The Data Root may be a folder of the user, so this file removes only what a run made itself, in a folder with the mark of the plugin.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { AppError } = require("./app-error");
const { isBoardId } = require("./board-id");
const {
  CERT_RECORD_NAME, DATA_VERSION, FORMER_CERT_RECORD_NAME, boardFolderPaths, dataRootPaths, lanFolderPaths, moveBoardFolder,
} = require("./board-folder");
const { isUnsupportedVersion, readJsonOrNull, readTextOrNull, readVersionedJson, writeFileAtomic } = require("./board-folder-file-store");
const { isProcessAlive, realLockPorts, takeFileLock } = require("./file-lock");
const { copyTree, checkEntryExists, removeEmptyFolder, removeFile, removeTree } = require("./file-tree");
const {
  BOARD_ENTRY_NAMES, FORMER_COPIES_FOLDER, LAN_FILE_NAMES, readFormerDataState, readFormerEntries, findFormerFolder, hasForeignFiles, checkFormerWork,
  findUnsureOldVersionData,
} = require("./former-data-probe");
const { isMigrationRefused } = require("./former-data-signs");

// Spec: IMPS-264
const MIGRATION_WAIT_LIMIT_MS = 120 * 1000;
const MIGRATION_POLL_MS = 200;
const REMOVE_TRIES = 5;
const REMOVE_GAP_MS = 100;
const MAX_KEPT_NOTICES = 20;
const LINKS_SHOWN = 3;
// Why: Every version of the whiteboard writes the file with this start. A power cut may leave a part of it, or only zeros.
// Why: `formatVersion` is the key of now; `v` is the former key of a file that an earlier build wrote (5.13).
const VERSION_STARTS = Object.freeze(["{\"formatVersion\":", "{\"v\":"]);
const NO_TEXT = /^\0*$/;
const MARK_TEXT = "The whiteboard plugin gr-whiteboard made this folder for one start and removes it again.\n";
const DEFAULT_BOARD_ID = "default";
// Why: The title is the Japanese text "default board", written with escapes so the code stays ASCII (FR-653).
const DEFAULT_BOARD_TITLE = "\u65e2\u5b9a\u306e\u30dc\u30fc\u30c9";
// Spec: FR-1060
const LATER_BOARD_ID = "from-0-7";
// Why: The Japanese text "the rest of 0.7.x"; the day of the work follows, so the user knows which work it is.
const LATER_BOARD_TITLE = "0.7.x \u306e\u7d9a\u304d";
const KEPT_FOLDER_PATTERN = /^board\.migrated(?:-[1-9][0-9]*)?$/;
// Spec: IMPS-566, FR-1019
// Why: The formats whose keys 0.8.0 renames: 0.7.x wrote version 1 or no version, and the copies have version 2 (5.13 of the spec).
const FORMER_VERSION = 1;
const RENAMED_VERSION = 2;
const BASELINE_KEYS = Object.freeze({ shape: "points", byClaude: "isByClaude" });
const SNAPSHOT_KEYS = Object.freeze({ kind: "opKind", changed: "changedElements" });
const CERT_RECORD_KEYS = Object.freeze({ addresses: "lanAddresses", named: "certAddresses" });
const SNAPSHOT_FILE_NAME = /^[1-9][0-9]*\.json$/;
const LAST_OP_ID_FILE_NAME = "last-op-id.json";
// Why: Each line of a log of the whiteboard starts with one of these: 0.8.0 writes `formatVersion`, earlier versions wrote `v`.
const LOG_STARTS = Object.freeze(["{\"formatVersion\":", "{\"v\":"]);
const LOG_HEAD_LENGTH = Math.max(...LOG_STARTS.map((start) => start.length));

// @purity pure
function reasonOf(error) {
  return error && (error.code || error.message) ? String(error.code || error.message) : "error";
}

// Summary: migrationFailed shall return the error of a failed step; for a file that cannot be read it names the file and the way out.
// Spec: FR-665, FR-1037, IMPS-674
// @purity pure
function migrationFailed(step, cause) {
  const text = cause && cause.code === "FileUnreadable"
    ? `${cause.message}; close the program that holds it, then start again`
    : `the data folder could not be migrated at step ${step} (${reasonOf(cause)})`;
  return new AppError("MigrationFailed", 500, text, { step });
}

// Section: data-version.json

// Summary: isForeignVersionFile shall be true for a `data-version.json` that no version of the whiteboard wrote.
// Spec: FR-1106, IMPS-665
// Why: The data folder may be a folder of the user, and the name is a common one.
// @purity non-pure
function isForeignVersionFile(pathsOfDataRoot) {
  const text = readTextOrNull(pathsOfDataRoot.dataVersion);
  if (text === null || NO_TEXT.test(text) || VERSION_STARTS.some((start) => text.startsWith(start) || start.startsWith(text))) return false;
  try {
    const data = JSON.parse(text);
    return !Number.isInteger(data && (data.formatVersion !== undefined ? data.formatVersion : data.v));
  } catch (error) {
    return true;
  }
}

// Summary: versionRecord shall return the content of `data-version.json`, null without the file or for a file of somebody else, and throw MigrationFailed when its `formatVersion` is above DATA_VERSION.
// Spec: IMPS-347, FR-968, FR-969, FR-1173
// Why: A newer version of the plugin made the layout, so this version must not work in it. A file that is no JSON counts as version 2.
// Why: A file that is there and cannot be read may name a newer version, so it throws MigrationFailed too.
// @purity non-pure
function versionRecord(pathsOfDataRoot) {
  try {
    if (isForeignVersionFile(pathsOfDataRoot)) return null;
    const { data } = readVersionedJson(pathsOfDataRoot.dataVersion, DATA_VERSION);
    return data === null ? null : data || {};
  } catch (error) {
    if (!isUnsupportedVersion(error)) throw migrationFailed("version", error);
    const { foundVersion } = error.details;
    throw new AppError("MigrationFailed", 500, `the data folder has version ${foundVersion}; this version reads up to version ${DATA_VERSION}`, {
      step: "version", foundVersion, knownVersion: DATA_VERSION,
    });
  }
}

// Spec: IMPS-262, IMPS-540, IMPS-541, FR-1106, FR-1107, IMPS-665, IMPS-666
// Why: `keptFolder`, `importedBoards`, and `untoldNotices` stand here until the Server has told them, because another process than the
// Server may have made the migration. `lastImportId` names the last import that ended, so a rest of its `ready.json` is no open run.
// Why: A file of the user with the same name gets another name first, and gets its name back when the write fails.
// @purity non-pure
function writeDataVersion(pathsOfDataRoot, fields = {}) {
  fs.mkdirSync(pathsOfDataRoot.root, { recursive: true });
  if (!isForeignVersionFile(pathsOfDataRoot)) {
    writeFileAtomic(pathsOfDataRoot.dataVersion, JSON.stringify({ formatVersion: DATA_VERSION, ...fields }));
    return;
  }
  const keptAs = `${pathsOfDataRoot.dataVersion}.set-aside-${Date.now()}`;
  const text = `a data-version.json that the whiteboard did not write lay in the data folder; it is kept as ${path.basename(keptAs)}`;
  fs.renameSync(pathsOfDataRoot.dataVersion, keptAs);
  try {
    writeFileAtomic(pathsOfDataRoot.dataVersion, JSON.stringify({ formatVersion: DATA_VERSION, ...fields, untoldNotices: [...(fields.untoldNotices || []), text] }));
  } catch (error) {
    fs.renameSync(keptAs, pathsOfDataRoot.dataVersion);
    throw error;
  }
}

// @purity non-pure
function versionRecordOrEmpty(dataRoot) {
  try {
    return versionRecord(dataRootPaths(dataRoot)) || {};
  } catch (error) {
    return {};
  }
}

// @purity pure
function isKeptFolder(name) {
  return typeof name === "string" && KEPT_FOLDER_PATTERN.test(name);
}

// Summary: readKeptFolder shall return the name of a folder with work of 0.7.x that the user was not told about yet, or null.
// Spec: FR-1035, FR-1064
// @purity non-pure
function readKeptFolder(dataRoot) {
  const { keptFolder } = versionRecordOrEmpty(dataRoot);
  return isKeptFolder(keptFolder) ? keptFolder : null;
}

// @purity pure
function importedBoardsIn(record) {
  const list = Array.isArray(record.importedBoards) ? record.importedBoards : [];
  return list.filter((each) => each && isBoardId(each.id) && isKeptFolder(each.folder)).map(({ id, folder }) => ({ id, folder }));
}

// Summary: readImportedBoards shall return `{id, folder}` of each Board made from later work of 0.7.x that the user was not told about yet.
// Spec: FR-1064
// @purity non-pure
function readImportedBoards(dataRoot) {
  return importedBoardsIn(versionRecordOrEmpty(dataRoot));
}

// @purity pure
function untoldNoticesIn(record) {
  return (Array.isArray(record.untoldNotices) ? record.untoldNotices : []).filter((text) => typeof text === "string").slice(0, MAX_KEPT_NOTICES);
}

// Summary: untoldFieldsOf shall return the fields of a version record that the next write has to keep, in their checked form.
// @purity pure
function untoldFieldsOf(record) {
  const importedBoards = importedBoardsIn(record);
  const untoldNotices = untoldNoticesIn(record);
  return {
    ...(isKeptFolder(record.keptFolder) ? { keptFolder: record.keptFolder } : {}),
    ...(importedBoards.length > 0 ? { importedBoards } : {}),
    ...(untoldNotices.length > 0 ? { untoldNotices } : {}),
    ...(typeof record.lastImportId === "string" ? { lastImportId: record.lastImportId } : {}),
  };
}

// Summary: rememberNotices shall keep sentences for the user that no reply held yet, for the next start of a Server.
// Spec: FR-1100, IMPS-655
// Why: A notice is worth no failed stop, so a write that fails only loses it.
// @purity non-pure
function rememberNotices(dataRoot, texts) {
  const pathsOfDataRoot = dataRootPaths(dataRoot);
  try {
    const record = versionRecord(pathsOfDataRoot);
    if (record === null) return;
    const untoldNotices = [...new Set([...untoldNoticesIn(record), ...texts])].slice(0, MAX_KEPT_NOTICES);
    if (untoldNotices.length === untoldNoticesIn(record).length) return;
    writeDataVersion(pathsOfDataRoot, { ...untoldFieldsOf(record), untoldNotices });
  } catch (error) {
    // Why: The files themselves are kept aside, so no work is lost with the sentence.
  }
}

// Summary: keepForeignLog shall rename a log file that no Server wrote, and remember the sentence for the user.
// Spec: FR-1090, FR-1091, IMPS-651, IMPS-655, IMPS-672, FR-1171
// Why: The data folder may be a folder of the user. The start of a Server empties `server.log`, and a full `debug.log` replaces `debug.1.log`.
// Why: The rename happens only once, so the sentence goes to the disk at once and outlives a Server that ends before any open.
// Why: It throws when the file cannot be read or renamed, so no Server ever writes into a file of unclear origin.
// @purity non-pure
function keepForeignLog(dataRoot, logPath) {
  if (!fs.existsSync(logPath)) return;
  const head = Buffer.alloc(LOG_HEAD_LENGTH);
  const fd = fs.openSync(logPath, "r");
  let length;
  try {
    length = fs.readSync(fd, head, 0, head.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const headText = head.toString("latin1", 0, length);
  if (LOG_STARTS.some((start) => headText.startsWith(start) || start.startsWith(headText))) return;
  const keptAs = `${logPath}.set-aside-${Date.now()}`;
  fs.renameSync(logPath, keptAs);
  rememberNotices(dataRoot, [`a ${path.basename(logPath)} that the whiteboard did not write lay in the data folder; it is kept as ${path.basename(keptAs)}`]);
}

// Summary: heldLogText shall return the sentence for a log file of the user that cannot be read or renamed, with the way out.
// Spec: FR-1090, IMPS-672
// @purity pure
function heldLogText(name, error) {
  return `${name} in the data folder cannot be read or renamed (${reasonOf(error)}); nothing changed; close the program that holds it, then start again`;
}

// Summary: readKeptFolderNotices shall return the sentences for the user that were not told yet: one per folder with work of 0.7.x, and the kept ones.
// Spec: FR-1035, FR-1036, FR-1064, FR-1100
// @purity non-pure
function readKeptFolderNotices(dataRoot) {
  const imported = readImportedBoards(dataRoot);
  const folder = readKeptFolder(dataRoot);
  const texts = imported.map((each) => `0.7.x worked on after the update; its work is now the board ${each.id}, and the folder ${each.folder} of the data folder keeps the originals`);
  if (folder !== null && !imported.some((each) => each.folder === folder)) {
    texts.unshift(`older work of 0.7.x is kept in the folder ${folder} of the data folder; no board shows it`);
  }
  return [...new Set([...texts, ...untoldNoticesIn(versionRecordOrEmpty(dataRoot))])];
}

// Summary: forgetKeptFolder shall note that the user was told about the kept folders; the folders themselves stay.
// Spec: FR-1035, FR-1064, FR-1100, IMPS-587
// Why: `leftTexts` are the sentences that are still untold. One write changes both, so a cut never loses a sentence.
// @purity non-pure
function forgetKeptFolder(dataRoot, leftTexts = []) {
  const { lastImportId } = versionRecordOrEmpty(dataRoot);
  const untoldNotices = leftTexts.slice(0, MAX_KEPT_NOTICES);
  try {
    writeDataVersion(dataRootPaths(dataRoot), {
      ...(typeof lastImportId === "string" ? { lastImportId } : {}), ...(untoldNotices.length > 0 ? { untoldNotices } : {}),
    });
  } catch (error) {
    // Why: The next start tells it once more, and that is better than never.
  }
}

// Section: the plan of a run

// Summary: openPlanOf shall return the plan of a run that did not end, or null.
// Spec: IMPS-265, IMPS-266, IMPS-622, IMPS-667
// Why: The first migration ends with `data-version.json`, and a later import with its `importId` in that file.
// Why: `boardId` is null for a start of 0.7.x with no work: then only the originals move.
// @purity non-pure
function openPlanOf(pathsOfDataRoot, version) {
  if (!fs.existsSync(pathsOfDataRoot.migratingMark) || !fs.existsSync(pathsOfDataRoot.migratingReady)) return null;
  const read = readJsonOrNull(pathsOfDataRoot.migratingReady) || {};
  const plan = {
    isLater: read.isLater === true,
    importId: typeof read.importId === "string" ? read.importId : null,
    source: read.source === "root" ? "root" : "board",
    boardId: read.boardId === null || isBoardId(read.boardId) ? read.boardId : DEFAULT_BOARD_ID,
    keptFolder: isKeptFolder(read.keptFolder) ? read.keptFolder : path.basename(pathsOfDataRoot.boardMigrated),
    olderFolder: isKeptFolder(read.olderFolder) ? read.olderFolder : null,
    entries: Array.isArray(read.entries) ? read.entries.filter((name) => typeof name === "string" && path.basename(name) === name) : [],
    leftOutLinkNames: Array.isArray(read.leftOutLinkNames) ? read.leftOutLinkNames.filter((name) => typeof name === "string") : [],
    isBoardsFolderMade: read.isBoardsFolderMade === true,
    hasForeignFiles: read.hasForeignFiles === true,
    isCaKept: read.isCaKept === true,
  };
  if (!plan.isLater) return version === null ? plan : null;
  return version !== null && version.lastImportId === plan.importId ? null : plan;
}

// Summary: checkMigrationDue shall be true when `migrateIfNeeded` would move a 0.7.x data folder; it changes nothing.
// Spec: IMPS-256, IMPS-347
// @purity non-pure
function checkMigrationDue(dataRoot) {
  const pathsOfDataRoot = dataRootPaths(dataRoot);
  if (versionRecord(pathsOfDataRoot) !== null) return false;
  try {
    return findFormerFolder(pathsOfDataRoot) !== null || openPlanOf(pathsOfDataRoot, null) !== null;
  } catch (error) {
    throw migrationFailed("check", error);
  }
}

// Summary: isWorkInPlace shall be true while 0.7.x may have worked on in its folder after the run of `plan` was cut.
// Spec: IMPS-583
// Why: In the Data Root the files move one by one, `token.txt` first. 0.7.x makes a new one at each start, so it tells of its return.
// Why: Once the folder of the plan has its kept name, a new `board/` counts only with the signs of 0.7.x.
// @purity non-pure
function isWorkInPlace(pathsOfDataRoot, plan) {
  if (plan.source === "board") {
    return fs.existsSync(pathsOfDataRoot.oldBoard) && (!fs.existsSync(path.join(pathsOfDataRoot.root, plan.keptFolder)) || readFormerDataState(pathsOfDataRoot.oldBoard) === "sure");
  }
  return ["token.txt", ...plan.entries.slice(0, 1)].some((name) => fs.existsSync(path.join(pathsOfDataRoot.root, name)));
}

// Summary: renameSteps shall return the renames of a plan as [from, to], in the order in which they happen.
// Spec: IMPS-260, IMPS-261
// @purity pure
function renameSteps(pathsOfDataRoot, plan) {
  const kept = path.join(pathsOfDataRoot.root, plan.keptFolder);
  const originals = plan.source === "root"
    ? plan.entries.map((name) => [path.join(pathsOfDataRoot.root, name), path.join(kept, name)])
    : [[pathsOfDataRoot.oldBoard, kept]];
  return [
    ...(plan.boardId === null ? [] : [[path.join(pathsOfDataRoot.migratingBoards, plan.boardId), pathsOfDataRoot.boardFolder(plan.boardId)]]),
    ...(plan.isLater ? [] : [[pathsOfDataRoot.migratingLan, pathsOfDataRoot.lan.folder]]),
    ...originals,
  ];
}

// Summary: redirectedIdsOf shall return the old Board IDs of `board-id-redirects.json`: none without the file or for a file
// that is no JSON, and it throws FileUnreadable for a file that is there but cannot be read.
// Why: The catalog keeps a file that is no JSON aside and starts with no redirect (IMPS-282), but a file that another program
// holds still has its redirects, so the copy step stops (R3: only a missing file means "none").
// Spec: FR-1060
// @purity semi-pure-mutable
function redirectedIdsOf(pathsOfDataRoot) {
  const text = readTextOrNull(pathsOfDataRoot.boardIdRedirects);
  if (text === null) return new Set();
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return new Set();
    throw error;
  }
  const redirects = data && Array.isArray(data.redirects) ? data.redirects : [];
  return new Set(redirects.map((redirect) => redirect && redirect.oldBoardId));
}

// Summary: freeBoardId shall return the first ID from `wanted` on that no Board, archived Board, or Board ID Redirect has.
// Spec: FR-1060
// @purity semi-pure-mutable
function freeBoardId(pathsOfDataRoot, wanted) {
  const redirected = redirectedIdsOf(pathsOfDataRoot);
  for (let number = 1; ; number += 1) {
    const id = number === 1 ? wanted : `${wanted}-${number}`;
    if (!redirected.has(id) && !fs.existsSync(pathsOfDataRoot.boardFolder(id)) && !fs.existsSync(pathsOfDataRoot.archiveFolder(id))) return id;
  }
}

// Summary: keptFoldersOf shall return the first free name for the originals, and the newest folder of before that holds a Board, or null.
// Spec: FR-1034, FR-1035, FR-1058, FR-1062
// @purity semi-pure-mutable
function keptFoldersOf(pathsOfDataRoot) {
  const first = path.basename(pathsOfDataRoot.boardMigrated);
  let olderFolder = null;
  for (let number = 1; ; number += 1) {
    const name = number === 1 ? first : `${first}-${number}`;
    if (!fs.existsSync(path.join(pathsOfDataRoot.root, name))) return { keptFolder: name, olderFolder };
    if (fs.existsSync(path.join(pathsOfDataRoot.root, name, "board.json"))) olderFolder = name;
  }
}

// Summary: newBoardIdOf shall return the ID of the Board that a run makes, or null when later data of 0.7.x holds no work.
// Spec: FR-653, FR-1060, FR-1086, IMPS-611
// Why: A start of 0.7.x that only opened its Board leaves a Token and a log; a Board for each of them would fill the list.
// @purity non-pure
function newBoardIdOf(pathsOfDataRoot, former, isLater) {
  if (isLater) return checkFormerWork(former) ? freeBoardId(pathsOfDataRoot, LATER_BOARD_ID) : null;
  const isDefaultFree = !fs.existsSync(pathsOfDataRoot.boardFolder(DEFAULT_BOARD_ID)) && !fs.existsSync(pathsOfDataRoot.archiveFolder(DEFAULT_BOARD_ID));
  return isDefaultFree ? DEFAULT_BOARD_ID : freeBoardId(pathsOfDataRoot, LATER_BOARD_ID);
}

// Spec: IMPS-667
// @purity non-pure
function newPlan(pathsOfDataRoot, former, isLater) {
  const source = former === pathsOfDataRoot.root ? "root" : "board";
  const { keptFolder, olderFolder } = keptFoldersOf(pathsOfDataRoot);
  return {
    isLater,
    importId: crypto.randomBytes(8).toString("hex"),
    source,
    boardId: newBoardIdOf(pathsOfDataRoot, former, isLater),
    keptFolder,
    olderFolder: isLater ? null : olderFolder,
    entries: source === "root" ? readFormerEntries(pathsOfDataRoot.root) : [],
    leftOutLinkNames: [],
    isBoardsFolderMade: !fs.existsSync(pathsOfDataRoot.boards),
    hasForeignFiles: hasForeignFiles(pathsOfDataRoot, former),
    isCaKept: !isLater && fs.existsSync(pathsOfDataRoot.lan.folder) && fs.existsSync(path.join(former, "ca.crt")),
  };
}

// Section: the copies

// @purity pure
function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Summary: withNewKeys shall return the record with each former key of `keys` under its new name, and every other key as it is.
// Spec: FR-1019
// @purity pure
function withNewKeys(record, keys) {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [Object.hasOwn(keys, key) ? keys[key] : key, value]));
}

// Summary: withFormatVersion shall return the record without the former key `v` and with `formatVersion` set to `version`.
// Spec: FR-1019, IMPS-542
// @purity pure
function withFormatVersion(record, version) {
  const { v: formerVersion, ...rest } = record;
  return { ...rest, formatVersion: version === undefined ? (formerVersion === undefined ? FORMER_VERSION : formerVersion) : version };
}

// Summary: migratedVersionKey shall return a data file of 0.7.x whose keys stay, with `formatVersion` in place of `v`.
// Spec: FR-1019
// @purity pure
function migratedVersionKey(data) {
  return withFormatVersion(data);
}

// Spec: IMPS-566
// @purity pure
function migratedBaseline(data) {
  if (!Array.isArray(data.items)) return migratedVersionKey(data);
  return { ...withFormatVersion(data, RENAMED_VERSION), items: data.items.map((item) => (isPlainObject(item) ? withNewKeys(item, BASELINE_KEYS) : item)) };
}

// Spec: IMPS-566
// @purity pure
function migratedSnapshot(data) {
  return withFormatVersion(withNewKeys(data, SNAPSHOT_KEYS), RENAMED_VERSION);
}

// Summary: migratedCertRecord shall return the content of a `cert-info.json` of 0.7.x in the form of `cert-record.json` now.
// Spec: IMPS-566
// @purity pure
function migratedCertRecord(data) {
  return withFormatVersion(withNewKeys(data, CERT_RECORD_KEYS), RENAMED_VERSION);
}

// Summary: currentLanFileNameOf shall return the name that the copy of a LAN file of 0.7.x gets: `cert-record.json` for `cert-info.json`,
// and the same name for the other files.
// Spec: IMPS-744
// @purity pure
function currentLanFileNameOf(formerName) {
  return formerName === FORMER_CERT_RECORD_NAME ? CERT_RECORD_NAME : formerName;
}

// Summary: moveFormerCertRecord shall give `lan/cert-info.json` the name `cert-record.json` while no `cert-record.json` is there.
// Spec: IMPS-745
// Why: The builds of 0.8.0 before the rename wrote the former name into `lan/` of a Data Root of version 2. The caller holds
// `lan/setup.lock`, the lock of the only writer of the file, so no other run writes `cert-record.json` meanwhile. A rename that
// fails throws, and the file stays under its former name, which the readers still read (IMPS-746).
// @purity non-pure
function moveFormerCertRecord(lanPaths) {
  if (!fs.existsSync(lanPaths.formerCertRecord) || fs.existsSync(lanPaths.certRecord)) return;
  fs.renameSync(lanPaths.formerCertRecord, lanPaths.certRecord);
}

// Summary: rewriteCopy shall write the copy of one data file of 0.7.x with the new keys.
// Spec: IMPS-566, FR-1019
// Why: A file that is no JSON object, or that a newer version wrote, stays as it is; its reader keeps it aside or refuses it, as before.
// @purity non-pure
function rewriteCopy(filePath, migrated) {
  if (!fs.existsSync(filePath)) return;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
  if (!isPlainObject(data) || (data.v !== undefined && data.v !== FORMER_VERSION) || data.formatVersion !== undefined) return;
  writeFileAtomic(filePath, JSON.stringify(migrated(data)));
}

// Summary: renameKeysInCopies shall give the copies in the working folder the keys and the version of now.
// Spec: IMPS-566, FR-1019
// @purity non-pure
function renameKeysInCopies(pathsOfDataRoot, boardFolder) {
  const paths = boardFolderPaths(boardFolder);
  rewriteCopy(paths.baseline, migratedBaseline);
  rewriteCopy(lanFolderPaths(pathsOfDataRoot.migratingLan).certRecord, migratedCertRecord);
  for (const filePath of [paths.board, paths.sends, paths.svgLinks]) rewriteCopy(filePath, migratedVersionKey);
  if (fs.existsSync(paths.files)) {
    for (const name of fs.readdirSync(paths.files).filter((each) => each.endsWith(".json"))) rewriteCopy(path.join(paths.files, name), migratedVersionKey);
  }
  if (!fs.existsSync(paths.snapshots)) return;
  for (const name of fs.readdirSync(paths.snapshots).filter((each) => SNAPSHOT_FILE_NAME.test(each))) {
    rewriteCopy(path.join(paths.snapshots, name), migratedSnapshot);
  }
  rewriteCopy(path.join(paths.snapshots, LAST_OP_ID_FILE_NAME), migratedVersionKey);
}

// Summary: isTokenInUse shall be true when a Board of the Data Root has the Token of `tokenPath`.
// Spec: FR-045, IMPS-623
// Why: One link must never open two Boards.
// @purity non-pure
function isTokenInUse(pathsOfDataRoot, tokenPath) {
  const token = (readTextOrNull(tokenPath) || "").trim();
  return [pathsOfDataRoot.boards, pathsOfDataRoot.archive].filter((parent) => fs.existsSync(parent)).some((parent) => fs.readdirSync(parent, { withFileTypes: true })
    .some((entry) => entry.isDirectory() && (readTextOrNull(path.join(parent, entry.name, "token.txt")) || "").trim() === token));
}

// Summary: titleOf shall return the title of the Board of a plan; the Board of later work tells the day of that work.
// Spec: FR-653, FR-1061, IMPS-627
// @purity semi-pure-mutable
function titleOf(former, plan) {
  if (plan.boardId === DEFAULT_BOARD_ID) return DEFAULT_BOARD_TITLE;
  const newest = ["board.json", "token.txt"].map((name) => path.join(former, name)).find((filePath) => fs.existsSync(filePath));
  const day = new Date(fs.statSync(newest || former).mtimeMs);
  const two = (number) => String(number).padStart(2, "0");
  return `${LATER_BOARD_TITLE} (${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())})`;
}

// Summary: makeWorkFolder shall make the working folder of a run with the mark of the plugin, or throw when a folder of somebody else has its name.
// Spec: IMPS-258, IMPS-646, IMPS-647, FR-1085
// Why: Only a folder with the mark is ever emptied. An empty one is the rest of a cut before the mark, or after it was removed.
// @purity non-pure
function makeWorkFolder(pathsOfDataRoot) {
  fs.mkdirSync(pathsOfDataRoot.migrating, { recursive: true });
  if (fs.existsSync(pathsOfDataRoot.migratingMark)) return;
  if (fs.readdirSync(pathsOfDataRoot.migrating).length > 0) {
    const name = path.basename(pathsOfDataRoot.migrating);
    throw new AppError("MigrationFailed", 500, `the folder ${name} in the data folder is not of the whiteboard; nothing changed. Move it away, then start again`, { step: "copy" });
  }
  fs.writeFileSync(pathsOfDataRoot.migratingMark, MARK_TEXT, { flag: "wx", flush: true });
}

// Summary: buildCopies shall copy the data of 0.7.x into the working folder, write the plan into `ready.json`, and return the plan.
// Spec: IMPS-258, IMPS-259
// Why: The returned plan has the links that lead to nothing, so the user hears of them.
// @purity non-pure
function buildCopies(pathsOfDataRoot, former, plan, ports) {
  makeWorkFolder(pathsOfDataRoot);
  const leftOutLinkNames = plan.boardId === null ? [] : copyFormerData(pathsOfDataRoot, former, plan, ports);
  const ready = { ...plan, leftOutLinkNames };
  writeFileAtomic(pathsOfDataRoot.migratingReady, JSON.stringify({ formatVersion: 1, readyMs: ports.nowMs(), ...ready }));
  return ready;
}

// Summary: copyFormerData shall make the copies of a Board with the new keys and, for the first migration, of the LAN files, and return
// the links that it left out.
// Spec: IMPS-258, IMPS-566, IMPS-567, FR-953, FR-1088, IMPS-624, IMPS-744
// Why: The CA of later work stays with the originals, because the devices of the user trust the one of `lan/`.
// @purity non-pure
function copyFormerData(pathsOfDataRoot, former, plan, ports) {
  const leftOutLinkNames = [];
  const boardFolder = path.join(pathsOfDataRoot.migratingBoards, plan.boardId);
  const paths = boardFolderPaths(boardFolder);
  fs.mkdirSync(boardFolder, { recursive: true });
  if (!plan.isLater) fs.mkdirSync(pathsOfDataRoot.migratingLan, { recursive: true });
  const copies = [
    ...(plan.isLater ? [] : LAN_FILE_NAMES.map((name) => [name, path.join(pathsOfDataRoot.migratingLan, currentLanFileNameOf(name))])),
    ...BOARD_ENTRY_NAMES.map((name) => [name, path.join(boardFolder, name)]),
    [FORMER_COPIES_FOLDER, paths.unloadCopies],
  ];
  for (const [name, to] of copies) {
    const from = path.join(former, name);
    if (checkEntryExists(from)) ports.copySync(from, to, (link) => leftOutLinkNames.push(path.relative(former, link)), [fs.realpathSync(former)]);
  }
  if (isTokenInUse(pathsOfDataRoot, paths.token)) removeFile(paths.token);
  renameKeysInCopies(pathsOfDataRoot, boardFolder);
  const nowMs = ports.nowMs();
  writeFileAtomic(paths.meta, JSON.stringify({ formatVersion: 1, id: plan.boardId, title: titleOf(former, plan), createdMs: nowMs, lastUsedMs: nowMs }));
  writeFileAtomic(paths.sends, JSON.stringify({ formatVersion: 1, sendCount: 0, sends: [] }));
  return leftOutLinkNames;
}

// Section: the renames

// Summary: takeBackMoves shall take back the renames of a plan that stand, the last one first, and throw at the first one that fails.
// Spec: IMPS-267, IMPS-268, IMPS-648
// Why: Every source exists when `ready.json` is written, so a source that is gone was renamed. A target whose source is
// still there is a folder of somebody else, and nothing here moves or removes it.
// Why: It stops at a failure, because the new folders must stay in place while the originals have their new name.
// @purity non-pure
function takeBackMoves(pathsOfDataRoot, plan, ports) {
  const standing = renameSteps(pathsOfDataRoot, plan).filter(([from, to]) => !fs.existsSync(from) && fs.existsSync(to));
  for (const [from, to] of standing.reverse()) {
    moveBoardFolder(to, from, { renameSync: ports.renameSync, pauseMs: ports.pauseMs });
  }
  // Why: The kept name was free when the plan was made, so the folder is of this run. `boards/` may have been there before.
  removeEmptyFolder(path.join(pathsOfDataRoot.root, plan.keptFolder));
  if (plan.isBoardsFolderMade) removeEmptyFolder(pathsOfDataRoot.boards);
}

// Why: A virus scanner may hold a file for a moment.
// @purity non-pure
function removePatiently(target, ports) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      removeTree(target);
      return;
    } catch (error) {
      if (attempt >= REMOVE_TRIES) throw error;
      ports.pauseMs(REMOVE_GAP_MS);
    }
  }
}

// Summary: removeCopies shall remove what a run made in the working folder, `ready.json` first and the mark last, and then the empty folder.
// Spec: IMPS-263, IMPS-269, IMPS-645, FR-1085
// Why: A cut in the middle must not leave a `ready.json` beside copies that are gone, nor copies in a folder with no mark.
// Why: A folder with no mark, and a file that no run makes, are of somebody else and stay.
// @purity non-pure
function removeCopies(pathsOfDataRoot, ports) {
  if (!fs.existsSync(pathsOfDataRoot.migratingMark)) return;
  for (const made of [pathsOfDataRoot.migratingReady, `${pathsOfDataRoot.migratingReady}.tmp`, pathsOfDataRoot.migratingBoards, pathsOfDataRoot.migratingLan]) removePatiently(made, ports);
  if (fs.readdirSync(pathsOfDataRoot.migrating).length > 1) return;
  removePatiently(pathsOfDataRoot.migratingMark, ports);
  fs.rmdirSync(pathsOfDataRoot.migrating);
}

// Summary: dropCopiesOfSuccess shall remove the copies after the migration, and it never throws.
// Spec: IMPS-263
// Why: The migration is done, so what another program holds may stay: `data-version.json` tells the next run that this plan ended.
// @purity non-pure
function dropCopiesOfSuccess(pathsOfDataRoot, ports) {
  try {
    removeCopies(pathsOfDataRoot, ports);
  } catch (error) {
    // Why: The rest of the folder costs only room on the disk.
  }
}

// Summary: dropCopiesOfFailure shall take back every rename and then remove the copies, and it never throws.
// Spec: IMPS-267, IMPS-268, IMPS-269, IMPS-626
// Why: When a rename cannot be taken back, `ready.json` stays, so the next run knows which folders are copies.
// @purity non-pure
function dropCopiesOfFailure(pathsOfDataRoot, ports) {
  try {
    const plan = openPlanOf(pathsOfDataRoot, versionRecord(pathsOfDataRoot));
    if (plan !== null) takeBackMoves(pathsOfDataRoot, plan, ports);
    removeCopies(pathsOfDataRoot, ports);
  } catch (error) {
    // Why: Nothing more can be done here; MigrationFailed tells the caller, and the next run starts from this state.
  }
}

// Summary: leftOutTexts shall return the sentence for the user about the links that the copies do not have, or no sentence.
// Spec: FR-1089
// @purity pure
function leftOutTexts({ leftOutLinkNames }) {
  if (leftOutLinkNames.length === 0) return [];
  const names = leftOutLinkNames.slice(0, LINKS_SHOWN).map((name) => JSON.stringify(name)).join(", ");
  const more = leftOutLinkNames.length > LINKS_SHOWN ? ` and ${leftOutLinkNames.length - LINKS_SHOWN} more` : "";
  return [`links in the data of 0.7.x that lead to nothing, or back to a folder above them, were left out: ${names}${more}; they stay with the originals`];
}

// Summary: keptFilesTexts shall return one sentence for the user about what else the folder with the originals holds, or no sentence.
// Spec: FR-1108
// Why: A Board of later work has a sentence of its own that names the folder already.
// Why: With a folder `lan` of the user the CA stays with the originals, and an iPad that trusts it needs this very one.
// @purity pure
function keptFilesTexts(plan) {
  const parts = [
    ...(plan.hasForeignFiles && !(plan.isLater && plan.boardId !== null) ? ["files that the whiteboard did not write"] : []),
    ...(plan.isCaKept ? ["the CA of the LAN mode (ca.crt, ca-key.pem), because a folder lan was there already"] : []),
  ];
  return parts.length > 0 ? [`the folder ${plan.keptFolder} of the data folder now holds ${parts.join(", and ")}`] : [];
}

// Summary: moveIntoPlace shall rename the copies into place and the originals to their kept name, and write `data-version.json`.
// Spec: IMPS-260, IMPS-261, IMPS-262, IMPS-266, FR-656, FR-1058, FR-1062, FR-1087, IMPS-585, IMPS-621
// Why: Each rename skips a target that exists or a source that is gone, so a second run after a crash finishes the rest.
// @purity non-pure
function moveIntoPlace(pathsOfDataRoot, plan, version, ports) {
  for (const [from, to] of renameSteps(pathsOfDataRoot, plan)) {
    if (!fs.existsSync(from) || fs.existsSync(to)) continue;
    moveBoardFolder(from, to, { renameSync: ports.renameSync, pauseMs: ports.pauseMs });
  }
  const fields = untoldFieldsOf(version || {});
  if (!plan.isLater && plan.olderFolder !== null) fields.keptFolder = plan.olderFolder;
  if (plan.isLater) fields.lastImportId = plan.importId;
  if (plan.isLater && plan.boardId !== null) {
    fields.keptFolder = fields.keptFolder || plan.keptFolder;
    fields.importedBoards = [...(fields.importedBoards || []), { id: plan.boardId, folder: plan.keptFolder }];
  }
  const texts = [...leftOutTexts(plan), ...keptFilesTexts(plan)];
  if (texts.length > 0) fields.untoldNotices = [...(fields.untoldNotices || []), ...texts];
  ports.writeDataVersion(pathsOfDataRoot, fields);
}

// Section: the runs

// Summary: takeMigrationLock shall return the lock, or null when another process finished the first migration meanwhile.
// Spec: IMPS-257, IMPS-264, FR-1098, IMPS-615, IMPS-650
// @purity non-pure
function takeMigrationLock(pathsOfDataRoot, isLater, ports) {
  try {
    fs.mkdirSync(pathsOfDataRoot.root, { recursive: true });
    return takeFileLock(pathsOfDataRoot.migrationLock, ports, {
      waitMs: ports.waitLimitMs, pollMs: ports.pollMs, isDone: () => !isLater && versionRecord(pathsOfDataRoot) !== null,
    });
  } catch (error) {
    if (error.code === "MigrationFailed") throw error;
    const { lockFault, reason } = error.details || { lockFault: "unwritable", reason: reasonOf(error) };
    if (lockFault === "held") throw migrationFailed("wait", new Error("another process held the lock for 120 s"));
    const texts = {
      stale: `the old lock file migration.lock in the data folder cannot be removed (${reason}); close the program that holds it, or delete the file`,
      foreign: "a file migration.lock that the whiteboard did not make lies in the data folder; nothing changed. Move it away, then start again",
    };
    const text = texts[lockFault] || `the data folder cannot be written; check its rights and the free room of the disk (${reason})`;
    throw new AppError("MigrationFailed", 500, text, { step: "lock" });
  }
}

// Summary: runMigration shall move the data of 0.7.x under the lock and return the state, or throw MigrationFailed with everything as before.
// Spec: IMPS-256, IMPS-257, IMPS-583, FR-663, IMPS-584
// Why: The state is "Migrated", "SetAside" (later data with no work got its kept name), or "DoneByOther".
// @purity non-pure
function runMigration(pathsOfDataRoot, isLater, ports) {
  const lock = takeMigrationLock(pathsOfDataRoot, isLater, ports);
  if (lock === null) return "DoneByOther";
  let step = "check";
  try {
    const version = versionRecord(pathsOfDataRoot);
    if (!isLater && version !== null) return "DoneByOther";
    let plan = openPlanOf(pathsOfDataRoot, version);
    if (plan === null || isWorkInPlace(pathsOfDataRoot, plan)) {
      const former = plan === null ? findFormerFolder(pathsOfDataRoot) : { root: pathsOfDataRoot.root, board: pathsOfDataRoot.oldBoard }[plan.source];
      if (former === null) return "DoneByOther";
      step = "copy";
      if (plan !== null) takeBackMoves(pathsOfDataRoot, plan, ports);
      removeCopies(pathsOfDataRoot, ports);
      plan = buildCopies(pathsOfDataRoot, former, newPlan(pathsOfDataRoot, former, isLater), ports);
    }
    step = "rename";
    moveIntoPlace(pathsOfDataRoot, plan, version, ports);
    dropCopiesOfSuccess(pathsOfDataRoot, ports);
    return plan.boardId === null ? "SetAside" : "Migrated";
  } catch (error) {
    // Why: A failed check found a folder that this version must not change (FR-969).
    if (step !== "check") dropCopiesOfFailure(pathsOfDataRoot, ports);
    if (error.code === "MigrationFailed") throw error;
    throw migrationFailed(step, error);
  } finally {
    lock.release();
  }
}

// Summary: unclearOrNull shall return what `findUnsureOldVersionData` finds, or null while a file cannot be read.
// Why: The Boards are whole at this point, so a file that another program holds must not stop the start; the next start looks again.
// @purity non-pure
function unclearOrNull(pathsOfDataRoot) {
  try {
    return findUnsureOldVersionData(pathsOfDataRoot);
  } catch (error) {
    return null;
  }
}

// Summary: checkOldVersionDataBeside shall be true when `migrateIfNeeded` would bring later work of 0.7.x in; it changes nothing.
// Spec: FR-1059
// Why: A file that cannot be read now gives false, and `migrateIfNeeded` tells the fault.
// @purity non-pure
function checkOldVersionDataBeside(dataRoot) {
  const pathsOfDataRoot = dataRootPaths(dataRoot);
  if (versionRecord(pathsOfDataRoot) === null) return false;
  try {
    return findFormerFolder(pathsOfDataRoot) !== null;
  } catch (error) {
    return false;
  }
}

// Summary: importLaterWork shall bring the work that 0.7.x did after the migration in as a Board of its own, and return the state.
// Spec: FR-1059, FR-1065, FR-1066, FR-1067, FR-1068, IMPS-626
// Why: The Boards of 0.8.0 are whole, so a failure here does not stop the start: the work stays where it is, and the caller tells why.
// @purity non-pure
function importLaterWork(pathsOfDataRoot, ports) {
  let isImported = false;
  for (;;) {
    let former = null;
    try {
      former = findFormerFolder(pathsOfDataRoot);
      if (former === null && openPlanOf(pathsOfDataRoot, versionRecord(pathsOfDataRoot)) === null) break;
      const state = runMigration(pathsOfDataRoot, true, ports);
      if (state === "DoneByOther") break;
      isImported = isImported || state === "Migrated";
    } catch (error) {
      if (openPlanOf(pathsOfDataRoot, versionRecord(pathsOfDataRoot)) !== null) throw error.code === "MigrationFailed" ? error : migrationFailed("check", error);
      const place = former === pathsOfDataRoot.root ? "the data folder" : "the folder board of the data folder";
      const problemText = `work that 0.7.x did after the update stays in ${place}, because it could not be brought in (${error.message}); the next start tries again`;
      return { migrationOutcome: "LaterWorkLeft", problemText };
    }
  }
  const unclear = unclearOrNull(pathsOfDataRoot);
  if (unclear !== null) {
    return { migrationOutcome: "LaterWorkLeft", problemText: `${unclear.place} may be work of 0.7.x, but that is not clear, so it stays as it is and no board shows it` };
  }
  return isImported ? { migrationOutcome: "LaterWorkImported" } : { migrationOutcome: "Done" };
}

// Summary: refuseUnclearData shall throw MigrationFailed when FormerDataSigns refuses the data of unclear origin (isMigrationRefused).
// Spec: FR-1056, FR-1057, FR-1084
// @purity non-pure
function refuseUnclearData(pathsOfDataRoot) {
  const unclear = findUnsureOldVersionData(pathsOfDataRoot);
  if (!isMigrationRefused(unclear)) return;
  throw new AppError("MigrationFailed", 500, `${unclear.place} may be of 0.7.x, but that is not clear; nothing changed. Set GRWB_DATA_ROOT to another folder, or move it away`, { step: "check" });
}

// Summary: withLaterWork shall return the result of the first migration, with what the user has to hear about other data in the Data Root.
// Spec: FR-1068, IMPS-625
// @purity non-pure
function withLaterWork(result, pathsOfDataRoot, ports) {
  if (ports.skipsLaterWork) return result;
  const { problemText } = importLaterWork(pathsOfDataRoot, ports);
  return problemText ? { ...result, problemText } : result;
}

// Summary: migrateIfNeeded shall bring the Data Root to version 2 before anything reads it, and return { migrationOutcome, problemText }.
// Spec: IMPS-256, IMPS-270, IMPS-625
// Why: `migrationOutcome` is one of "Done", "Fresh", "Migrated", "DoneByOther", "LaterWorkImported", or "LaterWorkLeft" (with `problemText`
// for the user); a failure throws MigrationFailed (exit code 7 at the caller).
// Why: `options` injects the clock, the start time of the computer, the pid, the questions about processes, the pause, and the file
// calls, for tests. With `skipsLaterWork` only the first migration runs, because a Server may be at work on the Data Root.
// @purity non-pure
function migrateIfNeeded(dataRoot, options = {}) {
  const ports = {
    ...realLockPorts(),
    waitLimitMs: MIGRATION_WAIT_LIMIT_MS,
    pollMs: MIGRATION_POLL_MS,
    renameSync: fs.renameSync,
    copySync: copyTree,
    writeDataVersion,
    ...options,
  };
  const pathsOfDataRoot = dataRootPaths(dataRoot);
  if (versionRecord(pathsOfDataRoot) === null) {
    let former;
    try {
      former = findFormerFolder(pathsOfDataRoot);
      if (former === null && openPlanOf(pathsOfDataRoot, null) === null) refuseUnclearData(pathsOfDataRoot);
    } catch (error) {
      throw error.code === "MigrationFailed" ? error : migrationFailed("check", error);
    }
    if (former === null && openPlanOf(pathsOfDataRoot, null) === null) {
      try {
        writeDataVersion(pathsOfDataRoot);
      } catch (error) {
        throw migrationFailed("version", error);
      }
      return withLaterWork({ migrationOutcome: "Fresh" }, pathsOfDataRoot, ports);
    }
    const state = runMigration(pathsOfDataRoot, false, ports);
    if (state !== "Migrated") return { migrationOutcome: state };
    return withLaterWork({ migrationOutcome: state }, pathsOfDataRoot, ports);
  }
  return options.skipsLaterWork ? { migrationOutcome: "Done" } : importLaterWork(pathsOfDataRoot, ports);
}

module.exports = {
  DEFAULT_BOARD_ID,
  DEFAULT_BOARD_TITLE,
  MIGRATION_WAIT_LIMIT_MS,
  forgetKeptFolder,
  checkOldVersionDataBeside,
  heldLogText,
  readImportedBoards,
  checkMigrationDue,
  isProcessAlive,
  keepForeignLog,
  readKeptFolder,
  readKeptFolderNotices,
  migrateIfNeeded,
  migratedCertRecord,
  moveFormerCertRecord,
  rememberNotices,
};
