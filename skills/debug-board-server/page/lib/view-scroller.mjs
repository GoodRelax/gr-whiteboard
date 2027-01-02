// Summary: ViewScroller (Framework) shall move the view of Excalidraw to the Items and the Regions that the Person needs to see.
// Spec: FR-022, FR-035, FR-107, FR-250, FR-251, FR-317, FR-1143, FR-1268, IMPS-763

import { isPersonText } from "./element-author.mjs";
import { createEventDispatcher } from "./event-dispatcher.mjs";
import { createScrollHold } from "./scroll-hold.mjs";
import { followedTextOf, isInView, viewAfterMoveOf, viewOfAnswer, viewOfDrawing, viewOfWhole } from "./view-guard.mjs";

const SCROLL_MS = 300;
// Why: The first fit waits this long at most for the canvas to get a size (R-185).
const FIT_WAIT_MS = 3000;

const SCROLL_HOLD_INPUT_TYPES = new Set(["keydown", "pointerdown", "pointerup", "pointercancel", "blur", "wheel"]);

// @purity pure
function isBox(value) {
  return value !== null && typeof value === "object" && ["x", "y", "width", "height"].every((field) => Number.isFinite(value[field]));
}

// Spec: IMPS-772
// @purity non-pure
export function createViewScroller(ports) {
  const dispatcher = createEventDispatcher({ reportError: ports.reportError });
  const personScrollHold = createScrollHold({ clock: ports.clock, dispatcher });
  const requestScrollHold = createScrollHold({ clock: ports.clock, dispatcher });
  let heldTarget = null;
  let scrollRunNumber = 0;
  let runningMoveTarget = null;

  // @purity semi-pure-mutable
  function boxOfAll(elements) {
    const [minX, minY, maxX, maxY] = ports.getCommonBounds(elements);
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }

  // @purity semi-pure-mutable
  function hasHeldTarget() {
    return heldTarget !== null;
  }

  // @purity semi-pure-mutable
  function readCurrentView() {
    const state = ports.getApi().getAppState();
    return { scrollX: state.scrollX, scrollY: state.scrollY, zoom: state.zoom.value, width: state.width, height: state.height };
  }

  // Summary: readViewAfterMove shall return the view in which the Page ends after the running move, or the current view.
  // Spec: IMPS-763
  // @purity semi-pure-mutable
  function readViewAfterMove() {
    return viewAfterMoveOf(readCurrentView(), runningMoveTarget);
  }

  // Section: View effects

  // Spec: FR-250
  // Why: Pointer input covers the hand tool and the zoom buttons. Wheel input covers scrolling and wheel zoom.
  // @purity non-pure
  function notePersonInput(eventType) {
    if (!SCROLL_HOLD_INPUT_TYPES.has(eventType)) return;
    dispatcher.dispatchExternalEvent(
      // @purity non-pure
      () => {
        personScrollHold.receiveEvent("HoldRequested");
        scrollRunNumber += 1;
        runningMoveTarget = null;
      },
    );
  }

  // Spec: FR-035, FR-107, FR-250, FR-251, FR-1268
  // @purity non-pure
  function showNew(kind, elements) {
    if (elements.length === 0) return;
    dispatcher.dispatchExternalEvent((stageOutput) => stageOutput(
      // @purity non-pure
      () => {
        const box = boxOfAll(elements);
        const isHoldActive = personScrollHold.isHolding() || requestScrollHold.isHolding();
        showOrHold({ kind, ids: new Set(elements.map((element) => element.id)) }, box, isHoldActive);
      },
    ));
  }

  // Spec: FR-1143, FR-1145, FR-1268, IMPS-700
  // @purity non-pure
  function onScrollRequested({ region }) {
    dispatcher.dispatchExternalEvent(
      // @purity non-pure
      (stageOutput) => {
        if (!ports.getApi() || !isBox(region)) return;
        requestScrollHold.receiveEvent("HoldRequested");
        stageOutput(() => showOrHold({ kind: "region", box: region }, region, personScrollHold.isHolding()));
      },
    );
  }

  // Spec: FR-250, FR-251, FR-1268, IMPS-763
  // @purity non-pure
  function showOrHold(target, box, isHoldActive) {
    const view = readViewAfterMove();
    if (!(view.width > 0 && view.height > 0) || isInView(box, view)) return;
    const isHeld = isHoldActive || ports.isEditing();
    ports.noteDebug(isHeld ? { event: "scroll", isScrollDeferred: true } : { event: "scroll", isScrolled: true });
    heldTarget = isHeld ? target : null;
    ports.showPalette();
    if (!isHeld) scrollToTarget(target);
  }

  // Spec: FR-778, FR-779
  // @purity non-pure
  function showHeldItem() {
    const target = heldTarget;
    heldTarget = null;
    ports.showPalette();
    if (target) scrollToTarget(target);
    ports.focusBoard();
  }

  // Spec: FR-317, FR-809, FR-975, FR-976, FR-1143
  // @purity non-pure
  function scrollToTarget(target) {
    if (target.kind === "region") {
      moveView(viewOfDrawing(target.box, readViewAfterMove()));
      return;
    }
    const scene = ports.getApi().getSceneElements();
    const elements = scene.filter((element) => target.ids.has(element.id));
    if (elements.length === 0) return;
    const box = boxOfAll(elements);
    if (target.kind === "drawing") {
      moveView(viewOfDrawing(box, readViewAfterMove()));
      return;
    }
    const personTexts = scene.filter((element) => isPersonText(element) && !element.containerId);
    moveView(viewOfAnswer(box, followedTextOf(box, personTexts), readViewAfterMove()));
  }

  // @purity non-pure
  function showView({ scrollX, scrollY, zoom }) {
    ports.updateView({ scrollX, scrollY, zoom: { value: zoom } });
  }

  // Why: A short move shows the Person where the new Item is. A hidden Page draws no frames, so it jumps.
  // @purity non-pure
  function moveView(to) {
    scrollRunNumber += 1;
    const runNumber = scrollRunNumber;
    runningMoveTarget = to;
    const from = readCurrentView();
    const isJump = ports.isViewJumpNeeded();
    const startMs = isJump ? undefined : performance.now();
    // @purity non-pure
    const step = () => {
      if (runNumber !== scrollRunNumber) return;
      const part = isJump ? 1 : Math.min(1, (performance.now() - startMs) / SCROLL_MS);
      const eased = 1 - (1 - part) ** 3;
      const at = (name) => from[name] + (to[name] - from[name]) * eased;
      showView({ scrollX: at("scrollX"), scrollY: at("scrollY"), zoom: at("zoom") });
      if (part < 1) requestAnimationFrame(step);
      else runningMoveTarget = null;
    };
    step();
  }

  // Summary: fitWhenSized shall show the whole Board in the first view.
  // Spec: FR-022, ADR-49
  // Why: Excalidraw takes the zoom from the size of the canvas, so the fit waits until the canvas has one; with no Item, or a
  // zoom that is not finite, it keeps 100% (R-185: a fit at size 0 gave 10% or NaN%).
  // @purity non-pure
  function fitWhenSized(startMs) {
    const api = ports.getApi();
    const state = api.getAppState();
    if (!(state.width > 0 && state.height > 0) && ports.readClockMs() - startMs < FIT_WAIT_MS) {
      requestAnimationFrame(() => fitWhenSized(startMs));
      return;
    }
    const live = api.getSceneElements();
    if (live.length > 0 && state.width > 0 && state.height > 0) api.scrollToContent(live, { fitToContent: true, animate: false });
    requestAnimationFrame(() => {
      // @purity non-pure
      const zoom = api.getAppState().zoom.value;
      if (Number.isFinite(zoom) && zoom > 0) {
        const view = readCurrentView();
        if (live.length > 0 && !isInView(boxOfAll(live), view)) showView(viewOfWhole(boxOfAll(live), view));
        return;
      }
      ports.updateView({ zoom: { value: 1 } });
      if (live.length > 0) api.scrollToContent(live, { fitToContent: false, animate: false });
    });
  }

  return Object.freeze({ hasHeldTarget, notePersonInput, showNew, onScrollRequested, showHeldItem, fitWhenSized });
}
