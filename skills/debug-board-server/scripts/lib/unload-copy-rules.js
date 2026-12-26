"use strict";

// Summary: UnloadCopyRules (Entity) holds the rules of the copies in `unload-copies/`: their names, the newest copy, and the copies
// that are too old to keep.
// Spec: FR-161, FR-1252, IMPS-761, IMPS-762
// Why: The owner keeps a copy 14 days and deletes it on day 15 (R-331), and names it `<Board ID>-YYYYMMDD-HHMM.json` (R-333).
// The age counts from the modified time of the file, so the copies of the former name `whiteboard-YYYYMMDD-HHMMSS.excalidraw`
// go away by the same rule.

const DAY_MS = 24 * 60 * 60 * 1000;
// Spec: FR-1252
const UNLOAD_COPY_KEEP_DAYS = 14;
const UNLOAD_COPY_KEEP_MS = UNLOAD_COPY_KEEP_DAYS * DAY_MS;
// Why: `<Board ID>-YYYYMMDD-HHMM.json`, with `-2`, `-3`, ... for a second copy in the same minute (IMPS-761). The Board ID part
// takes any text, so the copies from before a rename of the Board follow the same rules.
const UNLOAD_COPY_NAME_PATTERN = /^.+-[0-9]{8}-[0-9]{4}(?:-[0-9]+)?\.json$/;
// Why: The name of the copies up to R-333 (FR-161 of 0.8.0 before the ruling, and the folder `exports/` of 0.7.x).
const FORMER_UNLOAD_COPY_NAME_PATTERN = /^whiteboard-[0-9]{8}-[0-9]{6}\.excalidraw$/;

// Summary: isUnloadCopyName shall be true for the name of a copy in `unload-copies/`, in the form of R-333 or in the former form.
// Spec: FR-1252
// @purity pure
function isUnloadCopyName(name) {
  return typeof name === "string" && (UNLOAD_COPY_NAME_PATTERN.test(name) || FORMER_UNLOAD_COPY_NAME_PATTERN.test(name));
}

// Summary: unloadCopyNameOf shall return the name of a new copy of the Board `boardId` at `date` (local time), which no name of
// `takenNames` has.
// Spec: FR-161, IMPS-761
// @purity pure
function unloadCopyNameOf({ boardId, date, takenNames }) {
  const twoDigitsOf = (n) => String(n).padStart(2, "0");
  const day = `${date.getFullYear()}${twoDigitsOf(date.getMonth() + 1)}${twoDigitsOf(date.getDate())}`;
  const stem = `${boardId}-${day}-${twoDigitsOf(date.getHours())}${twoDigitsOf(date.getMinutes())}`;
  const taken = new Set(takenNames);
  if (!taken.has(`${stem}.json`)) return `${stem}.json`;
  let ordinal = 2;
  while (taken.has(`${stem}-${ordinal}.json`)) ordinal += 1;
  return `${stem}-${ordinal}.json`;
}

// Summary: isUnloadCopyExpired shall be true when the copy was last modified more than 14 days before `nowMs`.
// Spec: FR-1252
// Why: A copy written at 10:00 on day 1 stays through day 14 and goes at the first write or start after 10:00 on day 15.
// @purity pure
function isUnloadCopyExpired({ mtimeMs, nowMs }) {
  return nowMs - mtimeMs > UNLOAD_COPY_KEEP_MS;
}

// Summary: newestUnloadCopyOf shall return the copy `{name, mtimeMs}` with the latest modified time, or null for no copy.
// Spec: FR-161, IMPS-592
// Why: The time, not the name, tells the newest copy: the names of R-333 and the former names do not sort together.
// @purity pure
function newestUnloadCopyOf(copies) {
  let newest = null;
  for (const copy of copies) {
    if (newest === null || copy.mtimeMs > newest.mtimeMs) newest = copy;
  }
  return newest;
}

module.exports = {
  UNLOAD_COPY_KEEP_DAYS,
  UNLOAD_COPY_KEEP_MS,
  isUnloadCopyExpired,
  isUnloadCopyName,
  newestUnloadCopyOf,
  unloadCopyNameOf,
};
