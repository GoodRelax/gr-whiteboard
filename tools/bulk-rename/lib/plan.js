"use strict";

// Summary: Plans every change of a set of renames on the original text in one pass, with the places for a person and the reasons to refuse.

const path = require("node:path");
const { matchesAny } = require("../../comment-lint/lib/glob");
const { findName } = require("./names");
const { regionsOf } = require("./regions");
const { isOrdinaryWord } = require("./renames");

const EXCERPT_REACH = 40;

// @purity pure
function makeSource(file) {
  return { ...file, ...regionsOf(file.text, path.posix.extname(file.path).toLowerCase()) };
}

// @purity pure
function isInScope(rename, filePath) {
  return matchesAny(filePath, rename.files) && !matchesAny(filePath, rename.exclude);
}

// @purity pure
function describePlace(source, start, end) {
  const { text } = source;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const newline = text.indexOf("\n", end);
  const lineEnd = newline < 0 ? text.length : newline;
  const excerpt = text.slice(Math.max(lineStart, start - EXCERPT_REACH), Math.min(lineEnd, end + EXCERPT_REACH)).trim();
  return { file: source.path, line: text.slice(0, lineStart).split("\n").length, column: start - lineStart + 1, start, end, excerpt };
}

// @purity pure
function dropInnerPlaces(found) {
  // Why: Where two old names overlap, as UC-1 and UC-1.OK do, only the longer name counts.
  const sorted = [...found].sort((left, right) => left.start - right.start || right.end - left.end);
  const kept = [];
  let last = { start: -1, end: -1 };
  for (const place of sorted) {
    const isSame = place.start === last.start && place.end === last.end;
    if (!isSame && place.start < last.end) continue;
    kept.push(place);
    last = place;
  }
  return kept;
}

// @purity pure
function groupByRange(places) {
  const groups = new Map();
  for (const place of places) {
    if (!groups.has(place.start)) groups.set(place.start, []);
    groups.get(place.start).push(place);
  }
  return [...groups.values()];
}

// @purity pure
function planFile(source, renames) {
  const found = [];
  const longer = [];
  for (const rename of renames) {
    const result = findName(source, rename.from, rename.form, rename.isWord);
    for (const place of result.places) found.push({ ...place, rename });
    for (const name of result.longer) longer.push({ from: rename.from, name });
  }
  const changes = [];
  const listed = [];
  const conflicts = [];
  for (const group of groupByRange(dropInnerPlaces(found))) {
    const { start, end } = group[0];
    const targets = [...new Set(group.map((place) => place.rename.to))];
    const sure = group.find((place) => place.status === "name");
    const base = { ...describePlace(source, start, end), old: group[0].rename.from };
    if (targets.length > 1) conflicts.push({ ...base, targets });
    else if (sure !== undefined) changes.push({ ...base, new: targets[0], rename: sure.rename });
    else listed.push({ ...base, new: targets[0], reason: group[0].status });
  }
  return { changes, listed, conflicts, longer };
}

// @purity pure
function pairsOf(list) {
  return list.flatMap((left, index) => list.slice(index + 1).map((right) => [left, right]));
}

// @purity pure
function groupBy(list, keyOf) {
  const groups = new Map();
  for (const item of list) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}

// @purity pure
function twoTargetRefusals(scoped, conflicts) {
  const refusals = new Map();
  for (const [from, group] of groupBy(scoped.map((entry) => entry.rename), (rename) => rename.from)) {
    const clashing = pairsOf(group).filter(([left, right]) => left.to !== right.to && left.form === right.form
      && scoped.some((entry) => entry.rename === left && entry.paths.some((file) => scoped.find((other) => other.rename === right).paths.includes(file))));
    if (clashing.length > 0) refusals.set(from, { kind: "two-targets", old: from, targets: [...new Set(clashing.flat().map((rename) => rename.to))], places: [] });
  }
  for (const conflict of conflicts) {
    if (!refusals.has(conflict.old)) refusals.set(conflict.old, { kind: "two-targets", old: conflict.old, targets: conflict.targets, places: [] });
    refusals.get(conflict.old).places.push(conflict);
  }
  return [...refusals.values()];
}

// @purity pure
function sameTargetRefusals(scoped, usedRenames) {
  const refusals = [];
  const used = scoped.filter((entry) => usedRenames.has(entry.rename));
  for (const [to, group] of groupBy(used, (entry) => entry.rename.to)) {
    const isMerge = pairsOf(group).some(([left, right]) => left.rename.from !== right.rename.from
      && (left.rename.term === null || left.rename.term !== right.rename.term) && left.paths.some((file) => right.paths.includes(file)));
    if (isMerge) refusals.push({ kind: "same-target", new: to, names: [...new Set(group.map((entry) => entry.rename.from))], places: [] });
  }
  return refusals;
}

