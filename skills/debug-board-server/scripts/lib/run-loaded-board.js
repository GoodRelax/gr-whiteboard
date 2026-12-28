"use strict";

// Summary: RunLoadedBoard (Use Case) runs one Loaded Board: it wires the parts of the Board and gives the public face of the session.
// Spec: IMPS-46, FR-070, IMPS-200, IMPS-336, ADR-012
// Why: The Host loads, moves, and unloads a session; the HTTP adapters call its public face (16.3 of the architecture).
// Why: The parts are LimitBoardSize, KeepBoardOnDisk, KeepOperationLog, SendPersonChanges, SyncPages, HandOutJobs, RunOperations,
// ReceivePageChanges, and ShowArea; the session keeps the timers, the Watchers, the Signal, and the order of an unload.
// Why: The files, the `.excalidraw` format, and the line of an Event come through the ports of board-server-ports.js, so no file
// here imports an Adapter or a Node I/O module (4.1).

const { AppError, faultCodeOf } = require("./app-error");
const { createShowArea } = require("./show-area");
const { createAsideNotes } = require("./aside-notes");
const { addFiles, totalChars } = require("./board-files");
const { watcherNameOf, WATCHER_NAME_RULE } = require("./board-id");
const { createLimitBoardSize } = require("./limit-board-size");
const { createKeepBoardOnDisk, elementMapOf, messageOf } = require("./keep-board-on-disk");
const { createKeepOperationLog } = require("./keep-operation-log");
const { createAliveChecks, createBoardSignal, isActivity } = require("./board-signal");
const { createEventDispatcher, dispatchRequest } = require("./event-dispatcher");
const { toItems } = require("./board-store");
const { createHandOutJobs } = require("./hand-out-jobs");
const { createIdleTimer, warnTimeOf } = require("./idle-timer");
const { lanLinksOf } = require("./lan");
const { createRunOperations, overlapIdsOf } = require("./run-operations");
const { createSyncPages } = require("./sync-pages");
const { createReceivePageChanges } = require("./receive-page-changes");
const { createSendPersonChanges, sentReplyOf } = require("./send-person-changes");
const { createTrackWatchers } = require("./track-watchers");

// Why: At a stop there is no later save, so a file that another program holds gets two more tries.
const STOP_SAVE_TRIES = 3;
const STOP_SAVE_GAP_MS = 100;
// Spec: IMPS-202
const IDLE_WARN_MS = 5 * 60000;
// Spec: FR-715
// Why: The Events of the Monitor list (5.6). Only these go to the watch streams; the others stay in `server.log`.
const MONITOR_EVENTS = Object.freeze(new Set([
  "MessagesSent", "MessageReceived", "MessageEdited", "DrawingAdded", "PageJoined", "PageLeft", "AnswerFailed",
  "SaveFailed", "FileRefused", "BoardFileSetAside", "BoardIdChanged",
]));

// Summary: guardedClock shall return `clock` with timers whose callback hands an error to `onError` and never throws.
// Spec: FR-040
// Why: An error in a timer would end the Server with every other Board; here it stays with its own Board.
// @purity non-pure
function guardedClock(clock, onError) {
  const guarded = (run) => () => {
    // @purity non-pure
    try {
      run();
    } catch (error) {
      onError(error);
    }
  };
  return Object.freeze({
    now: () => clock.now(),
    monoNowMs: () => clock.monoNowMs(),
    setTimeout: (run, ms) => clock.setTimeout(guarded(run), ms),
    clearTimeout: (timer) => clock.clearTimeout(timer),
    setInterval: (run, ms) => clock.setInterval(guarded(run), ms),
    clearInterval: (timer) => clock.clearInterval(timer),
  });
}

