"use strict";

// Summary: KeepBoardOnDisk (Use Case) keeps the data of one Loaded Board on disk.
// Spec: IMPS-414, IMPS-415, FR-040, FR-161
// Why: It tries a write that failed again at the next save, and tells each fault of saving once (SaveFailed).

const { faultCodeOf } = require("./app-error");
const { pruneDeleted } = require("./board-store");

const DELETED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

// Summary: messageOf shall return the text of a fault.
// @purity pure
function messageOf(error) {
  return String(error && error.message);
}

// Summary: elementMapOf shall return the Elements of `board.json` as a Map, without the deleted ones that are too old.
// Spec: FR-991
// @purity pure
function elementMapOf(list, nowMs) {
  const elements = new Map();
  for (const element of pruneDeleted(list.filter(Boolean), nowMs, DELETED_KEEP_MS)) {
    if (typeof element.id === "string") elements.set(element.id, element);
  }
  return elements;
}

// Summary: newestExportName shall return the name of the newest export when `board.json` did not change after it, or null.
// Spec: FR-161, IMPS-592
// Why: `exports` are `{name, mtimeMs}`; the names hold the time, so the last name in order is the newest.
// @purity pure
function newestExportName({ isBoardDirty, exports, boardMtimeMs }) {
  const newest = [...exports].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).pop();
  if (isBoardDirty || newest === undefined || boardMtimeMs === null) return null;
  return newest.mtimeMs >= boardMtimeMs ? newest.name : null;
}

