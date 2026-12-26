// Summary: PasteDropIntake (Framework) shall take a drawing that a Person pastes or drops before Excalidraw gets it, and add it through
// one paste of Excalidraw.
// Spec: FR-303, FR-791, FR-971, FR-985, FR-1010, IMPS-360, IMPS-366, IMPS-370
// Why: The decisions (the kind of a paste, the scene of a file, the clean-up) stand in the Entity module scene-import.mjs.

import { loadFromBlob } from "@excalidraw/excalidraw";
import {
  REFUSED_IN_FILE, REFUSED_IN_JSON, cleanScene, isAboveBodyLimit, isPossibleSceneFile, leftOutText, pasteKindOf, refusalText, sceneOfFile,
  sceneOfSvg, withPasteMark,
} from "./scene-import.mjs";
import { TOAST_MS } from "./toast-presenter.mjs";
import { textOf } from "./ui-text.mjs";

// Why: Excalidraw takes a paste with Shift as plain text for 100 ms after the key.
const PLAIN_PASTE_MS = 150;

// Why: A timer, not requestAnimationFrame: animation frames stop while the Page is not drawn (a tab in the background).
// @purity non-pure
function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// @purity semi-pure-mutable
function isOtherInput(target) {
  return target instanceof Element && !target.classList.contains("excalidraw-wysiwyg")
    && target.closest("input, textarea, [contenteditable=true]") !== null;
}

// Summary: createPasteDropIntake shall return the listeners of paste and drop, through the ports of the Page.
// Why: `ports` holds what other parts of the Page own: `getApi`, `isEditingText`, `showToast`, `texts`, `noteFailure`, and `focusBoard`.
// @purity non-pure
export function createPasteDropIntake(ports) {
  // Why: The events that the Page itself sends to Excalidraw, which the listeners let through.
  const replayedEvents = new WeakSet();
  let lastPlainPasteKeyMs = -Infinity;
  let lastMousePoint = null;

  // @purity semi-pure-mutable
  function centerOfView() {
    const state = ports.getApi().getAppState();
    return { x: state.offsetLeft + state.width / 2, y: state.offsetTop + state.height / 2 };
  }

  // @purity semi-pure-mutable
  function pastePoint() {
    const isOnBoard = lastMousePoint !== null && document.elementFromPoint(lastMousePoint.x, lastMousePoint.y) instanceof HTMLCanvasElement;
    return isOnBoard ? lastMousePoint : centerOfView();
  }

  // Summary: notePlainPasteKey shall keep the time of a key for a paste as plain text (Ctrl+Shift+V).
  // @purity non-pure
  function notePlainPasteKey(event) {
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "v") lastPlainPasteKeyMs = Date.now();
  }

  // @purity non-pure
  function noteMousePoint(event) {
    if (event.isTrusted) lastMousePoint = { x: event.clientX, y: event.clientY };
  }

  // Summary: pasteElements shall add Elements through one paste of Excalidraw, with the center of their box at a point of the window.
  // Spec: FR-791, FR-801, FR-984, FR-1010, IMPS-370
  // Why: The paste of Excalidraw gives new ids, keeps the bindings, and makes one step of undo. It puts the Elements at the last
  // place of the pointer and needs the canvas there, so a move of the pointer to that point comes first.
  // @purity non-pure
  async function pasteElements(elements, files, point) {
    if (Date.now() - lastPlainPasteKeyMs < PLAIN_PASTE_MS) await waitMs(PLAIN_PASTE_MS);
    ports.focusBoard();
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
      ports.showToast(refusalText(ports.texts, "elementBytes"), TOAST_MS.long);
      return;
    }
    let { elements } = cleaned;
    if (isFromFile && elements.length > 0) {
      const text = JSON.stringify({ type: "excalidraw", version: 2, elements, files: cleaned.files });
      ({ elements } = await loadFromBlob(new Blob([text], { type: "application/json" }), null, null));
    }
    if (elements.length > 0) await pasteElements(elements.map(withPasteMark), cleaned.files, point);
    const leftOut = leftOutText(ports.texts, cleaned.leftOut, elements.length);
    if (leftOut.isLeftOut) ports.showToast(leftOut.text, TOAST_MS.long);
  }

  // Summary: onPaste shall take a drawing and a text above the limit before Excalidraw gets the paste.
  // Spec: FR-303, FR-797, FR-798, FR-972, FR-973, FR-1008, FR-1009, FR-1010, IMPS-366, IMPS-560, IMPS-675
  // @purity non-pure
  function onPaste(event) {
    if (replayedEvents.has(event) || !ports.getApi() || !event.clipboardData || isOtherInput(event.target)) return;
    const text = event.clipboardData.files.length > 0 ? "" : event.clipboardData.getData("text/plain");
    const pasted = pasteKindOf(text);
    if (pasted.kind === "plain") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pasted.kind === "refused") ports.showToast(refusalText(ports.texts, pasted.reason), TOAST_MS.long);
    else if (ports.isEditingText()) ports.showToast(refusalText(ports.texts, "editorOpen"), TOAST_MS.long);
    else if (pasted.kind === "json") tellFailure(addScene(pasted.scene, REFUSED_IN_JSON, pastePoint(), false));
    else tellFailure(pasteFigure(pasted.svgText));
  }

  // Spec: FR-303, FR-796, FR-801, FR-973
  // @purity non-pure
  async function pasteFigure(svgText) {
    const found = await sceneOfSvg(svgText);
    if (found.kind === "scene") await addScene(found.scene, REFUSED_IN_FILE, centerOfView(), true);
    else ports.showToast(refusalText(ports.texts, found.kind === "none" ? "noScene" : found.reason), TOAST_MS.long);
  }

  // Summary: onDrop shall take a file that may hold a scene, because Excalidraw would replace the whole Board with it.
  // Spec: FR-295, FR-791, FR-971, IMPS-360, IMPS-361
  // @purity non-pure
  function onDrop(event) {
    const file = event.dataTransfer && event.dataTransfer.files[0];
    if (replayedEvents.has(event) || !ports.getApi() || !file || !isPossibleSceneFile(file)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    tellFailure(takeDrop(file, { x: event.clientX, y: event.clientY }, event.target));
  }

  // Spec: FR-791, FR-971, FR-984, FR-987, FR-988, FR-448
  // @purity non-pure
  async function takeDrop(file, point, target) {
    const found = await sceneOfFile(file);
    if (found.kind === "scene") await addScene(found.scene, REFUSED_IN_FILE, point, true);
    else if (found.kind === "refused") ports.showToast(refusalText(ports.texts, found.reason), TOAST_MS.long);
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
      ports.noteFailure("paste", error);
      ports.showToast(textOf(ports.texts, "TXT-28"), TOAST_MS.long);
    });
  }

  return Object.freeze({ notePlainPasteKey, noteMousePoint, onPaste, onDrop });
}
