"use strict";

// Summary: Brief (Entity) chooses the few fields that the Agent needs and writes them as JSON (the CLI) or as short text lines (the MCP Server).
// Spec: FR-152, IMPS-194, NFR-015, NFR-016
// Why: Each text is cut to the budget of its tool, because every character of a reply stays in the context of the Agent.

const { boundsOf } = require("../../../debug-board-server/scripts/lib/board-store");
const { overlapsRegion } = require("../../../debug-board-server/scripts/lib/region");

const OLD_TEXT_MAX_CHARS = 80;
const MESSAGE_MAX_CHARS = 500;
// Spec: FR-108, FR-119, FR-122
const ITEM_FIELDS = Object.freeze([
  "id", "type", "text", "x", "y", "width", "height", "angle", "containerId", "updatedMs", "isAnswer", "byClaude",
  "strokeColor", "backgroundColor", "startId", "endId", "points", "figure",
]);
const DEFAULT_READ_FIELDS = Object.freeze(["id", "type", "text"]);
const NEAR_PX = 600;
// Spec: FR-446, FR-447
const DRAWING_TYPES = Object.freeze(["freedraw", "image", "rectangle", "ellipse", "diamond", "arrow", "line"]);
// Spec: NFR-015
// Why: The last line of a reply may be `unread=N`, so the budget of a tool keeps room for it.
const UNREAD_ROOM = 16;
const BUDGET = Object.freeze({
  open: 400 - UNREAD_ROOM, write: 300 - UNREAD_ROOM, answer: 200 - UNREAD_ROOM, short: 100 - UNREAD_ROOM, messages: 3000 - UNREAD_ROOM, items: 4000 - UNREAD_ROOM,
});
// Why: Room for `more=N page=P` at the end of a page.
const TAIL_ROOM = 24;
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
  const count = ` overlaps=${overlaps.length}`;
  const room = Math.min(OVERLAP_IDS_MAX_CHARS, maxChars - count.length - " ids=".length);
  return room < 4 ? count : `${count} ids=${listIds(overlaps.slice(0, OVERLAP_MAX_IDS), room)}`;
}

// Summary: drawnLine shall return the reply of a tool that added one figure: one line, and for Mermaid a second line when ids are left out.
// Spec: IMPS-180, FR-625, FR-641, FR-309, FR-542, FR-549, FR-550, FR-821, NFR-015
// Why: `json` is the Control API reply; `more` holds `prefix`, the counts of the source, and
// `hasIds: false` or `hasCount: false` for a part that the tool leaves out.
// @purity pure
function drawnLine(kind, json, more = {}) {
  const ids = more.hasIds === false || !Array.isArray(json.ids) ? [] : json.ids;
  const count = json.count === undefined ? ids.length : json.count;
  let line = `ok op=${json.opId === null ? "none" : json.opId} kind=${kind}`;
  if (json.figure) line += ` figure=${safeWord(json.figure)}`;
  if (more.hasCount !== false) line += ` n=${count}`;
  line += ` box=${boxText(json)}`;
  if (json.image) line += " image=true";
  if (more.prefix) line += ` prefix=${more.prefix}`;
  const end = overlapsText(json.overlaps) + extras({
    dropped: more.dropped || 0, stripped: more.stripped || 0, replaced: more.replaced || 0,
  });
  if (ids.length === 0) return line + end;
  const room = BUDGET.write - line.length - end.length - " ids=".length;
  if (kind !== "mermaid") return `${line} ids=${listIds(ids, room)}${end}`;
  const restLine = (left) => `\nmore=${left}; read_board figure=${safeWord(json.figure)} lists all`;
  const list = listIds(ids, room - restLine(ids.length).length, MERMAID_MAX_IDS);
  const left = /(?:^|,)\+(\d+)$/.exec(list);
  if (!left || !json.figure) return `${line} ids=${list}${end}`;
  const shown = list.slice(0, left.index);
  return `${line}${shown === "" ? "" : ` ids=${shown}`}${end}${restLine(left[1])}`;
}

// Spec: FR-446, FR-447
// Why: A picture costs far more than a line. The folded kinds say by themselves whether a look is needed, and a
// plain move needs none: `by` says all of it.
// @purity pure
function needsShot(change) {
  if (change.shot === true) return true;
  if (!DRAWING_TYPES.includes(change.type) || !["added", "changed"].includes(change.kind)) return false;
  return !(Array.isArray(change.what) && change.what.length === 1 && change.what[0] === "moved");
}

// Spec: FR-302, FR-305, FR-445
// Why: A change of a whole figure has no `id`, `type`, `x`, or `y` (4.7 of the architecture).
// @purity pure
function briefFigureChange(change) {
  const out = { kind: change.kind };
  if (change.figure) out.figure = change.figure;
  if (change.partial) out.partial = true;
  if (change.count !== undefined) out.count = change.count;
  if (change.by) out.by = [round(change.by.x === undefined ? change.by.dx : change.by.x), round(change.by.y === undefined ? change.by.dy : change.by.y)];
  if (Array.isArray(change.firstIds)) out.firstIds = change.firstIds;
  if (change.diagram) out.diagram = change.diagram;
  if (Array.isArray(change.removed)) out.removed = change.removed;
  if (Array.isArray(change.added)) out.added = change.added;
  if (needsShot(change)) out.shot = true;
  return out;
}

