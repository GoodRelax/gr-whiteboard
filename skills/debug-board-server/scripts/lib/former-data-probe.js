"use strict";

// Summary: FormerDataProbe (Adapter) finds the data of 0.7.x under a Data Root: it reads the signs of 0.7.x in a folder.
// Spec: FR-653, FR-1016
// Why: 0.7.x kept its data in `<plugin data folder>/board/`, but directly in the folder of GRWB_DATA_DIR, of `--data`, and of the
// default `.data`. Such a folder may hold files of the user too; FormerDataSigns (Entity) decides how sure the signs make it.

const fs = require("fs");
const path = require("path");
const { FORMER_CERT_RECORD_NAME, lanFolderPaths } = require("./board-folder");
const { TOKEN_PATTERN, readTextOrNull } = require("./board-folder-file-store");
const { formerDataStateOf, unsureOldVersionDataOf } = require("./former-data-signs");

const FORMER_LOG_NAME = "server.log";
const FORMER_LOG_VERSION = 1;
// Why: The names of 0.7.x; the copy of `cert-info.json` gets the name `cert-record.json` (IMPS-744).
const LAN_FILE_NAMES = Object.freeze(["ca.crt", "ca-key.pem", "cert.pem", "key.pem", FORMER_CERT_RECORD_NAME]);
const BOARD_ENTRY_NAMES = Object.freeze(["board.json", "token.txt", "baseline.json", "files", "snapshots"]);
// Spec: IMPS-567, FR-1019
const FORMER_COPIES_FOLDER = "exports";
// Why: `token.txt` goes first when the originals move: 0.7.x makes a new one at each start, so its return is easy to see.
const FORMER_ENTRY_NAMES = Object.freeze([
  "token.txt", ...BOARD_ENTRY_NAMES.filter((name) => name !== "token.txt"), FORMER_COPIES_FOLDER, ...LAN_FILE_NAMES, FORMER_LOG_NAME,
]);
// Why: The names that 0.7.x gave to the files in its folders. A file with another name is of the user.
const FORMER_FILE_NAMES = Object.freeze({
  files: /^[A-Za-z0-9_-]{8,128}\.json$/, snapshots: /^(?:[1-9][0-9]*|last-op-id)\.json$/, exports: /^whiteboard-[0-9]{8}-[0-9]{6}\.excalidraw$/,
});
const FORMER_REST = /\.(?:tmp|broken-[0-9]+)$/;
const CERT_START = "-----BEGIN CERTIFICATE-----";

// @purity semi-pure-mutable
function isFolder(folder) {
  const stats = fs.statSync(folder, { throwIfNoEntry: false });
  return stats !== undefined && stats.isDirectory();
}

