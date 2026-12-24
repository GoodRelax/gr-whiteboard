"use strict";

// Summary: Brief (Entity) chooses the few fields that the Agent needs and writes them as JSON (the CLI) or as short text lines (the MCP Server).
// Spec: FR-152, IMPS-194, NFR-015, NFR-016
// Why: Each text is cut to the budget of its tool, because every character of a reply stays in the context of the Agent.

const { boundsOf } = require("../../../debug-board-server/scripts/lib/board-store");
const { SCHEMA_VERSION } = require("../../../debug-board-server/scripts/lib/event-sink");
const { overlapsRegion } = require("../../../debug-board-server/scripts/lib/region");

const OLD_TEXT_MAX_CHARS = 80;
const MESSAGE_MAX_CHARS = 500;
// Spec: FR-108, FR-119, FR-122
const ITEM_FIELDS = Object.freeze([
  "id", "type", "text", "x", "y", "width", "height", "angle", "containerId", "updatedMs", "isAnswer", "isByClaude",
  "strokeColor", "backgroundColor", "startId", "endId", "points", "figure",
]);
const DEFAULT_READ_FIELDS = Object.freeze(["id", "type", "text"]);
const NEAR_PX = 600;
// Spec: FR-446, FR-447
const DRAWING_TYPES = Object.freeze(["freedraw", "image", "rectangle", "ellipse", "diamond", "arrow", "line"]);
// Spec: NFR-015
// Why: The last line of a reply may be `unreadSendCount=N`, so the budget of a tool keeps room for it.
const UNREAD_ROOM = 25;
const BUDGET = Object.freeze({
  open: 450 - UNREAD_ROOM, write: 300 - UNREAD_ROOM, answer: 200 - UNREAD_ROOM, short: 100 - UNREAD_ROOM, messages: 3000 - UNREAD_ROOM, items: 4000 - UNREAD_ROOM,
});
// Why: Room for `remainingCount=N partNumber=P` at the end of a part.
const TAIL_ROOM = 40;
// Spec: FR-641
const MERMAID_MAX_IDS = 10;
// Spec: FR-309
const OVERLAP_MAX_IDS = 5;
const OVERLAP_IDS_MAX_CHARS = 100;

// @purity pure
function cut(text, max) {
  const value = String(text);
  return value.length > max ? `${value.slice(0, max)}...(+${value.length - max})` : value;
}

// Summary: personTextOf shall return the text of a Text Item as the Person wrote it: `originalText`, else `text`.
// Spec: FR-1119, IMPS-691
// Why: Excalidraw adds line breaks to `text` where a bound text wraps; `originalText` holds none of them.
// @purity pure
function personTextOf(holder) {
  return typeof holder.originalText === "string" ? holder.originalText : holder.text;
}

// @purity pure
function round(value) {
  return Math.round(Number(value) || 0);
}

// Spec: FR-143
// Why: Board text as one JSON string: quotes, line breaks, and control characters are escaped, so it can
// never make a line of its own.
// @purity pure
function quoted(text) {
  return JSON.stringify(String(text));
}

// Spec: FR-937, FR-938
// Why: An id or a type from the Board in a text line. The Board takes any 1 to 64 characters as an id, so an
// id with a line break could make a line of its own. A plain id stays as it is; any other becomes a JSON string.
// @purity pure
function safeWord(value) {
  const text = String(value);
  return /^[A-Za-z0-9_.:-]{1,64}$/.test(text) ? text : JSON.stringify(text);
}

// Spec: FR-143
// @purity pure
function cell(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value).replace(/[\t\r\n\u2028\u2029]+/g, " ");
}

// Summary: listIds shall return as many ids as fit in `maxChars` characters, then "+N" for the rest.
// Spec: NFR-015, FR-143
// @purity pure
function listIds(ids, maxChars, maxIds = Infinity) {
  const words = ids.map(safeWord);
  let out = "";
  for (let i = 0; i < words.length; i += 1) {
    const next = out === "" ? words[i] : `${out},${words[i]}`;
    const rest = words.length - i - 1;
    const tail = rest > 0 ? `,+${rest}` : "";
    if (i >= maxIds || next.length + tail.length > maxChars) return out === "" ? `+${words.length}` : `${out},+${words.length - i}`;
    out = next;
  }
  return out;
}

// @purity pure
function boxText(box) {
  return [box.x, box.y, box.width, box.height].map(round).join(",");
}

