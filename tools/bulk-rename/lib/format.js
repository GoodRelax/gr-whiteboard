"use strict";

// Summary: Formats the plan, the refusals and the remaining old names as text or as JSON.

const VERSION = "1.0.0";
const REASONS = Object.freeze({ word: "plain word", path: "file path" });

// @purity pure
function countBy(list, keyOf) {
  const counts = new Map();
  for (const item of list) counts.set(keyOf(item), (counts.get(keyOf(item)) || 0) + 1);
  return counts;
}

// @purity pure
function placeLine(place, what) {
  return `  ${place.file}:${place.line}:${place.column}: ${what} | ${place.excerpt}`;
}

// @purity pure
function refusalTitle(refusal) {
  if (refusal.kind === "two-targets") return `${refusal.old} has more than one new name (${refusal.targets.join(", ")}): ${refusal.places.length} places`;
  if (refusal.kind === "same-target") return `${refusal.new} is the new name of more than one old name (${refusal.names.join(", ")})`;
  if (refusal.kind === "target-exists") return `${refusal.new}, the new name of ${refusal.old}, already exists in the scope: ${refusal.places.length} places`;
  return `uncommitted changes in ${refusal.files.length} files to change (--allow-dirty goes on)`;
}

// @purity pure
function refusalLines(refusal, isBrief) {
  const lines = [`refused: ${refusalTitle(refusal)}`];
  if (isBrief) return lines;
  if (refusal.kind === "dirty") return [...lines, ...refusal.files.map((file) => `  ${file}`)];
  return [...lines, ...refusal.places.map((place) => placeLine(place, place.old === undefined ? refusal.new : refusal.old))];
}

// @purity pure
function remainingLines(remaining) {
  if (remaining === null) return [];
  const lines = [];
  for (const [isInScope, title] of [[true, "old names that remain in the scope"], [false, "old names that remain outside the scope"]]) {
    const rows = remaining.filter((row) => row.isInScope === isInScope);
    lines.push(`${title}: ${rows.reduce((total, row) => total + row.count, 0)}`);
    for (const file of new Set(rows.map((row) => row.file))) {
      const own = rows.filter((row) => row.file === file);
      lines.push(`  ${file}: ${own.reduce((total, row) => total + row.count, 0)} (${own.map((row) => `${row.old} ${row.count}`).join(", ")})`);
    }
  }
  return lines;
}

// @purity pure
function formatText({ plan, refusals, remaining, unread, isWritten, renameCount }, isBrief) {
  const files = countBy(plan.changes, (change) => change.file);
  const longer = Object.entries(plan.longer);
  const lines = [`bulk-rename ${VERSION} ${isWritten ? "written" : "dry run"}: ${renameCount} renames, ${plan.scopedFiles} files in the scope`];
  lines.push(`${isWritten ? "changed" : "to change"}: ${plan.changes.length} places in ${files.size} files`);
  if (isBrief) for (const [file, count] of files) lines.push(`  ${file}: ${count}`);
  else for (const change of plan.changes) lines.push(placeLine(change, `${change.old} -> ${change.new}`));
  const reasons = [...countBy(plan.listed, (place) => REASONS[place.reason])].map(([reason, count]) => `${reason} ${count}`);
  lines.push(`for a person, not changed: ${plan.listed.length} places${reasons.length > 0 ? ` (${reasons.join(", ")})` : ""}`);
  if (!isBrief) for (const place of plan.listed) lines.push(placeLine(place, `${place.old} (${REASONS[place.reason]})`));
  lines.push(`longer names that hold an old name, not changed: ${longer.length}`);
  if (!isBrief) for (const [name, count] of longer) lines.push(`  ${name}: ${count}`);
  if (plan.unused.length > 0) lines.push(`old names with no place: ${plan.unused.length}${isBrief ? "" : ` (${plan.unused.join(", ")})`}`);
  if (plan.unparsed.length > 0) lines.push(`JavaScript files that do not parse, read as sentences: ${plan.unparsed.join(", ")}`);
  if (unread.length > 0) lines.push(`files in the scope not read (binary, or neither UTF-8 nor UTF-16): ${unread.join(", ")}`);
  for (const refusal of refusals) lines.push(...refusalLines(refusal, isBrief));
  lines.push(...remainingLines(remaining));
  return `${lines.join("\n")}\n`;
}

// @purity pure
function placeJson({ file, line, column, old, new: newName, reason, excerpt }) {
  return { file, line, column, old, new: newName, reason, excerpt };
}

// @purity pure
function formatJson({ plan, refusals, remaining, unread, isWritten, renameCount }) {
  const report = {
    version: VERSION,
    isWritten,
    renameCount,
    scopedFiles: plan.scopedFiles,
    changes: plan.changes.map(placeJson),
    listed: plan.listed.map(placeJson),
    longer: plan.longer,
    unused: plan.unused,
    unparsed: plan.unparsed,
    unread,
    refusals: refusals.map((refusal) => (refusal.places === undefined ? refusal : { ...refusal, places: refusal.places.map(placeJson) })),
    remaining,
  };
  return `${JSON.stringify(report, null, 2)}\n`;
}

module.exports = { formatJson, formatText };
