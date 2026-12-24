"use strict";

// Summary: FigureForm (Entity) reads the Mermaid form of a figure from the summaries of its Board Elements.

// Spec: IMPS-235, FR-948
const FORM_KINDS = Object.freeze(["flowchart", "sequence", "class", "state", "er"]);
const LINEAR_TYPES = Object.freeze(["arrow", "line"]);
// Why: A lifeline of the converter is a vertical solid line; the frame lines of `loop` are dotted (spike S8).
const LIFELINE_MIN_HEIGHT_PX = 40;
const LIFELINE_MAX_WIDTH_PX = 1;
const THICK_STROKE_WIDTH = 4;
const START_CIRCLE_NAME = "[*]";
// Why: Above this size the table of the Longest Common Subsequence costs too much; a set difference does.
const MAX_LCS_CELLS = 1000000;

// Spec: IMPS-235
// Why: Flowchart heads as the converter draws them on the Board (spike S8); the start side mirrors the end.
const FLOWCHART_END_HEADS = Object.freeze({ arrow: ">", triangle: ">", circle: "o", bar: "x" });
const FLOWCHART_START_HEADS = Object.freeze({ arrow: "<", triangle: "<", circle: "o", bar: "x" });
const CLASS_START_HEADS = Object.freeze({ triangle_outline: "<|", diamond: "*", diamond_outline: "o", arrow: "<", triangle: "<" });
const CLASS_END_HEADS = Object.freeze({ triangle_outline: "|>", diamond: "*", diamond_outline: "o", arrow: ">", triangle: ">" });
// Why: Mermaid writes the cardinality of the left end mirrored: `|o`, `||`, `}|`, `}o` on the left and
// `o|`, `||`, `|{`, `o{` on the right, as in `CUSTOMER ||--o{ ORDER`.
const ER_START_HEADS = Object.freeze({
  cardinality_exactly_one: "||", cardinality_zero_or_one: "|o", cardinality_one_or_many: "}|", cardinality_zero_or_many: "}o",
});
const ER_END_HEADS = Object.freeze({
  cardinality_exactly_one: "||", cardinality_zero_or_one: "o|", cardinality_one_or_many: "|{", cardinality_zero_or_many: "o{",
});

// Spec: FR-948
// @purity pure
function isFormKind(kind) {
  return FORM_KINDS.includes(kind);
}

// @purity pure
function normalText(text) {
  return String(text === null || text === undefined ? "" : text).replace(/\s+/g, " ").trim();
}

// @purity pure
function summaryMap(summaries) {
  if (summaries instanceof Map) return summaries;
  return new Map([...(summaries || [])].map((summary) => [summary.id, summary]));
}

// Why: The bound text of each container, so a box or an arrow reads by its label.
// @purity pure
function labelTexts(board) {
  const labels = new Map();
  for (const summary of board.values()) {
    if (summary.type === "text" && summary.containerId) labels.set(summary.containerId, summary.text);
  }
  return labels;
}

// @purity pure
function isLinear(summary) {
  return LINEAR_TYPES.includes(summary.type);
}