// @purity pure
function extras(counts) {
  return Object.entries(counts).filter(([, n]) => n > 0).map(([key, n]) => ` ${key}=${n}`).join("");
}

// Spec: FR-309, FR-950
// @purity pure
function overlapsText(overlaps, maxChars = OVERLAP_IDS_MAX_CHARS) {
  if (!Array.isArray(overlaps) || overlaps.length === 0) return "";
  const count = ` overlapCount=${overlaps.length}`;
  const room = Math.min(OVERLAP_IDS_MAX_CHARS, maxChars - count.length - " ids=".length);
  return room < 4 ? count : `${count} ids=${listIds(overlaps.slice(0, OVERLAP_MAX_IDS), room)}`;
}

// Summary: opIdText shall return the `opId` of a Control API reply as reply text: the number, or `none` when the reply has no Operation.
// Spec: FR-454, FR-484, FR-498
// Why: A call that made no Operation has no `opId` (the key absent, or null from an older Board Server); both read as `none`.
// @purity pure
function opIdText(json) {
  return json.opId === undefined || json.opId === null ? "none" : String(json.opId);
}

// Summary: drawnLine shall return the reply of a tool that added one figure: one line, and for Mermaid a second line when ids are left out.
// Spec: IMPS-180, FR-625, FR-641, FR-309, FR-542, FR-549, FR-550, FR-821, NFR-015
// Why: `json` is the Control API reply; `more` holds `idPrefix`, the counts of the source, and
// `hasIds: false` or `hasCount: false` for a part that the tool leaves out.
// @purity pure
function drawnLine(kind, json, more = {}) {
  const ids = more.hasIds === false || !Array.isArray(json.ids) ? [] : json.ids;
  const count = json.elementCount === undefined ? ids.length : json.elementCount;
  let line = `ok opId=${opIdText(json)} opKind=${kind}`;
  if (json.figure) line += ` figure=${safeWord(json.figure)}`;
  if (more.hasCount !== false) line += ` elementCount=${count}`;
  line += ` box=${boxText(json)}`;
  if (more.idPrefix) line += ` idPrefix=${more.idPrefix}`;
  if (more.shape) line += ` shape=${safeWord(more.shape)}`;
  if (json.isShiftedToFreeSpace === true && json.requestedPoint) line += ` isShiftedToFreeSpace=true requestedPoint=${round(json.requestedPoint.x)},${round(json.requestedPoint.y)}`;
  if (json.isImage) line += " isImage=true";
  const counts = extras({
    droppedCount: more.droppedCount || 0, strippedStyleCount: more.strippedStyleCount || 0, convertedSignCount: more.convertedSignCount || 0,
  });
  const restLine = (left) => `\nremainingCount=${left}; read_board figure=${safeWord(json.figure)} lists all`;
  // Why: The overlap ids give way first, so that the count of the ids left out always has room.
  const least = ids.length === 0 ? 0 : kind === "mermaid" ? restLine(ids.length).length : ` ids=+${ids.length}`.length;
  const end = overlapsText(json.overlappedIds, BUDGET.write - line.length - counts.length - least) + counts;
  if (ids.length === 0) return line + end;
  const room = BUDGET.write - line.length - end.length - " ids=".length;
  if (kind !== "mermaid") return `${line} ids=${listIds(ids, room)}${end}`;
  const list = listIds(ids, room - restLine(ids.length).length, MERMAID_MAX_IDS);
  const left = /(?:^|,)\+(\d+)$/.exec(list);
  if (!left || !json.figure) return `${line} ids=${list}${end}`;
  const shown = list.slice(0, left.index);
  return `${line}${shown === "" ? "" : ` ids=${shown}`}${end}${restLine(left[1])}`;
}

// Spec: FR-446, FR-447
// Why: A picture costs far more than a line. The folded kinds say by themselves whether a look is needed, and a
// plain move needs none: `moveDistance` says all of it.
// @purity pure
function needsShot(change) {
  if (change.isScreenshotNeeded === true) return true;
  if (!DRAWING_TYPES.includes(change.type) || !["added", "changed"].includes(change.changeKind)) return false;
  return !(Array.isArray(change.changedAspects) && change.changedAspects.length === 1 && change.changedAspects[0] === "moved");
}

