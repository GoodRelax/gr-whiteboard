"use strict";

// Summary: wirePagesAndJobs wires SyncPages and HandOutJobs of one test Board the way RunLoadedBoard wires them, for the tests of
// sync-pages.test.js and hand-out-jobs.test.js.
// Why: The two Use Cases work as one through `onPageJoined`, `onPageLeft`, and `onPagesChanged`, so the tests drive both together.

const { createHandOutJobs } = require("../../skills/debug-board-server/scripts/lib/hand-out-jobs");
const { createSyncPages } = require("../../skills/debug-board-server/scripts/lib/sync-pages");

// Summary: wirePagesAndJobs shall return `{syncPages, handOutJobs}` of one Board from the options of both factories.
// @purity non-pure
function wirePagesAndJobs({
  elements, events, clock, jobTimeoutMs, gapPx, indentPx, onBoardChanged, applyOperation = null, lineHeightOf, files = new Map(),
}) {
  const syncPages = createSyncPages({
    elements, files, events, onBoardChanged,
    onPageJoined: () => handOutJobs.notePageJoined(),
    onPageLeft: (pageId) => handOutJobs.notePageLeft(pageId),
    onPagesChanged: () => handOutJobs.handOutNextJob(),
  });
  const handOutJobs = createHandOutJobs({ elements, syncPages, events, clock, jobTimeoutMs, gapPx, indentPx, applyOperation, lineHeightOf });
  return { syncPages, handOutJobs };
}

module.exports = { wirePagesAndJobs };
