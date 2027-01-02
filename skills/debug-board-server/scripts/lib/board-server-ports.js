"use strict";

// Summary: BoardServerPorts (Framework) assembles the ports that the Use Cases of the Board Server get: the files of the Board
// Folders, the `.excalidraw` file format, the line of an Event, the check of an imported file id, the random sources, and the version.
// Spec: 4.1, 4.2.3
// Why: Spec 4.1 lets a Use Case depend on Entities and on the ports passed in, never on an Adapter or a Node I/O module. server.js
// passes BOARD_SERVER_PORTS to HostBoards, which hands each Use Case the part it needs; a test passes the same object or fakes.

const crypto = require("crypto");
const { version: PACKAGE_VERSION } = require("../../package.json");
const {
  createFileStore, createSnapshotStore, deleteExpiredUnloadCopies, filePathIn, keepBrokenFile, loadBaseline, loadBoard, namesIn, pauseMs,
  readUnloadCopyFolder, saveBaseline, saveBoard, writeFileAtomic, writePictureFileIn,
} = require("./board-folder-file-store");
const { eventLine } = require("./event-sink");
const { parseExcalidrawFile, toExcalidrawFile } = require("./excalidraw-file-codec");
const { createSentLog } = require("./sent-log");
const { createSvgLinks, isPlacedFileId } = require("./svg-links");

// Spec: IMPS-20
// Why: A random versionNonce, as Excalidraw makes them.
// @purity non-pure
function randomNonce() {
  return crypto.randomInt(1, 2 ** 31 - 1);
}

// @purity non-pure
function randomElementId() {
  return crypto.randomBytes(15).toString("base64url");
}

// Why: `store` reads and writes the files of one Board Folder through `pathsOf()`; `pauseMs(ms)` waits before another try of a
// save at a stop. `excalidrawFormat` reads and writes the `.excalidraw` format. `nonce()` and `newId()` give a new versionNonce and
// a new Element ID. `version` is the version of the plugin for `GET /v1/status`.
const BOARD_SERVER_PORTS = Object.freeze({
  store: Object.freeze({
    loadBoard, saveBoard, loadBaseline, saveBaseline, keepBrokenFile, namesIn, readUnloadCopyFolder, deleteExpiredUnloadCopies,
    filePathIn, writeFileAtomic, writePictureFileIn, pauseMs, createFileStore, createSnapshotStore, createSentLog, createSvgLinks,
  }),
  excalidrawFormat: Object.freeze({ toExcalidrawFile, parseExcalidrawFile }),
  eventLine,
  isPlacedFileId,
  nonce: randomNonce,
  newId: randomElementId,
  version: PACKAGE_VERSION,
});

module.exports = { BOARD_SERVER_PORTS };