// Spec: FR-302, FR-305, FR-445, FR-1122
// Why: A change of a whole figure has no `id`, `type`, `x`, or `y` (4.7 of the architecture).
// @purity pure
function briefFigureChange(change) {
  const out = { changeKind: change.changeKind };
  if (change.figure) out.figure = change.figure;
  if (change.isPartialMove) out.isPartialMove = true;
  if (change.movedItemCount !== undefined) out.movedItemCount = change.movedItemCount;
  if (change.itemCount !== undefined) out.itemCount = change.itemCount;
  if (change.textCount !== undefined) out.textCount = change.textCount;
  if (change.moveDistance) out.moveDistance = [round(change.moveDistance.deltaXPx), round(change.moveDistance.deltaYPx)];
  if (Array.isArray(change.firstIds)) out.firstIds = change.firstIds;
  if (change.mermaidKind) out.mermaidKind = change.mermaidKind;
  if (Array.isArray(change.removedLineTexts)) out.removedLineTexts = change.removedLineTexts;
  if (Array.isArray(change.addedLineTexts)) out.addedLineTexts = change.addedLineTexts;
  if (needsShot(change)) out.isScreenshotNeeded = true;
  return out;
}

// Spec: FR-121, FR-152, FR-443
// Why: One change with only the fields that matter.
// @purity pure
function briefChange(change) {
  if (change.id === undefined) return briefFigureChange(change);
  const out = { id: change.id, changeKind: change.changeKind, type: change.type };
  if (change.changeKind === "rewired") {
    for (const end of ["oldArrowStartItem", "newArrowStartItem", "oldArrowEndItem", "newArrowEndItem"]) out[end] = change[end] || null;
    out.isScreenshotNeeded = true;
    return out;
  }
  if (change.changeKind === "edited" && typeof personTextOf(change) === "string") out.text = personTextOf(change);
  if (change.changeKind === "edited" && typeof change.oldText === "string") out.oldText = cut(change.oldText, OLD_TEXT_MAX_CHARS);
  if (Array.isArray(change.changedAspects) && change.changedAspects.length > 0) out.changedAspects = change.changedAspects;
  if (change.oldPosition && Number.isFinite(change.x) && Number.isFinite(change.y)) {
    out.moveDistance = [round(change.x - change.oldPosition.x), round(change.y - change.oldPosition.y)];
  }
  if (Array.isArray(change.styleFields) && change.styleFields.length > 0) out.styleFields = change.styleFields;
  if (change.changeKind === "added") {
    out.at = [round(change.x), round(change.y)];
    out.sizePx = [round(change.width), round(change.height)];
  }
  if (change.isByClaude) out.isByClaude = true;
  if (needsShot(change)) out.isScreenshotNeeded = true;
  return out;
}

// Spec: FR-121, FR-737, FR-960
// @purity pure
function briefMessage(message) {
  const out = { id: message.id, text: personTextOf(message) };
  if (Array.isArray(message.to) && message.to.length > 0) out.to = message.to;
  return out;
}

// Summary: messagesOf shall return the Messages of a Send, also of one that auto send made.
// Spec: FR-299
// Why: Auto send stores `MessageReceived` or `MessageEdited`, which hold one Message in their own fields.
// @purity pure
function messagesOf(event) {
  if (Array.isArray(event.messages)) return event.messages;
  return typeof event.text === "string" && event.id !== undefined ? [event] : [];
}

// Summary: briefSent shall return a Send with the chosen fields: the new texts, and the short form of each change.
// Spec: FR-121
// @purity pure
function briefSent(event) {
  const boardChanges = (Array.isArray(event.boardChanges) ? event.boardChanges : []).map(briefChange);
  return { formatVersion: SCHEMA_VERSION, event: "MessagesSent", atMs: event.atMs, messages: messagesOf(event).map(briefMessage), boardChanges };
}

// @purity pure
function endText(end) {
  if (!end) return "none";
  return end.text ? quoted(cut(end.text, OLD_TEXT_MAX_CHARS)) : safeWord(end.id);
}

