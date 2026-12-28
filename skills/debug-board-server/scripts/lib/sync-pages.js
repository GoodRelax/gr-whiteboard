"use strict";

// Summary: SyncPages (Use Case) connects the open Pages of one Loaded Board and keeps the Board in step between them.
// Spec: IMPS-46, IMPS-49, IMPS-50, IMPS-51, IMPS-52, IMPS-53, IMPS-19, IMPS-21, FR-027, ADR-003
// Why: A browser may freeze a Page in a hidden tab, so the Leader is the first Page on screen, else the first Page. HandOutJobs
// (hand-out-jobs.js) gives the Jobs to the Leader; it hears of each joined and each left Page through `onPageJoined`,
// `onPageLeft`, and `onPagesChanged`.

const { AppError } = require("./app-error");
const { newerElements, putElements, figureStampsDropped } = require("./board-store");
const { addFiles } = require("./board-files");

// Summary: unloadFieldOf shall return `{unloadAtMs}` while a warning of the idle unload shows, else no field.
// Spec: IMPS-203, IMPS-204
// Why: With no warning, the key is absent and never null (R3 Null Trap, OMPV).
// @purity pure
function unloadFieldOf(unloadAtMs) {
  return typeof unloadAtMs === "number" ? { unloadAtMs } : {};
}

// Summary: quietly shall return `run` as a function that never throws.
// Spec: FR-020
// Why: Each Page gets its change, whatever happens to the stream of another Page.
// @purity pure
function quietly(run) {
  return (...args) => {
    // @purity non-pure
    try {
      run(...args);
    } catch (error) {
      // Why: The HTTP adapter takes a broken stream off with remove().
    }
  };
}

