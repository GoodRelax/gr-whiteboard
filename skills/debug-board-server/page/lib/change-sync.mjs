// Summary: ChangeSync (Entity) shall decide what the Page sends to the Server, and what the Page does with what the Server did not take.
// Spec: FR-020, FR-964, FR-793, FR-1045, FR-1049, FR-1050, IMPS-24, IMPS-363, IMPS-596

import { hasPasteMark, withoutBoardMarks, withoutPasteMark } from "./scene-import.mjs";
import { countTextOf, megabytesTextOf, textOf } from "./ui-text.mjs";
import {
  ELEMENTS_BODY_BYTES, FILES_BODY_BYTES, MAX_PICTURE_BYTES, MAX_POINTS, MAX_UTF8_BYTES_PER_UTF16_UNIT,
} from "./size-limits.mjs";

const MB = 1024 * 1024;
// Why: The rest of the body of a request needs some room beside the list.
export const ELEMENTS_BATCH_BYTES = ELEMENTS_BODY_BYTES - MB / 2;
export const FILES_BATCH_BYTES = FILES_BODY_BYTES - 2 * MB;
// Why: The Server names at most 50 refused Elements, so with 50 of them there may be more.
export const MAX_REFUSED_TOLD = 50;
// Why: Excalidraw drops an arrow of this length or less without a deletion.
const MIN_ARROW_LENGTH_PX = 0.1;
// Why: Excalidraw lays out labels and bound arrows of new Elements again: at once, and after a font loads.
// For this long after the Page shows Elements from the Server, such changes are not sent (see isLayoutOnlyAt).
export const LAYOUT_SETTLE_MS = 2500;
// Spec: FR-1045, FR-1048, FR-1049, FR-1050, IMPS-596
// Why: Any other reason names a wrong field of the Element, so the data of the Item is damaged (IMPS-596).
const ELEMENT_REASON_TEXT_IDS = Object.freeze({ boardFull: "TXT-59", points: "TXT-60", type: "TXT-61", tooLarge: "TXT-62" });
const DAMAGED_ITEM_TEXT_ID = "TXT-63";
// Spec: FR-083, FR-1044, IMPS-404
const FILE_REASON_TEXT_IDS = Object.freeze({ typeNotAllowed: "TXT-70", tooLarge: "TXT-71", noRoom: "TXT-72", broken: "TXT-73" });
const UNKNOWN_REASON_TEXT_ID = "TXT-101";

// Summary: byteCountAtMostOf shall return a count that the UTF-8 bytes of the JSON of a value never pass.
// Why: A short list costs no exact count: three bytes for each UTF-16 unit is the most that UTF-8 takes.
// @purity pure
function byteCountAtMostOf(value) {
  return JSON.stringify(value).length * MAX_UTF8_BYTES_PER_UTF16_UNIT;
}

