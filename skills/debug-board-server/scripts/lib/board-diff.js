"use strict";

// Summary: BoardDiff (Entity) lists what changed on the Board since the Baseline, so no change gets past the Agent unseen.

const { parseAddress } = require("./address");
const { isFormKind, figureForm, formDifference, lifelineIdsOf, topOfLine } = require("./figure-form");

// Why: Smaller moves and size changes are noise (a click that nudges an item).
const MOVE_MIN_PX = 3;
const ANGLE_MIN_RAD = 0.01;
const STYLE_FIELDS = Object.freeze([
  "strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity",
  "fontSize", "fontFamily", "textAlign", "fileId",
]);
const KIND_ORDER = Object.freeze({ edited: 0, deletedText: 1, added: 2, changed: 3, deleted: 4 });
// Spec: FR-077, IMPS-76, IMPS-235
// Why: The order of a Send after `foldMoves`: texts first (FR-077), then what changes the meaning of a
// figure, then the rest as `diffBoards` sorts it; a folded move stands just before the plain changes.
const FOLDED_KIND_ORDER = Object.freeze({
  edited: 0, deletedText: 1, mermaidChanged: 2, rewired: 3, reordered: 4, added: 5, movedTogether: 6, changed: 7, deleted: 8,
});
const ANSWER_MARK = "answer";
const CLAUDE_MARK = "claudeItem";
const LINEAR_TYPES = Object.freeze(["arrow", "line"]);
// Spec: FR-302
const MAX_FIRST_IDS = 5;
// Spec: IMPS-235
// Why: Changes of a figure that leave its Mermaid form as it was: the shape moved or followed a moved box.
const GEOMETRY_ONLY = Object.freeze(["moved", "resized", "reshaped"]);

// @purity pure
function round(value) {
  return Math.round(Number(value) || 0);
}

// @purity pure
function boundId(binding) {
  return binding && typeof binding.elementId === "string" ? binding.elementId : null;
}

// @purity pure
function customValue(element, key) {
  const value = element.customData && element.customData[key];
  return typeof value === "string" && value !== "" ? value : null;
}

// Spec: IMPS-77, IMPS-235
// Why: The part of an Element that the diff looks at, small enough to save as the Baseline. An arrow or
// line also keeps its bound ends and heads, for `rewired` and the Mermaid form.
// @purity pure
function summarize(element) {
  const style = {};
  for (const field of STYLE_FIELDS) {
    if (element[field] !== undefined) style[field] = element[field];
  }
  const summary = {
    id: element.id,
    type: element.type,
    x: round(element.x),
    y: round(element.y),
    width: round(element.width),
    height: round(element.height),
    angle: Number(element.angle) || 0,
    text: element.type === "text" && typeof element.text === "string" ? element.text : null,
    containerId: element.containerId || null,
    isAnswer: Boolean(element.customData && element.customData.grwbKind === ANSWER_MARK),
    byClaude: Boolean(element.customData && [ANSWER_MARK, CLAUDE_MARK].includes(element.customData.grwbKind)),
    style: Object.freeze(style),
    shape: Array.isArray(element.points) ? element.points.map((p) => `${round(p[0])},${round(p[1])}`).join(" ") : "",
    figure: customValue(element, "grwbFigure"),
    mermaid: customValue(element, "grwbMermaid"),
  };
  if (LINEAR_TYPES.includes(element.type)) {
    summary.startId = boundId(element.startBinding);
    summary.endId = boundId(element.endBinding);
    summary.startArrowhead = element.startArrowhead || null;
    summary.endArrowhead = element.endArrowhead || null;
  }
  return Object.freeze(summary);
}

// Why: Summaries of every Element that is not deleted, as a Map id -> summary.
// @purity pure
function summarizeBoard(elements) {
  const out = new Map();
  for (const element of elements) {
    if (!element.isDeleted) out.set(element.id, summarize(element));
  }
  return out;
}

