"use strict";

// Summary: SessionState (Use Case) keeps what one Claude Code session knows: the Current Board, the seen Sends, and the Tokens to hide.
// Spec: FR-221, ADR-021
// Why: One object per MCP Server process; no module-level state, so a test makes its own.

const { isBoardId } = require("../../../debug-board-server/scripts/lib/board-id");
const { safeWord } = require("./brief");
const { ToolError } = require("./control-client");

const NAME_KEY_CHARS = 4;
const MIN_TOKEN_CHARS = 8;
const LINK_TOKEN = /#t=([^\s"'&]+)/;
const LINK_TOKENS = /#t=[^\s"'&]*/g;
const HIDDEN = "[token]";

// Summary: createSessionState shall return the state of one session with the random key `sessionKey`.
// @purity pure
function createSessionState(sessionKey) {
  let currentBoard = null;
  let watcherName = `claude-${sessionKey.slice(0, NAME_KEY_CHARS)}`;
  const seenSendCounts = new Map();
  const answeredIds = new Map();
  const readRanges = new Map();
  const knownTokens = new Set();

  // Why: The values of a Board follow it to its new ID; a value that the new ID has stays.
  // @purity non-pure
  function moveKey(map, from, to) {
    if (!map.has(from)) return;
    if (!map.has(to)) map.set(to, map.get(from));
    map.delete(from);
  }

  return Object.freeze({
    sessionKey,

    // Summary: resolveBoard shall return the Board ID of a tool call: `args.board`, else the Current Board.
    // Spec: FR-201, FR-696
    // Why: The ID goes into a URL path, so it is checked here before anything joins it.
    // @purity semi-pure-mutable
    resolveBoard(args) {
      const id = args.board === undefined ? currentBoard : args.board;
      if (id === null) throw new ToolError("NoBoard", "no board is open in this session");
      if (!isBoardId(id)) throw new ToolError("InvalidBoardId", `id=${safeWord(String(id).slice(0, 64))}`);
      return id;
    },

    // Spec: FR-696
    // @purity non-pure
    bind(id) {
      currentBoard = id;
    },

    // Why: A closed, archived, or unknown Board is no Current Board any more; its seen count stays for a later open.
    // @purity non-pure
    unbind(id) {
      if (currentBoard === id) currentBoard = null;
    },

    // Why: A deleted Board is gone; a new Board with the same ID starts with a count of its own.
    // @purity non-pure
    forget(id) {
      if (currentBoard === id) currentBoard = null;
      for (const map of [seenSendCounts, answeredIds, readRanges]) map.delete(id);
    },

    // Summary: takeWatcherName shall keep `as` as the Watcher name of the session and return the name in use.
    // Spec: FR-709
    // @purity non-pure
    takeWatcherName(as) {
      if (as !== undefined) watcherName = as;
      return watcherName;
    },

    // Summary: noteReply shall follow a rename and start or correct the seen count of the Board `id`.
    // Spec: FR-727, FR-728, FR-729, FR-959
    // Why: A count below the seen count started again (a broken `sends.json`, or a new Board with an old ID), so
    // the seen count becomes 0; else the next Sends would stay unseen.
    // @purity non-pure
    noteReply(id, sendCount, movedFrom) {
      if (movedFrom && movedFrom !== id) {
        if (currentBoard === movedFrom) currentBoard = id;
        for (const map of [seenSendCounts, answeredIds, readRanges]) moveKey(map, movedFrom, id);
      }
      if (!Number.isInteger(sendCount)) return;
      if (!seenSendCounts.has(id)) seenSendCounts.set(id, sendCount);
      else if (sendCount < seenSendCounts.get(id)) seenSendCounts.set(id, 0);
    },

    // Spec: FR-221
    // @purity semi-pure-mutable
    unreadCount(id, sendCount) {
      if (!Number.isInteger(sendCount) || !seenSendCounts.has(id)) return 0;
      return Math.max(0, sendCount - seenSendCounts.get(id));
    },

    // Spec: FR-757
    // @purity semi-pure-mutable
    seenCountOf(id) {
      return seenSendCounts.has(id) ? seenSendCounts.get(id) : 0;
    },

    // Summary: markRead shall keep what `read_messages` showed.
    // Spec: FR-730, FR-760, FR-763, FR-254
    // Why: `sendCount` is null for a read that leaves the seen count alone (with `atMs`). `answeredId` is null
    // when no shown Send has a Message; the id of the read before stays then.
    // @purity non-pure
    markRead(id, sendCount, answeredId) {
      if (Number.isInteger(sendCount)) seenSendCounts.set(id, sendCount);
      if (answeredId) answeredIds.set(id, answeredId);
    },

    // Spec: FR-254
    // @purity semi-pure-mutable
    answeredIdOf(id) {
      return answeredIds.get(id);
    },

    // Summary: setReadRange shall keep which Sends page 1 of a read held, `{since, until}` by `seq`.
    // Spec: FR-390, FR-391
    // Why: Page 1 moves the seen count, so page 2 needs the range to show the rest of the same Sends.
    // @purity non-pure
    setReadRange(id, range) {
      readRanges.set(id, Object.freeze({ ...range }));
    },

    // Spec: FR-390, FR-391
    // @purity semi-pure-mutable
    readRangeOf(id) {
      return readRanges.get(id) || null;
    },

    // Summary: learnLinks shall keep the Token of each Board link, so `redact` can hide it.
    // Spec: IMPS-190
    // @purity non-pure
    learnLinks(links) {
      for (const link of links) {
        const found = LINK_TOKEN.exec(String(link || ""));
        if (!found) continue;
        for (const token of [found[1], decodedText(found[1])]) if (token.length >= MIN_TOKEN_CHARS) knownTokens.add(token);
      }
    },

    // Summary: redact shall replace every known Token and every `#t=` value of a text.
    // Spec: FR-148, IMPS-190
    // Why: A second guard; no tool puts a link into its reply.
    // @purity semi-pure-mutable
    redact(text) {
      let out = String(text).replace(LINK_TOKENS, `#t=${HIDDEN}`);
      for (const token of knownTokens) out = out.split(token).join(HIDDEN);
      return out;
    },
  });
}

// @purity pure
function decodedText(text) {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    return text;
  }
}

module.exports = { createSessionState };