// @purity pure
function byteCountOf(value) {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

// Summary: batchesOf shall return `{batches, tooLargeEntries}`: the list in parts that fit into one request, and the entries that fit into none.
// Why: A request above the limit is refused as a whole, so the Page would send the same request again for ever.
// @purity pure
export function batchesOf(list, maxBytes) {
  if (list.length === 0) return { batches: [], tooLargeEntries: [] };
  if (byteCountAtMostOf(list) <= maxBytes || byteCountOf(list) <= maxBytes) return { batches: [list], tooLargeEntries: [] };
  const batches = [];
  const tooLargeEntries = [];
  let batch = [];
  let batchBytes = 0;
  for (const entry of list) {
    const entryBytes = byteCountOf(entry) + 1;
    if (entryBytes > maxBytes) {
      tooLargeEntries.push(entry);
      continue;
    }
    if (batchBytes + entryBytes > maxBytes) {
      batches.push(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(entry);
    batchBytes += entryBytes;
  }
  if (batch.length > 0) batches.push(batch);
  return { batches, tooLargeEntries };
}

// Summary: isInvisiblySmall shall be true for an Element that Excalidraw drops without a deletion, such as a click with the rectangle tool.
// Spec: FR-793
// @purity pure
export function isInvisiblySmall(element) {
  if (element.type === "arrow" || element.type === "line" || element.type === "freedraw") {
    const points = Array.isArray(element.points) ? element.points : [];
    return points.length < 2 || (element.type === "arrow" && points.length === 2
      && Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) <= MIN_ARROW_LENGTH_PX);
  }
  return element.width === 0 && element.height === 0;
}

// Summary: vanishedOf shall return the last copies of the Elements that the scene lost without a deletion, as `{restored, dropped}`.
// Spec: FR-793, IMPS-363
// Why: `dropped` are the copies that Excalidraw took away because nobody can see them; the Server has to delete those.
// @purity pure
export function vanishedOf(confirmedIds, sceneIds, lastCopyById) {
  const restored = [];
  const dropped = [];
  for (const id of confirmedIds) {
    const copy = sceneIds.has(id) ? undefined : lastCopyById.get(id);
    if (copy && !copy.isDeleted) (isInvisiblySmall(copy) ? dropped : restored).push(copy);
  }
  return { restored, dropped };
}

// Summary: tombstoneOf shall return the deletion of the last copy of an Element that the scene lost, as the next version of the copy.
// Spec: FR-793, IMPS-363, IMPS-364
// @purity pure
export function tombstoneOf(copy, versionNonce) {
  return { ...copy, isDeleted: true, version: copy.version + 1, versionNonce };
}

// Summary: isLayoutOnlyAt shall be true when a new version of an Element is the layout of Excalidraw itself, not a change of a Person.
// Spec: FR-020, IMPS-23
// Why: After the Page shows Elements from the Server (or from its own Job), Excalidraw lays out their labels and bound arrows again and
// raises their versions; `settlingSinceMs` is the time of that showing, or undefined. A change after a key or pointer press on this Page
// is of the Person, so it is always sent.
// @purity pure
export function isLayoutOnlyAt({ settlingSinceMs, nowMs, lastInputMs }) {
  return settlingSinceMs !== undefined && nowMs - settlingSinceMs <= LAYOUT_SETTLE_MS && lastInputMs < settlingSinceMs;
}

// Summary: elementChangeOf shall return what an Element of the scene is at a look of the Page: unchanged, gone, layout, new, or changed.
// Spec: FR-020, FR-793, IMPS-23, IMPS-363
// Why: `gone` is a new Element that nobody can see or that is deleted, so nothing goes out; `layout` is a version that Excalidraw made
// by itself (isLayoutOnlyAt), which the Page takes as known; `new` and `changed` are changes of a Person, which go to the Server.
// Why: `isConfirmed` and `confirmedVersion` come from the versions that need no sending; `isRefused` is true while the Server's
// refusal of the Element waits for its clean-up.
// @purity pure
export function elementChangeOf(element, { isConfirmed, confirmedVersion, isRefused, isLayoutOnly }) {
  if (confirmedVersion === element.version || isRefused) return "unchanged";
  if (!isConfirmed) return element.isDeleted || isInvisiblySmall(element) ? "gone" : "new";
  return isLayoutOnly ? "layout" : "changed";
}

// Summary: isUnclean shall be true for a new Element of a Person with a link, a mark of a Board, or the paste mark.
// Spec: FR-1046, FR-1047, FR-1122, IMPS-747
// @purity pure
export function isUnclean(element) {
  return Boolean(element.link) || withoutBoardMarks(element) !== element || hasPasteMark(element);
}

// Summary: cleanedFieldsOf shall return the fields that take the link, the marks of a Board, and the paste mark off an Element, as the Server does.
// Spec: FR-1046, FR-1047, IMPS-747
// @purity pure
export function cleanedFieldsOf(element) {
  return { link: null, customData: withoutPasteMark(withoutBoardMarks(element)).customData };
}

// Summary: openPlanOf shall compare the Page with the Board of `streamOpened` and return the ids to drop here, to take from the Server, and to send.
// Spec: FR-748, FR-964, IMPS-328
// Why: `serverVersions` has the versions that the Server confirmed before. A newer version here that was never a change
// of a Person (the layout of Excalidraw) gives way; a newer one that the Server lost at a restart goes out again.
// Why: `partlyTakenIds` are ids of a request that the Server took only in part, so for them the Board of the Server counts.
// @purity pure
export function openPlanOf({ local, server, serverVersions, unsentIds, partlyTakenIds }) {
  const serverById = new Map(server.map((element) => [element.id, element]));
  const dropIds = new Set();
  const takeIds = new Set();
  const sendIds = new Set();
  for (const element of local) {
    const { id } = element;
    const theirs = serverById.get(id);
    if (!theirs) {
      if (partlyTakenIds.has(id)) dropIds.add(id);
      else if (!element.isDeleted && !isInvisiblySmall(element)) sendIds.add(id);
    } else if (partlyTakenIds.has(id)) takeIds.add(id);
    else if (element.version > theirs.version) (!unsentIds.has(id) && serverVersions.get(id) === theirs.version ? takeIds : sendIds).add(id);
  }
  return { dropIds, takeIds, sendIds };
}

// Summary: refusalPlanOf shall return what the scene needs to agree with the Server: `restored` copies, and `removedIds` of new Elements.
// Spec: FR-1045, FR-1048, FR-1049, FR-1050, FR-1079
// @purity pure
export function refusalPlanOf(ids, serverCopyById) {
  const restored = [];
  const removedIds = new Set();
  for (const id of ids) {
    if (serverCopyById.has(id)) restored.push(serverCopyById.get(id));
    else removedIds.add(id);
  }
  return { restored, removedIds };
}

// @purity pure
function elementReasonTextOf(texts, reason) {
  const id = Object.hasOwn(ELEMENT_REASON_TEXT_IDS, reason) ? ELEMENT_REASON_TEXT_IDS[reason] : DAMAGED_ITEM_TEXT_ID;
  const limit = reason === "points" ? countTextOf(MAX_POINTS) : megabytesTextOf(ELEMENTS_BODY_BYTES);
  return textOf(texts, id, { limit });
}

// @purity pure
function fileReasonTextOf(texts, reason) {
  const id = Object.hasOwn(FILE_REASON_TEXT_IDS, reason) ? FILE_REASON_TEXT_IDS[reason] : UNKNOWN_REASON_TEXT_ID;
  return textOf(texts, id, { limit: megabytesTextOf(MAX_PICTURE_BYTES) });
}

// @purity pure
function reasonsTextOf(texts, reasonTexts) {
  return textOf(texts, "TXT-69", { reasons: [...new Set(reasonTexts)].join("; ") });
}

// Summary: refusedElementsText shall return the toast for the Person about the Elements that the Server did not take.
// Spec: FR-1045, FR-1048, FR-1049, FR-1050, FR-1078
// @purity pure
export function refusedElementsText(texts, { removedCount, restoredCount, reasons, isMorePossible }) {
  const countOf = (count, isAtLeast) => (isAtLeast ? textOf(texts, "TXT-66", { count }) : String(count));
  const parts = [];
  if (removedCount > 0) parts.push(textOf(texts, removedCount === 1 ? "TXT-64" : "TXT-65", { count: countOf(removedCount, isMorePossible) }));
  if (restoredCount > 0) {
    const isAtLeast = isMorePossible && removedCount === 0;
    parts.push(textOf(texts, restoredCount === 1 ? "TXT-67" : "TXT-68", { count: countOf(restoredCount, isAtLeast) }));
  }
  return [...parts, reasonsTextOf(texts, reasons.map((reason) => elementReasonTextOf(texts, reason)))].join(" ");
}

// Summary: refusedFilesText shall return the toast for the Person about the pictures that the Server did not take.
// Spec: FR-083, FR-1044, FR-1078
// @purity pure
export function refusedFilesText(texts, reasons) {
  const head = textOf(texts, reasons.length === 1 ? "TXT-74" : "TXT-75", { count: reasons.length });
  return `${head} ${reasonsTextOf(texts, reasons.map((reason) => fileReasonTextOf(texts, reason)))}`;
}
