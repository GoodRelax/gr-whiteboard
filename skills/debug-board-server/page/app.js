// Summary: The Page (Framework) shall join the parts of the Page: Excalidraw, the Person, the palette, the stream, the sync with the
// Server, and the Jobs of Claude on the Leader Page.
// Why: It is a plain browser module with no build step. React and Excalidraw come from /vendor/ of the Board Server, which fetches them into the Data Root (see the import map).
// Why: The decisions that need no browser stand in the Entity modules of page/lib, so unit tests read them (ADR-022); the sync, the
// view, paste and drop, the stream, the Jobs, and the palette stand there too, so this module only joins the parts.

import "./page/export-source.mjs";
import "./page/excalidraw-asset-path.mjs";
import React from "react";
import { createRoot } from "react-dom/client";
import { CaptureUpdateAction, Excalidraw, getCommonBounds } from "@excalidraw/excalidraw";
import { createBoardApiClient } from "./page/board-api-client.mjs";
import { boardBaseOf, boardIdOf, urlForBoardIdOf } from "./page/board-path.mjs";
import { createJobRunners } from "./page/claude-jobs.mjs";
import { createPalette } from "./page/palette.mjs";
import { isServerComputerHost, paletteFactsOf, paletteViewOf } from "./page/palette-presenter.mjs";
import { createPasteDropIntake } from "./page/paste-drop-intake.mjs";
import { createSceneSync } from "./page/scene-sync.mjs";
import { createStreamConnection } from "./page/stream-connection.mjs";
import { TOAST_MS, nextToasts, openToastsOf, sentToastOf, toastViewOf } from "./page/toast-presenter.mjs";
import { textOf, textsOf } from "./page/ui-text.mjs";
import { createViewScroller } from "./page/view-scroller.mjs";

const h = React.createElement;
// Why: Excalidraw needs some time to finish the text after the editor gets the key.
const BLUR_WAIT_MS = 50;
const BLUR_TRIES = 20;
// Spec: IMPS-201
const ACTIVITY_MS = 20000;
// Spec: FR-810
const HELP_MS = 5000;
const TOAST_CHECK_MS = 150;
// Spec: FR-1150, IMPS-684
const THEME_KEY = "grwb-theme";
const THEMES = Object.freeze(["light", "dark"]);
const UI_TEXT_PATH = "/page/ui-text.json";

// Section: State of the Page

const boardToken = new URLSearchParams(window.location.hash.slice(1)).get("t") || "";
const pageId = randomId();

let boardBase = boardBaseOf(window.location.pathname);
let excalidrawApi = null;
let isLeader = false;
let isFirstStream = true;
// Why: The facts of the palette that come from the Server or from the Person; the view adds the connection, the Leader role, and the
// held scroll from their own owners (palette-presenter.mjs).
let paletteFacts = {
  signal: "unwatched", watchers: { count: 0, names: [] }, title: "", unsentChangeCount: 0, isAutoSendOn: false, isLanMode: false, lanLinks: [], unloadAtMs: null,
  isPanelShown: true, isHelpShown: true, isServerComputerPage: isServerComputerHost(window.location.hostname),
};
let paletteListener = () => {};

let lastInputMs = 0;
let isPointerDown = false;

let isSending = false;
let lastActivitySentMs = 0;
let openToasts = [];

const client = createBoardApiClient({ getBoardBase: () => boardBase, boardToken, pageId });
const { noteDebug, noteFailure, post } = client;
let keptTheme = readKeptTheme();
const texts = await readUiText();

// Section: The parts of the Page

const sceneSync = createSceneSync({
  getApi: () => excalidrawApi,
  isConnected: () => connection.isConnected(),
  openStream: () => connection.openStream(),
  post,
  noteDebug,
  noteFailure,
  showToast,
  texts,
  isPointerDown: () => isPointerDown,
  lastInputMs: () => lastInputMs,
  isFirstStream: () => isFirstStream,
  showNew: (kind, elements) => viewScroller.showNew(kind, elements),
  randomNonce,
});