// @purity pure
function isBlank(text) {
  return typeof text !== "string" || text.trim() === "";
}

// @purity pure
function where(item) {
  return { id: item.id, type: item.type, x: item.x, y: item.y, isAnswer: item.isAnswer, byClaude: Boolean(item.byClaude) };
}

// Why: What changed in one Element that is on both Boards; an empty list means "nothing worth telling".
// Spec: FR-075
// @purity pure
function differences(before, now) {
  const what = [];
  if (Math.abs(now.x - before.x) >= MOVE_MIN_PX || Math.abs(now.y - before.y) >= MOVE_MIN_PX) what.push("moved");
  // Why: Text and Answers get their size from their words, so a size change alone says nothing new.
  const sizeFollowsText = now.type === "text";
  if (!sizeFollowsText && (Math.abs(now.width - before.width) >= MOVE_MIN_PX || Math.abs(now.height - before.height) >= MOVE_MIN_PX)) {
    what.push("resized");
  }
  if (Math.abs(now.angle - before.angle) >= ANGLE_MIN_RAD) what.push("rotated");
  const style = STYLE_FIELDS.filter((field) => now.style[field] !== before.style[field]);
  if (style.length > 0) what.push("restyled");
  if (now.shape !== before.shape && !what.includes("resized")) what.push("reshaped");
  return { what, style };
}

// @purity pure
function byPosition(a, b) {
  return a.y - b.y || a.x - b.x;
}

// Spec: FR-075, FR-077
// Why: baseline, current: Map id -> summary. firstSeenMs: Map id -> when the Server first got the Element.
// skipIds: Elements that someone is typing in now; they are left for later (FR-013).
// Returns { messages, changes }: messages = added texts in the order they were written;
// changes = everything else, sorted by kind (edited texts, deleted texts, added drawings, changed, deleted drawings).
// @purity pure
function diffBoards(baseline, current, firstSeenMs, skipIds) {
  const messages = [];
  const changes = [];
  const movedIds = new Set();
  for (const [id, now] of current) {
    if (skipIds.has(id)) continue;
    const before = baseline.get(id);
    if (!before) {
      if (now.type === "text") {
        if (!isBlank(now.text) && !now.byClaude) messages.push({ id, text: now.text, x: now.x, y: now.y, inShape: now.containerId !== null });
      } else {
        changes.push({ kind: "added", ...where(now), width: now.width, height: now.height });
      }
      continue;
    }
    const { what, style } = differences(before, now);
    if (what.includes("moved")) movedIds.add(id);
    const textChanged = now.text !== before.text;
    if (!textChanged && what.length === 0) continue;
    const entry = { kind: textChanged ? "edited" : "changed", ...where(now) };
    if (now.text !== null) entry.text = now.text;
    if (textChanged) entry.oldText = before.text;
    if (what.length > 0) entry.what = what;
    if (what.includes("moved")) entry.from = { x: before.x, y: before.y };
    if (style.length > 0) entry.style = style;
    changes.push(entry);
  }
  for (const [id, before] of baseline) {
    if (current.has(id) || skipIds.has(id)) continue;
    const entry = { kind: "deleted", ...where(before) };
    if (before.text !== null) entry.text = before.text;
    changes.push(entry);
  }
  // Why: A text inside a shape moves with the shape; say it once, for the shape.
  const kept = changes.filter((entry) => {
    // @purity pure
    if (entry.kind !== "changed" || !entry.what || entry.what.join() !== "moved") return true;
    const now = current.get(entry.id);
    return !(now && now.containerId && movedIds.has(now.containerId));
  });
  messages.sort((a, b) => (firstSeenMs.get(a.id) || 0) - (firstSeenMs.get(b.id) || 0) || byPosition(a, b));
  const rank = (entry) => KIND_ORDER[entry.kind === "deleted" && entry.text !== undefined ? "deletedText" : entry.kind];
  kept.sort((a, b) => rank(a) - rank(b) || byPosition(a, b));
  return { messages, changes: kept };
}