// Summary: changeLines shall return the text lines of one brief change.
// Spec: FR-143, FR-302, FR-305, FR-443, FR-445, FR-446
// Why: The form of 16.4 of the architecture (owner question Q-7); only this function changes with the answer.
// @purity pure
function changeLines(c) {
  const kind = c.changeKind === "changed" && c.changedAspects ? c.changedAspects.join("+") : c.changeKind;
  const parts = [`chg ${safeWord(kind)}`];
  if (c.isPartialMove) parts.push("isPartialMove");
  if (c.figure) parts.push(`figure=${safeWord(c.figure)}`);
  if (c.id !== undefined) parts.push(`${safeWord(c.type)} ${safeWord(c.id)}`);
  if (c.mermaidKind) parts.push(`mermaidKind=${safeWord(c.mermaidKind)}`);
  if (c.movedItemCount !== undefined) parts.push(`movedItemCount=${c.movedItemCount}`);
  if (c.itemCount !== undefined) parts.push(`itemCount=${c.itemCount}`);
  if (c.textCount !== undefined) parts.push(`textCount=${c.textCount}`);
  if (c.moveDistance) parts.push(`moveDistance=(${c.moveDistance[0]},${c.moveDistance[1]})`);
  if (c.firstIds && c.firstIds.length > 0) parts.push(`first=${listIds(c.firstIds, OVERLAP_IDS_MAX_CHARS)}`);
  if (c.changeKind === "rewired") parts.push(`start=${endText(c.oldArrowStartItem)}->${endText(c.newArrowStartItem)} end=${endText(c.oldArrowEndItem)}->${endText(c.newArrowEndItem)}`);
  if (c.text !== undefined) parts.push(`text=${quoted(cut(c.text, MESSAGE_MAX_CHARS))}`);
  if (c.oldText !== undefined) parts.push(`oldText=${quoted(c.oldText)}`);
  if (c.styleFields) parts.push(`styleFields=${c.styleFields.map(safeWord).join(",")}`);
  if (c.at) parts.push(`at=(${c.at[0]},${c.at[1]}) sizePx=${c.sizePx[0]}x${c.sizePx[1]}`);
  if (c.isByClaude) parts.push("isByClaude");
  if (c.isScreenshotNeeded) parts.push("isScreenshotNeeded=true");
  const form = (mark, list) => (Array.isArray(list) ? list : []).map((line) => `${mark} ${quoted(cut(line, MESSAGE_MAX_CHARS))}`);
  return [parts.join(" "), ...form("-", c.removedLineTexts), ...form("+", c.changeKind === "mermaidChanged" ? c.addedLineTexts : [])];
}

// Spec: FR-143, FR-310, FR-737, FR-960
// Why: The mark of a cut text stands after the JSON string, so nobody reads it as Board text.
// @purity pure
function messageLine(message) {
  const text = String(message.text);
  const to = message.to ? ` to=${message.to.map(safeWord).join(",")}` : "";
  const isCut = text.length > MESSAGE_MAX_CHARS;
  return `msg ${safeWord(message.id)}${to} ${quoted(text.slice(0, MESSAGE_MAX_CHARS))}${isCut ? ` (+${text.length - MESSAGE_MAX_CHARS})` : ""}`;
}

// Summary: sentLines shall return { head, lines, cutIds } of one Send, with the ids of the Messages that it cut.
// Spec: FR-077, FR-152
// @purity pure
function sentLines(event) {
  const brief = briefSent(event);
  return {
    head: `sent atMs=${brief.atMs} messageCount=${brief.messages.length} changeCount=${brief.boardChanges.length}`,
    lines: [...brief.messages.map(messageLine), ...brief.boardChanges.flatMap(changeLines)],
    cutIds: brief.messages.filter((message) => String(message.text).length > MESSAGE_MAX_CHARS).map((message) => message.id),
  };
}

// Summary: pickFields shall return the reply with only `fields` of each Item.
// Spec: FR-122
// @purity pure
function pickFields(reply, fields) {
  const items = (Array.isArray(reply.items) ? reply.items : []).map((item) => {
    // @purity pure
    const out = {};
    for (const field of fields) if (Object.prototype.hasOwnProperty.call(item, field)) out[field] = item[field];
    return out;
  });
  return { ...reply, items };
}

// Summary: partOf shall cut `lines` into parts of at most `roomChars` characters and return the part `partNumber`.
// Spec: NFR-30
// Why: It returns { isPartFound: true, shownLines, remainingLineCount, partCount, linePartNumbers }, or { isPartFound: false, partCount }
// past the last part. A line longer than a part is cut, so every part holds one. `linePartNumbers` gives the part of each line,
// so a caller can tell which of its blocks a part ends.
// @purity pure
function partOf(lines, roomChars, partNumber = 1) {
  const parts = [];
  let current = [];
  let size = 0;
  for (const raw of lines) {
    const line = raw.length + 1 > roomChars ? `${raw.slice(0, Math.max(0, roomChars - 4))}...` : raw;
    if (current.length > 0 && size + line.length + 1 > roomChars) {
      parts.push(current);
      current = [];
      size = 0;
    }
    current.push(line);
    size += line.length + 1;
  }
  parts.push(current);
  if (partNumber > parts.length) return { isPartFound: false, partCount: parts.length };
  const remainingLineCount = parts.slice(partNumber).reduce((sum, part) => sum + part.length, 0);
  return {
    isPartFound: true,
    shownLines: parts[partNumber - 1],
    remainingLineCount,
    partCount: parts.length,
    linePartNumbers: parts.flatMap((part, index) => part.map(() => index + 1)),
  };
}

