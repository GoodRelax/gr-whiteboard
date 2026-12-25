// Summary: The Page (Framework) shall connect the Excalidraw component, the Person, and the Server: it keeps the Board in step with
// the Server and starts the Jobs of Claude on the Leader Page.
// Why: It is a plain browser module with no build step. React and Excalidraw come from esm.sh (see the import map).
// Why: The decisions that need no browser stand in the modules of page/lib, so unit tests read them (ADR-022); the Jobs and the
// palette stand there too, so this module only joins the parts.

import "./page/export-source.mjs";
import React from "react";
import { createRoot } from "react-dom/client";
import { Excalidraw, CaptureUpdateAction, getCommonBounds, loadFromBlob, newElementWith, reconcileElements, restoreElements } from "@excalidraw/excalidraw";
import { ANSWER_FONT_SIZE, ANSWER_MARK, CLAUDE_MARK } from "./page/board-look.mjs";
import { boardBaseOf, boardIdOf, urlForBoardIdOf } from "./page/board-path.mjs";
import {
  ELEMENTS_BATCH_BYTES, FILES_BATCH_BYTES, MAX_REFUSED_TOLD, batchesOf, isInvisiblySmall, openPlanOf, refusalPlanOf,
  refusedElementsText, refusedFilesText, vanishedOf,
} from "./page/change-sync.mjs";
import { createJobRunners } from "./page/claude-jobs.mjs";
import { nextConnectionState } from "./page/connection-state.mjs";
import { isTallerOrWider } from "./page/edit-plan.mjs";
import { createPalette } from "./page/palette.mjs";
import { isServerComputerHost, paletteFactsOf, paletteViewOf } from "./page/palette-view.mjs";
import { textOf, textsOf } from "./page/ui-text.mjs";
import {
  REFUSED_IN_FILE, REFUSED_IN_JSON, cleanScene, isAboveBodyLimit, leftOutText, isPossibleSceneFile, pasteKindOf, refusalText,
  sceneOfFile, sceneOfSvg, withPasteMark, withoutBoardMarks, withoutPasteMark,
} from "./page/scene-import.mjs";
import { loadFonts, measureAnswer } from "./page/text-measure.mjs";
import { TOAST_MS, nextToasts, openToastsOf, sentToastOf, toastViewOf } from "./page/toast-list.mjs";
import { followedTextOf, isInView, isScrollHeld, viewOfAnswer, viewOfDrawing, viewOfWhole } from "./page/view-guard.mjs";

const h = React.createElement;
// Spec: IMPS-23, IMPS-24
const FLUSH_MS = 150;
const POST_RETRY_MS = 1000;
// Spec: IMPS-25, IMPS-325 (`pageRetryMs`)
const PAGE_RETRY_MS = 5000;
// Spec: FR-748
// Why: `streamStallMs` of the PageConnectionStateMachine.
// Why: The Server sends "ping" every 20 s. A Page that slept, or whose network went away, gets no error, only silence.
const STREAM_STALL_MS = 50000;
const WATCH_STREAM_MS = 5000;
const POST_LIMIT_MS = 60000;
// Why: Excalidraw lays out labels and bound arrows of new Elements again: at once, and after a font loads.
// For this long after the Page shows Elements from the Server, such changes are not sent (see settleLayout).
const LAYOUT_SETTLE_MS = 2500;
// Why: The first fit waits this long at most for the canvas to get a size (R-185).
const FIT_WAIT_MS = 3000;
// Why: Excalidraw needs some time to finish the text after the editor gets the key.
const BLUR_WAIT_MS = 50;
const BLUR_TRIES = 20;
// Spec: IMPS-201
const ACTIVITY_MS = 20000;
const SCROLL_MS = 300;
// Spec: FR-810
const HELP_MS = 5000;
// Spec: IMPS-350
const MAX_DEBUG_EVENTS = 50;
// Why: Excalidraw takes a paste with Shift as plain text for 100 ms after the key.
const PLAIN_PASTE_MS = 150;
const TOAST_CHECK_MS = 150;
// Spec: FR-1150, IMPS-684
const THEME_KEY = "grwb-theme";
const THEMES = Object.freeze(["light", "dark"]);
const UI_TEXT_PATH = "/page/ui-text.json";

// Section: State of the Page

const boardToken = new URLSearchParams(window.location.hash.slice(1)).get("t") || "";
const pageId = randomId();
let debugEvents = [];
let keyCount = 0;

let boardBase = boardBaseOf(window.location.pathname);
let excalidrawApi = null;
let isLeader = false;
let isFirstStream = true;
let boardLineHeight = 0;
let currentPageConnectionState = "Connecting";
let closedReason = null;
let eventSource = null;
let lastStreamEventMs = 0;
let retryTimer = null;
let stallTimer = null;
let postAbort = new AbortController();
// Why: The facts of the palette that come from the Server or from the Person; the view adds the connection, the Leader role, and the
// held scroll from their own variables (palette-view.mjs).
let paletteFacts = {
  signal: "unwatched", watchers: { count: 0, names: [] }, title: "", unsentChangeCount: 0, isAutoSendOn: false, isLanMode: false, lanLinks: [], unloadAtMs: null,
  isPanelShown: true, isHelpShown: true, isServerComputerPage: isServerComputerHost(window.location.hostname),
};
let paletteListener = () => {};

// Why: `confirmedVersionById` has the version of each Element that needs no sending. `serverCopyById` has what the Server confirmed, so
// a refused change can go back to it. `lastCopyById` has the last state on this Page (FR-793).
const confirmedVersionById = new Map();
const serverCopyById = new Map();
const lastCopyById = new Map();
// Why: `unsentElementById` has the changes that wait for a request, `sendingElementById` those of the running request.
const unsentElementById = new Map();
const sendingElementById = new Map();
let editingId = null;
let hasEditingChanged = false;
let flushTimer = null;
let flushChain = Promise.resolve(true);
const lineHeightCheckedIds = new Set();
const idsToClean = new Set();
// Why: The ids of the Elements of a pasted or dropped figure, which go to the Server in a request of their own (IMPS-688).
const pastedIds = new Set();

// Why: What the Server did not take waits here until the Person lets the Item go (id -> reason).
const refusedElementReasonById = new Map();
const refusedFileReasonById = new Map();
// Why: A picture that the Server refused once keeps its first reason, so a picture placed again gets the same words (fileId -> reason).
const firstRefusalReasonByFileId = new Map();
const partlyTakenIds = new Set();

const serverFileIds = new Set();
let fileSendChain = Promise.resolve();
let filesRetryTimer = null;

// Why: `lastInputMs` is any input (see settleLayout); `lastPressMs` is only a key or a click (FR-250).
let lastInputMs = 0;
let lastPressMs = -Infinity;
let lastPlainPasteKeyMs = -Infinity;
let isPointerDown = false;
let lastMousePoint = null;
const settlingSinceMsById = new Map();

let isSending = false;
let lastActivitySentMs = 0;
let heldTarget = null;
let scrollRunNumber = 0;
let openToasts = [];
const replayedEvents = new WeakSet();
let keptTheme = readKeptTheme();
const texts = await readUiText();

