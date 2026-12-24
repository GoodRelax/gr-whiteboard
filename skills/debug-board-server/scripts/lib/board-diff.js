"use strict";

// Summary: BoardDiff (Entity) lists what changed on the Board since the Baseline, so no change gets past the Agent unseen.

const { parseMention } = require("./mention");
const { isFormKind, figureForm, formDifference, labelTexts, lifelineIdsOf, topOfLine } = require("./figure-form");

// Why: Smaller moves and size changes are noise (a click that nudges an item).
const MOVE_MIN_PX = 3;
const ANGLE_MIN_RAD = 0.01;
// Spec: FR-928
const STYLE_FIELDS = Object.freeze([
  "strokeColor", "backgroundColor", "fillStyle", "strokeWidth", "strokeStyle", "roughness", "opacity",
  "fontSize", "fontFamily", "textAlign", "fileId",
]);
const KIND_ORDER = Object.freeze({ edited: 0, deletedText: 1, added: 2, changed: 3, deleted: 4 });
// Spec: FR-077, IMPS-76, IMPS-235
// Why: The order of a Send after `foldMoves`: texts first (FR-077), then what changes the meaning of a
// figure, then the rest as `diffBoards` sorts it; a folded move stands just before the plain changes.
const FOLDED_KIND_ORDER = Object.freeze({
  edited: 0, deletedText: 1, mermaidChanged: 2, rewired: 3, reordered: 4, pastedTogether: 5, added: 5, movedTogether: 6, changed: 7, deleted: 8,
});
const ANSWER_MARK = "answer";
const CLAUDE_MARK = "claudeItem";
// Spec: IMPS-711
const FRAMEWORK_MARK = "framework";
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
    isByClaude: Boolean(element.customData && [ANSWER_MARK, CLAUDE_MARK, FRAMEWORK_MARK].includes(element.customData.grwbKind)),
    style: Object.freeze(style),
    points: Array.isArray(element.points) ? element.points.map((p) => `${round(p[0])},${round(p[1])}`).join(" ") : "",
    figure: customValue(element, "grwbFigure"),
    mermaidKind: customValue(element, "grwbMermaidKind"),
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
  return { id: item.id, type: item.type, x: item.x, y: item.y, isAnswer: item.isAnswer, isByClaude: Boolean(item.isByClaude) };
}

// Why: What changed in one Element that is on both Boards; an empty list means "nothing worth telling".
// Spec: FR-075, FR-927, FR-928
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
  if (now.points !== before.points && !what.includes("resized")) what.push("reshaped");
  return { what, style };
}

// @purity pure
function byPosition(a, b) {
  return a.y - b.y || a.x - b.x;
}

// Spec: FR-075, FR-077, FR-926, FR-927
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
        if (!isBlank(now.text) && !now.isByClaude) messages.push({ id, text: now.text, x: now.x, y: now.y, isInShape: now.containerId !== null });
      } else {
        changes.push({ changeKind: "added", ...where(now), width: now.width, height: now.height });
      }
      continue;
    }
    const { what, style } = differences(before, now);
    if (what.includes("moved")) movedIds.add(id);
    const isTextChanged = now.text !== before.text;
    if (!isTextChanged && what.length === 0) continue;
    const entry = { changeKind: isTextChanged ? "edited" : "changed", ...where(now) };
    if (now.text !== null) entry.text = now.text;
    if (isTextChanged) entry.oldText = before.text;
    if (what.length > 0) entry.changedAspects = what;
    if (what.includes("moved")) entry.oldPosition = { x: before.x, y: before.y };
    if (style.length > 0) entry.styleFields = style;
    changes.push(entry);
  }
  for (const [id, before] of baseline) {
    if (current.has(id) || skipIds.has(id)) continue;
    const entry = { changeKind: "deleted", ...where(before) };
    if (before.text !== null) entry.text = before.text;
    changes.push(entry);
  }
  // Why: A text inside a shape moves with the shape; say it once, for the shape.
  const kept = changes.filter((entry) => {
    // @purity pure
    if (entry.changeKind !== "changed" || !entry.changedAspects || entry.changedAspects.join() !== "moved") return true;
    const now = current.get(entry.id);
    return !(now && now.containerId && movedIds.has(now.containerId));
  });
  messages.sort((a, b) => (firstSeenMs.get(a.id) || 0) - (firstSeenMs.get(b.id) || 0) || byPosition(a, b));
  const rank = (entry) => KIND_ORDER[entry.changeKind === "deleted" && entry.text !== undefined ? "deletedText" : entry.changeKind];
  kept.sort((a, b) => rank(a) - rank(b) || byPosition(a, b));
  return { messages, changes: kept };
}

