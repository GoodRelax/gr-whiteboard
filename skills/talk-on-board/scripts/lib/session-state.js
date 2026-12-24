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
  let currentBoardId = null;
  let watcherName = `claude-${sessionKey.slice(0, NAME_KEY_CHARS)}`;
  const seenSendCounts = new Map();
  // Why: id -> the Set of `seq` above the seen count that a read with `sentAtMs` showed already, while an older Send is unread.
  const readAheadSeqs = new Map();
  const answeredIds = new Map();
  const readRanges = new Map();
  // Why: id -> a Map from the key of a read to the Set of its parts that were shown.
  const shownParts = new Map();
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
      const id = args.board === undefined ? currentBoardId : args.board;
      if (id === null) throw new ToolError("NoCurrentBoard", "no board is open in this session");
      if (!isBoardId(id)) throw new ToolError("InvalidBoardId", `id=${safeWord(String(id).slice(0, 64))}`);
      return id;
    },

    // Summary: currentBoardId shall return the ID of the Current Board, or null when no Board is open in the session.
    // Spec: FR-696
    // @purity semi-pure-mutable
    currentBoardId() {
      return currentBoardId;
    },

    // Spec: FR-696
    // @purity non-pure
    bind(id) {
      currentBoardId = id;
    },

    // Why: A closed, archived, or unknown Board is no Current Board any more; its seen count stays for a later open.
    // @purity non-pure
    unbind(id) {
      if (currentBoardId === id) currentBoardId = null;
    },

    // Why: A deleted Board is gone; a new Board with the same ID starts with a count of its own.
    // @purity non-pure
    forget(id) {
      if (currentBoardId === id) currentBoardId = null;
      for (const map of [seenSendCounts, readAheadSeqs, answeredIds, readRanges, shownParts]) map.delete(id);
    },

    // Summary: takeWatcherName shall keep `wanted` as the Watcher name of the session and return the name in use.
    // Spec: FR-709
    // @purity non-pure
    takeWatcherName(wanted) {
      if (wanted !== undefined) watcherName = wanted;
      return watcherName;
    },

    // Summary: noteReply shall follow a rename and start or correct the seen count of the Board `id`.
    // Spec: FR-727, FR-728, FR-729, FR-959, FR-1103, FR-1104, IMPS-656
    // Why: `unreadStartPoint` stands in a reply while there are Sends that no session has read, so a new session counts exactly these.
    // Why: A count below the seen count started again (a broken `sends.json`, or a new Board with an old ID), so
    // the seen count becomes 0; else the next Sends would stay unseen.
    // @purity non-pure
    noteReply(id, sendCount, oldBoardId, unreadStartPoint = null) {
      if (oldBoardId && oldBoardId !== id) {
        if (currentBoardId === oldBoardId) currentBoardId = id;
        for (const map of [seenSendCounts, readAheadSeqs, answeredIds, readRanges, shownParts]) moveKey(map, oldBoardId, id);
      }
      if (!Number.isInteger(sendCount)) return;
      if (!seenSendCounts.has(id)) {
        const { seenCount, shownSeqs } = unreadStartPoint || { seenCount: sendCount, shownSeqs: [] };
        seenSendCounts.set(id, Number.isInteger(seenCount) ? Math.min(seenCount, sendCount) : sendCount);
        readAheadSeqs.set(id, new Set(Array.isArray(shownSeqs) ? shownSeqs : []));
      } else if (sendCount < seenSendCounts.get(id)) {
        seenSendCounts.set(id, 0);
        readAheadSeqs.delete(id);
        shownParts.delete(id);
      }
    },

    // Summary: unreadCount shall return the number of Sends of the Board that no read of this session has shown.
    // Spec: FR-221
    // @purity semi-pure-mutable
    unreadCount(id, sendCount) {
      if (!Number.isInteger(sendCount) || !seenSendCounts.has(id)) return 0;
      return Math.max(0, sendCount - seenSendCounts.get(id) - (readAheadSeqs.get(id) || new Set()).size);
    },

    // Spec: FR-757
    // @purity semi-pure-mutable
    seenCountOf(id) {
      return seenSendCounts.has(id) ? seenSendCounts.get(id) : 0;
    },

    // Summary: readAheadOf shall return the `seq` of each Send above the seen count that a read showed already.
    // Spec: FR-757
    // @purity semi-pure-mutable
    readAheadOf(id) {
      return [...(readAheadSeqs.get(id) || [])];
    },

    // Summary: markRead shall keep what `read_messages` without `sentAtMs` showed.
    // Spec: FR-730, FR-760, FR-254
    // Why: `sendCount` is null for a read that moves nothing (a part after the first). `answeredId` is null when no shown Send has a
    // Message; the id of the read before stays then.
    // @purity non-pure
    markRead(id, sendCount, answeredId) {
      if (Number.isInteger(sendCount)) {
        seenSendCounts.set(id, sendCount);
        readAheadSeqs.delete(id);
      }
      if (answeredId) answeredIds.set(id, answeredId);
    },

    // Summary: markSendRead shall count the one Send with the number `seq` as read.
    // Spec: FR-763, FR-1101
    // Why: An older unread Send stays unread, so the seen count moves only as far as no Send is missing. A Send below it is read already.
    // @purity non-pure
    markSendRead(id, seq) {
      if (!Number.isInteger(seq) || !seenSendCounts.has(id) || seq <= seenSendCounts.get(id)) return;
      const ahead = new Set([...(readAheadSeqs.get(id) || []), seq]);
      let seen = seenSendCounts.get(id);
      while (ahead.delete(seen + 1)) seen += 1;
      seenSendCounts.set(id, seen);
      readAheadSeqs.set(id, ahead);
    },

    // Spec: FR-254
    // @purity semi-pure-mutable
    answeredIdOf(id) {
      return answeredIds.get(id);
    },

    // Summary: setReadRange shall keep which Sends part 1 of a read held, `{since, until}` by `seq`.
    // Spec: FR-390, FR-391
    // Why: Part 1 moves the seen count, so part 2 needs the range to show the rest of the same Sends.
    // @purity non-pure
    setReadRange(id, range) {
      readRanges.set(id, Object.freeze({ ...range }));
    },

    // Spec: FR-390, FR-391
    // @purity semi-pure-mutable
    readRangeOf(id) {
      return readRanges.get(id) || null;
    },

    // Summary: noteShownPart shall note that a reply showed the part `partNumber` of the read `key`.
    // Spec: FR-1102, IMPS-671
    // Why: `key` names the content of the read. Another content is cut into other parts, so its parts count by themselves.
    // @purity non-pure
    noteShownPart(id, key, partNumber) {
      if (!shownParts.has(id)) shownParts.set(id, new Map());
      shownParts.get(id).set(key, new Set([...(shownParts.get(id).get(key) || []), partNumber]));
    },

    // Summary: shownPartNumbersOf shall return a copy of the Set of the part numbers of the read `key` that replies showed so far.
    // Spec: FR-1102, IMPS-671
    // @purity semi-pure-mutable
    shownPartNumbersOf(id, key) {
      return new Set(shownParts.has(id) ? shownParts.get(id).get(key) || [] : []);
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
