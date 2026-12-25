"use strict";

// Summary: BoardSession (Use Case) runs one Loaded Board: it wires the parts of the Board and gives the public face of the session.
// Spec: IMPS-46, FR-070, IMPS-200, IMPS-336, ADR-012
// Why: The Host loads, moves, and unloads a session; the HTTP adapters call its public face (16.3 of the architecture).
// Why: The parts are BoardLimits, BoardPersistence, SendFlow, BoardHub, OperationRunner, PageIntake, and AreaExport; the session
// keeps the timers, the Watchers, the Signal, and the order of an unload.

const { AppError } = require("./app-error");
const { createAreaExport } = require("./area-export");
const { createAsideNotes } = require("./aside-notes");
const { addFiles, totalChars } = require("./board-files");
const { createBoardHub } = require("./board-hub");
const { watcherNameOf, WATCHER_NAME_RULE } = require("./board-id");
const { createBoardLimits } = require("./board-limits");
const { createBoardPersistence, elementMapOf, messageOf } = require("./board-persistence");
const { aliveCheckEventOf, createAliveChecks, createBoardSignal, isActivity } = require("./board-signal");
const { toItems } = require("./board-store");
const { createFileStore, createSnapshotStore, keepBrokenFile, loadBaseline, loadBoard, pauseMs } = require("./data-files");
const { faultCodeOf } = require("./debug-log");
const { eventLine } = require("./event-sink");
const { toExcalidrawFile } = require("./excalidraw-file");
const { createIdleTimer, warnTimeOf } = require("./idle-timer");
const { lanLinksOf } = require("./lan");
const { createOperationLog } = require("./operation-log");
const { createOperationRunner, overlapIdsOf } = require("./operation-runner");
const { createPageIntake } = require("./page-intake");
const { createSendFlow, sentReplyOf } = require("./send-flow");
const { createSentLog } = require("./sent-log");
const { createStoredView, linksOf } = require("./stored-view");
const { createSvgLinks } = require("./svg-links");
const { createWatcherRegistry } = require("./watcher-registry");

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