// Summary: createRunLoadedBoard shall read the files of one Board and return its session; no timer runs before `start()`.
// Spec: FR-004, IMPS-72, IMPS-151, IMPS-413, IMPS-346, IMPS-418
// Why: `events` is the EventSink of the Server. `nonce()` and `newId()` are passed in, so tests can fix them.
// Why: `ports` is BOARD_SERVER_PORTS (board-server-ports.js) or a fake: `store`, `excalidrawFormat`, `eventLine`, `isPlacedFileId`.
// Why: `onIdle(session)` asks the Host to unload the Board. A file of a newer version throws UnsupportedDataVersion here.
// @purity non-pure
function createRunLoadedBoard({
  id, catalog, config, events, clock: serverClock, ports, nonce, newId, networkOf, onIdle, imageRoomChars, debugLog,
  asideNotes = createAsideNotes(), dispatcher = createEventDispatcher(),
}) {
  const { store, excalidrawFormat, eventLine } = ports;
  let currentId = id;
  let isClosed = false;
  let lastTimerFault = "";
  const clock = guardedClock(serverClock, warnOfTimerFault);
  const pathsOf = () => catalog.pathsOf(currentId);
  const boardIdOf = () => currentId;
  const boardEvents = events.forBoard(boardIdOf);
  const loadedAtMs = clock.now();
  const idleMs = config.idleUnloadMs;

  // Summary: emit shall write one Event of this Board, and send the same line to the Watchers when it is in the Monitor list.
  // Spec: FR-060, FR-715
  // @purity non-pure
  function emit(event) {
    const line = boardEvents.emit(event, warnOfOutputFault);
    if (MONITOR_EVENTS.has(event.event)) watchers.write(line);
    return line;
  }

  // Summary: tellLeftOut shall send the Event for a file that the Server set aside or left out at the load, and keep it for the user.
  // Spec: FR-041, FR-855, FR-1071, FR-1072
  // @purity non-pure
  function tellLeftOut(event, text) {
    asideNotes.add(currentId, text, emit(event));
  }

  // @purity non-pure
  function tellSetAside(problemText) {
    tellLeftOut({ event: "BoardFileSetAside", problemText }, problemText);
  }

  // Spec: FR-040, FR-869, FR-1053, IMPS-600
  // Why: A timer can fail at every tick, so the same error is written once.
  // @purity non-pure
  function warnOfTimerFault(error) {
    const fault = messageOf(error);
    if (fault === lastTimerFault) return;
    lastTimerFault = fault;
    warnOfOutputFault(error);
  }

  // @purity non-pure
  function warnOfOutputFault(error) {
    try {
      debugLog.write({ component: "RunLoadedBoard", board: currentId, event: "ErrorCaught", errorCode: faultCodeOf(error) });
    } catch {
      // Why: Keep delivering Board outputs when the diagnostic sink fails.
    }
  }

  // Spec: FR-1054, IMPS-601
  // Why: An event that a state cannot have is a fault of the Server and no news for the Agent, so it goes to debug.log (4.4 of the spec).
  // @purity non-pure
  function warnOfState(machineName, eventName, stateName) {
    debugLog.write({ component: machineName, board: currentId, event: eventName, errorCode: `UnexpectedIn${stateName}` });
  }

  // Spec: IMPS-59, FR-418, ADR-54
  // Why: The BoardSignalStateMachine is the one owner of the Signal of the Board; the sessions post activities, and the Watchers raise events.
  const boardSignal = createBoardSignal({
    dispatcher,
    onSignalChanged: (signal) => syncPages.sendSignal(signal),
    onStateError: (eventName, stateName) => warnOfState("BoardSignalStateMachine", eventName, stateName),
    raiseToAliveChecks: (event, stageOutput) => aliveChecks.receive(event, stageOutput),
  });

  // Spec: IMPS-722, IMPS-724, FR-1208, FR-1209, FR-1210, ADR-56
  const aliveChecks = createAliveChecks({
    clock, dispatcher,
    openSessionKeys: () => watchers.openSessionKeys(),
    writeCheckToSession: (sessionKey) => watchers.writeToSession(sessionKey, aliveCheckLine()),
    writeCheckToStream: (writeLine) => writeLine(aliveCheckLine()),
    raiseAliveReplyMissed: (session, postIdentity, disposition, stageOutput) => {
      boardSignal.receive({ trigger: "AliveReplyMissed", session, postIdentity, disposition }, stageOutput);
    },
  });

  // Spec: FR-1208, IMPS-724
  // @purity non-pure
  function aliveCheckLine() {
    return boardEvents.emit({ event: "AliveCheckRequested" }, warnOfOutputFault);
  }

  const watchers = createTrackWatchers({
    clock, dispatcher,
    boardIdOf,
    eventLine,
    onWatchers: (view) => syncPages.setWatchers(view),
    raiseToBoardSignal: (trigger, session, stageOutput) => boardSignal.receive({ trigger, session }, stageOutput),
    onStateError: (eventName, stateName) => warnOfState("WatcherPresenceStateMachine", eventName, stateName),
  });

  // Section: the load of the files

  const loaded = store.loadBoard(pathsOf().board, loadedAtMs);
  if (loaded.warning) tellSetAside(loaded.warning);
  const elements = elementMapOf(loaded.elements, loadedAtMs);

  const fileStore = store.createFileStore(pathsOf);
  const files = new Map();
  for (const bad of addFiles(files, fileStore.readAll(tellSetAside)).rejected) {
    tellLeftOut({ event: "FileRefused", fileId: bad.id, reason: bad.reason }, `the image ${bad.id} was left out: ${bad.reason}`);
  }

  const operationLog = createKeepOperationLog({
    store: store.createSnapshotStore(pathsOf, clock.now), undoDepth: config.undoDepth,
    reportFault: (error, step) => debugLog.write({ component: "KeepOperationLog", board: currentId, event: "ErrorCaught", kind: step, errorCode: faultCodeOf(error) }),
  });
  const sentLog = store.createSentLog(pathsOf, clock.now);
  const svgLinks = store.createSvgLinks(pathsOf, clock.now);
  for (const message of [...operationLog.load(), ...sentLog.takeWarnings(), ...svgLinks.takeWarnings()]) {
    tellSetAside(message);
  }
  let lastTouchMs = loadedAtMs;

  const keepBoardOnDisk = createKeepBoardOnDisk({
    pathsOf,
    boardIdOf,
    catalog,
    elements,
    files,
    fileStore,
    svgLinks,
    sentLog,
    baselineItems: () => sendPersonChanges.baselineItems(),
    wasBaselineRead: () => storedBaseline.items !== null,
    lastTouchMs: () => lastTouchMs,
    emit,
    clock,
    store,
    excalidrawFormat,
  });
  try {
    svgLinks.pruneTo([...elements.values()].map((element) => element.fileId).filter(Boolean));
  } catch (error) {
    keepBoardOnDisk.reportSaveFault(error);
  }

  const limits = createLimitBoardSize(elements);
  const storedBaseline = store.loadBaseline(pathsOf().baseline);
  if (storedBaseline.broken) {
    const keptAs = store.keepBrokenFile(pathsOf().baseline, loadedAtMs);
    tellSetAside(`baseline.json could not be read (${storedBaseline.broken}); kept as ${keptAs}`);
  }

  // Section: the parts of the Board

  let tickTimer = null;
  let saveTimer = null;
  let idle = newIdleTimer();
  // Spec: FR-1125, FR-236, IMPS-690
  // Why: The Send count at the end of the last stream orders Sends even when the clock gives them the same time.
  const watchGaps = new Map();

  const sendPersonChanges = createSendPersonChanges({
    elements,
    storedBaseline,
    loadedAtMs,
    clock,
    config,
    editingIds: () => syncPages.editingIds(),
    setSendStatus: (unsentChangeCount, isAutoSendOn) => syncPages.setSendStatus(unsentChangeCount, isAutoSendOn),
    tellUnmatched,
    keepSend: (event) => keepBoardOnDisk.keepSend(event),
    saveChanges: () => keepBoardOnDisk.saveChanges(),
    isSendSaved: () => keepBoardOnDisk.isSendSaved(),
    emit,
    onBaselineChanged: () => keepBoardOnDisk.noteBaselineChanged(),
  });

  const syncPages = createSyncPages({
    elements,
    files,
    events: { emit },
    unloadAtMs: () => idle.warnedUnloadAtMs(),
    lanLinks: lanLinksNow,
    // Spec: IMPS-206, IMPS-743
    isLanMode: () => networkOf().isLanMode,
    streamOpenedFields,
    onBoardChanged: noteBoardChange,
    onFilesAdded: (added) => keepBoardOnDisk.saveFiles(added),
    onPageJoined: () => handOutJobs.notePageJoined(),
    onPageLeft: (pageId) => handOutJobs.notePageLeft(pageId),
    onPagesChanged: () => handOutJobs.handOutNextJob(),
  });

  const handOutJobs = createHandOutJobs({
    elements,
    syncPages,
    events: { emit },
    clock,
    jobTimeoutMs: config.jobTimeoutMs,
    gapPx: config.answerGapPx,
    indentPx: config.answerOutdentPx,
    lineHeightOf: lineHeight,
    overlapsOf: (ids) => overlapIdsOf(elements, ids),
    // Why: Claude's own Answers are not news for Claude (FR-440).
    onAnswerWritten: (list) => sendPersonChanges.takeAnswersIntoBaseline(list),
    applyOperation: (job, reply) => operations.applyJobResult(job, reply),
    onOperationApplied: () => keepBoardOnDisk.saveChanges(),
  });

  const operations = createRunOperations({
    elements, files, syncPages, handOutJobs, operationLog, sendPersonChanges, keepBoardOnDisk, emit, clock, nonce, newId, config,
    excalidrawFormat, isPlacedFileId: ports.isPlacedFileId,
  });
  const receivePageChanges = createReceivePageChanges({ elements, syncPages, limits, sendPersonChanges, emit, clock, nonce, imageRoomChars });
  const showArea = createShowArea({ elements, syncPages, handOutJobs, svgLinks, store, config, clock, boardIdOf });

  // Summary: newIdleTimer shall make the IdleTimer of the Board, or an inert one when `--idle-unload` is off.
  // Spec: FR-159
  // @purity non-pure
  function newIdleTimer() {
    // Why: With `--idle-unload off`, the Board Server makes no BoardIdleStateMachine (4.4), so touches change nothing.
    if (!config.isIdleUnloadOn) return Object.freeze({ touch: () => {}, stop: () => {}, warnedUnloadAtMs: () => null });
    return createIdleTimer({
      clock,
      idleMs,
      warnMs: warnTimeOf(idleMs, IDLE_WARN_MS),
      // @purity non-pure
      onWarn(unloadAtMs) {
        emit({ event: "BoardUnloadScheduled", unloadAtMs });
        syncPages.setIdleWarning(unloadAtMs);
      },
      onClear: () => syncPages.setIdleWarning(null),
      onIdle: () => onIdle(session),
      onStateError: (eventName, stateName) => warnOfState("BoardIdleStateMachine", eventName, stateName),
    });
  }

  // Spec: FR-319, FR-423
  // @purity semi-pure-mutable
  function lineHeight() {
    const entry = catalog.get(currentId);
    return entry && entry.lineHeight !== undefined ? entry.lineHeight : config.lineHeight;
  }

  // Spec: FR-154, IMPS-206, IMPS-731
  // @purity semi-pure-mutable
  function lanLinksNow() {
    const { isLanMode, interfaces, lanPort, caPort, routeAddress } = networkOf();
    if (!isLanMode) return [];
    return lanLinksOf({ interfaces, lanPort, caPort, token: catalog.get(currentId).token, routeAddress, boardId: currentId });
  }

  // Spec: FR-202, IMPS-203, IMPS-310
  // @purity semi-pure-mutable
  function streamOpenedFields() {
    const { count, names } = watchers.shown();
    return {
      boardId: currentId, title: catalog.get(currentId).title, lineHeight: lineHeight(), watchers: { count, names: [...names] }, signal: boardSignal.signal(),
    };
  }

  // Summary: noteBoardChange shall count a change of the Board for the limits, the next save, and the next tick.
  // @purity non-pure
  function noteBoardChange(changed) {
    limits.noteChanged(changed);
    keepBoardOnDisk.noteBoardChanged();
    sendPersonChanges.noteBoardChanged(changed);
  }

  // Spec: IMPS-75, IMPS-318, FR-965
  // @purity non-pure
  function tellUnmatched(messages) {
    const names = watchers.unmatchedOf([...new Set(messages.flatMap((message) => message.to || []))]);
    if (names.length > 0) syncPages.sendUnmatched(names);
  }

  // Section: timers and the end of the session

  // Summary: tick shall do the work that waits for time: the table growth, the Send button, and the automatic sending.
  // Spec: IMPS-17, IMPS-65
  // @purity non-pure
  function tick() {
    receivePageChanges.growEditedTables();
    sendPersonChanges.tick();
  }

  // @purity non-pure
  function startTimers() {
    tickTimer = clock.setInterval(tick, config.tickMs);
    saveTimer = clock.setInterval(keepBoardOnDisk.saveChanges, config.saveMs);
    idle.touch();
    watchers.resume();
  }

  // @purity non-pure
  function stopTimers() {
    clock.clearInterval(tickTimer);
    clock.clearInterval(saveTimer);
    idle.stop();
    watchers.pause();
  }

  // Summary: beginUnload shall run the steps 1 to 4 of the order of an unload (4.5) and return `{detail, isSaved}`.
  // Spec: FR-161, FR-162, FR-570, FR-1002, FR-1052, ADR-013, FR-211
  // Why: The Host raises SaveSucceeded or SaveFailed from `isSaved` into the BoardLifecycleStateMachine (4.4.5); `detail` goes to
  // `finishUnload`. `isSavedForRoom` tells that the Host saved the Board for room in the same step, so the save is not made again.
  // @purity non-pure
  function beginUnload(reason, { isSavedForRoom = false } = {}) {
    stopTimers();
    handOutJobs.rejectJobs("BoardNotLoaded");
    const detail = { reason };
    if (reason === "idle") {
      detail.idleMinutes = Math.round(idleMs / 60000);
      const exportPath = keepBoardOnDisk.writeUnloadCopy();
      if (exportPath !== null) detail.exportPath = exportPath;
    }
    return { detail, isSaved: isSavedForRoom || keepBoardOnDisk.saveAll() };
  }

  // Summary: resumeAfterSaveFailed shall start the WarnTimer and the IdleTimer again after a save of an unload failed (4.4.5).
  // Spec: FR-571, FR-688
  // Why: A stopped IdleTimer is final, so a Board that stays loaded gets a new one, and its Pages lose an old warning.
  // @purity non-pure
  function resumeAfterSaveFailed() {
    idle = newIdleTimer();
    syncPages.setIdleWarning(null);
    startTimers();
  }

  // Summary: finishUnload shall run the steps 5 to 7 of the order of an unload (4.5), after SaveSucceeded.
  // Spec: FR-571, IMPS-304, IMPS-324
  // @purity non-pure
  function finishUnload(detail) {
    isClosed = true;
    aliveChecks.dropAll();
    syncPages.closeStreams(detail.reason);
    // Why: The Event gives the line, so the Watchers get the same text and time as `server.log`.
    watchers.endAll(emit({ event: "BoardUnloaded", ...detail }));
  }

  // Summary: closeForStop shall end the session for a stop of the Server: reject the Jobs, close the streams, save.
  // Spec: IMPS-5, IMPS-6, IMPS-7, FR-853, FR-1052, FR-1076, IMPS-639
  // Why: A save that fails sends SaveFailed and the Server still stops; the watch streams end later, with ServerStopped.
  // Why: The last changes are lost then, so the Agent hears of the fault once more.
  // @purity non-pure
  function closeForStop() {
    isClosed = true;
    aliveChecks.dropAll();
    stopTimers();
    handOutJobs.rejectJobs("ServerStopping");
    syncPages.closeStreams("stopped");
    keepBoardOnDisk.forgetToldFaults();
    for (let attempt = 1; !keepBoardOnDisk.saveAll() && attempt < STOP_SAVE_TRIES; attempt += 1) store.pauseMs(STOP_SAVE_GAP_MS);
  }

  // Section: the Watchers and the Signal

  // Summary: markSendsShown shall note complete reads for the watch gap and for the start of later sessions.
  // Spec: FR-1102, FR-1103, FR-1104, FR-1125, FR-236
  // Why: A note with a session key belongs to that session alone. A keyless note keeps the existing shared handling.
  // Why: Keep only the sequences still in the Send log, also when a session stays away for many Sends.
  // @purity non-pure
  function markSendsShown({ sessionKey, ...shown }) {
    if (watchGaps.size > 0 && shown.seqs?.length > 0) {
      const keptSeqs = sentLog.readSince(0).sends.map((record) => record.seq);
      const gaps = sessionKey === undefined ? watchGaps.values() : [watchGaps.get(sessionKey)];
      for (const gap of gaps) {
        if (gap === undefined) continue;
        gap.shownSeqs = keptSeqs.filter((seq) => seq > gap.sendCount && (gap.shownSeqs.includes(seq) || shown.seqs.includes(seq)));
      }
    }
    keepBoardOnDisk.markSendsShown(shown);
  }

  // Summary: missedSendLines shall return the kept Sends that came during the watch gap and still await a read by the session.
  // Spec: FR-1125, FR-236, IMPS-690
  // @purity semi-pure-mutable
  function missedSendLines({ sendCount, shownSeqs }) {
    return sentLog.readSince(sendCount).sends
      .filter((record) => !shownSeqs.includes(record.seq))
      .map((record) => eventLine(record.sentContent, currentId, record.atMs));
  }

  // Spec: FR-223, IMPS-299, FR-1022, FR-1023, FR-1072, FR-1125, IMPS-690
  // Why: The session writes the last line and ends the stream; `writeLine` gets a line with no line end.
  // Why: A returning session gets its missed Sends before its pending alive check.
  // @purity non-pure
  function openWatch(stageOutput, asked, sessionKey, writeLine, endStream) {
    const name = watcherNameOf(asked);
    if (name === null) {
      throw new AppError("InvalidWatcherName", 400, `a watcher name has ${WATCHER_NAME_RULE}`);
    }
    const watcher = watchers.join(name, sessionKey, writeLine, endStream, stageOutput);
    if (sessionKey !== null && watchGaps.has(sessionKey)) {
      for (const line of missedSendLines(watchGaps.get(sessionKey))) stageOutput(() => writeLine(line));
      watchGaps.delete(sessionKey);
    }
    // Spec: FR-855
    for (const line of asideNotes.takeLines(currentId)) stageOutput(() => writeLine(line));
    // Spec: FR-1209
    if (sessionKey !== null) aliveChecks.receive({ trigger: "SessionWatchOpened", session: sessionKey, writeLine }, stageOutput);
    return Object.freeze({
      name: watcher.name,
      // @purity non-pure
      close() {
        dispatcher.enqueue(
          // @purity non-pure
          (stageCloseOutput) => {
          if (isClosed) return;
          if (watcher.close(stageCloseOutput) && sessionKey !== null && watchers.nameOfSession(sessionKey) === null) {
            watchGaps.set(sessionKey, { sendCount: sentLog.sendLogSummary().sendCount, shownSeqs: [] });
          }
        });
        dispatcher.drain();
      },
    });
  }

  // Summary: postActivity shall give the activity of one session to the BoardSignalStateMachine and return the Signal after it.
  // Spec: FR-417, FR-418, FR-917, FR-1208, FR-1213, IMPS-722, ADR-54
  // Why: No session writes the Signal; the machine keeps the activity and derives the Signal (4.4.11). The post is also the sign
  // of life of the session for its AliveCheckStateMachine (4.4.13).
  // @purity non-pure
  function postActivity(stageOutput, sessionKey, activity) {
    if (!isActivity(activity)) throw new AppError("InvalidActivity", 400, "activity must be one of reading, working, waiting");
    boardSignal.receive({ trigger: "ActivityPosted", session: sessionKey, activity }, stageOutput);
    return { signal: boardSignal.signal() };
  }

  // Spec: FR-726
  // Why: `isLoaded` tells a Loaded Board from the stored view of an Unloaded one.
  // @purity semi-pure-mutable
  function status() {
    return {
      id: currentId,
      title: catalog.get(currentId).title,
      isLoaded: true,
      isLanMode: networkOf().isLanMode,
      openPageCount: syncPages.openPageCount(),
      watchers: watchers.view(),
      queueLength: handOutJobs.queueLength(),
      signal: boardSignal.signal(),
      isAutoSendOn: sendPersonChanges.isAutoSendOn(),
      unsentChangeCount: sendPersonChanges.unsentCount(),
      itemCount: toItems(elements).length,
      undoCount: operationLog.count(),
    };
  }

  // Summary: whileOpen shall refuse a call to a session that the Host has closed.
  // Spec: IMPS-291
  // Why: A route that waited for its body may hold a session that went away in between (11.2 of the architecture).
  // @purity pure
  function whileOpen(run) {
    return (...args) => {
      // @purity non-pure
      if (isClosed) throw new AppError("BoardNotLoaded", 409, "the board is not loaded; open it first");
      return run(...args);
    };
  }

  // @purity pure
  function dispatchBoardRequest(receive) {
    return (...args) => dispatchRequest(dispatcher, whileOpen((stageOutput) => receive(stageOutput, ...args)));
  }

  // Why: The part from `relocate` on belongs to the Host; the HTTP adapters do not call it.
  const session = Object.freeze({
    writeAnswer: whileOpen(({ text, at = null, answeredId = null }) => handOutJobs.queueAnswer(text, at, answeredId)),
    draw: whileOpen(operations.draw),
    drawMermaid: whileOpen(operations.drawMermaid),
    edit: whileOpen(operations.edit),
    deleteItems: whileOpen(operations.deleteItems),
    undo: whileOpen(operations.undo),
    takeScreenshot: whileOpen(showArea.takeScreenshot),
    exportArea: whileOpen(showArea.exportArea),
    scrollView: whileOpen(showArea.scrollView),
    arrange: whileOpen(operations.arrange),
    importImage: whileOpen(operations.importImage),
    loadExcalidraw: whileOpen(operations.loadExcalidraw),
    postActivity: dispatchBoardRequest(postActivity),
    status,
    items: () => ({ items: toItems(elements), openPageCount: syncPages.openPageCount() }),
    excalidrawFile: () => excalidrawFormat.toExcalidrawFile(elements, files),
    sends: (query) => sentReplyOf(sentLog, query),
    sendState: () => sentLog.sendLogSummary(),
    markSendsShown,
    addPage: dispatchBoardRequest((stageOutput, pageId, send, isVisible, close) => syncPages.addPage(pageId, send, isVisible, close)),
    receiveElements: whileOpen(receivePageChanges.receiveElements),
    receiveFiles: whileOpen(receivePageChanges.receiveFiles),
    finishJob: whileOpen((pageId, reply) => handOutJobs.finishJob(pageId, reply)),
    setVisible: whileOpen((pageId, isVisible) => syncPages.setVisible(pageId, isVisible)),
    send: whileOpen(() => sendPersonChanges.sendChanges()),
    setAutoSend: whileOpen(sendPersonChanges.setAutoSend),
    // Spec: IMPS-200
    // @purity non-pure
    touch() {
      if (isClosed) return;
      lastTouchMs = clock.now();
      idle.touch();
    },
    openWatch: dispatchBoardRequest(openWatch),
    // @purity semi-pure-mutable
    get id() {
      return currentId;
    },
    // @purity semi-pure-mutable
    get isClosed() {
      return isClosed;
    },
    // Summary: relocate shall give the session the new ID of its Board, and tell the Pages and the Watchers.
    // Spec: IMPS-275, IMPS-276, FR-955
    // Why: Every store reads its paths by the current ID, so nothing else changes.
    // @purity non-pure
    relocate(nextId) {
      const oldId = currentId;
      currentId = nextId;
      syncPages.sendBoardIdChanged(nextId);
      emit({ event: "BoardIdChanged", oldBoardId: oldId });
    },
    start: startTimers,
    saveAll: keepBoardOnDisk.saveAll,
    beginUnload,
    resumeAfterSaveFailed,
    finishUnload,
    closeForStop,
    endWatch: (line) => watchers.endAll(line),
    sendLineHeight: (value) => syncPages.sendLineHeight(value),
    // Spec: FR-1224, IMPS-731
    sendLanMode: () => syncPages.sendLanMode(),
    sendTitle: (title) => syncPages.sendTitle(title),
    watchers: () => watchers.view(),
    nameOfSession: (sessionKey) => watchers.nameOfSession(sessionKey),
    openPageCount: () => syncPages.openPageCount(),
    lastTouchMs: () => lastTouchMs,
    lineHeight,
    imageChars: () => totalChars(files),
  });
  return session;
}

module.exports = { createRunLoadedBoard };
