// Summary: ToastPresenter (Adapter) shall join the toasts of the Page (the short messages in the message field of Excalidraw), because
// Excalidraw shows one at a time.
// Spec: FR-1078
// Why: Without it, a later toast would hide the toast that the Board did not take an Item.

import { textOf } from "./ui-text.mjs";

// Why: A toast about lost work stays until the Person closes it.
export const TOAST_MS = Object.freeze({ short: 4000, long: 12000, sticky: Infinity });
const MAX_TOASTS = 4;
const TOAST_JOINER = "\n\n";

// Summary: nextToasts shall return the list after one new text; the newest text comes first.
// Why: `isClosed` is true when Excalidraw shows no toast now, so the earlier ones are done.
// @purity pure
export function nextToasts(toasts, text, lastsMs, nowMs, isClosed) {
  const open = isClosed ? [] : openToastsOf(toasts, nowMs).filter((toast) => toast.text !== text);
  return [{ text, untilMs: nowMs + lastsMs }, ...open].slice(0, MAX_TOASTS);
}

// Summary: openToastsOf shall return the toasts whose time is not over.
// @purity pure
export function openToastsOf(toasts, nowMs) {
  return toasts.filter((toast) => toast.untilMs > nowMs);
}

// Summary: toastViewOf shall return `{message, durationMs, nextEndMs}`: the text to show, how long, and when the first part of it ends.
// @purity pure
export function toastViewOf(toasts, nowMs) {
  const endsMs = toasts.map((toast) => toast.untilMs - nowMs);
  return { message: toasts.map((toast) => toast.text).join(TOAST_JOINER), durationMs: Math.max(...endsMs), nextEndMs: Math.min(...endsMs) };
}

// Summary: sentToastOf shall return `{isToastShown: false}` after a saved Send of changes, else `{isToastShown: true, text, lastsMs}`.
// Spec: FR-808, FR-1110, FR-1146, IMPS-670, IMPS-685
// Why: A Send that the Server could not save stays in its memory only, so the warning stays until the Person closes it.
// Why: A reply with no `isSaved` comes from a Server that saved the Send, or that cannot tell.
// @purity pure
export function sentToastOf(texts, { sentCount, isSaved }) {
  if (!(sentCount > 0)) return { isToastShown: true, text: textOf(texts, "TXT-30"), lastsMs: TOAST_MS.short };
  if (isSaved !== false) return { isToastShown: false };
  return { isToastShown: true, text: textOf(texts, "TXT-31"), lastsMs: TOAST_MS.sticky };
}