// Summary: createSyncPages shall return the Pages of one Loaded Board.
// Why: `elements` is the Board (Map id -> Element), `files` the images (Map id -> file).
// Why: `onBoardChanged(changed)` and `onFilesAdded(files)` tell the session what came in. `streamOpenedFields()` gives the fields of
// `streamOpened` that the session owns.
// Why: `onPageJoined()` runs when a Page joined, before its `streamOpened`; `onPageLeft(pageId)` runs when a Page left, before the
// Leader is told; `onPagesChanged()` runs at the end of each join, leave, and change of the view, after the Pages heard of the Leader.
// @purity non-pure
function createSyncPages({
  elements, events, files = new Map(), onBoardChanged, onFilesAdded = () => {}, lanLinks = () => [], isLanMode = () => false,
  unloadAtMs = () => null, streamOpenedFields = () => ({}), onPageJoined = () => {}, onPageLeft = () => {}, onPagesChanged = () => {},
}) {
  // Why: pageId -> { send(type, data), close(), editingId, isVisible }. A Map keeps the order in which pages joined.
  const pages = new Map();
  // Spec: IMPS-65, FR-074
  let sendStatus = Object.freeze({ unsentChangeCount: 0, isAutoSendOn: false });

  // Summary: leaderPageId shall return the first Page on screen, else the first Page, leaving out the Pages in `skippedPageIds`, or null.
  // Spec: IMPS-46, IMPS-48
  // @purity semi-pure-mutable
  function leaderPageId(skippedPageIds = new Set()) {
    let fallback = null;
    for (const [pageId, page] of pages) {
      if (skippedPageIds.has(pageId)) continue;
      if (page.isVisible) return pageId;
      if (fallback === null) fallback = pageId;
    }
    return fallback;
  }

  // Summary: announceLeader shall tell the old and the new Leader when the Leader changed.
  // Spec: IMPS-51
  // Why: `toldId` already knows, because it got streamOpened.
  // @purity non-pure
  function announceLeader(before, toldId = null) {
    const after = leaderPageId();
    if (after === before) return;
    if (before !== null && pages.has(before)) sendToPage(before, "leaderChanged", { isLeader: false });
    if (after !== null && after !== toldId) sendToPage(after, "leaderChanged", { isLeader: true });
  }

  // @purity non-pure
  function sendToPage(pageId, type, data) {
    const page = pages.get(pageId);
    if (page) page.send(type, data);
  }

  // @purity non-pure
  function broadcast(type, data, exceptId) {
    for (const [pageId, page] of [...pages]) {
      if (pageId !== exceptId && pages.get(pageId) === page) page.send(type, data);
    }
  }

  // Summary: addPage shall take the stream of one Page, send streamOpened, and return { remove }.
  // Spec: IMPS-21, IMPS-22, IMPS-203, IMPS-310
  // Why: `isPageVisible` tells whether the page is on screen now; a page that does not say counts as shown.
  // Why: `close()` ends the stream. A new stream with the same Page ID ends the old one, and `remove` of the old one then does nothing.
  // @purity non-pure
  function addPage(pageId, send, isPageVisible = true, close = () => {}) {
    const before = leaderPageId();
    const old = pages.get(pageId);
    const page = { send: quietly(send), close: quietly(close), editingId: null, isVisible: isPageVisible !== false };
    pages.set(pageId, page);
    onPageJoined();
    if (old) old.close();
    const isLeader = leaderPageId() === pageId;
    page.send("streamOpened", {
      pageId, isLeader, sendStatus, elements: [...elements.values()], files: [...files.values()],
      isLanMode: isLanMode(), lanLinks: lanLinks(), ...unloadFieldOf(unloadAtMs()), ...streamOpenedFields(),
    });
    events.emit({ event: "PageJoined", openPageCount: pages.size });
    announceLeader(before, pageId);
    onPagesChanged();
    return Object.freeze({
      // @purity non-pure
      remove() {
        if (pages.get(pageId) === page) removePage(pageId);
      },
    });
  }

  // Spec: IMPS-49, IMPS-50
  // @purity non-pure
  function removePage(pageId) {
    const before = leaderPageId();
    if (!pages.delete(pageId)) return;
    events.emit({ event: "PageLeft", openPageCount: pages.size });
    onPageLeft(pageId);
    announceLeader(before === pageId ? null : before);
    onPagesChanged();
  }

  // Summary: setVisible shall note that a Page was shown or hidden, and tell a change of the Leader.
  // Spec: IMPS-52, IMPS-53
  // @purity non-pure
  function setVisible(pageId, isPageVisible) {
    const page = pages.get(pageId);
    if (!page) return;
    const before = leaderPageId();
    page.isVisible = isPageVisible === true;
    announceLeader(before);
    onPagesChanged();
  }

  // Summary: mergeChanges shall put the Elements of `list` that are newer than the Board on the Board, send them to every Page but
  // `fromPageId`, and return them.
  // Spec: IMPS-19, IMPS-20, IMPS-137, FR-100
  // Why: `fromPageId` null sends to every Page: the change comes from the Server.
  // @purity non-pure
  function mergeChanges(list, fromPageId) {
    const changed = newerElements(elements, list);
    putElements(elements, changed);
    if (changed.length > 0) {
      broadcast("elementsChanged", { elements: changed }, fromPageId);
      onBoardChanged(changed);
    }
    return changed;
  }

  // Summary: receiveElements shall merge the Elements of a Page and send the changed ones to the other Pages.
  // Spec: IMPS-19, IMPS-20, IMPS-232, IMPS-233
  // @purity non-pure
  function receiveElements(pageId, list, editingId) {
    const page = pages.get(pageId);
    if (page && editingId !== undefined) page.editingId = typeof editingId === "string" ? editingId : null;
    return mergeChanges(figureStampsDropped(Array.isArray(list) ? list : [], elements), pageId).length;
  }

  // Summary: receiveFiles shall send new image files to the other Pages and return { addedFileCount, refusedFiles }.
  // Spec: IMPS-79, FR-083, FR-453
  // Why: With `pageId` null, the files come from the Server (a load), and every Page gets them.
  // @purity non-pure
  function receiveFiles(pageId, list) {
    const result = addFiles(files, list);
    if (result.added.length > 0) {
      broadcast("filesAdded", { files: result.added }, pageId);
      onFilesAdded(result.added);
    }
    for (const bad of result.rejected) events.emit({ event: "FileRefused", fileId: bad.id, reason: bad.reason });
    return { addedFileCount: result.added.length, refusedFiles: result.rejected.map(({ id, reason }) => ({ fileId: id, reason })) };
  }

  // Summary: shareOperationChanges shall send the Elements of an Operation that the Board took to the other Pages, and the
  // Elements that the Leader `pageId` does not have yet to the Leader.
  // Spec: FR-099, FR-102
  // Why: The Operation put `changed` on the Board already (applyOperation of HandOutJobs).
  // @purity non-pure
  function shareOperationChanges(pageId, changed, serverChanged) {
    if (changed.length === 0) return;
    broadcast("elementsChanged", { elements: changed }, pageId);
    if (serverChanged.length > 0) sendToPage(pageId, "elementsChanged", { elements: serverChanged });
    onBoardChanged(changed);
  }

  // Summary: applyServerChanges shall merge the changes that the Server itself makes (delete, undo) and send them to every Page.
  // Spec: IMPS-137, IMPS-146, FR-100, FR-103
  // @purity non-pure
  function applyServerChanges(list) {
    return mergeChanges(list, null);
  }

  // @purity semi-pure-mutable
  function editingIds() {
    const ids = new Set();
    for (const page of pages.values()) {
      if (page.editingId) ids.add(page.editingId);
    }
    return ids;
  }

  // Spec: IMPS-42, IMPS-86, IMPS-103, IMPS-122
  // @purity semi-pure-mutable
  function throwIfNoPage() {
    if (pages.size === 0) throw new AppError("NoPage", 503, "no page is open; open the Board URL in a browser");
  }

  // @purity non-pure
  function setSendStatus(unsentChangeCount, isAutoSendOn) {
    if (unsentChangeCount === sendStatus.unsentChangeCount && isAutoSendOn === sendStatus.isAutoSendOn) return;
    sendStatus = Object.freeze({ unsentChangeCount, isAutoSendOn });
    broadcast("sendStatusChanged", sendStatus);
  }

  // Summary: setIdleWarning shall tell every Page the time of the unload, or send no time when a touch ended the warning.
  // Spec: IMPS-202, IMPS-204, FR-160
  // @purity non-pure
  function setIdleWarning(atMs) {
    broadcast("unloadScheduled", unloadFieldOf(atMs));
  }

  // Summary: sendSignal shall send `signalChanged {signal}` to every Page; the BoardSignalStateMachine of the session owns the Signal.
  // Spec: IMPS-59, ADR-54
  // @purity non-pure
  function sendSignal(signal) {
    broadcast("signalChanged", { signal });
  }

  // Spec: IMPS-309
  // @purity non-pure
  function setWatchers(view) {
    broadcast("watchersChanged", { count: view.count, names: [...view.names] });
  }

  // Spec: IMPS-318
  // @purity non-pure
  function sendUnmatched(names) {
    broadcast("mentionUnmatched", { names: [...names] });
  }

  // Spec: FR-1143, IMPS-700
  // @purity non-pure
  function sendScroll(region) {
    broadcast("scrollRequested", { region });
  }

  // Spec: IMPS-275
  // @purity non-pure
  function sendBoardIdChanged(newBoardId) {
    broadcast("boardIdChanged", { newBoardId });
  }

  // Summary: sendTitle shall tell every Page the new title of its Board.
  // Spec: FR-202, IMPS-643
  // @purity non-pure
  function sendTitle(title) {
    broadcast("titleChanged", { title });
  }

  // Spec: FR-425
  // @purity non-pure
  function sendLineHeight(lineHeight) {
    broadcast("lineHeightChanged", { lineHeight });
  }

  // Summary: sendLanMode shall send `lanModeChanged {isLanMode, lanLinks}` with the LAN links of this Board to every Page, after LAN mode
  // started or ended.
  // Spec: FR-1224, FR-1239, IMPS-731, IMPS-743
  // @purity non-pure
  function sendLanMode() {
    broadcast("lanModeChanged", { isLanMode: isLanMode(), lanLinks: lanLinks() });
  }

  // Summary: closeStreams shall tell every Page why its Board goes away, and end its stream.
  // Spec: IMPS-324, IMPS-6
  // @purity non-pure
  function closeStreams(reason) {
    const leaving = [...pages.values()];
    pages.clear();
    for (const page of leaving) {
      page.send("streamCloseAnnounced", { reason });
      page.close();
    }
  }

  return Object.freeze({
    addPage,
    removePage,
    setVisible,
    leaderPageId,
    sendToPage,
    mergeChanges,
    receiveElements,
    receiveFiles,
    shareOperationChanges,
    applyServerChanges,
    editingIds,
    throwIfNoPage,
    setSendStatus,
    // @purity semi-pure-mutable
    sendStatus: () => sendStatus,
    setIdleWarning,
    sendSignal,
    setWatchers,
    sendUnmatched,
    sendScroll,
    sendBoardIdChanged,
    sendTitle,
    sendLineHeight,
    sendLanMode,
    closeStreams,
    // @purity semi-pure-mutable
    openPageCount: () => pages.size,
  });
}

module.exports = { createSyncPages };