// @purity non-pure
function randomId() {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// @purity non-pure
function randomNonce() {
  return crypto.getRandomValues(new Uint32Array(1))[0] & 0x7fffffff;
}

// Spec: IMPS-373, IMPS-374
// Why: Without the file, each text shows its wording ID, so the fault shows.
// @purity non-pure
async function readUiText() {
  try {
    return textsOf(await (await fetch(UI_TEXT_PATH)).json());
  } catch (error) {
    noteFailure("texts", error);
    return textsOf(null);
  }
}

// Summary: showFullPageMessage shall cover the whole Page with one message.
// @purity non-pure
function showFullPageMessage(text) {
  const message = document.getElementById("full-page-message");
  message.textContent = text;
  message.style.display = "flex";
}

// Summary: showToast shall show a toast in the message field of Excalidraw, with the earlier ones whose time is not over.
// @purity non-pure
function showToast(text, lastsMs) {
  if (!excalidrawApi) return;
  openToasts = nextToasts(openToasts, text, lastsMs, Date.now(), !excalidrawApi.getAppState().toast);
  showOpenToasts();
}

// Summary: showOpenToasts shall show the open toasts, and drop each one when its time is over.
// Why: Excalidraw ends a paste by writing back its state from before the paste, and the toast would go with it.
// So the Page looks once more and shows a lost toast again.
// @purity non-pure
function showOpenToasts() {
  const shownToasts = openToasts;
  const { message, durationMs, nextEndMs } = toastViewOf(shownToasts, Date.now());
  const toast = { message, closable: true, duration: durationMs };
  excalidrawApi.setToast(toast);
  setTimeout(() => {
    // @purity non-pure
    const shown = excalidrawApi.getAppState().toast;
    if (openToasts === shownToasts && (!shown || shown.message !== message)) excalidrawApi.setToast(toast);
  }, TOAST_CHECK_MS);
  if (nextEndMs === durationMs) return;
  setTimeout(() => {
    // @purity non-pure
    if (openToasts !== shownToasts || !excalidrawApi.getAppState().toast) return;
    openToasts = openToastsOf(shownToasts, Date.now());
    showOpenToasts();
  }, nextEndMs + 1);
}

// @purity semi-pure-mutable
function isConnected() {
  return currentPageConnectionState === "Connected";
}

// Spec: FR-974, FR-304, IMPS-372
// Why: Excalidraw takes keys and pastes only while the focus is inside its container.
// @purity non-pure
function focusBoard() {
  const container = document.querySelector(".excalidraw-container");
  if (container && !document.querySelector("textarea.excalidraw-wysiwyg")) container.focus();
}

// Section: Requests to the Server

// Spec: IMPS-350, IMPS-354
// Why: The list goes out only with a request that the Page sends for another reason.
// @purity non-pure
function noteDebug(entry) {
  debugEvents.push(entry);
  if (debugEvents.length > MAX_DEBUG_EVENTS) debugEvents.shift();
}

// Summary: noteFailure shall keep a failure that the Page handles, for the debug record and the console of the browser.
// Spec: IMPS-350
// Why: `where` names the place in the code from a fixed list, so the record holds no text from the Board.
// @purity non-pure
function noteFailure(where, error) {
  noteDebug({ event: "pageError", where, errorName: error && typeof error.name === "string" ? error.name.slice(0, 40) : "Unknown" });
  console.warn(`gr-whiteboard: ${where}`, error);
}

// @purity non-pure
function takeDebugEvents() {
  if (keyCount > 0) noteDebug({ event: "keys", count: keyCount });
  keyCount = 0;
  const taken = debugEvents;
  debugEvents = [];
  return taken;
}

// Why: `isCutWithStream` ends a request when the stream breaks: after a sleep of the computer, its connection may never answer.
// @purity non-pure
async function post(name, body, { hasDebug = false, isCutWithStream = false } = {}) {
  const events = hasDebug ? takeDebugEvents() : [];
  const abort = new AbortController();
  const end = () => abort.abort();
  const limit = setTimeout(end, POST_LIMIT_MS);
  const streamSignal = isCutWithStream ? postAbort.signal : null;
  if (streamSignal) streamSignal.addEventListener("abort", end);
  try {
    const res = await fetch(`${boardBase}/api/${name}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-board-token": boardToken },
      body: JSON.stringify({ pageId, ...body, ...(events.length > 0 ? { debugEvents: events } : {}) }),
      signal: abort.signal,
    });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(limit);
    if (streamSignal) streamSignal.removeEventListener("abort", end);
  }
}

// Section: Changes of the Person

// @purity non-pure
function scheduleFlush(delayMs) {
  if (flushTimer === null) flushTimer = setTimeout(flush, delayMs);
}

// Summary: flush shall send the waiting changes, and resolve to true when the Server has all of them.
// Why: One request runs at a time, so the Server gets the changes in their order.
// @purity non-pure
function flush() {
  flushChain = flushChain.then(flushOnce, flushOnce);
  return flushChain;
}

// Spec: IMPS-23, IMPS-24, FR-964, FR-1122, FR-1123, IMPS-688
// Why: While the Page is not connected, the changes wait; `streamOpened` sends them.
// @purity non-pure
async function flushOnce() {
  if (flushTimer !== null) clearTimeout(flushTimer);
  flushTimer = null;
  if (!isConnected()) return false;
  if (unsentElementById.size === 0 && !hasEditingChanged) return true;
  const changes = [...unsentElementById.values()].map(withoutPasteMark);
  unsentElementById.clear();
  hasEditingChanged = false;
  for (const element of changes) {
    confirmedVersionById.set(element.id, element.version);
    sendingElementById.set(element.id, element);
  }
  const pastedParts = batchesOf(changes.filter((element) => pastedIds.has(element.id)), ELEMENTS_BATCH_BYTES);
  const otherParts = batchesOf(changes.filter((element) => !pastedIds.has(element.id)), ELEMENTS_BATCH_BYTES);
  const requests = [
    ...pastedParts.batches.map((batch) => ({ batch, isPasted: true })),
    ...otherParts.batches.map((batch) => ({ batch, isPasted: false })),
  ];
  for (const element of [...pastedParts.tooLargeEntries, ...otherParts.tooLargeEntries]) refusedElementReasonById.set(element.id, "tooLarge");
  let isSent = true;
  for (const { batch, isPasted } of requests.length > 0 ? requests : [{ batch: [], isPasted: false }]) {
    try {
      if (!isSent) throw new Error("the batch before did not arrive");
      const reply = await post("elements", { elements: batch, editingId, ...(isPasted ? { isPasted: true } : {}) }, { hasDebug: true, isCutWithStream: true });
      takeReply(batch, Array.isArray(reply.refusedElements) ? reply.refusedElements : []);
      if (isPasted) for (const element of batch) pastedIds.delete(element.id);
    } catch (error) {
      if (isSent) noteFailure("sendElements", error);
      isSent = false;
      putBack(batch);
    }
  }
  sendingElementById.clear();
  settleRefusals();
  if (!isSent) {
    hasEditingChanged = true;
    scheduleFlush(POST_RETRY_MS);
  }
  return isSent;
}

// Why: The Elements go out again later, unless they changed again in the meantime.
// @purity non-pure
function putBack(batch) {
  for (const element of batch) {
    if (confirmedVersionById.get(element.id) === element.version) {
      if (serverCopyById.has(element.id)) confirmedVersionById.set(element.id, serverCopyById.get(element.id).version);
      else confirmedVersionById.delete(element.id);
    }
    if (!unsentElementById.has(element.id)) unsentElementById.set(element.id, element);
  }
}

// Summary: takeReply shall note what the Server took, and keep the Elements that it did not take for settleRefusals.
// Spec: FR-1045, FR-1048, FR-1049, FR-1050, IMPS-596
// @purity non-pure
function takeReply(batch, refused) {
  const refusedIds = new Set(refused.map((entry) => entry.id));
  for (const element of batch) if (!refusedIds.has(element.id)) serverCopyById.set(element.id, element);
  for (const { id, reason } of refused) if (typeof id === "string") refusedElementReasonById.set(id, String(reason));
  if (refused.length >= MAX_REFUSED_TOLD) for (const element of batch) partlyTakenIds.add(element.id);
}

// Summary: settleRefusals shall bring the screen back to what the Server has, and tell the Person why.
// Spec: FR-083, FR-1044, FR-1045, FR-1048, FR-1049, FR-1050, FR-1078, FR-1079
// Why: It waits while the Person draws or types, because an Item must not vanish under the pointer.
// @purity non-pure
function settleRefusals() {
  if (!excalidrawApi || isPointerDown) return;
  settleRefusedElements();
  settleRefusedFiles();
}

// @purity non-pure
function settleRefusedElements() {
  const ids = [...refusedElementReasonById.keys()].filter((id) => id !== editingId);
  if (ids.length === 0) return;
  const reasons = ids.map((id) => refusedElementReasonById.get(id));
  const { restored, removedIds } = refusalPlanOf(ids, serverCopyById);
  for (const id of ids) {
    refusedElementReasonById.delete(id);
    unsentElementById.delete(id);
    settlingSinceMsById.delete(id);
  }
  forget(removedIds);
  for (const copy of restored) {
    confirmedVersionById.set(copy.id, copy.version);
    lastCopyById.set(copy.id, copy);
  }
  const restoredById = new Map(restored.map((copy) => [copy.id, copy]));
  excalidrawApi.updateScene({
    elements: excalidrawApi.getSceneElementsIncludingDeleted().filter((element) => !removedIds.has(element.id))
      .map((element) => restoredById.get(element.id) || element),
    appState: { selectedElementIds: {}, selectedLinearElement: null },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  const isMorePossible = partlyTakenIds.size > 0;
  showToast(refusedElementsText(texts, { removedCount: removedIds.size, restoredCount: restored.length, reasons, isMorePossible }), TOAST_MS.sticky);
  // Why: The Server names only some of the refused Elements, so the whole Board tells the rest (see openPlanOf).
  if (isMorePossible && isConnected()) openStream();
}

// Why: The image Element leaves the Board as a deletion, so no other Page keeps an empty picture.
// @purity non-pure
function settleRefusedFiles() {
  if (refusedFileReasonById.size === 0) return;
  const reasons = [...refusedFileReasonById.values()];
  const fileIds = new Set(refusedFileReasonById.keys());
  refusedFileReasonById.clear();
  excalidrawApi.updateScene({
    elements: excalidrawApi.getSceneElementsIncludingDeleted().map((element) => (
      element.type === "image" && !element.isDeleted && fileIds.has(element.fileId) ? newElementWith(element, { isDeleted: true }) : element)),
    captureUpdate: CaptureUpdateAction.NEVER,
  });
  collectChanges();
  showToast(refusedFilesText(texts, reasons), TOAST_MS.sticky);
}

// Why: An Element that a Server change takes off the Page is no vanished Element (IMPS-363).
// @purity non-pure
function forget(ids) {
  for (const id of ids) {
    confirmedVersionById.delete(id);
    serverCopyById.delete(id);
    lastCopyById.delete(id);
    unsentElementById.delete(id);
  }
}

// Summary: collectChanges shall find what the Person changed since the last look, and bring back what vanished.
// Spec: FR-020, FR-793, IMPS-23, IMPS-363
// @purity non-pure
function collectChanges() {
  if (!excalidrawApi) return;
  const sceneIds = new Set();
  for (const element of excalidrawApi.getSceneElementsIncludingDeleted()) {
    const { id, version } = element;
    sceneIds.add(id);
    if (!lastCopyById.has(id) || lastCopyById.get(id).version !== version) lastCopyById.set(id, { ...element });
    if (element.type === "image" && !element.isDeleted && firstRefusalReasonByFileId.has(element.fileId) && !refusedFileReasonById.has(element.fileId)) {
      refusedFileReasonById.set(element.fileId, firstRefusalReasonByFileId.get(element.fileId));
    }
    if (confirmedVersionById.get(id) === version || refusedElementReasonById.has(id)) continue;
    if (!confirmedVersionById.has(id)) {
      if (element.isDeleted || isInvisiblySmall(element)) {
        unsentElementById.delete(id);
        continue;
      }
      const hasPasteMark = withoutPasteMark(element) !== element;
      if (element.link || withoutBoardMarks(element) !== element || hasPasteMark) idsToClean.add(id);
      if (hasPasteMark) pastedIds.add(id);
    } else if (isLayoutOnly(id)) {
      confirmedVersionById.set(id, version);
      continue;
    } else {
      settlingSinceMsById.delete(id);
    }
    unsentElementById.set(id, element);
  }
  takeVanished(sceneIds);
  cleanNewElements();
  if (unsentElementById.size > 0) scheduleFlush(FLUSH_MS);
}

// Spec: FR-793, IMPS-363, IMPS-364, IMPS-365
// @purity non-pure
function takeVanished(sceneIds) {
  const { restored, dropped } = vanishedOf(confirmedVersionById.keys(), sceneIds, lastCopyById);
  for (const copy of dropped) {
    const tombstone = { ...copy, isDeleted: true, version: copy.version + 1, versionNonce: randomNonce() };
    lastCopyById.set(copy.id, tombstone);
    unsentElementById.set(copy.id, tombstone);
  }
  if (restored.length === 0) return;
  noteDebug({ event: "vanished", count: restored.length });
  excalidrawApi.updateScene({ elements: [...excalidrawApi.getSceneElementsIncludingDeleted(), ...restored], captureUpdate: CaptureUpdateAction.NEVER });
}

// Summary: cleanNewElements shall take the link, the board marks, and the paste mark off new Elements of the Person, as the Server does.
// Spec: FR-1046, FR-1047
// Why: Without it, this Page would show a link that the Board does not have.
// @purity non-pure
function cleanNewElements() {
  if (idsToClean.size === 0 || isPointerDown) return;
  const ids = new Set(idsToClean);
  idsToClean.clear();
  excalidrawApi.updateScene({
    elements: excalidrawApi.getSceneElementsIncludingDeleted().map((element) => (
      ids.has(element.id) ? newElementWith(element, { link: null, customData: withoutPasteMark(withoutBoardMarks(element)).customData }) : element)),
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

// Section: Images

// Summary: sendNewFiles shall send the image files that the Server does not have yet.
// Spec: IMPS-78, FR-449
// @purity non-pure
function sendNewFiles() {
  fileSendChain = fileSendChain.then(sendFilesOnce, sendFilesOnce);
  return fileSendChain;
}

// @purity semi-pure-mutable
function isFileToSend(fileId) {
  return !serverFileIds.has(fileId) && !firstRefusalReasonByFileId.has(fileId);
}

// @purity non-pure
async function sendFilesOnce() {
  if (!excalidrawApi || !isConnected()) return;
  const files = Object.values(excalidrawApi.getFiles()).filter((file) => isFileToSend(file.id))
    .map(({ id, mimeType, dataURL, created }) => ({ id, mimeType, dataURL, ...(Number.isFinite(created) ? { created } : {}) }));
  if (files.length === 0) return;
  const { batches, tooLargeEntries } = batchesOf(files, FILES_BATCH_BYTES);
  noteRefusedFiles(tooLargeEntries.map((file) => ({ fileId: file.id, reason: "tooLarge" })));
  for (const batch of batches) {
    try {
      const reply = await post("files", { files: batch }, { isCutWithStream: true });
      for (const file of batch) serverFileIds.add(file.id);
      noteRefusedFiles(Array.isArray(reply.refusedFiles) ? reply.refusedFiles : []);
    } catch (error) {
      noteFailure("sendFiles", error);
      if (filesRetryTimer === null) {
        filesRetryTimer = setTimeout(() => {
          // @purity non-pure
          filesRetryTimer = null;
          sendNewFiles();
        }, POST_RETRY_MS);
      }
      return;
    }
  }
}

// Spec: FR-083, FR-1044, IMPS-404
// @purity non-pure
function noteRefusedFiles(refusedFiles) {
  if (refusedFiles.length === 0) return;
  for (const { fileId, reason } of refusedFiles) {
    if (!firstRefusalReasonByFileId.has(fileId)) firstRefusalReasonByFileId.set(fileId, String(reason));
    refusedFileReasonById.set(fileId, firstRefusalReasonByFileId.get(fileId));
  }
  settleRefusals();
}

// Spec: IMPS-80
// @purity non-pure
function applyRemoteFiles(files) {
  if (!excalidrawApi || !Array.isArray(files) || files.length === 0) return;
  for (const file of files) serverFileIds.add(file.id);
  excalidrawApi.addFiles(files);
}

// Spec: FR-315, IMPS-376
// @purity non-pure
function onChange(elements, appState) {
  keepTheme(appState.theme);
  const editing = appState.editingTextElement;
  const nowEditingId = editing ? editing.id : null;
  if (nowEditingId !== editingId) {
    editingId = nowEditingId;
    hasEditingChanged = true;
    scheduleFlush(FLUSH_MS);
  }
  if (editing) setNewTextLineHeight(editing);
  collectChanges();
  if (refusedElementReasonById.size + refusedFileReasonById.size > 0) setTimeout(settleRefusals, 0);
  if (Object.keys(excalidrawApi ? excalidrawApi.getFiles() : {}).some(isFileToSend)) sendNewFiles();
}

// Summary: setNewTextLineHeight shall give a new text with no container the line height of the Board, before the editor shows.
// Spec: FR-320, FR-977, IMPS-377
// @purity non-pure
function setNewTextLineHeight(editing) {
  if (lineHeightCheckedIds.has(editing.id)) return;
  lineHeightCheckedIds.add(editing.id);
  if (editing.containerId || confirmedVersionById.has(editing.id) || !(boardLineHeight > 0)) return;
  excalidrawApi.updateScene({
    elements: excalidrawApi.getSceneElementsIncludingDeleted().map((element) => (
      element.id === editing.id ? newElementWith(element, { lineHeight: boardLineHeight, height: element.fontSize * boardLineHeight }) : element)),
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

// Section: The theme

// Summary: readKeptTheme shall return `{isThemeKept: true, theme}` for a theme in the storage of the browser, else `{isThemeKept: false}`.
// Spec: FR-1150, IMPS-684
// @purity non-pure
function readKeptTheme() {
  try {
    const theme = window.localStorage.getItem(THEME_KEY);
    return THEMES.includes(theme) ? { isThemeKept: true, theme } : { isThemeKept: false };
  } catch (error) {
    noteFailure("theme", error);
    return { isThemeKept: false };
  }
}

// Spec: FR-1150, IMPS-684
// @purity non-pure
function keepTheme(theme) {
  if (!THEMES.includes(theme) || (keptTheme.isThemeKept && keptTheme.theme === theme)) return;
  keptTheme = { isThemeKept: true, theme };
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch (error) {
    noteFailure("theme", error);
  }
}

// Section: Changes from the Server

// @purity pure
function isAnswer(element) {
  return Boolean(element.customData && element.customData.grwbKind === ANSWER_MARK);
}

// @purity pure
function isClaudeItem(element) {
  return Boolean(element.customData && element.customData.grwbKind === CLAUDE_MARK);
}

// @purity pure
function isPersonText(element) {
  return element.type === "text" && !isAnswer(element) && !isClaudeItem(element);
}

// Summary: relatedIds shall return the ids with what is bound to them or what they are bound to: labels, arrows, the shapes at arrow ends.
// @purity semi-pure-mutable
function relatedIds(ids) {
  const related = new Set(ids);
  for (const element of excalidrawApi.getSceneElementsIncludingDeleted()) {
    const startId = element.startBinding && element.startBinding.elementId;
    const endId = element.endBinding && element.endBinding.elementId;
    if (ids.has(element.containerId) || ids.has(startId) || ids.has(endId)) related.add(element.id);
    if (!ids.has(element.id)) continue;
    if (element.containerId) related.add(element.containerId);
    if (startId) related.add(startId);
    if (endId) related.add(endId);
    for (const bound of Array.isArray(element.boundElements) ? element.boundElements : []) related.add(bound.id);
  }
  return related;
}

// Why: After the Page shows Elements from the Server (or from its own Job), Excalidraw lays out their labels
// and bound arrows again and raises their versions. That is not a change by a Person: take it as known,
// do not send it. Sent, it would look like a change of the Person (Send, UndoConflict); kept back silently,
// it would beat the next version from the Server, and an undo would not show on this Page.
// A change after a key or pointer press on this Page is of the Person; it is always sent.
// @purity non-pure
function settleLayout(ids) {
  const sinceMs = Date.now();
  for (const id of relatedIds(ids)) settlingSinceMsById.set(id, sinceMs);
}

// Summary: isLayoutOnly shall be true when a new version of this Element is the layout of Excalidraw itself (see settleLayout).
// @purity semi-pure-mutable
function isLayoutOnly(id) {
  const sinceMs = settlingSinceMsById.get(id);
  return sinceMs !== undefined && Date.now() - sinceMs <= LAYOUT_SETTLE_MS && lastInputMs < sinceMs;
}

// Summary: applyRemote shall put Elements of the Server into the scene; `takeIds` are those where the copy of the Server wins here.
// Spec: FR-020, IMPS-20, FR-1126, IMPS-682
// @purity non-pure
function applyRemote(remoteElements, { takeIds, dropIds = new Set() }) {
  const remote = restoreElements(remoteElements, null);
  const fresh = remote.filter((element) => !element.isDeleted && !confirmedVersionById.has(element.id));
  const here = excalidrawApi.getSceneElementsIncludingDeleted().filter((element) => !dropIds.has(element.id));
  const takenById = new Map(remote.filter((element) => takeIds.has(element.id)).map((element) => [element.id, element]));
  const merged = reconcileElements(here, remote, excalidrawApi.getAppState()).map((element) => takenById.get(element.id) || element);
  const remoteVersionById = new Map(remote.map((element) => [element.id, element.version]));
  for (const element of remote) serverCopyById.set(element.id, { ...element });
  for (const element of merged) {
    if (remoteVersionById.get(element.id) !== element.version) continue;
    confirmedVersionById.set(element.id, element.version);
    lastCopyById.set(element.id, { ...element });
  }
  excalidrawApi.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
  settleLayout(new Set(remote.map((element) => element.id)));
  if (isFirstStream) return;
  showNew("answer", fresh.filter(isAnswer).slice(-1));
  showNew("drawing", fresh.filter(isClaudeItem));
}

// Why: The Elements changed the Board of the Server, so its copy wins here, unless the Person changed the Element on
// this Page and the change is not sent yet (IMPS-20 then decides on the Server).
// @purity non-pure
function onElementsChanged({ elements }) {
  if (!excalidrawApi || !Array.isArray(elements) || elements.length === 0) return;
  const isOwn = (id) => unsentElementById.has(id) || sendingElementById.has(id) || id === editingId;
  applyRemote(elements, { takeIds: new Set(elements.map((element) => element.id).filter((id) => !isOwn(id))) });
}

// Section: The view

// @purity semi-pure-mutable
function currentView() {
  const state = excalidrawApi.getAppState();
  return { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value, width: state.width, height: state.height };
}

// @purity pure
function boxOfAll(elements) {
  const [minX, minY, maxX, maxY] = getCommonBounds(elements);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

// @purity pure
function isBox(value) {
  return value !== null && typeof value === "object" && ["x", "y", "width", "height"].every((field) => Number.isFinite(value[field]));
}

// Summary: showNew shall scroll to a new Answer or drawing outside the view, or show the "new answer" button while the Person works.
// Spec: FR-035, FR-107, FR-250, FR-251
// @purity non-pure
function showNew(kind, elements) {
  if (elements.length === 0) return;
  showOrHold({ kind, ids: new Set(elements.map((element) => element.id)) }, boxOfAll(elements));
}

// Spec: FR-1143, FR-1145, IMPS-700
// @purity non-pure
function onScrollRequested({ region }) {
  if (!excalidrawApi || !isBox(region)) return;
  showOrHold({ kind: "region", box: region }, region);
}

// Spec: FR-250, FR-251
// @purity non-pure
function showOrHold(target, box) {
  const view = currentView();
  if (!(view.width > 0 && view.height > 0) || isInView(box, view)) return;
  const isHeld = isScrollHeld({ isEditing: editingId !== null || isPointerDown, nowMs: Date.now(), lastInputMs: lastPressMs });
  noteDebug(isHeld ? { event: "scroll", isScrollDeferred: true } : { event: "scroll", isScrolled: true });
  heldTarget = isHeld ? target : null;
  showPalette();
  if (!isHeld) scrollToTarget(target);
}

// Spec: FR-778, FR-779
// @purity non-pure
function showHeldItem() {
  const target = heldTarget;
  heldTarget = null;
  showPalette();
  if (target) scrollToTarget(target);
  focusBoard();
}

// Spec: FR-317, FR-809, FR-975, FR-976, FR-1143
// @purity non-pure
function scrollToTarget(target) {
  if (target.kind === "region") {
    moveView(viewOfDrawing(target.box, currentView()));
    return;
  }
  const scene = excalidrawApi.getSceneElements();
  const elements = scene.filter((element) => target.ids.has(element.id));
  if (elements.length === 0) return;
  const box = boxOfAll(elements);
  if (target.kind === "drawing") {
    moveView(viewOfDrawing(box, currentView()));
    return;
  }
  const personTexts = scene.filter((element) => isPersonText(element) && !element.containerId);
  moveView(viewOfAnswer(box, followedTextOf(box, personTexts), currentView()));
}

// @purity non-pure
function showView({ scrollX, scrollY, zoom }) {
  excalidrawApi.updateScene({ appState: { scrollX, scrollY, zoom: { value: zoom } }, captureUpdate: CaptureUpdateAction.NEVER });
}

// Why: A short move shows the Person where the new Item is. A hidden Page draws no frames, so it jumps.
// @purity non-pure
function moveView(to) {
  scrollRunNumber += 1;
  const runNumber = scrollRunNumber;
  const from = currentView();
  const startMs = performance.now();
  const isJump = document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const step = () => {
    // @purity non-pure
    if (runNumber !== scrollRunNumber) return;
    const part = isJump ? 1 : Math.min(1, (performance.now() - startMs) / SCROLL_MS);
    const eased = 1 - (1 - part) ** 3;
    const at = (name) => from[name] + (to[name] - from[name]) * eased;
    showView({ scrollX: at("scrollX"), scrollY: at("scrollY"), zoom: at("zoom") });
    if (part < 1) requestAnimationFrame(step);
  };
  step();
}

// Summary: fitWhenSized shall show the whole Board in the first view.
// Spec: FR-022, ADR-49
// Why: Excalidraw takes the zoom from the size of the canvas, so the fit waits until the canvas has one; with no Item, or a
// zoom that is not finite, it keeps 100% (R-185: a fit at size 0 gave 10% or NaN%).
// @purity non-pure
function fitWhenSized(startMs) {
  const state = excalidrawApi.getAppState();
  if (!(state.width > 0 && state.height > 0) && Date.now() - startMs < FIT_WAIT_MS) {
    requestAnimationFrame(() => fitWhenSized(startMs));
    return;
  }
  const live = excalidrawApi.getSceneElements();
  if (live.length > 0 && state.width > 0 && state.height > 0) excalidrawApi.scrollToContent(live, { fitToContent: true, animate: false });
  requestAnimationFrame(() => {
    // @purity non-pure
    const zoom = excalidrawApi.getAppState().zoom.value;
    if (Number.isFinite(zoom) && zoom > 0) {
      const view = currentView();
      if (live.length > 0 && !isInView(boxOfAll(live), view)) showView(viewOfWhole(boxOfAll(live), view));
      return;
    }
    excalidrawApi.updateScene({ appState: { zoom: { value: 1 } }, captureUpdate: CaptureUpdateAction.NEVER });
    if (live.length > 0) excalidrawApi.scrollToContent(live, { fitToContent: false, animate: false });
  });
}

// Section: Send

// Why: A timer, not requestAnimationFrame: animation frames stop while the Page is not drawn
// (a tab in the background), and Send would then wait for ever.
// @purity non-pure
function shortWait(ms = BLUR_WAIT_MS) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Summary: sendToClaude shall finish the text that is being typed, send the last changes, and then tell the Server.
// Spec: FR-072, FR-175, FR-232, FR-436, FR-583, FR-806, FR-807, FR-808, FR-1083, FR-1146, IMPS-66, IMPS-67, IMPS-685
// @purity non-pure
async function sendToClaude() {
  if (isSending || !isConnected() || paletteFacts.isAutoSendOn) return;
  isSending = true;
  try {
    // Why: Escape in the text editor makes Excalidraw finish the text (its own "finish editing" key).
    const editor = document.querySelector("textarea.excalidraw-wysiwyg");
    if (editor) editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    for (let i = 0; i < BLUR_TRIES && excalidrawApi.getAppState().editingTextElement; i += 1) await shortWait();
    // Why: The text is finished now: tell the Server that nothing is being typed here, or it holds the text back.
    if (editingId !== null) {
      editingId = null;
      hasEditingChanged = true;
    }
    collectChanges();
    await sendNewFiles();
    if (!(await flush())) throw new Error("the last changes did not arrive");
    noteDebug({ event: "send" });
    const toast = sentToastOf(texts, await post("send", {}, { hasDebug: true, isCutWithStream: true }));
    if (toast.isToastShown) showToast(toast.text, toast.lastsMs);
  } catch (error) {
    noteFailure("send", error);
    showToast(textOf(texts, "TXT-26"), TOAST_MS.long);
  } finally {
    isSending = false;
  }
}

// Spec: FR-073, FR-435, FR-436, FR-743
// Why: Neither Excalidraw 0.18.1 nor the browser uses Ctrl+Shift+Enter on a page; the Page catches it before Excalidraw sees Ctrl+Enter.
// @purity non-pure
function onKeyDown(event) {
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "v") lastPlainPasteKeyMs = Date.now();
  if (event.key !== "Enter" || !event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey)) return;
  if (event.isComposing) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  sendToClaude();
}

// Spec: FR-437, FR-438, FR-439, FR-1099
// @purity non-pure
async function setAutoSend(isAutoSendOn) {
  if (!isConnected()) return;
  try {
    collectChanges();
    await flush();
    await post("auto-send", { isAutoSendOn }, { isCutWithStream: true });
  } catch (error) {
    noteFailure("autoSend", error);
    showToast(textOf(texts, "TXT-27"), TOAST_MS.long);
  }
}

// Section: Paste and drop

// @purity semi-pure-mutable
function centerOfView() {
  const state = excalidrawApi.getAppState();
  return { x: state.offsetLeft + state.width / 2, y: state.offsetTop + state.height / 2 };
}

// @purity semi-pure-mutable
function pastePoint() {
  const isOnBoard = lastMousePoint !== null && document.elementFromPoint(lastMousePoint.x, lastMousePoint.y) instanceof HTMLCanvasElement;
  return isOnBoard ? lastMousePoint : centerOfView();
}

// Summary: pasteElements shall add Elements through one paste of Excalidraw, with the center of their box at a point of the window.
// Spec: FR-791, FR-801, FR-984, FR-1010, IMPS-370
// Why: The paste of Excalidraw gives new ids, keeps the bindings, and makes one step of undo. It puts the Elements at the last
// place of the pointer and needs the canvas there, so a move of the pointer to that point comes first.
// @purity non-pure
async function pasteElements(elements, files, point) {
  if (Date.now() - lastPlainPasteKeyMs < PLAIN_PASTE_MS) await shortWait(PLAIN_PASTE_MS);
  focusBoard();
  document.dispatchEvent(new PointerEvent("pointermove", { clientX: point.x, clientY: point.y, bubbles: true }));
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", JSON.stringify({ type: "excalidraw/clipboard", elements, files }));
  const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
  if (!event.clipboardData) Object.defineProperty(event, "clipboardData", { value: clipboardData });
  replayedEvents.add(event);
  document.querySelector(".excalidraw-container").dispatchEvent(event);
}

// Summary: addScene shall clean a scene, add it to the Board, and tell the Person what is left out.
// Spec: FR-985, FR-986, FR-1010, FR-1011, FR-1012, FR-1013, FR-1014, FR-1080, FR-1081, FR-1082, FR-1122, IMPS-368, IMPS-369, IMPS-561
// @purity non-pure
async function addScene(scene, refusedTypes, point, isFromFile) {
  const cleaned = cleanScene(scene, refusedTypes);
  if (isAboveBodyLimit(cleaned.elements)) {
    showToast(refusalText(texts, "elementBytes"), TOAST_MS.long);
    return;
  }
  let { elements } = cleaned;
  if (isFromFile && elements.length > 0) {
    const text = JSON.stringify({ type: "excalidraw", version: 2, elements, files: cleaned.files });
    ({ elements } = await loadFromBlob(new Blob([text], { type: "application/json" }), null, null));
  }
  if (elements.length > 0) await pasteElements(elements.map(withPasteMark), cleaned.files, point);
  const leftOut = leftOutText(texts, cleaned.leftOut, elements.length);
  if (leftOut.isLeftOut) showToast(leftOut.text, TOAST_MS.long);
}

// @purity semi-pure-mutable
function isOtherInput(target) {
  return target instanceof Element && !target.classList.contains("excalidraw-wysiwyg")
    && target.closest("input, textarea, [contenteditable=true]") !== null;
}

// Summary: onPaste shall take a drawing and a text above the limit before Excalidraw gets the paste.
// Spec: FR-303, FR-797, FR-798, FR-972, FR-973, FR-1008, FR-1009, FR-1010, IMPS-366, IMPS-560, IMPS-675
// @purity non-pure
function onPaste(event) {
  if (replayedEvents.has(event) || !excalidrawApi || !event.clipboardData || isOtherInput(event.target)) return;
  const text = event.clipboardData.files.length > 0 ? "" : event.clipboardData.getData("text/plain");
  const pasted = pasteKindOf(text);
  if (pasted.kind === "plain") return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (pasted.kind === "refused") showToast(refusalText(texts, pasted.reason), TOAST_MS.long);
  else if (editingId !== null) showToast(refusalText(texts, "editorOpen"), TOAST_MS.long);
  else if (pasted.kind === "json") tellFailure(addScene(pasted.scene, REFUSED_IN_JSON, pastePoint(), false));
  else tellFailure(pasteFigure(pasted.svgText));
}

// Spec: FR-303, FR-796, FR-801, FR-973
// @purity non-pure
async function pasteFigure(svgText) {
  const found = await sceneOfSvg(svgText);
  if (found.kind === "scene") await addScene(found.scene, REFUSED_IN_FILE, centerOfView(), true);
  else showToast(refusalText(texts, found.kind === "none" ? "noScene" : found.reason), TOAST_MS.long);
}

// Summary: onDrop shall take a file that may hold a scene, because Excalidraw would replace the whole Board with it.
// Spec: FR-295, FR-791, FR-971, IMPS-360, IMPS-361
// @purity non-pure
function onDrop(event) {
  const file = event.dataTransfer && event.dataTransfer.files[0];
  if (replayedEvents.has(event) || !excalidrawApi || !file || !isPossibleSceneFile(file)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  tellFailure(takeDrop(file, { x: event.clientX, y: event.clientY }, event.target));
}

// Spec: FR-791, FR-971, FR-984, FR-987, FR-988, FR-448
// @purity non-pure
async function takeDrop(file, point, target) {
  const found = await sceneOfFile(file);
  if (found.kind === "scene") await addScene(found.scene, REFUSED_IN_FILE, point, true);
  else if (found.kind === "refused") showToast(refusalText(texts, found.reason), TOAST_MS.long);
  else {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);
    const event = new DragEvent("drop", { clientX: point.x, clientY: point.y, dataTransfer, bubbles: true, cancelable: true });
    replayedEvents.add(event);
    target.dispatchEvent(event);
  }
}

// Why: A paste or a drop that fails tells the Person, because nobody waits for its result.
// @purity non-pure
function tellFailure(work) {
  work.catch((error) => {
    // @purity non-pure
    noteFailure("paste", error);
    showToast(textOf(texts, "TXT-28"), TOAST_MS.long);
  });
}

// Section: Jobs

// Summary: putInScene shall write Elements of a Job into the scene, and mark them as known to the Server; it returns the written Elements.
// Spec: FR-1126, IMPS-682
// Why: `changedIds` are Elements of the scene that the Job changed as plain copies; each gets its next version here.
// Why: A change of Claude stays out of the undo history, so Ctrl+Z takes back only what the Person did.
// @purity non-pure
function putInScene(planned, { changedIds }) {
  const sceneById = new Map(excalidrawApi.getSceneElementsIncludingDeleted().map((element) => [element.id, element]));
  const written = planned.map((element) => {
    // @purity non-pure
    if (!changedIds.has(element.id) || !sceneById.has(element.id)) return element;
    const { version, versionNonce, updated, ...fields } = element;
    return newElementWith(sceneById.get(element.id), fields);
  });
  for (const element of written) {
    confirmedVersionById.set(element.id, element.version);
    lastCopyById.set(element.id, { ...element });
  }
  const writtenById = new Map(written.map((element) => [element.id, element]));
  const kept = [...sceneById.values()].map((element) => writtenById.get(element.id) || element);
  const added = written.filter((element) => !sceneById.has(element.id));
  excalidrawApi.updateScene({ elements: [...kept, ...added], captureUpdate: CaptureUpdateAction.NEVER });
  settleLayout(new Set(written.map((element) => element.id)));
  return written;
}

// Summary: putAnswer shall add a new Answer to the scene, mark it as known to the Server, and show it; it returns the Answer.
// Spec: FR-399, FR-426, FR-1126, IMPS-37, IMPS-682
// @purity non-pure
function putAnswer(made) {
  const element = { ...made, customData: { ...(made.customData || {}), grwbKind: ANSWER_MARK } };
  confirmedVersionById.set(element.id, element.version);
  excalidrawApi.updateScene({ elements: [...excalidrawApi.getSceneElementsIncludingDeleted(), element], captureUpdate: CaptureUpdateAction.NEVER });
  showNew("answer", [element]);
  return element;
}

// @purity non-pure
function addFiles(files) {
  for (const file of files) serverFileIds.add(file.id);
  excalidrawApi.addFiles(files);
}

const jobRunners = createJobRunners({
  getApi: () => excalidrawApi, putInScene, putAnswer, addFiles, showNew, randomId, randomNonce, noteFailure,
});

// Summary: fixAnswerSizes shall make each Answer that was measured before its font came as large as its text.
// Spec: FR-416, FR-1124, IMPS-56, IMPS-57, IMPS-689
// Why: The new size is no layout of Excalidraw, also right after a start (see isLayoutOnly), so it goes to the Server by name.
// Why: Excalidraw may have measured the Answer again by itself; then only the copy of the Server is too small.
// @purity non-pure
async function fixAnswerSizes() {
  const answerTexts = excalidrawApi.getSceneElements().filter((element) => isAnswer(element) && element.type === "text");
  if (answerTexts.length === 0) return;
  await loadFonts([{ text: answerTexts.map((element) => element.text).join(""), fontSize: ANSWER_FONT_SIZE }], noteFailure);
  let isChanged = false;
  const elements = excalidrawApi.getSceneElementsIncludingDeleted().map((element) => {
    // @purity non-pure
    if (element.isDeleted || !isAnswer(element) || element.type !== "text") return element;
    const size = measureAnswer(element.text, element.x, element.y, element.lineHeight);
    const isSmallHere = isTallerOrWider(element, size);
    const theirs = serverCopyById.get(element.id);
    if (!isSmallHere && !(theirs && theirs.version < element.version && isTallerOrWider(theirs, size))) return element;
    const fixed = isSmallHere ? newElementWith(element, { width: size.width, height: size.height }) : element;
    isChanged = isChanged || isSmallHere;
    settlingSinceMsById.delete(element.id);
    unsentElementById.set(element.id, fixed);
    return fixed;
  });
  if (isChanged) excalidrawApi.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
  if (unsentElementById.size > 0) scheduleFlush(FLUSH_MS);
}

// Summary: undoLocal shall take the result of a Job off this Page again.
// Spec: FR-415, IMPS-55, IMPS-155
// Why: Only the Board of the Server counts: new Elements go, and changed ones go back to their earlier state.
// @purity non-pure
function undoLocal(result) {
  const beforeById = new Map((result.before || []).map((element) => [element.id, element]));
  const ids = new Set(result.elements.map((element) => element.id));
  const newIds = new Set([...ids].filter((id) => !beforeById.has(id)));
  forget(newIds);
  for (const [id, element] of beforeById) {
    confirmedVersionById.set(id, element.version);
    lastCopyById.set(id, { ...element });
  }
  excalidrawApi.updateScene({
    elements: excalidrawApi.getSceneElementsIncludingDeleted().filter((element) => !newIds.has(element.id)).map((element) => beforeById.get(element.id) || element),
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

// Summary: runJob shall run one Job of the Server and send its result.
// Spec: FR-415, IMPS-37, IMPS-98, IMPS-155, IMPS-350
// @purity non-pure
async function runJob(job) {
  const startMs = performance.now();
  const note = (errorCode) => noteDebug({
    event: "job", kind: job.jobKind, durationMs: Math.round(performance.now() - startMs), ...(errorCode ? { errorCode } : {}),
  });
  try {
    if (!Object.hasOwn(jobRunners, job.jobKind)) throw new Error(`unknown job kind ${job.jobKind}`);
    const result = await jobRunners[job.jobKind](job);
    note(null);
    await sendResult(job, result);
  } catch (error) {
    const errorCode = error && error.code;
    note(errorCode || "JobFailed");
    const failure = { jobId: job.jobId, isOk: false, failureText: String(error && error.message), ...(errorCode ? { errorCode } : {}) };
    await post("job", failure).catch((postError) => noteFailure("jobResult", postError));
  }
}

// Why: When the Server does not take the result, or nobody knows it, the Elements leave this Page; a result that did arrive
// comes back with the next stream.
// @purity non-pure
async function sendResult(job, { before, ...reply }) {
  try {
    await post("job", { jobId: job.jobId, isOk: true, ...reply });
    for (const element of reply.elements || []) serverCopyById.set(element.id, { ...element });
  } catch (error) {
    noteFailure("jobResult", error);
    if (reply.elements) undoLocal({ elements: reply.elements, before });
  }
}

// Section: The stream

// Summary: onConnectionEvent shall move the PageConnectionStateMachine and run its effect.
// Spec: FR-745, FR-748, IMPS-25, IMPS-325, IMPS-326, IMPS-327
// Why: The effect `flush` sends after the handler of `streamOpened` has brought the Page in step, so it runs at the next turn.
// @purity non-pure
function onConnectionEvent(trigger, reason = null) {
  const { target, effect } = nextConnectionState(currentPageConnectionState, trigger, reason);
  currentPageConnectionState = target;
  if (effect === "flush") {
    stopRetryTimer();
    startStallTimer();
    scheduleFlush(0);
  } else if (effect === "startRetryTimer") startRetryTimer();
  else if (effect === "openStream") openStream();
  else if (effect === "showNotice") {
    stopRetryTimer();
    closedReason = reason;
  } else if (effect === "error") console.error(`gr-whiteboard: ${trigger} in the state ${target}`);
  if (target !== "Connected") {
    stopStallTimer();
    postAbort.abort();
    postAbort = new AbortController();
  }
  showPalette();
}

// @purity non-pure
function startRetryTimer() {
  stopRetryTimer();
  retryTimer = setTimeout(() => onConnectionEvent("RetryTimerExpired"), PAGE_RETRY_MS);
}

// @purity non-pure
function stopRetryTimer() {
  clearTimeout(retryTimer);
  retryTimer = null;
}

// Summary: startStallTimer shall raise StreamStalled when `streamStallMs` pass with no line of the stream.
// @purity non-pure
function startStallTimer() {
  stopStallTimer();
  stallTimer = setTimeout(() => onConnectionEvent("StreamStalled"), STREAM_STALL_MS);
}

// @purity non-pure
function stopStallTimer() {
  clearTimeout(stallTimer);
  stallTimer = null;
}

// @purity non-pure
function noteStreamLine() {
  lastStreamEventMs = Date.now();
  if (stallTimer !== null) startStallTimer();
}

// Summary: onStreamOpened shall bring the Page in step with the whole Board, and send what the Person made in the meantime.
// Spec: FR-022, FR-748, FR-916, FR-964, IMPS-21, IMPS-280, IMPS-328
// @purity non-pure
function onStreamOpened(data) {
  onConnectionEvent("StreamOpenedReceived");
  if (!isConnected()) return;
  takeBoardId(data.boardId);
  boardLineHeight = data.lineHeight;
  isLeader = data.isLeader === true;
  // Why: The Server may have restarted: it has exactly the files and the Elements of this event.
  serverFileIds.clear();
  applyRemoteFiles(data.files);
  const plan = openPlanOf({
    local: excalidrawApi.getSceneElementsIncludingDeleted(),
    server: data.elements,
    serverVersions: new Map([...serverCopyById].map(([id, copy]) => [id, copy.version])),
    unsentIds: new Set([...unsentElementById.keys(), ...sendingElementById.keys(), ...(editingId === null ? [] : [editingId])]),
    partlyTakenIds,
  });
  partlyTakenIds.clear();
  forget(plan.dropIds);
  for (const id of plan.takeIds) unsentElementById.delete(id);
  serverCopyById.clear();
  applyRemote(data.elements, plan);
  for (const id of plan.sendIds) confirmedVersionById.delete(id);
  if (isLeader) fixAnswerSizes();
  collectChanges();
  sendNewFiles();
  if (isFirstStream) fitWhenSized(Date.now());
  isFirstStream = false;
  takeTitle(data.title);
  setPaletteFacts({
    ...paletteFactsOf(data, ["signal", "watchers", "unloadAtMs", "isLanMode", "lanLinks"]),
    ...paletteFactsOf(data.sendStatus, ["unsentChangeCount", "isAutoSendOn"]),
  });
}

// Spec: FR-671, FR-672, IMPS-280
// @purity non-pure
function takeBoardId(boardId) {
  const found = boardIdOf(window.location.pathname);
  if (typeof boardId !== "string" || (found.isBoardIdFound && found.boardId === boardId)) return;
  window.history.replaceState(window.history.state, "", urlForBoardIdOf(window.location, boardId));
  boardBase = boardBaseOf(window.location.pathname);
}

// Spec: FR-202, IMPS-643, SC-150
// Why: The title stays in the facts for the sentence of the stopped mark (FR-1148); the palette shows no title.
// @purity non-pure
function takeTitle(title) {
  if (typeof title !== "string") return;
  document.title = title;
  setPaletteFacts({ title });
}

// Spec: FR-739
// @purity non-pure
function onMentionUnmatched({ names }) {
  if (!Array.isArray(names)) return;
  showToast(names.map((name) => textOf(texts, "TXT-29", { name: String(name) })).join(" "), TOAST_MS.long);
}

// @purity non-pure
function onLeaderChanged(data) {
  isLeader = data.isLeader === true;
  showPalette();
  if (isLeader) fixAnswerSizes();
}

// Why: Each handler gets only the data of its own event; the facts of the palette pass the checks of paletteFactsOf.
const STREAM_HANDLERS = Object.freeze({
  streamOpened: onStreamOpened,
  ping: () => {},
  elementsChanged: onElementsChanged,
  filesAdded: (data) => applyRemoteFiles(data.files),
  leaderChanged: onLeaderChanged,
  sendStatusChanged: (data) => setPaletteFacts(paletteFactsOf(data, ["unsentChangeCount", "isAutoSendOn"])),
  signalChanged: (data) => setPaletteFacts(paletteFactsOf(data, ["signal"])),
  unloadScheduled: (data) => setPaletteFacts(paletteFactsOf(data, ["unloadAtMs"])),
  watchersChanged: (data) => setPaletteFacts(paletteFactsOf({ watchers: data }, ["watchers"])),
  // Spec: FR-1234, FR-1241, IMPS-731, IMPS-743
  // Why: LAN mode started beside this Page, or ended with its certificate; the Join button comes or goes with no reload.
  lanModeChanged: (data) => setPaletteFacts(paletteFactsOf(data, ["isLanMode", "lanLinks"])),
  // Spec: FR-922
  lineHeightChanged: (data) => {
    // @purity non-pure
    if (Number.isFinite(data.lineHeight)) boardLineHeight = data.lineHeight;
  },
  boardIdChanged: (data) => takeBoardId(data.newBoardId),
  titleChanged: (data) => takeTitle(data.title),
  mentionUnmatched: onMentionUnmatched,
  scrollRequested: onScrollRequested,
  jobAssigned: runJob,
});

// Summary: openStream shall open the event stream of the Page and close the one before.
// Spec: IMPS-21, IMPS-25, IMPS-53
// Why: After a break, the browser tries again by itself once after 2 s. When that fails too, the timer of 5 s takes over.
// @purity non-pure
function openStream() {
  if (eventSource) eventSource.close();
  const query = new URLSearchParams({ boardToken, pageId, isPageVisible: document.visibilityState === "visible" ? "1" : "0" });
  const current = new EventSource(`${boardBase}/api/stream?${query}`);
  eventSource = current;
  lastStreamEventMs = Date.now();
  for (const [type, handler] of Object.entries(STREAM_HANDLERS)) {
    current.addEventListener(type, (event) => {
      // @purity non-pure
      if (current !== eventSource) return;
      noteStreamLine();
      let data;
      try {
        data = JSON.parse(event.data);
      } catch (error) {
        noteFailure("stream", error);
        return;
      }
      if (data !== null && typeof data === "object") handler(data);
    });
  }
  current.addEventListener("streamClosing", (event) => {
    // @purity non-pure
    if (current !== eventSource) return;
    let reason = null;
    try {
      const data = JSON.parse(event.data);
      reason = data && typeof data.reason === "string" ? data.reason : null;
    } catch (error) {
      noteFailure("stream", error);
    }
    current.close();
    onConnectionEvent("StreamClosingReceived", reason);
  });
  current.onerror = () => {
    // @purity non-pure
    if (current !== eventSource) return;
    if (!isConnected()) current.close();
    onConnectionEvent("StreamFailed");
  };
}

// Summary: checkStream shall notice a stream that broke without an error.
// Spec: FR-748, IMPS-25
// Why: After a sleep of the computer the timers of the Page may not have run yet, so a Page that wakes up looks at once.
// @purity non-pure
function checkStream() {
  if (!eventSource) return;
  if (Date.now() - lastStreamEventMs > STREAM_STALL_MS) onConnectionEvent("StreamStalled");
  else if (isConnected() && eventSource.readyState === EventSource.CLOSED) onConnectionEvent("StreamFailed");
}

// @purity non-pure
function connect() {
  openStream();
  setInterval(checkStream, WATCH_STREAM_MS);
  for (const type of ["online", "pageshow", "focus"]) window.addEventListener(type, checkStream);
}

// Spec: IMPS-52, IMPS-53
// Why: A hidden Page gives the Leader role to a Page on screen. A Page that wakes up looks at its stream at once.
// @purity non-pure
function onVisibilityChange() {
  checkStream();
  if (isConnected()) post("visibility", { isPageVisible: document.visibilityState === "visible" }).catch((error) => noteFailure("visibility", error));
}

// Section: The palette

// @purity semi-pure-mutable
function paletteViewNow() {
  return paletteViewOf({
    connectionState: currentPageConnectionState, closedReason, isLeader, hasHeldTarget: heldTarget !== null, facts: paletteFacts,
  });
}

// @purity non-pure
function showPalette() {
  paletteListener(paletteViewNow());
}

// @purity non-pure
function setPaletteFacts(patch) {
  paletteFacts = { ...paletteFacts, ...patch };
  showPalette();
}

// Summary: subscribePalette shall hand the palette each new view, starting with the view of now, until the palette goes.
// @purity non-pure
function subscribePalette(listener) {
  paletteListener = listener;
  listener(paletteViewNow());
  return () => {
    // @purity non-pure
    if (paletteListener === listener) paletteListener = () => {};
  };
}

// Summary: setPanelShown shall open or fold the left properties panel of Excalidraw.
// Spec: FR-252, FR-780, IMPS-349
// @purity non-pure
function setPanelShown(isPanelShown) {
  document.body.classList.toggle("wbp-panel-folded", !isPanelShown);
  setPaletteFacts({ isPanelShown });
}

const Palette = createPalette({
  texts,
  actions: { sendToClaude, setAutoSend, showHeldItem, setPanelShown, focusBoard },
  subscribe: subscribePalette,
  initialView: paletteViewNow(),
});

// Spec: FR-080, FR-304, FR-792, FR-1045, FR-1150, IMPS-362, IMPS-371, IMPS-684, FR-448
// Why: A pasted address of a video would become an embedded page, which no Board takes; with `validateEmbeddable` off it stays a text.
// @purity non-pure
function App() {
  return h(Excalidraw, {
    excalidrawAPI: (value) => {
      // @purity non-pure
      if (excalidrawApi !== null) return;
      excalidrawApi = value;
      connect();
    },
    onChange,
    ...(keptTheme.isThemeKept ? { initialData: { appState: { theme: keptTheme.theme } } } : {}),
    autoFocus: true,
    validateEmbeddable: false,
    UIOptions: { canvasActions: { loadScene: false } },
    name: "gr-whiteboard",
    renderTopRightUI: () => h(Palette),
  });
}

// Section: Input of the Person

// Spec: FR-159, IMPS-201
// @purity non-pure
function reportActivity() {
  const nowMs = Date.now();
  if (!isConnected() || (nowMs - lastActivitySentMs < ACTIVITY_MS && paletteFacts.unloadAtMs === null)) return;
  lastActivitySentMs = nowMs;
  post("activity", {}, { hasDebug: true }).catch((error) => {
    // @purity non-pure
    noteFailure("activity", error);
    lastActivitySentMs = 0;
  });
}

// @purity non-pure
function onInput(event) {
  lastInputMs = Date.now();
  if (event.type === "keydown") keyCount += 1;
  if (event.type === "keydown" || event.type === "pointerdown") {
    lastPressMs = lastInputMs;
    scrollRunNumber += 1;
    if (paletteFacts.isHelpShown) setPaletteFacts({ isHelpShown: false });
  }
  if (event.type === "pointerdown") isPointerDown = true;
  reportActivity();
}

// Why: Excalidraw ends its own work on the pointer first, so what waited for the end comes after it.
// @purity non-pure
function onPointerEnd() {
  if (!isPointerDown) return;
  isPointerDown = false;
  lastPressMs = Date.now();
  setTimeout(() => {
    // @purity non-pure
    collectChanges();
    settleRefusals();
  }, 0);
}

// Spec: FR-252, IMPS-349
// @purity non-pure
function start() {
  for (const type of ["keydown", "pointerdown", "paste", "drop"]) window.addEventListener(type, onInput, true);
  for (const type of ["pointerup", "pointercancel", "blur"]) window.addEventListener(type, onPointerEnd, true);
  window.addEventListener("wheel", () => {
    // @purity non-pure
    scrollRunNumber += 1;
    reportActivity();
  }, { capture: true, passive: true });
  window.addEventListener("mousemove", (event) => {
    // @purity non-pure
    if (event.isTrusted) lastMousePoint = { x: event.clientX, y: event.clientY };
  }, { capture: true, passive: true });
  // Spec: FR-974
  // Why: The message field is a part of Excalidraw; its close button keeps the focus and then goes away with it.
  // Why: The Person closed the open toasts, so the look of showOpenToasts after TOAST_CHECK_MS must not show them again.
  window.addEventListener("click", (event) => {
    // @purity non-pure
    if (!(event.target instanceof Element && event.target.closest(".Toast .close"))) return;
    openToasts = [];
    setTimeout(focusBoard, 0);
  }, true);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("paste", onPaste, true);
  window.addEventListener("drop", onDrop, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
  setTimeout(() => setPaletteFacts({ isHelpShown: false }), HELP_MS);
  createRoot(document.getElementById("root")).render(h(App));
}

if (boardToken) start();
else showFullPageMessage(textOf(texts, "TXT-32"));