// @purity pure
function countOf(diff) {
  return diff.messages.length + diff.changes.length;
}

// Spec: FR-737, FR-960
// Why: Each message with a Mention at its end gets `to`; a message with none has no `to`.
// @purity pure
function toSentEvent(diff) {
  const messages = diff.messages.map((message) => {
    // @purity pure
    const to = message && typeof message.text === "string" ? parseMention(message.text).to : [];
    return to.length > 0 ? { ...message, to: [...to] } : message;
  });
  return Object.freeze({ event: "MessagesSent", messages, boardChanges: diff.changes });
}

// @purity pure
function isPureMove(entry) {
  return entry.changeKind === "changed" && Array.isArray(entry.changedAspects) && entry.changedAspects.length === 1 && entry.changedAspects[0] === "moved"
    && Boolean(entry.oldPosition) && entry.styleFields === undefined;
}

// @purity pure
function isGeometryOnly(entry) {
  return entry.changeKind === "changed" && Array.isArray(entry.changedAspects) && entry.changedAspects.length > 0
    && entry.changedAspects.every((what) => GEOMETRY_ONLY.includes(what)) && entry.styleFields === undefined;
}

// @purity pure
function moveOf(entry) {
  return { deltaXPx: entry.x - entry.oldPosition.x, deltaYPx: entry.y - entry.oldPosition.y };
}