// @purity pure
function takenTargetRefusals(scoped, usedRenames, sources, changes) {
  const refusals = new Map();
  const changedIn = groupBy(changes, (change) => change.file);
  for (const { rename, paths } of scoped) {
    // Why: A rename with no place left changes nothing, so a second run after --write does not refuse.
    if (!usedRenames.has(rename)) continue;
    const key = `${rename.from} ${rename.to}`;
    for (const file of paths) {
      const source = sources.get(file);
      const isRenamed = (place) => (changedIn.get(file) || []).some((change) => change.start <= place.start && place.end <= change.end);
      const taken = findName(source, rename.to, rename.form, isOrdinaryWord(rename.to)).places.filter((place) => place.status === "name" && !isRenamed(place));
      if (taken.length === 0) continue;
      if (!refusals.has(key)) refusals.set(key, { kind: "target-exists", old: rename.from, new: rename.to, places: [] });
      refusals.get(key).places.push(...taken.map((place) => describePlace(source, place.start, place.end)));
    }
  }
  return [...refusals.values()];
}

// @purity pure
function countNames(names, keyOf) {
  return Object.fromEntries([...groupBy(names, keyOf)].map(([name, list]) => [name, list.length]).sort((left, right) => right[1] - left[1]));
}

// @purity pure
function makePlan(files, renames) {
  const scoped = renames.map((rename) => ({ rename, paths: files.map((file) => file.path).filter((file) => isInScope(rename, file)) }));
  const sources = new Map();
  for (const file of files) if (scoped.some((entry) => entry.paths.includes(file.path))) sources.set(file.path, makeSource(file));
  const plan = { changes: [], listed: [], conflicts: [], longer: [] };
  for (const source of sources.values()) {
    const result = planFile(source, scoped.filter((entry) => entry.paths.includes(source.path)).map((entry) => entry.rename));
    for (const key of Object.keys(plan)) plan[key].push(...result[key]);
  }
  const usedRenames = new Set(renames.filter((rename) => plan.changes.some((change) => change.old === rename.from && change.new === rename.to && isInScope(rename, change.file))));
  const usedNames = new Set([...plan.changes, ...plan.listed, ...plan.conflicts].map((place) => place.old));
  return {
    changes: plan.changes,
    listed: plan.listed,
    longer: countNames(plan.longer, (entry) => entry.name),
    unused: [...new Set(renames.map((rename) => rename.from).filter((from) => !usedNames.has(from)))],
    unmatched: scoped.filter((entry) => entry.paths.length === 0).map((entry) => entry.rename),
    unparsed: [...sources.values()].filter((source) => !source.isParsed).map((source) => source.path),
    scopedFiles: sources.size,
    isCovered: (filePath) => renames.some((rename) => isInScope(rename, filePath)),
    refusals: [...twoTargetRefusals(scoped, plan.conflicts), ...sameTargetRefusals(scoped, usedRenames), ...takenTargetRefusals(scoped, usedRenames, sources, plan.changes)],
  };
}

// @purity pure
function applyChanges(text, changes) {
  const written = [];
  let result = "";
  let at = 0;
  for (const change of [...changes].sort((left, right) => left.start - right.start)) {
    result += text.slice(at, change.start);
    written.push({ start: result.length, end: result.length + change.new.length });
    result += change.new;
    at = change.end;
  }
  return { text: result + text.slice(at), written };
}

// @purity pure
function countRemaining(files, renames, writtenIn) {
  const rows = [];
  for (const file of files) {
    const source = makeSource(file);
    const written = writtenIn.get(file.path) || [];
    for (const [from, group] of groupBy(renames, (rename) => rename.from)) {
      const inScope = group.filter((rename) => isInScope(rename, file.path));
      const starts = new Set();
      for (const rename of inScope.length > 0 ? inScope : group) {
        for (const place of findName(source, from, rename.form, rename.isWord).places) {
          // Why: After a to b and b to a, each new a is a new name and not a rest of the old one.
          if (!written.some((range) => range.start <= place.start && place.end <= range.end)) starts.add(place.start);
        }
      }
      if (starts.size > 0) rows.push({ file: file.path, old: from, count: starts.size, isInScope: inScope.length > 0 });
    }
  }
  return rows;
}

module.exports = { applyChanges, countRemaining, makePlan };