// @purity pure
function countOf(diff) {
  return diff.messages.length + diff.changes.length;
}

// Spec: FR-737, FR-960
// Why: Each message with an Address at its end gets `to`; a message with none has no `to`.
// @purity pure
function toSentEvent(diff) {
  const messages = diff.messages.map((message) => {
    // @purity pure
    const to = message && typeof message.text === "string" ? parseAddress(message.text).to : [];
    return to.length > 0 ? { ...message, to: [...to] } : message;
  });
  return Object.freeze({ event: "MessagesSent", messages, changes: diff.changes });
}

// @purity pure
function isPureMove(entry) {
  return entry.kind === "changed" && Array.isArray(entry.what) && entry.what.length === 1 && entry.what[0] === "moved"
    && Boolean(entry.from) && entry.style === undefined;
}

// @purity pure
function isGeometryOnly(entry) {
  return entry.kind === "changed" && Array.isArray(entry.what) && entry.what.length > 0
    && entry.what.every((what) => GEOMETRY_ONLY.includes(what)) && entry.style === undefined;
}

// @purity pure
function moveOf(entry) {
  return { dx: entry.x - entry.from.x, dy: entry.y - entry.from.y };
}

// @purity pure
function isSameMove(a, b) {
  return Math.abs(a.dx - b.dx) < MOVE_MIN_PX && Math.abs(a.dy - b.dy) < MOVE_MIN_PX;
}

// Why: A bound text counts with its container, as delete counts it (FR-101).
// @purity pure
function isBoundLabel(summary, board) {
  return summary.type === "text" && Boolean(summary.containerId) && board.has(summary.containerId);
}

// @purity pure
function rootOf(parents, id) {
  let root = id;
  while (parents.has(root) && parents.get(root) !== root) root = parents.get(root);
  return root;
}

// Spec: FR-302
// Why: The sets of Items joined by bound arrows and lines, and by bound texts; Map id -> set key.
// @purity pure
function joinedSetKeys(board) {
  const parents = new Map();
  const join = (a, b) => {
    // @purity pure
    if (!board.has(a) || !board.has(b)) return;
    const rootA = rootOf(parents, a);
    const rootB = rootOf(parents, b);
    if (rootA !== rootB) parents.set(rootA, rootB);
  };
  for (const summary of board.values()) {
    if (summary.startId) join(summary.id, summary.startId);
    if (summary.endId) join(summary.id, summary.endId);
    if (summary.containerId) join(summary.id, summary.containerId);
  }
  const keys = new Map();
  for (const id of board.keys()) keys.set(id, `set:${rootOf(parents, id)}`);
  return keys;
}

// Why: A figure (FR-260) is its own group; any other Item belongs to its joined set.
// @purity pure
function groupKeyOf(summary, setKeys) {
  return summary.figure ? `fig:${summary.figure}` : setKeys.get(summary.id);
}

// @purity pure
function groupMembers(board, setKeys) {
  const members = new Map();
  for (const summary of board.values()) {
    if (isBoundLabel(summary, board)) continue;
    const key = groupKeyOf(summary, setKeys);
    if (!members.has(key)) members.set(key, []);
    members.get(key).push(summary.id);
  }
  return members;
}

// @purity pure
function firstIdsOf(ids, board) {
  return [...ids].sort((a, b) => {
    // @purity pure
    const left = board.get(a);
    const right = board.get(b);
    return (left && right ? byPosition(left, right) : 0) || (a < b ? -1 : a > b ? 1 : 0);
  }).slice(0, MAX_FIRST_IDS);
}

// @purity pure
function labelTextOf(board, id) {
  const target = board.get(id);
  if (!target) return null;
  if (target.type === "text") return target.text;
  for (const summary of board.values()) {
    if (summary.type === "text" && summary.containerId === id) return summary.text;
  }
  return null;
}

