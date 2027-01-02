"use strict";

// Summary: BoardIdRedirect (Entity) holds the rules of a Board ID Redirect: it lives 30 days, and a rename keeps one step from each old ID.
// Spec: IMPS-273, IMPS-279, FR-678, FR-681
// Why: BoardFolder reads and writes `board-id-redirects.json`; the rules of the redirects have no I/O, so they live here (CA: no
// business rule in an Adapter).

// Spec: IMPS-279
const REDIRECT_LIFETIME_MS = 30 * 24 * 3600 * 1000;

// Summary: liveRedirects shall return the redirects whose 30 days have not ended.
// Spec: FR-678
// @purity pure
function liveRedirects(redirects, nowMs) {
  return redirects.filter((redirect) => redirect.expiresAtMs > nowMs);
}

// Summary: redirectsAfterRename shall return the redirects after a rename from `oldBoardId` to `newBoardId`.
// Spec: IMPS-273, FR-681
// Why: A chain a to b to c keeps only a to c, and a redirect from the new ID goes, because the new ID is now a Board.
// @purity pure
function redirectsAfterRename(redirects, oldBoardId, newBoardId, nowMs) {
  const kept = redirects
    .filter((redirect) => redirect.oldBoardId !== newBoardId && redirect.oldBoardId !== oldBoardId)
    .map((redirect) => (redirect.newBoardId === oldBoardId ? { ...redirect, newBoardId } : redirect));
  kept.push({ oldBoardId, newBoardId, expiresAtMs: nowMs + REDIRECT_LIFETIME_MS });
  return kept;
}

module.exports = { REDIRECT_LIFETIME_MS, liveRedirects, redirectsAfterRename };