// @purity non-pure
function parsedOrNull(filePath) {
  const text = readTextOrNull(filePath);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

// Summary: formerLogEvents shall return the Events of a `server.log` of 0.7.x, or none for any other file.
// Why: 0.8.0 writes `formatVersion` into the same file of the same folder.
// @purity non-pure
function formerLogEvents(folder) {
  const text = readTextOrNull(path.join(folder, FORMER_LOG_NAME)) || "";
  const events = [];
  for (const line of text.split("\n")) {
    try {
      events.push(JSON.parse(line));
    } catch (error) {
      // Why: A line that is no JSON, such as a cut last line, tells nothing.
    }
  }
  const isFormer = events.length > 0 && events[0] && events[0].v === FORMER_LOG_VERSION && typeof events[0].event === "string";
  return isFormer ? events : [];
}

// Summary: readFormerDataState shall return "sure" for a folder with the data of 0.7.x, "unsure" for one whose `board.json` may be of
// somebody else, or "none".
// Spec: FR-653, IMPS-609
// Why: A file that is there and cannot be read throws FileUnreadable, because it is no missing file.
// @purity non-pure
function readFormerDataState(folder) {
  if (!isFolder(folder)) return "none";
  const board = parsedOrNull(path.join(folder, "board.json"));
  const baseline = parsedOrNull(path.join(folder, "baseline.json"));
  const certRecord = parsedOrNull(path.join(folder, FORMER_CERT_RECORD_NAME));
  const signs = [
    TOKEN_PATTERN.test((readTextOrNull(path.join(folder, "token.txt")) || "").trim()),
    Boolean(board && Array.isArray(board.elements)),
    Boolean(baseline && Array.isArray(baseline.items)),
    Boolean(certRecord && Number.isFinite(certRecord.notAfterMs)),
    (readTextOrNull(path.join(folder, "ca.crt")) || "").startsWith(CERT_START) && fs.existsSync(path.join(folder, "ca-key.pem")),
    formerLogEvents(folder).length > 0,
  ];
  return formerDataStateOf({ signCount: signs.filter(Boolean).length, hasBoardFile: fs.existsSync(path.join(folder, "board.json")) });
}

// Summary: readFormerEntries shall return the names in `folder` that 0.7.x wrote, in the order in which they move.
// Spec: IMPS-612
// @purity non-pure
function readFormerEntries(folder) {
  return FORMER_ENTRY_NAMES.filter((name) => fs.existsSync(path.join(folder, name)))
    .filter((name) => name !== FORMER_LOG_NAME || formerLogEvents(folder).length > 0);
}

// Summary: findFormerFolder shall return the folder with the data of 0.7.x under a Data Root: `board/`, the Data Root itself, or null.
// Spec: FR-653, FR-1059, IMPS-609
// Why: A folder `board/` may be one of the user, so the name alone is no sign.
// @purity non-pure
function findFormerFolder(pathsOfDataRoot) {
  return [pathsOfDataRoot.oldBoard, pathsOfDataRoot.root].find((folder) => readFormerDataState(folder) === "sure") || null;
}

// Summary: findUnsureOldVersionData shall return `{place, hasBoardFile}` of a folder or a file that may be of 0.7.x or of somebody else, or null.
// Spec: FR-1056, FR-1067, FR-1084
// @purity non-pure
function findUnsureOldVersionData(pathsOfDataRoot) {
  const boardFolderState = readFormerDataState(pathsOfDataRoot.oldBoard);
  // Why: Each read runs only when the answer before it leaves the question open, as unsureOldVersionDataOf asks in its order; a file
  // that cannot be read throws FileUnreadable only where the answer needs it. A place that is not read counts as "none" there.
  const rootState = boardFolderState === "unsure" ? "none" : readFormerDataState(pathsOfDataRoot.root);
  const hasBoardFolderEntries = boardFolderState === "none" && rootState !== "unsure" && isFolder(pathsOfDataRoot.oldBoard)
    && fs.readdirSync(pathsOfDataRoot.oldBoard).length > 0;
  return unsureOldVersionDataOf({ boardFolderState, rootState, hasBoardFolderEntries });
}

// Summary: foreignNamesIn shall return the names in a folder that 0.7.x did not give, without the links.
// @purity semi-pure-mutable
function foreignNamesIn(folder, isFormerName) {
  if (!isFolder(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => !entry.isSymbolicLink() && !FORMER_REST.test(entry.name) && !isFormerName(entry.name))
    .map((entry) => entry.name);
}

// Summary: hasForeignFiles shall be true when a folder of 0.7.x holds files of the user that move with it.
// Spec: FR-1062, FR-1108, IMPS-667
// Why: In the Data Root only the named entries move, so there only the folders among them count.
// @purity semi-pure-mutable
function hasForeignFiles(pathsOfDataRoot, folder) {
  const isWholeFolderMoved = folder === pathsOfDataRoot.oldBoard;
  return Object.entries(FORMER_FILE_NAMES).some(([name, pattern]) => foreignNamesIn(path.join(folder, name), (each) => pattern.test(each)).length > 0)
    || (isWholeFolderMoved && foreignNamesIn(folder, (name) => FORMER_ENTRY_NAMES.includes(name)).length > 0);
}

// Summary: checkFormerWork shall be false for a folder in which 0.7.x only started: with no `board.json`, or with one that holds no Element.
// Spec: FR-1086
// @purity non-pure
function checkFormerWork(folder) {
  const filePath = path.join(folder, "board.json");
  if (!fs.existsSync(filePath)) return false;
  const board = parsedOrNull(filePath);
  return !(board && Array.isArray(board.elements) && board.elements.length === 0);
}

// Summary: formerLanPaths shall return the paths of the LAN files of 0.7.x, or null without its data.
// Spec: FR-1031, IMPS-581, IMPS-744
// Why: 0.7.x named the certificate record `cert-info.json`.
// @purity non-pure
function formerLanPaths(pathsOfDataRoot) {
  const folder = findFormerFolder(pathsOfDataRoot);
  if (folder === null) return null;
  const paths = lanFolderPaths(folder);
  return Object.freeze({ ...paths, certRecord: paths.formerCertRecord });
}

// Summary: readFormerControlPorts shall return the control ports that a Server of 0.7.x named last in the logs of its data folders.
// Spec: FR-1032, IMPS-618
// Why: A Server of 0.7.x on another port than the one of this start writes into the same folder.
// @purity non-pure
function readFormerControlPorts(pathsOfDataRoot) {
  const ports = [pathsOfDataRoot.oldBoard, pathsOfDataRoot.root].flatMap((folder) => formerLogEvents(folder)
    .map((event) => event && event.controlPort)
    .filter((port) => Number.isInteger(port) && port > 0 && port < 65536).slice(-1));
  return [...new Set(ports)];
}

module.exports = {
  BOARD_ENTRY_NAMES, FORMER_COPIES_FOLDER, LAN_FILE_NAMES, readFormerControlPorts, readFormerDataState, readFormerEntries, findFormerFolder, formerLanPaths,
  hasForeignFiles, checkFormerWork, findUnsureOldVersionData,
};