const viewScroller = createViewScroller({
  getApi: () => excalidrawApi,
  getCommonBounds,
  updateView: (appState) => excalidrawApi.updateScene({ appState, captureUpdate: CaptureUpdateAction.NEVER }),
  isViewJumpNeeded: () => document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  readClockMs: Date.now,
  isEditing: () => sceneSync.isEditingText() || isPointerDown,
  clock: {
    monoNowMs: () => performance.now(),
    setTimeout: (run, timerDurationMs) => window.setTimeout(run, timerDurationMs),
    clearTimeout: (timeoutId) => window.clearTimeout(timeoutId),
  },
  reportError: (error) => console.error(error),
  noteDebug,
  showPalette,
  focusBoard,
});

const pasteDropIntake = createPasteDropIntake({
  getApi: () => excalidrawApi, isEditingText: () => sceneSync.isEditingText(), showToast, texts, noteFailure, focusBoard,
});

const jobRunners = createJobRunners({
  getApi: () => excalidrawApi, putInScene: sceneSync.putInScene, putAnswer: sceneSync.putAnswer, addFiles: sceneSync.addFiles,
  showNew: viewScroller.showNew, randomId, randomNonce, noteFailure,
});

// Why: Each action gets only the data of its own event; the facts of the palette pass the checks of paletteFactsOf.
const STREAM_EVENT_ACTIONS = Object.freeze({
  streamOpened: onStreamOpened,
  heartbeatSent: () => {},
  elementsChanged: sceneSync.onElementsChanged,
  filesAdded: (data) => sceneSync.applyRemoteFiles(data.files),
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
    if (Number.isFinite(data.lineHeight)) sceneSync.setBoardLineHeight(data.lineHeight);
  },
  boardIdChanged: (data) => takeBoardId(data.newBoardId),
  titleChanged: (data) => takeTitle(data.title),
  mentionUnmatched: onMentionUnmatched,
  scrollRequested: viewScroller.onScrollRequested,
  jobAssigned: runJob,
});

const connection = createStreamConnection({
  getBoardBase: () => boardBase,
  boardToken,
  pageId,
  eventActions: STREAM_EVENT_ACTIONS,
  scheduleFlush: sceneSync.scheduleFlush,
  abortStreamRequests: client.abortStreamRequests,
  showPalette,
  noteFailure,
});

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

// Spec: FR-974, FR-304, IMPS-372
// Why: Excalidraw takes keys and pastes only while the focus is inside its container.
// @purity non-pure
function focusBoard() {
  const container = document.querySelector(".excalidraw-container");
  if (container && !document.querySelector("textarea.excalidraw-wysiwyg")) container.focus();
}

// Spec: FR-315, IMPS-376
// @purity non-pure
function onChange(elements, appState) {
  keepTheme(appState.theme);
  sceneSync.onSceneChange(appState);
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
  if (isSending || !connection.isConnected() || paletteFacts.isAutoSendOn) return;
  isSending = true;
  try {
    // Why: Escape in the text editor makes Excalidraw finish the text (its own "finish editing" key).
    const editor = document.querySelector("textarea.excalidraw-wysiwyg");
    if (editor) editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    for (let i = 0; i < BLUR_TRIES && excalidrawApi.getAppState().editingTextElement; i += 1) await shortWait();
    sceneSync.finishEditingText();
    sceneSync.collectChanges();
    await sceneSync.sendNewFiles();
    if (!(await sceneSync.flush())) throw new Error("the last changes did not arrive");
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
  pasteDropIntake.notePlainPasteKey(event);
  if (event.key !== "Enter" || !event.shiftKey || event.altKey || !(event.ctrlKey || event.metaKey)) return;
  if (event.isComposing) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  sendToClaude();
}

// Spec: FR-437, FR-438, FR-439, FR-1099
// @purity non-pure
async function setAutoSend(isAutoSendOn) {
  if (!connection.isConnected()) return;
  try {
    sceneSync.collectChanges();
    await sceneSync.flush();
    await post("auto-send", { isAutoSendOn }, { isCutWithStream: true });
  } catch (error) {
    noteFailure("autoSend", error);
    showToast(textOf(texts, "TXT-27"), TOAST_MS.long);
  }
}

// Section: Jobs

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
    sceneSync.noteServerCopies(reply.elements || []);
  } catch (error) {
    noteFailure("jobResult", error);
    if (reply.elements) sceneSync.undoLocal({ elements: reply.elements, before });
  }
}

