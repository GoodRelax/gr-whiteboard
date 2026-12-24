// Summary: BoardPath (Entity) shall read the Board ID from the address of the Page and make the address for a new Board ID.
// Spec: FR-952, FR-671, FR-672

const BOARD_PATH = /^\/b\/([^/]+)\//;

// Summary: boardIdOf shall return `{isBoardIdFound: true, boardId}` for a path with a Board ID, else `{isBoardIdFound: false}`.
// Spec: FR-651
// @purity pure
export function boardIdOf(pathname) {
  const found = BOARD_PATH.exec(String(pathname || ""));
  return found ? { isBoardIdFound: true, boardId: found[1] } : { isBoardIdFound: false };
}

// Summary: boardBaseOf shall return the start `/b/<id>` of every request of the Page, or "" for a path without a Board.
// @purity pure
export function boardBaseOf(pathname) {
  const found = boardIdOf(pathname);
  return found.isBoardIdFound ? `/b/${found.boardId}` : "";
}

// Summary: urlForBoardIdOf shall return the address of the Page under a new Board ID, with the part after # unchanged.
// Spec: FR-671, FR-672
// @purity pure
export function urlForBoardIdOf(location, boardId) {
  return `/b/${encodeURIComponent(boardId)}/${location.search || ""}${location.hash || ""}`;
}