// Summary: createKeepBoardOnDisk shall return the saving of one Loaded Board.
// Why: `pathsOf()` gives the paths of the current Board ID. `baselineItems()` gives the Baseline to write, and `wasBaselineRead()`
// tells whether the load read a `baseline.json`. `emit(event)` sends an Event of the Board.
// Why: The ports `store` (saveBoard, saveBaseline, readExportFolder, filePathIn, writeFileAtomic of board-folder-file-store.js) and
// `excalidrawFormat` (toExcalidrawFile, exportFileName of excalidraw-file-codec.js) come from the wiring, so this Use Case imports no Adapter.
// @purity non-pure
function createKeepBoardOnDisk({
  pathsOf, boardIdOf, catalog, elements, files, fileStore, svgLinks, sentLog, baselineItems, wasBaselineRead, lastTouchMs, emit, clock,
  store, excalidrawFormat,
}) {
  // Why: The faults of saving that the Agent heard of since the last save that worked.
  const toldSaveFaults = new Set();
  // Why: Image files and SVG links whose write failed; each save tries them again.
  const unsavedFiles = new Map();
  const unsavedLinks = new Map();
  let isBoardDirty = false;
  let isBaselineDirty = false;
  // Why: The first save of a Board writes `baseline.json` too; a Board with no such file would count as sent after a restart.
  let isBaselineWritten = false;

  // Summary: reportSaveFault shall tell one fault of saving once, until everything could be saved again.
  // Spec: FR-040, FR-688, FR-1075
  // Why: The Board tries again every `saveMs`, and each line wakes the Agent. The path in the text differs, so the code is what counts.
  // @purity non-pure
  function reportSaveFault(error, place = "") {
    const fault = faultCodeOf(error);
    if (toldSaveFaults.has(fault)) return;
    toldSaveFaults.add(fault);
    emit({ event: "SaveFailed", problemText: place + messageOf(error) });
  }

  // Summary: writeUnsaved shall write every image file and SVG link that is not on the disk yet, and report false while one is left.
  // Spec: IMPS-82, FR-571, IMPS-548
  // @purity non-pure
  function writeUnsaved() {
    for (const [unsaved, write] of [
      [unsavedFiles, (fileId, file) => fileStore.write(file)],
      [unsavedLinks, (fileId, link) => svgLinks.add(fileId, link)],
    ]) {
      for (const [fileId, value] of [...unsaved]) {
        try {
          write(fileId, value);
          unsaved.delete(fileId);
        } catch (error) {
          reportSaveFault(error);
        }
      }
    }
    return unsavedFiles.size + unsavedLinks.size === 0;
  }

  // Spec: IMPS-82
  // @purity non-pure
  function saveFiles(added) {
    for (const file of added) unsavedFiles.set(file.id, file);
    writeUnsaved();
  }

  // Summary: storeLink shall keep the link from an import to its original file.
  // Spec: IMPS-548, IMPS-537, FR-866
  // @purity non-pure
  function storeLink(fileId, link) {
    if (!link) return;
    unsavedLinks.set(fileId, link);
    writeUnsaved();
  }

  // Summary: writeBoard shall write `board.json` when the Board changed, and report false when the write failed.
  // Spec: IMPS-414
  // @purity non-pure
  function writeBoard() {
    if (!isBoardDirty) return true;
    try {
      store.saveBoard(pathsOf().board, [...elements.values()]);
      isBoardDirty = false;
      return true;
    } catch (error) {
      reportSaveFault(error);
      return false;
    }
  }

  // @purity non-pure
  function writeBaseline() {
    if (!isBaselineDirty) return true;
    try {
      store.saveBaseline(pathsOf().baseline, baselineItems());
      isBaselineDirty = false;
      isBaselineWritten = true;
      return true;
    } catch (error) {
      reportSaveFault(error);
      return false;
    }
  }

  // Summary: saveChanges shall write everything that changed or that could not be written before, and report false when a write failed.
  // Spec: IMPS-414, IMPS-415, FR-040, FR-076, IMPS-661, IMPS-663
  // Why: The files come first, so `board.json` never names a picture that is not on the disk.
  // Why: `baseline.json` comes after `board.json`, and waits while that write fails. An Item that only the Baseline has would go out with
  // the next Send as a deletion that nobody made.
  // @purity non-pure
  function saveChanges() {
    let isSaved = writeUnsaved();
    try {
      sentLog.flush();
    } catch (error) {
      reportSaveFault(error);
      isSaved = false;
    }
    if (isBoardDirty && !isBaselineWritten && !wasBaselineRead()) isBaselineDirty = true;
    if (!writeBoard() || !writeBaseline()) isSaved = false;
    if (isSaved) toldSaveFaults.clear();
    return isSaved;
  }

  // Summary: saveAll shall write `board.json`, `baseline.json`, `sends.json`, and `meta.json`, and report false when a write failed.
  // Spec: FR-570, IMPS-333
  // @purity non-pure
  function saveAll() {
    const isSaved = saveChanges();
    try {
      catalog.update(boardIdOf(), { lastUsedMs: lastTouchMs() });
      return isSaved;
    } catch (error) {
      reportSaveFault(error);
      return false;
    }
  }

  // Summary: exportBoard shall write the Board as an `.excalidraw` file into `unload-copies/` and return its path, or null.
  // Spec: FR-161
  // Why: A Board that did not change since its last export keeps that file, so the folder does not grow at each idle stop.
  // @purity non-pure
  function exportBoard() {
    try {
      const folder = pathsOf().unloadCopies;
      const newest = newestExportName({ isBoardDirty, ...store.readExportFolder(folder, pathsOf().board) });
      if (newest !== null) return store.filePathIn(folder, newest);
      const filePath = store.filePathIn(folder, excalidrawFormat.exportFileName(new Date(clock.now())));
      store.writeFileAtomic(filePath, JSON.stringify(excalidrawFormat.toExcalidrawFile(elements, files)));
      return filePath;
    } catch (error) {
      reportSaveFault(error, "cannot export the board: ");
      return null;
    }
  }

  // Summary: keepSend shall add one Send to `sends.json`; a write that fails still counts the Send.
  // Spec: IMPS-336, IMPS-73, IMPS-74
  // @purity non-pure
  function keepSend(event) {
    try {
      sentLog.append(event);
    } catch (error) {
      reportSaveFault(error);
    }
  }

  // Spec: FR-1102
  // Why: The Agent has the Sends already, so a write that fails only sends SaveFailed, and the next save writes the file again.
  // @purity non-pure
  function markSendsShown(shown) {
    try {
      sentLog.markShown(shown);
    } catch (error) {
      reportSaveFault(error);
    }
  }

  return Object.freeze({
    reportSaveFault,
    // Spec: FR-1076, IMPS-639
    // Why: At a stop, the last changes may be lost, so the Agent hears of each fault once more.
    // @purity non-pure
    forgetToldFaults() {
      toldSaveFaults.clear();
    },
    // @purity non-pure
    noteBoardChanged() {
      isBoardDirty = true;
    },
    // @purity non-pure
    noteBaselineChanged() {
      isBaselineDirty = true;
    },
    // Spec: IMPS-669
    // Why: False when `sends.json` or `board.json` could not be written, so the Page can tell the Person (FR-040).
    isSendSaved: () => sentLog.isSaved() && !isBoardDirty,
    saveFiles,
    storeLink,
    saveChanges,
    saveAll,
    exportBoard,
    keepSend,
    markSendsShown,
  });
}

module.exports = { createKeepBoardOnDisk, elementMapOf, messageOf, newestExportName };
