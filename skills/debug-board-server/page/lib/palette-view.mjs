// Summary: PaletteView (Entity) shall make the view of the palette from one source for each fact, and picks the Status mark and the tooltips.
// Spec: FR-174, FR-175, FR-226, FR-227, FR-229, FR-232, FR-318, FR-583, FR-744
// Why: The connection, the Leader role, and the held scroll each have one variable in app.js; the view is made from them, so no copy
// can disagree with its source (R4).

import { textOf } from "./ui-text.mjs";

// Spec: FR-229
const MARK_TIP_IDS = Object.freeze({
  stopped: "TXT-9",
  unwatched: "TXT-10",
  reading: "TXT-11",
  working: "TXT-12",
  waiting: "TXT-13",
  // Spec: FR-1212 (provisional: OPI-10)
  unresponsive: "TXT-106",
});
// Spec: FR-745, FR-747
const GONE_TEXT_IDS = Object.freeze({ archived: "TXT-24", deleted: "TXT-25" });

// Spec: 5.1 certDeprecatedFrom, 5.1 caNotAfter, IMPS-730, R-314
// Why: Copies of the values of 5.1: the Page compares its own clock with them, and the Board Server sends no new field. The Page runs
// on the computer of the Board Server, so both read the same clock (FR-154).
const CERT_DEPRECATED_FROM_MS = Date.parse("2031-01-01T00:00:00Z");
const CA_NOT_AFTER_MS = Date.parse("2035-12-31T23:59:59Z");

// Summary: isLanModeEndedAt shall be true when `nowMs` lies after `caNotAfter`, the end of LAN mode.
// Spec: FR-1221, IMPS-730
// @purity pure
export function isLanModeEndedAt(nowMs) {
  return nowMs > CA_NOT_AFTER_MS;
}

// Summary: isCertDeprecatedAt shall be true from `certDeprecatedFrom` until `caNotAfter`, both included.
// Spec: FR-1220, IMPS-730
// @purity pure
export function isCertDeprecatedAt(nowMs) {
  return nowMs >= CERT_DEPRECATED_FROM_MS && !isLanModeEndedAt(nowMs);
}

// Summary: isServerComputerHost shall be true for the host name of the local address (FR-044), where the Page runs on the computer of the
// Board Server.
// Spec: FR-044, FR-154
// Why: A device of the LAN opens the Page on the LAN address with https; the Join button belongs only to the Page on the computer
// (review N No 9).
// @purity pure
export function isServerComputerHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost";
}

// Summary: isLanModeOff shall be true while the Board Server has not told the Page that LAN mode is on; a press on the connection then
// shows the dialog of FR-1149.
// Spec: FR-1149, IMPS-743
// @purity pure
export function isLanModeOff(view) {
  return view.isLanMode !== true;
}

// Summary: isJoinButtonShown shall be true while LAN mode is on, on the Page on the computer of the Board Server.
// Spec: FR-154, FR-1234, FR-1241, IMPS-743
// Why: The state of LAN mode comes from `isLanMode`, never from the count of `lanLinks`: LAN mode may be on with no offered address
// (review N No 9).
// @purity pure
export function isJoinButtonShown(view) {
  return view.isServerComputerPage === true && !isLanModeOff(view);
}

// Summary: hasOfferedLanLinks shall be true when FR-859 offers at least one Board URL, so the Join dialog has a link to show.
// Spec: FR-576, FR-1242, IMPS-743
// @purity pure
export function hasOfferedLanLinks(view) {
  return Array.isArray(view.lanLinks) && view.lanLinks.length > 0;
}

// Summary: paletteViewOf shall return the view of the palette from the connection state, the Leader role, the held scroll, and the facts
// of the Server and of the Person.
// @purity pure
export function paletteViewOf({ connectionState, closedReason, isLeader, hasHeldTarget, facts }) {
  const isConnected = connectionState === "Connected";
  return Object.freeze({
    ...facts,
    isConnected,
    isLeader: isConnected && isLeader,
    unloadAtMs: isConnected ? facts.unloadAtMs : null,
    isBoardGone: connectionState === "Closed",
    goneTextId: connectionState === "Closed" ? GONE_TEXT_IDS[closedReason] : undefined,
    hasHeldItem: hasHeldTarget,
  });
}