// Spec: NFR-31
// @purity pure
function moreLine(remainingCount, partNumber) {
  return remainingCount > 0 ? [`remainingCount=${remainingCount} partNumber=${partNumber + 1}`] : [];
}

// Summary: messagesText shall return the part `partNumber` of the reply of `read_messages` for some Sends.
// Spec: FR-142, FR-387, FR-390, FR-391, FR-758, FR-759, NFR-015
// Why: It returns { isPartFound: true, text, sendPartNumbers }, or { isPartFound: false, partCount } past the last part.
// `sends` is a list of { atMs, sentContent }, oldest first. `counts` is { expiredSendCount } for a read of the unread Sends, and
// null for a read by `sentAtMs`. One Send gets one head line; more Sends get a head line each.
// Why: `sendPartNumbers` lists for each Send the parts that hold its lines, so the caller knows when a Send was shown as a whole.
// @purity pure
function messagesText(sends, counts, partNumber = 1) {
  const blocks = sends.map((record) => sentLines({ ...record.sentContent, atMs: record.atMs }));
  const numbers = counts ? ` includedSendCount=${sends.length}${counts.expiredSendCount > 0 ? ` expiredSendCount=${counts.expiredSendCount}` : ""}` : "";
  const isOne = blocks.length === 1;
  const head = isOne ? `${blocks[0].head}${numbers} isUntrusted=true` : `${numbers.trim()} isUntrusted=true`;
  const lines = blocks.flatMap((block) => (isOne ? block.lines : [block.head, ...block.lines]));
  const [cutId] = blocks.flatMap((block) => block.cutIds);
  const next = cutId === undefined ? "" : `next: read_messages fullTextId=${safeWord(cutId)}`;
  const found = partOf(lines, BUDGET.messages - head.length - next.length - 2 - TAIL_ROOM, partNumber);
  if (!found.isPartFound) return found;
  const starts = blocks.map((_, index) => blocks.slice(0, index).reduce((sum, block) => sum + block.lines.length + 1, 0));
  const sendPartNumbers = blocks.map((block, index) => [
    ...new Set(isOne ? found.linePartNumbers : found.linePartNumbers.slice(starts[index], starts[index] + block.lines.length + 1)),
  ]);
  const text = [head, ...found.shownLines, ...(next === "" ? [] : [next]), ...moreLine(found.remainingLineCount, partNumber)].join("\n");
  return { isPartFound: true, text, sendPartNumbers };
}