// Spec: FR-443
// Why: One end of a `rewired` change: the target id and the label text of the target.
// @purity pure
function endOf(board, id) {
  return id ? Object.freeze({ id, text: labelTextOf(board, id) }) : null;
}

// Why: The Items of a figure, plus a line or arrow of a Person bound to one of them.
// Spec: IMPS-235
// @purity pure
function figureMembers(board, figure) {
  const members = new Map();
  for (const summary of board.values()) if (summary.figure === figure) members.set(summary.id, summary);
  for (const summary of board.values()) {
    if (summary.figure || !LINEAR_TYPES.includes(summary.type)) continue;
    if ((summary.startId && members.has(summary.startId)) || (summary.endId && members.has(summary.endId))) members.set(summary.id, summary);
  }
  return members;
}

// @purity pure
function figureKindOf(board, figure) {
  for (const summary of board.values()) if (summary.figure === figure && summary.mermaid) return summary.mermaid;
  return null;
}

// Why: An old Baseline (before 0.8.0) has no `startId` on its lines, so its form is unknown (4.7).
// @purity pure
function hasBindingFields(members) {
  return [...members.values()].every((summary) => !LINEAR_TYPES.includes(summary.type) || summary.startId !== undefined);
}

// Spec: IMPS-235, FR-948
// Why: The form of one stamped figure at the Baseline and now; null when the figure follows FR-302
// (a kind outside the 5, an old Baseline, a gone lifeline, or no line to read on either side).
// @purity pure
function figureFormChange(figure, baseline, current) {
  const kind = figureKindOf(current, figure) || figureKindOf(baseline, figure);
  if (!isFormKind(kind)) return null;
  const before = figureMembers(baseline, figure);
  const now = figureMembers(current, figure);
  if (!hasBindingFields(before)) return null;
  if (kind === "sequence" && lifelineIdsOf(before).some((id) => !current.has(id))) return null;
  const formBefore = figureForm(before, kind, baseline);
  const formNow = figureForm(now, kind, current);
  if (formBefore === null || formNow === null) return null;
  if (formBefore.length === 0 && formNow.length === 0) return null;
  return { kind, ...formDifference(formBefore, formNow) };
}

// Why: A line whose bound ends or heads changed; `diffBoards` lists no such change when the points stay.
// @purity pure
function isRelinked(before, now) {
  return LINEAR_TYPES.includes(now.type) && before.startId !== undefined
    && ["startId", "endId", "startArrowhead", "endArrowhead"].some((field) => before[field] !== now[field]);
}

// Why: The figures that a change touches: its own figure, or the figure at an end of a line of a Person.
// @purity pure
function touchedFigures(changes, baseline, current) {
  const figures = new Set();
  const ids = changes.map((entry) => entry.id);
  for (const [id, now] of current) {
    if (baseline.has(id) && isRelinked(baseline.get(id), now)) ids.push(id);
  }
  for (const id of ids) {
    for (const board of [current, baseline]) {
      const summary = board.get(id);
      if (!summary) continue;
      if (summary.figure) figures.add(summary.figure);
      for (const end of [summary.startId, summary.endId]) {
        const target = end ? board.get(end) : null;
        if (target && target.figure) figures.add(target.figure);
      }
    }
  }
  return [...figures].sort();
}

// Why: Moves by the same distance (within MOVE_MIN_PX of the first of the cluster) form one cluster.
// Spec: FR-302
// @purity pure
function clustersOf(entries) {
  const clusters = [];
  for (const entry of entries) {
    const move = moveOf(entry);
    const cluster = clusters.find((candidate) => isSameMove(candidate.by, move));
    if (cluster) cluster.entries.push(entry);
    else clusters.push({ by: move, entries: [entry] });
  }
  return clusters;
}