// Summary: createBoardSession shall read the files of one Board and return its session; no timer runs before `start()`.
// Spec: FR-004, IMPS-72, IMPS-151, IMPS-413, IMPS-346, IMPS-418
// Why: `events` is the EventSink of the Server. `nonce()` and `newId()` are passed in, so tests can fix them.
// Why: `onIdle(session)` asks the Host to unload the Board. A file of a newer version throws UnsupportedDataVersion here.
// @purity non-pure
function createBoardSession({ id, catalog, config, events, clock: serverClock, nonce, newId, networkOf, onIdle, imageRoomChars, debugLog, asideNotes = createAsideNotes() }) {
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
    const line = boardEvents.emit(event);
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
    debugLog.write({ component: "BoardSession", board: currentId, event: "ErrorCaught", errorCode: faultCodeOf(error) });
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
    onSignalChanged: (signal) => hub.sendSignal(signal),
    onStateError: (eventName, stateName) => warnOfState("BoardSignalStateMachine", eventName, stateName),
  });

  // Spec: IMPS-722, IMPS-724, FR-1208, FR-1209, FR-1210, ADR-56
  // Why: One AliveCheckStateMachine per session (4.4.13); the check goes only to the watch streams of the session, and into server.log.
  const aliveChecks = createAliveChecks({
    clock,
    writeCheckToSession: (sessionKey) => watchers.writeToSession(sessionKey, aliveCheckLine()),
    writeCheckToStream: (writeLine) => writeLine(aliveCheckLine()),
    raiseAliveReplyMissed: (sessionKey) => boardSignal.dispatch({ trigger: "AliveReplyMissed", session: sessionKey }),
  });

  // Summary: aliveCheckLine shall write the Event AliveCheckRequested into server.log and return its line for the watch streams.
  // Spec: FR-1208, IMPS-724
  // @purity non-pure
  function aliveCheckLine() {
    return boardEvents.emit({ event: "AliveCheckRequested" });
  }

  // Summary: raiseFromWatchers shall give an event of the WatcherPresenceStateMachine to the BoardSignalStateMachine, and end the
  // AliveCheckStateMachine of a dropped session (SessionDropped, 4.4.13).
  // Spec: IMPS-59, IMPS-722
  // @purity non-pure
  function raiseFromWatchers(eventName, sessionKey) {
    boardSignal.dispatch({ trigger: eventName, session: sessionKey });
    if (eventName === "WatcherDropped" && sessionKey !== null) aliveChecks.dispatch({ trigger: "SessionDropped", session: sessionKey });
    if (eventName === "BoardUnwatched") aliveChecks.dropAll();
  }

  const watchers = createWatcherRegistry({
    clock,
    boardIdOf,
    onWatchers: (view) => hub.setWatchers(view),
    raiseToBoardSignal: raiseFromWatchers,
    onStateError: (eventName, stateName) => warnOfState("WatcherPresenceStateMachine", eventName, stateName),
  });

  // Section: the load of the files

  const loaded = loadBoard(pathsOf().board, loadedAtMs);
  if (loaded.warning) tellSetAside(loaded.warning);
  const elements = elementMapOf(loaded.elements, loadedAtMs);

  const fileStore = createFileStore(pathsOf);
  const files = new Map();
  for (const bad of addFiles(files, fileStore.readAll(tellSetAside)).rejected) {
    tellLeftOut({ event: "FileRefused", fileId: bad.id, reason: bad.reason }, `the image ${bad.id} was left out: ${bad.reason}`);
  }

  const operationLog = createOperationLog({
    store: createSnapshotStore(pathsOf, clock.now), undoDepth: config.undoDepth,
    reportFault: (error, step) => debugLog.write({ component: "OperationLog", board: currentId, event: "ErrorCaught", kind: step, errorCode: faultCodeOf(error) }),
  });
  const sentLog = createSentLog(pathsOf, clock.now);
  const svgLinks = createSvgLinks(pathsOf, clock.now);
  for (const message of [...operationLog.load(), ...sentLog.takeWarnings(), ...svgLinks.takeWarnings()]) {
    tellSetAside(message);
  }
  let lastTouchMs = loadedAtMs;

  const persistence = createBoardPersistence({
    pathsOf,
    boardIdOf,
    catalog,
    elements,
    files,
    fileStore,
    svgLinks,
    sentLog,
    baselineItems: () => sendFlow.baselineItems(),
    wasBaselineRead: () => storedBaseline.items !== null,
    lastTouchMs: () => lastTouchMs,
    emit,
    clock,
  });
  try {
    svgLinks.pruneTo([...elements.values()].map((element) => element.fileId).filter(Boolean));
  } catch (error) {
    persistence.reportSaveFault(error);
  }

  const limits = createBoardLimits(elements);
  const storedBaseline = loadBaseline(pathsOf().baseline);
  if (storedBaseline.broken) {
    const keptAs = keepBrokenFile(pathsOf().baseline, loadedAtMs);
    tellSetAside(`baseline.json could not be read (${storedBaseline.broken}); kept as ${keptAs}`);
  }

  // Section: the parts of the Board

  let tickTimer = null;
  let saveTimer = null;
  let idle = newIdleTimer();
  // Spec: IMPS-690
  // Why: session key -> the time at which the last watch stream of the session on this Board ended.
  const watchEndedAtMs = new Map();

  const sendFlow = createSendFlow({
    elements,
    storedBaseline,
    loadedAtMs,
    clock,
    config,
    editingIds: () => hub.editingIds(),
    setSendStatus: (unsentChangeCount, isAutoSendOn) => hub.setSendStatus(unsentChangeCount, isAutoSendOn),
    tellUnmatched,
    keepSend: (event) => persistence.keepSend(event),
    saveChanges: () => persistence.saveChanges(),
    isSendSaved: () => persistence.isSendSaved(),
    emit,
    onBaselineChanged: () => persistence.noteBaselineChanged(),
  });

  const hub = createBoardHub({
    elements,
    files,
    events: { emit },
    clock,
    jobTimeoutMs: config.jobTimeoutMs,
    gapPx: config.answerGapPx,
    indentPx: config.answerOutdentPx,
    unloadAtMs: () => idle.warnedUnloadAtMs(),
    lanLinks: lanLinksNow,
    // Spec: IMPS-206, IMPS-743
    isLanMode: () => networkOf().isLanMode,
    lineHeightOf: lineHeight,
    overlapsOf: (ids) => overlapIdsOf(elements, ids),
    streamOpenedFields,
    onBoardChanged: noteBoardChange,
    // Why: Claude's own Answers are not news for Claude (FR-440).
    onAnswerWritten: (list) => sendFlow.takeAnswersIntoBaseline(list),
    applyOperation: (job, reply) => operations.applyJobResult(job, reply),
    onOperationApplied: () => persistence.saveChanges(),
    onFilesAdded: (added) => persistence.saveFiles(added),
  });

  const operations = createOperationRunner({ elements, files, hub, operationLog, sendFlow, persistence, emit, clock, nonce, newId, config });
  const pageIntake = createPageIntake({ elements, hub, limits, sendFlow, emit, clock, nonce, imageRoomChars });
  const areaExport = createAreaExport({ elements, hub, svgLinks, config, clock, boardIdOf });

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
        hub.setIdleWarning(unloadAtMs);
      },
      onClear: () => hub.setIdleWarning(null),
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
    persistence.noteBoardChanged();
    sendFlow.noteBoardChanged(changed);
  }

  // Spec: IMPS-75, IMPS-318, FR-965
  // @purity non-pure
  function tellUnmatched(messages) {
    const names = watchers.unmatchedOf([...new Set(messages.flatMap((message) => message.to || []))]);
    if (names.length > 0) hub.sendUnmatched(names);
  }

  // Section: timers and the end of the session

  // Summary: tick shall do the work that waits for time: the table growth, the Send button, and the automatic sending.
  // Spec: IMPS-17, IMPS-65
  // @purity non-pure
  function tick() {
    pageIntake.growEditedTables();
    sendFlow.tick();
  }

  // @purity non-pure
  function startTimers() {
    tickTimer = clock.setInterval(tick, config.tickMs);
    saveTimer = clock.setInterval(persistence.saveChanges, config.saveMs);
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
    hub.rejectJobs("BoardNotLoaded");
    const detail = { reason };
    if (reason === "idle") {
      detail.idleMinutes = Math.round(idleMs / 60000);
      const exportPath = persistence.exportBoard();
      if (exportPath !== null) detail.exportPath = exportPath;
    }
    return { detail, isSaved: isSavedForRoom || persistence.saveAll() };
  }

  // Summary: resumeAfterSaveFailed shall start the WarnTimer and the IdleTimer again after a save of an unload failed (4.4.5).
  // Spec: FR-571, FR-688
  // Why: A stopped IdleTimer is final, so a Board that stays loaded gets a new one, and its Pages lose an old warning.
  // @purity non-pure
  function resumeAfterSaveFailed() {
    idle = newIdleTimer();
    hub.setIdleWarning(null);
    startTimers();
  }

  // Summary: finishUnload shall run the steps 5 to 7 of the order of an unload (4.5), after SaveSucceeded.
  // Spec: FR-571, IMPS-304, IMPS-324
  // @purity non-pure
  function finishUnload(detail) {
    isClosed = true;
    aliveChecks.dropAll();
    hub.closeStreams(detail.reason);
    // Why: The Event gives the line, so the Watchers get the same text and time as `server.log`.
    watchers.endAll(emit({ event: "BoardUnloaded", ...detail }));
  }

  // Summary: closeForStop shall end the session for a stop of the Server: reject the Jobs, close the streams, save.
  // Spec: IMPS-5, IMPS-6, IMPS-7, FR-853, FR-1052, FR-1076, IMPS-639
  // Why: A save that fails sends SaveFailed and the Server still stops; the watch streams end later, with ServerStopped.
  // Why: The last changes are lost then, so the Agent hears of the fault once more.
  // @purity non-pure
  function closeForStop() {
    stopTimers();
    hub.rejectJobs("ServerStopping");
    hub.closeStreams("stopped");
    persistence.forgetToldFaults();
    for (let attempt = 1; !persistence.saveAll() && attempt < STOP_SAVE_TRIES; attempt += 1) pauseMs(STOP_SAVE_GAP_MS);
    isClosed = true;
    aliveChecks.dropAll();
  }

  // Section: the Watchers and the Signal

  // Summary: missedSendLines shall return the watch lines of the Sends after `endedAtMs` that no `read_messages` has shown.
  // Spec: FR-1125, FR-236, IMPS-690
  // @purity semi-pure-mutable
  function missedSendLines(endedAtMs) {
    const { unreadStartPoint } = sentLog.sendLogSummary();
    if (unreadStartPoint === undefined) return [];
    return sentLog.readSince(unreadStartPoint.seenCount).sends
      .filter((record) => record.atMs > endedAtMs && !unreadStartPoint.shownSeqs.includes(record.seq))
      .map((record) => eventLine(record.sentContent, currentId, record.atMs));
  }

  // Spec: FR-223, IMPS-299, FR-1022, FR-1023, FR-1072, FR-1125, IMPS-690
  // Why: The session writes the last line and ends the stream; `writeLine` gets a line with no line end.
  // Why: A stream of a session whose last stream ended starts with the Sends that came in the gap and that nobody read.
  // @purity non-pure
  function openWatch(asked, sessionKey, writeLine, endStream) {
    const name = watcherNameOf(asked);
    if (name === null) {
      throw new AppError("InvalidWatcherName", 400, `a watcher name has ${WATCHER_NAME_RULE}`);
    }
    const watcher = watchers.join(name, sessionKey, writeLine, endStream);
    if (sessionKey !== null && watchEndedAtMs.has(sessionKey)) {
      for (const line of missedSendLines(watchEndedAtMs.get(sessionKey))) writeLine(line);
      watchEndedAtMs.delete(sessionKey);
    }
    // Spec: FR-855
    // Why: The load of the Board found these files before any Watcher was there.
    for (const line of asideNotes.takeLines(currentId)) writeLine(line);
    // Spec: FR-1209
    // Why: A session whose check waits for the answer, or which is unresponsive, gets the check on the new stream after these lines.
    if (sessionKey !== null) aliveChecks.dispatch({ trigger: "SessionWatchOpened", session: sessionKey, writeLine });
    return Object.freeze({
      name: watcher.name,
      // @purity non-pure
      close() {
        if (watcher.close() && sessionKey !== null) watchEndedAtMs.set(sessionKey, clock.now());
      },
    });
  }

  // Summary: postActivity shall give the activity of one session to the BoardSignalStateMachine and return the Signal after it.
  // Spec: FR-417, FR-418, FR-917, FR-1208, FR-1213, IMPS-722, ADR-54
  // Why: No session writes the Signal; the machine keeps the activity and derives the Signal (4.4.11). The post is also the sign
  // of life of the session for its AliveCheckStateMachine (4.4.13).
  // @purity non-pure
  function postActivity(sessionKey, activity) {
    if (!isActivity(activity)) throw new AppError("InvalidActivity", 400, "activity must be one of reading, working, waiting");
    boardSignal.dispatch({ trigger: "ActivityPosted", session: sessionKey, activity });
    aliveChecks.dispatch({ trigger: aliveCheckEventOf(activity), session: sessionKey });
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
      openPageCount: hub.openPageCount(),
      watchers: watchers.view(),
      queueLength: hub.queueLength(),
      signal: boardSignal.signal(),
      isAutoSendOn: sendFlow.isAutoSendOn(),
      unsentChangeCount: sendFlow.unsentCount(),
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

  // Why: The part from `relocate` on belongs to the Host; the HTTP adapters do not call it.
  const session = Object.freeze({
    writeAnswer: whileOpen(({ text, at = null, answeredId = null }) => hub.queueAnswer(text, at, answeredId)),
    draw: whileOpen(operations.draw),
    drawMermaid: whileOpen(operations.drawMermaid),
    edit: whileOpen(operations.edit),
    deleteItems: whileOpen(operations.deleteItems),
    undo: whileOpen(operations.undo),
    takeScreenshot: whileOpen(areaExport.takeScreenshot),
    exportArea: whileOpen(areaExport.exportArea),
    scrollView: whileOpen(areaExport.scrollView),
    arrange: whileOpen(operations.arrange),
    importImage: whileOpen(operations.importImage),
    loadExcalidraw: whileOpen(operations.loadExcalidraw),
    postActivity: whileOpen(postActivity),
    status,
    items: () => ({ items: toItems(elements), openPageCount: hub.openPageCount() }),
    excalidrawFile: () => toExcalidrawFile(elements, files),
    sends: (query) => sentReplyOf(sentLog, query),
    sendState: () => sentLog.sendLogSummary(),
    markSendsShown: persistence.markSendsShown,
    addPage: whileOpen((pageId, send, isVisible, close) => hub.addPage(pageId, send, isVisible, close)),
    receiveElements: whileOpen(pageIntake.receiveElements),
    receiveFiles: whileOpen(pageIntake.receiveFiles),
    finishJob: whileOpen((pageId, reply) => hub.finishJob(pageId, reply)),
    setVisible: whileOpen((pageId, isVisible) => hub.setVisible(pageId, isVisible)),
    send: whileOpen(() => sendFlow.sendChanges()),
    setAutoSend: whileOpen(sendFlow.setAutoSend),
    // Spec: IMPS-200
    // @purity non-pure
    touch() {
      if (isClosed) return;
      lastTouchMs = clock.now();
      idle.touch();
    },
    openWatch: whileOpen(openWatch),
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
      hub.sendBoardIdChanged(nextId);
      emit({ event: "BoardIdChanged", oldBoardId: oldId });
    },
    start: startTimers,
    saveAll: persistence.saveAll,
    beginUnload,
    resumeAfterSaveFailed,
    finishUnload,
    closeForStop,
    endWatch: (line) => watchers.endAll(line),
    sendLineHeight: (value) => hub.sendLineHeight(value),
    // Spec: FR-1224, IMPS-731
    sendLanMode: () => hub.sendLanMode(),
    sendTitle: (title) => hub.sendTitle(title),
    watchers: () => watchers.view(),
    nameOfSession: (sessionKey) => watchers.nameOfSession(sessionKey),
    openPageCount: () => hub.openPageCount(),
    lastTouchMs: () => lastTouchMs,
    lineHeight,
    imageChars: () => totalChars(files),
  });
  return session;
}

module.exports = { createBoardSession, createStoredView, linksOf };