// Section: The stream

// Summary: onStreamOpened shall bring the Page in step with the whole Board, and send what the Person made in the meantime.
// Spec: FR-022, FR-748, FR-916, FR-964, IMPS-21, IMPS-280, IMPS-328
// @purity non-pure
function onStreamOpened(data) {
  connection.onConnectionEvent("StreamOpenedReceived");
  if (!connection.isConnected()) return;
  takeBoardId(data.boardId);
  sceneSync.setBoardLineHeight(data.lineHeight);
  isLeader = data.isLeader === true;
  sceneSync.takeOpenedBoard(data);
  if (isLeader) sceneSync.fixAnswerSizes();
  sceneSync.collectChanges();
  sceneSync.sendNewFiles();
  if (isFirstStream) viewScroller.fitWhenSized(Date.now());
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
  if (isLeader) sceneSync.fixAnswerSizes();
}

// Spec: IMPS-52, IMPS-53
// Why: A hidden Page gives the Leader role to a Page on screen. A Page that wakes up looks at its stream at once.
// @purity non-pure
function onVisibilityChange() {
  connection.checkStream();
  if (connection.isConnected()) post("visibility", { isPageVisible: document.visibilityState === "visible" }).catch((error) => noteFailure("visibility", error));
}

// Section: The palette

// @purity semi-pure-mutable
function paletteViewNow() {
  return paletteViewOf({
    connectionState: connection.connectionState(), closedReason: connection.closedReason(), isLeader, hasHeldTarget: viewScroller.hasHeldTarget(),
    facts: paletteFacts,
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
  actions: { sendToClaude, setAutoSend, showHeldItem: viewScroller.showHeldItem, setPanelShown, focusBoard },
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
      connection.connect();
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
  if (!connection.isConnected() || (nowMs - lastActivitySentMs < ACTIVITY_MS && paletteFacts.unloadAtMs === null)) return;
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
  viewScroller.notePersonInput(event.type);
  if (event.type === "keydown") client.noteKeyPress();
  if ((event.type === "keydown" || event.type === "pointerdown") && paletteFacts.isHelpShown) {
    setPaletteFacts({ isHelpShown: false });
  }
  if (event.type === "pointerdown") isPointerDown = true;
  reportActivity();
}

// Why: Excalidraw ends its own work on the pointer first, so what waited for the end comes after it.
// @purity non-pure
function onPointerEnd(event) {
  if (!isPointerDown) return;
  isPointerDown = false;
  viewScroller.notePersonInput(event.type);
  setTimeout(() => {
    // @purity non-pure
    sceneSync.collectChanges();
    sceneSync.settleRefusals();
  }, 0);
}

// Spec: FR-252, IMPS-349
// @purity non-pure
function start() {
  for (const type of ["keydown", "pointerdown", "paste", "drop"]) window.addEventListener(type, onInput, true);
  for (const type of ["pointerup", "pointercancel", "blur"]) window.addEventListener(type, onPointerEnd, true);
  window.addEventListener("wheel", (event) => {
    // @purity non-pure
    viewScroller.notePersonInput(event.type);
    reportActivity();
  }, { capture: true, passive: true });
  window.addEventListener("mousemove", pasteDropIntake.noteMousePoint, { capture: true, passive: true });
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
  window.addEventListener("paste", pasteDropIntake.onPaste, true);
  window.addEventListener("drop", pasteDropIntake.onDrop, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
  setTimeout(() => setPaletteFacts({ isHelpShown: false }), HELP_MS);
  createRoot(document.getElementById("root")).render(h(App));
}

if (boardToken) start();
else showFullPageMessage(textOf(texts, "TXT-32"));