// Spec: FR-121, FR-152, FR-443
// Why: One change with only the fields that matter.
// @purity pure
function briefChange(change) {
  if (change.id === undefined) return briefFigureChange(change);
  const out = { id: change.id, kind: change.kind, type: change.type };
  if (change.kind === "rewired") {
    for (const end of ["oldStart", "newStart", "oldEnd", "newEnd"]) out[end] = change[end] || null;
    out.shot = true;
    return out;
  }
  if (change.kind === "edited" && typeof change.text === "string") out.text = change.text;
  if (change.kind === "edited" && typeof change.oldText === "string") out.old = cut(change.oldText, OLD_TEXT_MAX_CHARS);
  if (Array.isArray(change.what) && change.what.length > 0) out.what = change.what;
  if (change.from && Number.isFinite(change.x) && Number.isFinite(change.y)) {
    out.by = [round(change.x - change.from.x), round(change.y - change.from.y)];
  }
  if (Array.isArray(change.style) && change.style.length > 0) out.style = change.style;
  if (change.kind === "added") {
    out.at = [round(change.x), round(change.y)];
    out.size = [round(change.width), round(change.height)];
  }
  if (change.byClaude) out.byClaude = true;
  if (needsShot(change)) out.shot = true;
  return out;
}

// Spec: FR-121, FR-737, FR-960
// @purity pure
function briefMessage(message) {
  const out = { id: message.id, text: message.text };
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
  const changes = (Array.isArray(event.changes) ? event.changes : []).map(briefChange);
  return { v: 1, event: "MessagesSent", atMs: event.atMs, messages: messagesOf(event).map(briefMessage), changes };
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
  const kind = c.kind === "changed" && c.what ? c.what.join("+") : c.kind;
  const parts = [`chg ${safeWord(kind)}`];
  if (c.partial) parts.push("partial");
  if (c.figure) parts.push(`figure=${safeWord(c.figure)}`);
  if (c.id !== undefined) parts.push(`${safeWord(c.type)} ${safeWord(c.id)}`);
  if (c.diagram) parts.push(`diagram=${safeWord(c.diagram)}`);
  if (c.count !== undefined) parts.push(`n=${c.count}`);
  if (c.by) parts.push(`by=(${c.by[0]},${c.by[1]})`);
  if (c.firstIds && c.firstIds.length > 0) parts.push(`first=${listIds(c.firstIds, OVERLAP_IDS_MAX_CHARS)}`);
  if (c.kind === "rewired") parts.push(`start=${endText(c.oldStart)}->${endText(c.newStart)} end=${endText(c.oldEnd)}->${endText(c.newEnd)}`);
  if (c.text !== undefined) parts.push(`text=${quoted(cut(c.text, MESSAGE_MAX_CHARS))}`);
  if (c.old !== undefined) parts.push(`old=${quoted(c.old)}`);
  if (c.style) parts.push(`fields=${c.style.map(safeWord).join(",")}`);
  if (c.at) parts.push(`at=(${c.at[0]},${c.at[1]}) size=${c.size[0]}x${c.size[1]}`);
  if (c.byClaude) parts.push("byClaude");
  if (c.shot) parts.push("shot=yes");
  const form = (mark, list) => (Array.isArray(list) ? list : []).map((line) => `${mark} ${quoted(cut(line, MESSAGE_MAX_CHARS))}`);
  return [parts.join(" "), ...form("-", c.removed), ...form("+", c.kind === "mermaidChanged" ? c.added : [])];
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
    head: `sent atMs=${brief.atMs} messages=${brief.messages.length} changes=${brief.changes.length}`,
    lines: [...brief.messages.map(messageLine), ...brief.changes.flatMap(changeLines)],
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

// Summary: pageOf shall cut `lines` into pages of at most `room` characters and return page `page`: { shown, left, pages }, or { pages } past the end.
// Spec: NFR-30
// Why: `left` is the number of lines after the page. A line longer than a page is cut, so every page holds one.
// @purity pure
function pageOf(lines, room, page = 1) {
  const pages = [];
  let current = [];
  let size = 0;
  for (const raw of lines) {
    const line = raw.length + 1 > room ? `${raw.slice(0, Math.max(0, room - 4))}...` : raw;
    if (current.length > 0 && size + line.length + 1 > room) {
      pages.push(current);
      current = [];
      size = 0;
    }
    current.push(line);
    size += line.length + 1;
  }
  pages.push(current);
  if (page > pages.length) return { pages: pages.length };
  const left = pages.slice(page).reduce((sum, p) => sum + p.length, 0);
  return { shown: pages[page - 1], left, pages: pages.length };
}

// Spec: NFR-31
// @purity pure
function moreLine(left, page) {
  return left > 0 ? [`more=${left} page=${page + 1}`] : [];
}

// Summary: messagesText shall return { text } of `read_messages` for one page of some Sends, or { pages } when the page lies past the end.
// Spec: FR-142, FR-387, FR-390, FR-391, FR-758, FR-759, NFR-015
// Why: `sends` is a list of { atMs, sent }, oldest first. `counts` is { lost } for a read of the unread Sends, and
// null for a read by `atMs`. One Send gets one head line; more Sends get a head line each.
// @purity pure
function messagesText(sends, counts, page = 1) {
  const parts = sends.map((record) => sentLines({ ...record.sent, atMs: record.atMs }));
  const numbers = counts ? ` sends=${sends.length}${counts.lost > 0 ? ` lost=${counts.lost}` : ""}` : "";
  const isOne = parts.length === 1;
  const head = isOne ? `${parts[0].head}${numbers} untrusted=true` : `${numbers.trim()} untrusted=true`;
  const lines = parts.flatMap((part) => (isOne ? part.lines : [part.head, ...part.lines]));
  const [cutId] = parts.flatMap((part) => part.cutIds);
  const next = cutId === undefined ? "" : `next: read_messages full=${safeWord(cutId)}`;
  const found = pageOf(lines, BUDGET.messages - head.length - next.length - 2 - TAIL_ROOM, page);
  if (!found.shown) return { pages: found.pages };
  return { text: [head, ...found.shown, ...(next === "" ? [] : [next]), ...moreLine(found.left, page)].join("\n") };
}

// Summary: wholeText shall return { text } with one page of a whole Board text as one JSON string, or { pages }.
// Spec: FR-142, FR-143, FR-388, NFR-015, NFR-31
// Why: The pieces are cut by their escaped length, and never inside a character of two units.
// @purity pure
function wholeText(id, text, page = 1) {
  const head = `msg ${safeWord(id)} chars=${text.length} untrusted=true`;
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
  if (page > pieces.length) return { pages: pieces.length };
  return { text: [head, quoted(pieces[page - 1]), ...moreLine(pieces.length - page, page)].join("\n") };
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
  const labels = new Map(own.filter((item) => item.containerId && ids.has(item.containerId)).map((item) => [item.containerId, item.text]));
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
  if (!options.answers) list = list.filter((item) => !item.isAnswer);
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
  if (typeof options.byClaude === "boolean") {
    list = list.filter((item) => Boolean(item.byClaude) === options.byClaude);
    filter.push(`byClaude:${options.byClaude}`);
  }
  if (options.type) {
    list = list.filter((item) => item.type === options.type);
    filter.push(`type:${safeWord(options.type)}`);
  }
  if (options.answers) filter.push("answers:true");
  return { items: list.slice(0, options.limit), matched: list.length, filter };
}

// Spec: FR-143, FR-389
// Why: `textMax` 0 sends each text whole.
// @purity pure
function itemLine(item, fields, textMax) {
  return fields.map((field) => {
    // @purity pure
    const value = item[field];
    if (field === "text" && typeof value === "string") {
      const flat = cell(value);
      return textMax > 0 && flat.length > textMax ? `${flat.slice(0, textMax)}...` : flat;
    }
    if (typeof value === "number") return String(Math.round(value * 10) / 10);
    return cell(value);
  }).join("\t");
}

// Summary: itemsText shall return { text } of `read_board`: a head line, the column names, then one tab-separated row per Item; or { code, error }.
// Spec: FR-142, FR-143, FR-259, IMPS-228, NFR-015
// Why: `shown` is the number of rows of this page. The column names stand on every page.
// @purity pure
function itemsText(reply, options) {
  const all = Array.isArray(reply.items) ? reply.items : [];
  const fields = options.fields && options.fields.length > 0 ? options.fields : DEFAULT_READ_FIELDS;
  const chosen = filterItems(all, options);
  if (chosen.error) return chosen;
  const filterText = chosen.filter.length > 0 ? ` filter=${chosen.filter.join(",")}` : "";
  const headOf = (shown) => `items=${all.length} matched=${chosen.matched} shown=${shown}${filterText} untrusted=true\n${fields.join("\t")}`;
  const lines = chosen.items.map((item) => itemLine(item, fields, options.textMax));
  const page = options.page || 1;
  const found = pageOf(lines, BUDGET.items - headOf(lines.length).length - TAIL_ROOM, page);
  if (!found.shown) return { code: "InvalidPage", error: `page=${page} last=${found.pages}` };
  return { text: [headOf(found.shown.length), ...found.shown, ...moreLine(found.left, page)].join("\n") };
}

module.exports = {
  BUDGET, ITEM_FIELDS, DEFAULT_READ_FIELDS, briefChange, briefSent, sentLines, messagesOf, messagesText, wholeText, pickFields,
  itemsText, pageOf, drawnLine, overlapsText, listIds, boxText, extras, quoted, cell, cut, safeWord,
};
