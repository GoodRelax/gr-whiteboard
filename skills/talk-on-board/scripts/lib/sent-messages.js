"use strict";

// Summary: SentMessages (Entity) reads the Messages of a kept Send and chooses the Sends that a read of the Agent shows.
// Spec: FR-254, FR-299, FR-388, FR-757, FR-759, FR-1102, FR-1119, IMPS-671
// Why: The choice of the unread Sends is a rule with no I/O; ReadTools (Adapter) keeps the calls of the Board Server and
// of `sends.json`, and Brief (Adapter) writes the lines.

const { safeWord } = require("./reply-word");
const { ToolError } = require("./tool-error");

// Summary: personTextOf shall return the text of a Text Item as the Person wrote it: `originalText`, else `text`.
// Spec: FR-1119, IMPS-691
// Why: Excalidraw adds line breaks to `text` where a bound text wraps; `originalText` holds none of them.
// @purity pure
function personTextOf(holder) {
  return typeof holder.originalText === "string" ? holder.originalText : holder.text;
}

// Spec: FR-299
// Why: Auto send stores `MessageReceived` or `MessageEdited`, which hold one Message in their own fields.
// @purity pure
function messagesOf(event) {
  if (Array.isArray(event.messages)) return event.messages;
  return typeof event.text === "string" && event.id !== undefined ? [event] : [];
}

// Spec: FR-254
// Why: The newest Message stands last in a Send.
// @purity pure
function newestMessageId(sends) {
  for (const record of [...sends].reverse()) {
    const messages = messagesOf(record.sentContent);
    if (messages.length > 0) return messages[messages.length - 1].id;
  }
  return null;
}

// Spec: FR-388
// Why: The newest Send that holds the id wins; an edited text counts too, because its line is cut as well.
// @purity pure
function textOfMessage(sends, id) {
  for (const record of [...sends].reverse()) {
    const message = messagesOf(record.sentContent).find((entry) => entry.id === id)
      || (record.sentContent.boardChanges || []).find((change) => change.id === id && change.changeKind === "edited");
    if (message) return String(personTextOf(message));
  }
  throw new ToolError("UnknownItem", `ids=${safeWord(id)}`, "give the id of a msg line of the last 20 Sends");
}

// Summary: unreadSendsOf shall leave out the Sends whose `seq` is in `readSeqs`, and count them in no number.
// Spec: FR-757, FR-759
// Why: When only expired Sends are unread, the newest ones stay, so the reply can still tell how many are lost.
// @purity pure
function unreadSendsOf(found, readSeqs) {
  const sends = found.sends.filter((record) => !readSeqs.includes(record.seq));
  if (sends.length === 0) return found;
  const expiredReadCount = readSeqs.length - (found.sends.length - sends.length);
  return { ...found, sends, expiredSendCount: Math.max(0, found.expiredSendCount - expiredReadCount) };
}

// Summary: sendsInReadRange shall return the Sends of `found` which a later part of the same read shows: those of
// `range.seqs` up to `range.until`, with the lost count of part 1.
// Spec: FR-390, FR-391
// @purity pure
function sendsInReadRange(found, range) {
  const sends = found.sends.filter((record) => record.seq <= range.until && range.seqs.includes(record.seq));
  return { ...found, sends, expiredSendCount: range.expiredSendCount };
}

// Summary: shownSeqsOf shall return the `seq` of each Send whose lines all stand in the parts given so far.
// Spec: FR-1102, IMPS-657, IMPS-671
// @purity pure
function shownSeqsOf(sends, sendPartNumbers, shownPartNumbers) {
  return sends.filter((_, index) => sendPartNumbers[index].every((each) => shownPartNumbers.has(each))).map((record) => record.seq);
}

module.exports = { messagesOf, newestMessageId, personTextOf, sendsInReadRange, shownSeqsOf, textOfMessage, unreadSendsOf };