// Spec: FR-302, FR-446, FR-447
// Why: Pure moves by the same distance in one figure or joined set become one `movedTogether`, also the
// one picture of a `pie` figure (SC-213). A single free Item stays a plain change. A part of a group that moved (an Item stayed, or another part moved
// by another distance) is `partial` and asks for a shot; a whole move does not.
// @purity pure
function movedTogetherEntries(entries, baseline, current) {
  const setKeys = joinedSetKeys(current);
  const members = groupMembers(current, setKeys);
  const movedIds = new Set(entries.map((entry) => entry.id));
  const groups = new Map();
  for (const entry of entries) {
    const key = groupKeyOf(current.get(entry.id), setKeys);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(entry);
  }
  const folded = [];
  for (const [key, groupEntries] of groups) {
    const clusters = clustersOf(groupEntries);
    const ids = members.get(key) || [];
    const hasStayed = ids.some((id) => baseline.has(id) && !movedIds.has(id));
    for (const cluster of clusters) {
      if (!key.startsWith("fig:") && cluster.entries.length < 2 && ids.length < 2) continue;
      const partial = hasStayed || clusters.length > 1;
      const entry = {
        kind: "movedTogether",
        figure: key.startsWith("fig:") ? key.slice(4) : null,
        count: cluster.entries.length,
        by: cluster.by,
        firstIds: firstIdsOf(cluster.entries.map((item) => item.id), current),
        partial,
        folded: cluster.entries,
      };
      if (partial) entry.shot = true;
      folded.push(entry);
    }
  }
  return folded;
}

// Spec: FR-947, IMPS-235
// Why: A stamped figure whose form stayed the same: its moves, and the lines that followed a moved box,
// fold into one `movedTogether` with no shot, also for a part of the figure.
// @purity pure
function formKeptEntry(figure, entries, baseline, current) {
  const own = entries.filter((entry) => {
    // @purity pure
    const summary = current.get(entry.id);
    return Boolean(summary && summary.figure === figure) && isGeometryOnly(entry);
  });
  if (own.length === 0) return null;
  const moves = own.filter((entry) => entry.what.includes("moved") && entry.from);
  const clusters = clustersOf(moves).sort((a, b) => b.entries.length - a.entries.length);
  const touched = new Set(own.map((entry) => entry.id));
  const items = [...current.values()].filter((summary) => summary.figure === figure && !isBoundLabel(summary, current));
  const partial = items.some((summary) => baseline.has(summary.id) && !touched.has(summary.id)) || clusters.length > 1;
  return {
    kind: "movedTogether",
    figure,
    count: own.length,
    by: clusters.length > 0 ? clusters[0].by : null,
    firstIds: firstIdsOf(own.map((entry) => entry.id), current),
    partial,
    folded: own,
  };
}

// Why: An end that only lost its target because the target was deleted is no rewire.
// @purity pure
function isLostEnd(oldId, newId, current) {
  return oldId !== null && newId === null && !current.has(oldId);
}

// Spec: FR-443, IMPS-77, FR-446
// Why: An arrow or line whose bound start or end changed. An old Baseline without `startId` gives nothing.
// @purity pure
function rewiredEntries(baseline, current, skipFigures) {
  const out = [];
  for (const [id, now] of current) {
    if (!LINEAR_TYPES.includes(now.type) || (now.figure && skipFigures.has(now.figure))) continue;
    const before = baseline.get(id);
    if (!before || before.startId === undefined || before.endId === undefined || now.startId === undefined) continue;
    const isStartChanged = before.startId !== now.startId && !isLostEnd(before.startId, now.startId, current);
    const isEndChanged = before.endId !== now.endId && !isLostEnd(before.endId, now.endId, current);
    if (!isStartChanged && !isEndChanged) continue;
    out.push({
      kind: "rewired",
      ...where(now),
      figure: now.figure,
      oldStart: endOf(baseline, before.startId),
      newStart: endOf(current, now.startId),
      oldEnd: endOf(baseline, before.endId),
      newEnd: endOf(current, now.endId),
      shot: true,
    });
  }
  return out.sort(byPosition);
}