// @purity pure
function isSameMove(a, b) {
  return Math.abs(a.deltaXPx - b.deltaXPx) < MOVE_MIN_PX && Math.abs(a.deltaYPx - b.deltaYPx) < MOVE_MIN_PX;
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
function labelTextOf(board, labels, id) {
  const target = board.get(id);
  if (!target) return null;
  if (target.type === "text") return target.text;
  return labels.has(id) ? labels.get(id) : null;
}

// Spec: FR-443
// Why: One end of a `rewired` change: the target id and the label text of the target.
// @purity pure
function endOf(board, labels, id) {
  return id ? Object.freeze({ id, text: labelTextOf(board, labels, id) }) : null;
}

// Summary: figureIndexOf shall return what the figures of a Board need, with one walk over its Items:
// `members` (Map figure -> Map id -> summary), `kinds` (Map figure -> Mermaid kind), and `labels` (Map id -> label text).
// Spec: IMPS-235, FR-302
// Why: The members of a figure are its Items, then each line or arrow of a Person that is bound to one of its members.
// Why: A tick comes several times a second, so a Board with many figures must not be read once for each figure.
// @purity pure
function figureIndexOf(board) {
  const members = new Map();
  const kinds = new Map();
  for (const summary of board.values()) {
    if (!summary.figure) continue;
    if (!members.has(summary.figure)) members.set(summary.figure, new Map());
    members.get(summary.figure).set(summary.id, summary);
    if (summary.mermaidKind && !kinds.has(summary.figure)) kinds.set(summary.figure, summary.mermaidKind);
  }
  const figuresOfLine = new Map();
  // @purity pure
  const figuresAt = (id) => {
    const target = id ? board.get(id) : undefined;
    if (!target) return [];
    return target.figure ? [target.figure] : figuresOfLine.get(id) || [];
  };
  for (const summary of board.values()) {
    if (summary.figure || !LINEAR_TYPES.includes(summary.type)) continue;
    const figures = new Set([...figuresAt(summary.startId), ...figuresAt(summary.endId)]);
    if (figures.size > 0) figuresOfLine.set(summary.id, figures);
    for (const figure of figures) members.get(figure).set(summary.id, summary);
  }
  return { members, kinds, labels: labelTexts(board) };
}

// @purity pure
function membersOf(index, figure) {
  return index.members.get(figure) || new Map();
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
function figureFormChange(figure, { baseline, current, oldIndex, newIndex }) {
  const kind = newIndex.kinds.get(figure) || oldIndex.kinds.get(figure);
  if (!isFormKind(kind)) return null;
  const before = membersOf(oldIndex, figure);
  const now = membersOf(newIndex, figure);
  if (!hasBindingFields(before)) return null;
  if (kind === "sequence" && lifelineIdsOf(before).some((id) => !current.has(id))) return null;
  const formBefore = figureForm(before, kind, baseline, oldIndex.labels);
  const formNow = figureForm(now, kind, current, newIndex.labels);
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
// by another distance) has `isPartialMove` and asks for a Screenshot; a whole move does not.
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
    const isAnyMemberStaying = ids.some((id) => baseline.has(id) && !movedIds.has(id));
    for (const cluster of clusters) {
      if (!key.startsWith("fig:") && cluster.entries.length < 2 && ids.length < 2) continue;
      const isPartialMove = isAnyMemberStaying || clusters.length > 1;
      const entry = {
        changeKind: "movedTogether",
        figure: key.startsWith("fig:") ? key.slice(4) : null,
        movedItemCount: cluster.entries.length,
        moveDistance: cluster.by,
        firstIds: firstIdsOf(cluster.entries.map((item) => item.id), current),
        isPartialMove,
        folded: cluster.entries,
      };
      if (isPartialMove) entry.isScreenshotNeeded = true;
      folded.push(entry);
    }
  }
  return folded;
}

// Spec: FR-947, IMPS-235, FR-1120, IMPS-686
// Why: A stamped figure whose form stayed the same: its moves, and the lines that followed a moved box,
// fold into one `movedTogether` with no shot, also for a part of the figure. `entries` are the changes of its own Items.
// Why: `moveDistance` comes from the Items that moved, from their place at the Baseline to their place at the Send. A line
// that followed a moved box changes its own x and y by another amount, so lines count only when no other Item moved.
// @purity pure
function formKeptEntry(figure, entries, { baseline, current, newIndex }) {
  const own = entries.filter(isGeometryOnly);
  if (own.length === 0) return null;
  const moves = own.filter((entry) => entry.changedAspects.includes("moved") && entry.oldPosition);
  const placeMoves = moves.filter((entry) => !LINEAR_TYPES.includes(current.get(entry.id).type));
  const clusters = clustersOf(placeMoves.length > 0 ? placeMoves : moves).sort((a, b) => b.entries.length - a.entries.length);
  const touched = new Set(own.map((entry) => entry.id));
  const items = [...membersOf(newIndex, figure).values()].filter((summary) => summary.figure === figure && !isBoundLabel(summary, current));
  const isPartialMove = items.some((summary) => baseline.has(summary.id) && !touched.has(summary.id)) || clusters.length > 1;
  return {
    changeKind: "movedTogether",
    figure,
    movedItemCount: own.length,
    moveDistance: clusters.length > 0 ? clusters[0].by : null,
    firstIds: firstIdsOf(own.map((entry) => entry.id), current),
    isPartialMove,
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
function rewiredEntries({ baseline, current, oldIndex, newIndex }, skipFigures) {
  const out = [];
  for (const [id, now] of current) {
    if (!LINEAR_TYPES.includes(now.type) || (now.figure && skipFigures.has(now.figure))) continue;
    const before = baseline.get(id);
    if (!before || before.startId === undefined || before.endId === undefined || now.startId === undefined) continue;
    const isStartChanged = before.startId !== now.startId && !isLostEnd(before.startId, now.startId, current);
    const isEndChanged = before.endId !== now.endId && !isLostEnd(before.endId, now.endId, current);
    if (!isStartChanged && !isEndChanged) continue;
    out.push({
      changeKind: "rewired",
      ...where(now),
      figure: now.figure,
      oldArrowStartItem: endOf(baseline, oldIndex.labels, before.startId),
      newArrowStartItem: endOf(current, newIndex.labels, now.startId),
      oldArrowEndItem: endOf(baseline, oldIndex.labels, before.endId),
      newArrowEndItem: endOf(current, newIndex.labels, now.endId),
      isScreenshotNeeded: true,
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
    if (swapped.size > 0) out.push({ changeKind: "reordered", figure, firstIds: firstIdsOf(swapped, current), isScreenshotNeeded: true });
  }
  return out;
}

// @purity pure
function entriesByFigure(changes, current) {
  const out = new Map();
  for (const entry of changes) {
    const summary = current.get(entry.id);
    if (!summary || !summary.figure) continue;
    if (!out.has(summary.figure)) out.set(summary.figure, []);
    out.get(summary.figure).push(entry);
  }
  return out;
}

// @purity pure
function foldedRank(entry) {
  return FOLDED_KIND_ORDER[entry.changeKind === "deleted" && entry.text !== undefined ? "deletedText" : entry.changeKind];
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
  const boards = { baseline, current, oldIndex: figureIndexOf(baseline), newIndex: figureIndexOf(current) };
  const ownEntries = entriesByFigure(changes, current);
  for (const figure of touchedFigures(changes, baseline, current)) {
    const change = figureFormChange(figure, boards);
    if (change === null) continue;
    formFigures.add(figure);
    if (change.removed.length > 0 || change.added.length > 0) {
      extra.push({ changeKind: "mermaidChanged", figure, mermaidKind: change.kind, removedLineTexts: change.removed, addedLineTexts: change.added, isScreenshotNeeded: true });
      continue;
    }
    const kept = formKeptEntry(figure, ownEntries.get(figure) || [], boards);
    if (kept === null) continue;
    for (const entry of kept.folded) consumed.add(entry);
    extra.push(kept);
  }
  extra.push(...rewiredEntries(boards, formFigures));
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

// Spec: FR-1122, FR-1123, IMPS-688
// Why: `pastes` holds one Set of IDs for each paste of a Person since the Baseline. The added Items of a paste leave the
// list and its texts leave the Messages; one `pastedTogether` stands for them. A label counts with its shape.
// @purity pure
function foldPastes(diff, pastes, current) {
  if (pastes.length === 0) return diff;
  const added = new Set(diff.messages.map((message) => message.id));
  for (const entry of diff.changes) if (entry.changeKind === "added") added.add(entry.id);
  const folded = new Set();
  const entries = [];
  for (const paste of pastes) {
    const ids = [...paste].filter((id) => added.has(id) && current.has(id));
    if (ids.length === 0) continue;
    for (const id of ids) folded.add(id);
    const items = ids.filter((id) => !isBoundLabel(current.get(id), current));
    entries.push({
      changeKind: "pastedTogether",
      itemCount: items.length,
      textCount: ids.filter((id) => current.get(id).type === "text").length,
      firstIds: firstIdsOf(items.length > 0 ? items : ids, current),
    });
  }
  if (entries.length === 0) return diff;
  const changes = [...diff.changes.filter((entry) => !(entry.changeKind === "added" && folded.has(entry.id))), ...entries];
  return {
    messages: diff.messages.filter((message) => !folded.has(message.id)),
    changes: changes.sort((a, b) => foldedRank(a) - foldedRank(b)),
  };
}

module.exports = { summarize, summarizeBoard, diffBoards, countOf, toSentEvent, foldMoves, foldPastes, MOVE_MIN_PX };