// Summary: statusMarkOf shall return the first mark of FR-226 that fits.
// Spec: FR-226, FR-418, FR-1212, IMPS-322
// Why: The BoardSignalStateMachine of the Board Server owns the Signal (4.4.11), so the mark follows the Signal alone.
// @purity pure
export function statusMarkOf({ isConnected, signal }) {
  if (!isConnected) return "stopped";
  if (signal === "unwatched") return "unwatched";
  if (signal === "unresponsive") return "unresponsive";
  if (signal === "reading" || signal === "working") return signal;
  return "waiting";
}

// Summary: statusTipOf shall return the state and then the names of the Watchers.
// Spec: FR-229
// @purity pure
export function statusTipOf(texts, mark, names) {
  return textOf(texts, MARK_TIP_IDS[mark], { names: (names || []).join(", ") });
}

// Spec: FR-175, FR-232, FR-583, FR-744, FR-318
// @purity pure
export function sendTipOf(texts, view) {
  if (!view.isConnected) return textOf(texts, "TXT-4");
  if (view.isAutoSendOn) return textOf(texts, "TXT-3");
  if (view.isHelpShown) return textOf(texts, "TXT-5");
  return view.unsentChangeCount > 0 ? textOf(texts, "TXT-1", { count: view.unsentChangeCount }) : textOf(texts, "TXT-2");
}

// Spec: FR-437, FR-438
// @purity pure
export function autoSendTipOf(texts, view) {
  if (!view.isConnected) return textOf(texts, "TXT-8");
  return textOf(texts, view.isAutoSendOn ? "TXT-6" : "TXT-7");
}

// Spec: FR-173, FR-745
// @purity pure
export function connectionTipOf(texts, view) {
  if (view.isBoardGone) return textOf(texts, "TXT-17");
  if (!view.isConnected) return textOf(texts, "TXT-16");
  return textOf(texts, view.isLeader ? "TXT-14" : "TXT-15");
}

// @purity pure
function isWatchers(value) {
  return value !== null && typeof value === "object" && Number.isInteger(value.count) && Array.isArray(value.names)
    && value.names.every((name) => typeof name === "string");
}

// Why: Each fact of the palette that a stream event may set, with the check of its value (page-event.schema.json).
const FACT_CHECKS = Object.freeze({
  signal: (value) => typeof value === "string",
  unsentChangeCount: (value) => Number.isInteger(value) && value >= 0,
  isAutoSendOn: (value) => typeof value === "boolean",
  unloadAtMs: (value) => value === null || Number.isFinite(value),
  watchers: isWatchers,
  title: (value) => typeof value === "string",
  isLanMode: (value) => typeof value === "boolean",
  lanLinks: (value) => Array.isArray(value),
});
// Spec: IMPS-203, IMPS-204
// Why: A stream event leaves `unloadAtMs` out when no unload is planned (R3 Null Trap), so a missing key ends the warning.
const FACTS_OF_ABSENT_KEYS = Object.freeze({ unloadAtMs: null });

// Summary: paletteFactsOf shall return the facts of the palette of the named keys that the data of a stream event holds with a value
// of the right kind; any other key of the data is left out.
// Spec: IMPS-21
// Why: The data comes from outside the Page, so no key of it may set another part of the state of the Page.
// @purity pure
export function paletteFactsOf(data, keys) {
  const facts = {};
  if (data === null || typeof data !== "object") return facts;
  for (const key of keys) {
    if (Object.hasOwn(data, key) && FACT_CHECKS[key](data[key])) facts[key] = data[key];
    else if (!Object.hasOwn(data, key) && Object.hasOwn(FACTS_OF_ABSENT_KEYS, key)) facts[key] = FACTS_OF_ABSENT_KEYS[key];
  }
  return facts;
}