// Spec: FR-445, FR-446
// Why: Two lines of one figure swap their order when one was clearly above the other (by MOVE_MIN_PX
// or more) and now is clearly below it, so a whole move or a small reroute says nothing.
// @purity pure
function reorderedEntries(baseline, current, skipFigures) {
  const byFigure = new Map();
  for (const [id, now] of current) {
    if (!LINEAR_TYPES.includes(now.type) || !now.figure || skipFigures.has(now.figure) || !baseline.has(id)) continue;
    if (!byFigure.has(now.figure)) byFigure.set(now.figure, []);
    byFigure.get(now.figure).push({ id, before: topOfLine(baseline.get(id)), now: topOfLine(now) });
  }
  const out = [];
  for (const figure of [...byFigure.keys()].sort()) {
    const lines = byFigure.get(figure);
    const swapped = new Set();
    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const a = lines[i];
        const b = lines[j];
        const wasAbove = a.before + MOVE_MIN_PX <= b.before && b.now + MOVE_MIN_PX <= a.now;
        const wasBelow = b.before + MOVE_MIN_PX <= a.before && a.now + MOVE_MIN_PX <= b.now;
        if (wasAbove || wasBelow) {
          swapped.add(a.id);
          swapped.add(b.id);
        }
      }
    }
    if (swapped.size > 0) out.push({ kind: "reordered", figure, firstIds: firstIdsOf(swapped, current), shot: true });
  }
  return out;
}

// @purity pure
function foldedRank(entry) {
  return FOLDED_KIND_ORDER[entry.kind === "deleted" && entry.text !== undefined ? "deletedText" : entry.kind];
}

// @purity pure
function withoutFolded(entry) {
  const { folded, ...rest } = entry;
  return rest;
}

// Spec: IMPS-76, IMPS-235, FR-946, FR-947, FR-443, FR-445, FR-446, FR-447
// Why: Runs after `diffBoards` on its `changes` with the same Baseline and current summaries. A stamped
// figure of the 5 kinds whose form changed gives one `mermaidChanged` in place of its `rewired` and
// `reordered`; one whose form stayed folds its geometry changes into a `movedTogether` with no shot.
// Every other figure follows FR-302. Folded changes leave the list; the rest keep their order.
// @purity pure
function foldMoves(changes, baseline, current) {
  const consumed = new Set();
  const extra = [];
  const formFigures = new Set();
  for (const figure of touchedFigures(changes, baseline, current)) {
    const change = figureFormChange(figure, baseline, current);
    if (change === null) continue;
    formFigures.add(figure);
    if (change.removed.length > 0 || change.added.length > 0) {
      extra.push({ kind: "mermaidChanged", figure, diagram: change.kind, removed: change.removed, added: change.added, shot: true });
      continue;
    }
    const kept = formKeptEntry(figure, changes.filter((entry) => !consumed.has(entry)), baseline, current);
    if (kept === null) continue;
    for (const entry of kept.folded) consumed.add(entry);
    extra.push(kept);
  }
  extra.push(...rewiredEntries(baseline, current, formFigures));
  extra.push(...reorderedEntries(baseline, current, formFigures));
  const moves = changes.filter((entry) => !consumed.has(entry) && isPureMove(entry)
    && current.has(entry.id) && !isBoundLabel(current.get(entry.id), current));
  for (const entry of movedTogetherEntries(moves, baseline, current)) {
    for (const item of entry.folded) consumed.add(item);
    extra.push(entry);
  }
  const out = [...changes.filter((entry) => !consumed.has(entry)), ...extra.map(withoutFolded)];
  return out.sort((a, b) => foldedRank(a) - foldedRank(b));
}

module.exports = { summarize, summarizeBoard, diffBoards, countOf, toSentEvent, foldMoves, MOVE_MIN_PX };