// Summary: wholeText shall return { isPartFound: true, text } with the part `partNumber` of a whole Board text as one JSON string,
// or { isPartFound: false, partCount }.
// Spec: FR-142, FR-143, FR-388, NFR-015, NFR-31
// Why: The pieces are cut by their escaped length, and never inside a character of two units.
// @purity pure
function wholeText(id, text, partNumber = 1) {
  const head = `msg ${safeWord(id)} chars=${text.length} isUntrusted=true`;
  const room = BUDGET.messages - head.length - TAIL_ROOM - 4;
  const pieces = [];
  let current = "";
  let size = 0;
  for (const char of text) {
    const length = JSON.stringify(char).length - 2;
    if (size + length > room) {
      pieces.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += length;
  }
  pieces.push(current);
  if (partNumber > pieces.length) return { isPartFound: false, partCount: pieces.length };
  return { isPartFound: true, text: [head, quoted(pieces[partNumber - 1]), ...moreLine(pieces.length - partNumber, partNumber)].join("\n") };
}

// @purity pure
function centerOf(item) {
  return [Number(item.x) + Number(item.width) / 2, Number(item.y) + Number(item.height) / 2];
}

// Spec: FR-313, FR-640
// Why: The Items of one figure, each box with the text of its label, and the labels not again as rows of their own.
// @purity pure
function figureItems(items, figure) {
  const own = items.filter((item) => item.figure === figure);
  const ids = new Set(own.map((item) => item.id));
  const labels = new Map(own.filter((item) => item.containerId && ids.has(item.containerId)).map((item) => [item.containerId, personTextOf(item)]));
  return own.filter((item) => !(item.containerId && ids.has(item.containerId)))
    .map((item) => (labels.has(item.id) ? { ...item, text: labels.get(item.id) } : item));
}

// Summary: filterItems shall return { items, matched, filter }, the Items that `read_board` shows, or { code, error }.
// Spec: FR-256, FR-313, FR-620
// Why: Every filter that is given counts, also `near` and `region` together.
// @purity pure
function filterItems(items, options) {
  let list = items;
  const filter = [];
  if (options.figure) {
    list = figureItems(items, options.figure);
    if (list.length === 0) return { code: "UnknownFigure", error: `figure=${safeWord(options.figure)}` };
    filter.push(`figure:${safeWord(options.figure)}`);
  }
  if (!options.includesAnswers) list = list.filter((item) => !item.isAnswer);
  if (options.near) {
    const center = items.find((item) => item.id === options.near);
    if (!center) return { code: "UnknownItem", error: `ids=${safeWord(options.near)}` };
    const [cx, cy] = centerOf(center);
    list = list.filter((item) => {
      // @purity pure
      const [x, y] = centerOf(item);
      return Math.hypot(x - cx, y - cy) <= NEAR_PX;
    });
    filter.push(`near:${safeWord(options.near)}`);
  }
  if (options.region) {
    list = list.filter((item) => overlapsRegion(boundsOf(item), options.region));
    filter.push(`region:${boxText(options.region)}`);
  }
  if (typeof options.isByClaude === "boolean") {
    list = list.filter((item) => Boolean(item.isByClaude) === options.isByClaude);
    filter.push(`isByClaude:${options.isByClaude}`);
  }
  if (options.type) {
    list = list.filter((item) => item.type === options.type);
    filter.push(`type:${safeWord(options.type)}`);
  }
  if (options.includesAnswers) filter.push("includesAnswers:true");
  return { items: list.slice(0, options.maxItemCount), matched: list.length, filter };
}

// Spec: FR-143, FR-389
// Why: Without `textMaxChars`, each text goes whole (`includesWholeTexts`).
// @purity pure
function itemLine(item, fields, textMaxChars) {
  return fields.map((field) => {
    // @purity pure
    const value = field === "text" ? personTextOf(item) : item[field];
    if (field === "text" && typeof value === "string") {
      const flat = cell(value);
      return textMaxChars !== undefined && flat.length > textMaxChars ? `${flat.slice(0, textMaxChars)}...` : flat;
    }
    if (typeof value === "number") return String(Math.round(value * 10) / 10);
    return cell(value);
  }).join("\t");
}

// Summary: itemsText shall return { text } of `read_board`: a head line, the column names, then one tab-separated row per Item; or { code, error }.
// Spec: FR-142, FR-143, FR-259, IMPS-228, NFR-015
// Why: `shownCount` is the number of rows of this part. The column names stand in every part.
// @purity pure
function itemsText(reply, options) {
  const all = Array.isArray(reply.items) ? reply.items : [];
  const fields = options.fields && options.fields.length > 0 ? options.fields : DEFAULT_READ_FIELDS;
  const chosen = filterItems(all, options);
  if (chosen.error) return chosen;
  const filterText = chosen.filter.length > 0 ? ` filter=${chosen.filter.join(",")}` : "";
  const headOf = (shown) => `itemCount=${all.length} matchedCount=${chosen.matched} shownCount=${shown}${filterText} isUntrusted=true\n${fields.join("\t")}`;
  const lines = chosen.items.map((item) => itemLine(item, fields, options.textMaxChars));
  const partNumber = options.partNumber || 1;
  const found = partOf(lines, BUDGET.items - headOf(lines.length).length - TAIL_ROOM, partNumber);
  if (!found.isPartFound) return { code: "InvalidPartNumber", error: `partNumber=${partNumber} last=${found.partCount}` };
  return { text: [headOf(found.shownLines.length), ...found.shownLines, ...moreLine(found.remainingLineCount, partNumber)].join("\n") };
}

module.exports = {
  BUDGET, ITEM_FIELDS, DEFAULT_READ_FIELDS, briefChange, briefSent, sentLines, messagesOf, messagesText, wholeText, pickFields,
  itemsText, partOf, personTextOf, drawnLine, opIdText, overlapsText, listIds, boxText, extras, quoted, cell, cut, safeWord,
};
