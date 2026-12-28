// Summary: ViewGuard (Entity) shall decide whether the Page may scroll, and where to.
// Spec: FR-250, FR-317, FR-975, FR-809, FR-976

const HOLD_MS = 5000;
const PADDING_PX = 40;
const MIN_ZOOM = 0.5;
// Why: A zoom of 0 would show nothing at all.
const MIN_WHOLE_ZOOM = 0.01;
// Why: An Answer stands just below the text that it answers, one step to the left (FR-254); below this distance it answers something else.
const MAX_FOLLOW_GAP_PX = 600;
const MAX_FOLLOW_SIDE_PX = 200;
const TOUCH_PX = 2;
// Why: Without it, a rounding of the last digit could count the fitting box as too large.
const FLOAT_ROOM = 1e-9;

// Spec: FR-250, FR-1268
// @purity pure
export function isScrollHeld({ isEditing, nowMs, lastInputMs }) {
  return isEditing || nowMs - lastInputMs < HOLD_MS;
}

// Summary: isInView shall be true when the whole box lies in the visible part of the Board.
// Why: `view` is `{scrollX, scrollY, zoom, width, height}` as Excalidraw keeps it: a Board Point p shows at (p + scroll) * zoom.
// @purity pure
export function isInView(box, view) {
  const left = -view.scrollX;
  const top = -view.scrollY;
  return box.x >= left && box.y >= top && box.x + box.width <= left + view.width / view.zoom && box.y + box.height <= top + view.height / view.zoom;
}

// Summary: viewAfterMoveOf shall return the view in which the Page ends: the target of the running move of the view, or the view
// when no move runs.
// Spec: IMPS-763
// Why: A move of the view takes some frames. A new Item that comes during a move is checked against the end of the move; checked
// against the view of the moment, an Item near the start of the move counts as seen, and the move then leaves it (SCN-599).
// @purity pure
export function viewAfterMoveOf(view, moveTarget) {
  if (moveTarget === null) return view;
  return { ...view, scrollX: moveTarget.scrollX, scrollY: moveTarget.scrollY, zoom: moveTarget.zoom };
}

// @purity pure
function centered(start, length, viewLength) {
  return (viewLength - length) / 2 - start;
}

// Summary: placedView shall return the view that shows the box in the middle, or its start with the padding where it does not fit.
// @purity pure
function placedView(box, view, zoom) {
  const isFitting = box.width * zoom + 2 * PADDING_PX <= view.width && box.height * zoom + 2 * PADDING_PX <= view.height;
  return {
    zoom,
    scrollX: isFitting ? centered(box.x, box.width, view.width / zoom) : PADDING_PX / zoom - box.x,
    scrollY: isFitting ? centered(box.y, box.height, view.height / zoom) : PADDING_PX / zoom - box.y,
  };
}

// Summary: viewOfDrawing shall return the view with the whole drawing and its padding, or with its top left when it is too large.
// Spec: FR-317, FR-975
// Why: The zoom only goes down, and not below 50%, so the texts stay readable.
// @purity pure
export function viewOfDrawing(box, view) {
  const fit = Math.min((view.width - 2 * PADDING_PX) / Math.max(box.width, 1), (view.height - 2 * PADDING_PX) / Math.max(box.height, 1));
  return placedView(box, view, Math.min(view.zoom, Math.max(MIN_ZOOM, fit - FLOAT_ROOM)));
}

// Summary: viewOfWhole shall return the view with the whole Board in it.
// Spec: FR-022, ADR-49, IMPS-644
// Why: The fit of Excalidraw stops at 10%, so an Item far away would stay outside the first view.
// @purity pure
export function viewOfWhole(box, view) {
  const fit = Math.min((view.width - 2 * PADDING_PX) / Math.max(box.width, 1), (view.height - 2 * PADDING_PX) / Math.max(box.height, 1));
  return placedView(box, view, Math.min(1, Math.max(MIN_WHOLE_ZOOM, fit - FLOAT_ROOM)));
}

// Summary: viewOfAnswer shall return the view with the top of the text that the Answer follows and the Answer.
// Spec: FR-809, FR-976
// @purity pure
export function viewOfAnswer(answer, followed, view) {
  if (followed === null) return placedView(answer, view, view.zoom);
  const x = Math.min(followed.x, answer.x);
  const y = Math.min(followed.y, answer.y);
  const right = Math.max(answer.x + answer.width, followed.x + followed.width);
  const bottom = Math.max(answer.y + answer.height, followed.y);
  return placedView({ x, y, width: right - x, height: bottom - y }, view, view.zoom);
}

// Summary: followedTextOf shall return the text of a Person that stands closest above the Answer, or null.
// Spec: FR-809
// Why: A Job does not name the text that it answers, so the place tells it (FR-254 puts the Answer there).
// @purity pure
export function followedTextOf(answer, personTexts) {
  let best = null;
  let bestGap = MAX_FOLLOW_GAP_PX;
  for (const text of personTexts) {
    const gap = answer.y - (text.y + text.height);
    const side = Math.max(text.x - (answer.x + answer.width), answer.x - (text.x + text.width), 0);
    if (gap >= -TOUCH_PX && gap < bestGap && side <= MAX_FOLLOW_SIDE_PX) {
      best = text;
      bestGap = gap;
    }
  }
  return best;
}
