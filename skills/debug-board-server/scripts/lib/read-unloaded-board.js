"use strict";

// Summary: ReadUnloadedBoard (Use Case) answers the reads of a Board from its files, with no load.
// Spec: FR-245, IMPS-440

const { createAsideNotes } = require("./aside-notes");
const { countOf, summarizeBoard } = require("./board-diff");
const { addFiles } = require("./board-files");
const { elementMapOf } = require("./keep-board-on-disk");
const { toItems } = require("./board-store");
const { boardUrls } = require("./lan");
const { baselineOf, sentReplyOf, unsentDiffOf } = require("./send-person-changes");

const SNAPSHOT_FILE_NAME = /^[1-9][0-9]*\.json$/;

// Summary: linksOf shall return the links of one Board for the browser on this computer and for the LAN.
// Spec: FR-044, FR-046, FR-952, IMPS-440
// Why: `networkOf()` holds LAN mode, because LAN mode starts while the Board Server runs (4.4.14).
// @purity semi-pure-mutable
function linksOf({ config, networkOf, id, token }) {
  const { isLanMode, lanPort, addresses } = networkOf();
  const urls = boardUrls({ isLanMode, port: config.port, lanPort, token, lanAddresses: addresses, boardId: id });
  return { url: urls.local, lanUrls: urls.lan };
}

// Summary: createReadUnloadedBoard shall read one Unloaded Board from its files, and load nothing.
// Spec: FR-245, FR-774, FR-775, FR-776
// Why: A file that cannot be read is kept aside as at a load, so its warning goes out here.
// Why: The ports `store` (loadBoard, loadBaseline, namesIn, createFileStore, createSentLog) and `excalidrawFormat`
// (toExcalidrawFile) come from the wiring (board-server-ports.js), so this Use Case imports no Adapter.
// @purity non-pure
function createReadUnloadedBoard({ id, catalog, config, events, clock, networkOf, store, excalidrawFormat, asideNotes = createAsideNotes() }) {
  const pathsOf = () => catalog.pathsOf(id);

  // @purity non-pure
  function warn(message) {
    asideNotes.add(id, message, events.forBoard(id).emit({ event: "BoardFileSetAside", problemText: message }));
  }

  // @purity non-pure
  function readElements() {
    const loaded = store.loadBoard(pathsOf().board, clock.now());
    if (loaded.warning) warn(loaded.warning);
    return elementMapOf(loaded.elements, clock.now());
  }

  // Why: The names are counted, because reading up to 20 whole Boards only for a number is slow. A folder that does not exist
  // holds none; a folder that cannot be read throws FileUnreadable.
  // @purity semi-pure-mutable
  function undoCount() {
    return Math.min(config.undoDepth, store.namesIn(pathsOf().snapshots).filter((name) => SNAPSHOT_FILE_NAME.test(name)).length);
  }

  return Object.freeze({
    // @purity non-pure
    status() {
      const elements = readElements();
      const current = summarizeBoard(elements.values());
      const baseline = baselineOf(store.loadBaseline(pathsOf().baseline), elements);
      return {
        id,
        title: catalog.get(id).title,
        isLoaded: false,
        isLanMode: networkOf().isLanMode,
        openPageCount: 0,
        watchers: { count: 0, names: [] },
        queueLength: 0,
        signal: "unwatched",
        isAutoSendOn: false,
        unsentChangeCount: countOf(unsentDiffOf({ baseline, current, firstSeenMs: new Map(), editingIds: new Set() })),
        itemCount: toItems(elements).length,
        undoCount: undoCount(),
      };
    },
    // @purity non-pure
    sends(query) {
      const sentLog = store.createSentLog(pathsOf, clock.now);
      for (const message of sentLog.takeWarnings()) warn(message);
      return sentReplyOf(sentLog, query);
    },
    // Spec: FR-1102, IMPS-659
    // @purity non-pure
    markSendsShown(shown) {
      store.createSentLog(pathsOf, clock.now).markShown(shown);
    },
    // @purity non-pure
    excalidrawFile() {
      const files = new Map();
      addFiles(files, store.createFileStore(pathsOf).readAll(warn));
      return excalidrawFormat.toExcalidrawFile(readElements(), files);
    },
  });
}

module.exports = { createReadUnloadedBoard, linksOf };
