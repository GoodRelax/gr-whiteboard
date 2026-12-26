"use strict";

// Summary: FormerDataSigns (Entity) decides how sure the signs in a folder make the Board Server that the folder holds the data of
// 0.7.x, and which place of unclear origin stops a migration.
// Spec: FR-653, FR-1016, FR-1056, FR-1067, FR-1084, IMPS-609
// Why: FormerLayoutProbe reads the files and counts the signs; Migration acts on the result. The judgment has no I/O, so it lives
// here (CA: no business rule in an Adapter).

// Why: A folder of GRWB_DATA_DIR, of `--data`, or of the default `.data` may hold files of the user too, so one sign is not enough.
const MIN_FORMER_SIGNS = 2;

// Summary: formerDataStateOf shall return "sure" for a folder with at least two signs of 0.7.x, "unsure" for a folder with fewer
// signs and a `board.json`, or "none".
// Spec: FR-653, IMPS-609
// Why: `signCount` is the number of signs that the probe found; `hasBoardFile` tells whether the folder holds a `board.json`.
// @purity pure
function formerDataStateOf({ signCount, hasBoardFile }) {
  if (signCount >= MIN_FORMER_SIGNS) return "sure";
  return hasBoardFile ? "unsure" : "none";
}

// Summary: unsureOldVersionDataOf shall return `{place, hasBoardFile}` of a folder or a file that may be of 0.7.x or of somebody
// else, or null.
// Spec: FR-1056, FR-1067, FR-1084
// Why: `boardFolderState` and `rootState` are the results of formerDataStateOf for `board/` and for the Data Root;
// `hasBoardFolderEntries` tells whether `board/` is a folder with any entry. The place texts go to the user as they are.
// @purity pure
function unsureOldVersionDataOf({ boardFolderState, rootState, hasBoardFolderEntries }) {
  if (boardFolderState === "unsure") return { place: "the folder board with a board.json in the data folder", hasBoardFile: true };
  if (rootState === "unsure") return { place: "a board.json in the data folder", hasBoardFile: true };
  if (boardFolderState === "none" && hasBoardFolderEntries) return { place: "the folder board in the data folder", hasBoardFile: false };
  return null;
}

// Summary: isMigrationRefused shall be true when a `board.json` of unclear origin lies in the Data Root or in `board/`.
// Spec: FR-1056, FR-1057, FR-1084
// Why: An empty Board beside work of the user would hide it, and a move could take files of another program away. A folder
// `board/` with no `board.json` is no Board of 0.7.x, so the start goes on and only tells the place.
// @purity pure
function isMigrationRefused(unsureData) {
  return unsureData !== null && unsureData.hasBoardFile;
}

module.exports = { MIN_FORMER_SIGNS, formerDataStateOf, isMigrationRefused, unsureOldVersionDataOf };