// Why: `points` holds the points of a line as "x,y x,y", rounded to whole pixels (5.9).
// @purity pure
function pointList(summary) {
  if (typeof summary.points !== "string" || summary.points === "") return [];
  return summary.points.split(" ").map((pair) => pair.split(",").map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
}

// Why: The top of a line or arrow on the Board, for the order from top to bottom.
// @purity pure
function topOfLine(summary) {
  const points = pointList(summary);
  if (points.length === 0) return summary.y;
  return summary.y + Math.min(...points.map((p) => p[1]));
}

// @purity pure
function headSign(table, head) {
  if (head === null || head === undefined) return "";
  return Object.prototype.hasOwnProperty.call(table, head) ? table[head] : `{${head}}`;
}

// @purity pure
function isDotted(summary) {
  const style = summary.style && summary.style.strokeStyle;
  return style === "dotted" || style === "dashed";
}

// Spec: IMPS-235
// Why: `-->`, `---`, `-.->`, `-.-`, `==>`, `===`, `--o`, `--x`, `<-->`, built from the heads and the line style.
// @purity pure
function flowchartConnector(line) {
  const start = headSign(FLOWCHART_START_HEADS, line.startArrowhead);
  const end = headSign(FLOWCHART_END_HEADS, line.endArrowhead);
  const width = line.style && line.style.strokeWidth;
  if (Number(width) >= THICK_STROKE_WIDTH) return `${start}==${end || "="}`;
  if (isDotted(line)) return `${start}-.-${end}`;
  return `${start}--${end || "-"}`;
}

// @purity pure
function classConnector(line) {
  return `${headSign(CLASS_START_HEADS, line.startArrowhead)}${isDotted(line) ? ".." : "--"}${headSign(CLASS_END_HEADS, line.endArrowhead)}`;
}

// Why: A transition has a head; a note edge has none and reads `A -- B` (4.8).
// @purity pure
function stateConnector(line) {
  const start = line.startArrowhead ? "<" : "";
  const end = line.endArrowhead ? ">" : "";
  return `${start}--${end}`;
}

// @purity pure
function erConnector(line) {
  return `${headSign(ER_START_HEADS, line.startArrowhead)}${isDotted(line) ? ".." : "--"}${headSign(ER_END_HEADS, line.endArrowhead)}`;
}

// Why: `->>` has a head, `->` none, and a dotted line doubles the dash. The converter draws `-x` and `-)`
// as `->>` (spike S8), so the form cannot tell them apart.
// Spec: IMPS-235, IMPS-237
// @purity pure
function sequenceConnector(line) {
  const start = line.startArrowhead ? "<<" : "";
  const dash = isDotted(line) ? "--" : "-";
  return `${start}${dash}${line.endArrowhead ? ">>" : ">"}`;
}

const CONNECTORS = Object.freeze({ flowchart: flowchartConnector, class: classConnector, state: stateConnector, er: erConnector });

// @purity pure
function formLine(from, connector, to, label) {
  const text = normalText(label);
  return text === "" ? `${from} ${connector} ${to}` : `${from} ${connector} ${to} : ${text}`;
}

// Why: The text of a box: its label, or its own text for a text Item; a state circle with no text is `[*]`
// (start and end are not told apart, spike S8); any other box with no text is its Element id.
// @purity pure
function plainNodeName(id, board, labels, kind) {
  const target = board.get(id);
  if (!target) return null;
  const text = normalText(target.type === "text" ? target.text : labels.get(id));
  if (text !== "") return text;
  if (kind === "state" && target.type === "ellipse") return START_CIRCLE_NAME;
  return `#${id}`;
}

// Spec: IMPS-235, FR-1121, IMPS-687
// Why: Lines of a flowchart, class, state, or ER figure: one per arrow or line bound at both ends, sorted,
// so that a position means nothing. Two boxes with one text get their Element id after the text.
// @purity pure
function boundLineForm(members, kind, board, labels) {
  const lines = [...members.values()].filter((summary) => isLinear(summary) && summary.startId && summary.endId);
  const names = new Map();
  for (const line of lines) {
    for (const id of [line.startId, line.endId]) names.set(id, plainNodeName(id, board, labels, kind));
  }
  const idsByName = new Map();
  for (const [id, name] of names) {
    if (name === null || name === START_CIRCLE_NAME || name.startsWith("#")) continue;
    idsByName.set(name, (idsByName.get(name) || new Set()).add(id));
  }
  // @purity pure
  const nameOf = (id) => {
    const name = names.get(id);
    return name !== null && idsByName.has(name) && idsByName.get(name).size > 1 ? `${name}#${id}` : name;
  };
  const connector = CONNECTORS[kind];
  const out = [];
  for (const line of lines) {
    const from = nameOf(line.startId);
    const to = nameOf(line.endId);
    if (from === null || to === null) continue;
    out.push(formLine(from, connector(line), to, labels.get(line.id)));
  }
  return out.sort();
}

// Spec: IMPS-235
// Why: The lifelines of a sequence figure: vertical solid lines taller than 40 px.
// @purity pure
function lifelineList(members) {
  return [...members.values()].filter((summary) => summary.type === "line" && Math.abs(summary.width) <= LIFELINE_MAX_WIDTH_PX
    && summary.height > LIFELINE_MIN_HEIGHT_PX && !isDotted(summary));
}

// Spec: FR-948
// @purity pure
function lifelineIdsOf(summaries) {
  return lifelineList(summaryMap(summaries)).map((line) => line.id);
}

// @purity pure
function lineStartX(summary) {
  const points = pointList(summary);
  return summary.x + (points.length > 0 ? points[0][0] : 0);
}

// Why: A lifeline takes the name of the actor box centered over it, the one whose bottom is nearest its top.
// Spec: IMPS-235
// @purity pure
function lifelineName(lifeline, actors, labels) {
  const x = lineStartX(lifeline);
  const top = topOfLine(lifeline);
  let best = null;
  for (const actor of actors) {
    const dx = Math.abs(actor.x + actor.width / 2 - x);
    const dy = Math.abs(actor.y + actor.height - top);
    if (best === null || dx < best.dx || (dx === best.dx && dy < best.dy)) best = { dx, dy, actor };
  }
  return best ? normalText(labels.get(best.actor.id)) : null;
}

// Spec: IMPS-235
// @purity pure
function nearestLifeline(x, lifelines) {
  let best = null;
  for (const lifeline of lifelines) {
    const distance = Math.abs(lifeline.x - x);
    if (best === null || distance < best.distance) best = { distance, lifeline };
  }
  return best ? best.lifeline : null;
}

// Spec: IMPS-235
// Why: A sequence line comes from the nearest lifelines at both ends of an arrow, its label, and dotted
// or solid, in order from top to bottom. Null when arrows have no lifeline to read.
// @purity pure
function sequenceForm(members, labels) {
  const lifelines = lifelineList(members).map((line) => ({ x: lineStartX(line), line }));
  const actors = [...members.values()].filter((summary) => summary.type === "rectangle" && normalText(labels.get(summary.id)) !== "");
  const arrows = [...members.values()].filter((summary) => summary.type === "arrow" && pointList(summary).length >= 2);
  if (arrows.length > 0 && lifelines.length === 0) return null;
  const named = new Map(lifelines.map((entry) => [entry.line.id, lifelineName(entry.line, actors, labels)]));
  const rows = [];
  for (const arrow of arrows) {
    const points = pointList(arrow);
    const first = points[0];
    const last = points[points.length - 1];
    const from = named.get(nearestLifeline(arrow.x + first[0], lifelines).line.id);
    const to = named.get(nearestLifeline(arrow.x + last[0], lifelines).line.id);
    if (!from || !to) return null;
    rows.push({ y: arrow.y + Math.min(first[1], last[1]), x: arrow.x, text: formLine(from, sequenceConnector(arrow), to, labels.get(arrow.id)) });
  }
  rows.sort((a, b) => a.y - b.y || a.x - b.x);
  return rows.map((row) => row.text);
}

// Spec: IMPS-235, FR-948
// Why: `summaries` are the summaries of the figure (5.9, with `startId`, `endId`, and the heads); `board`
// holds every summary of the Board, so a box that a Person added joins the form through its bound arrow.
// Returns the form lines, or null for a kind outside the 5 kinds and a figure that cannot be read.
// Why: A caller with many figures of one Board passes `boardLabels` (labelTexts of the Board), so the Board is read once.
// @purity pure
function figureForm(summaries, kind, board = summaries, boardLabels = null) {
  if (!isFormKind(kind)) return null;
  const members = summaryMap(summaries);
  const all = summaryMap(board);
  const labels = boardLabels || labelTexts(all);
  if (kind === "sequence") return sequenceForm(members, labels);
  return boundLineForm(members, kind, all, labels);
}

// Spec: IMPS-235
// Why: The Mermaid lines taken away and put in, by a Longest Common Subsequence, so the order of a
// sequence counts and an unchanged line is never listed.
// @purity pure
function formDifference(before, now) {
  const n = before.length;
  const m = now.length;
  if (n * m > MAX_LCS_CELLS) {
    const kept = new Set(now);
    const had = new Set(before);
    return Object.freeze({ removed: before.filter((line) => !kept.has(line)), added: now.filter((line) => !had.has(line)) });
  }
  const table = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i][j] = before[i] === now[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const removed = [];
  const added = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === now[j]) {
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      removed.push(before[i]);
      i += 1;
    } else {
      added.push(now[j]);
      j += 1;
    }
  }
  while (i < n) removed.push(before[i++]);
  while (j < m) added.push(now[j++]);
  return Object.freeze({ removed, added });
}

module.exports = { FORM_KINDS, isFormKind, figureForm, formDifference, labelTexts, lifelineIdsOf, topOfLine };
