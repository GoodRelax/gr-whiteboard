"use strict";

// Summary: Counts the four gaps of R1 Traceability from the spec items and the Spec comments of code, tests and prompt files.
// Gap 1: chain items with no parent; gap 2: items above the requirements with no child; gap 3: leaf requirements with no implementation or with neither a test nor a verification row; gap 4: other parents with no implementation or no test.
// Temporary: The summary has two sentences. Until: The design of trace-count is in a specification.

const { baseIdOf, prefixOf } = require("./ids");

// @purity pure
function levelOf(item, levels) {
  if (item.id === null) return "design";
  const prefix = prefixOf(item.id);
  for (const level of ["top", "above", "requirement", "otherParent", "test"]) {
    if (levels[level].includes(prefix)) return level;
  }
  return item.hasParentPlace ? "design" : null;
}

// @purity pure
function itemLabel(item) {
  return { id: item.id === null ? item.name : item.id, file: item.file, line: item.line };
}

// @purity pure
function mergeItems(specs, levels) {
  const byId = new Map();
  const chain = [];
  for (const spec of specs) {
    for (const item of spec.items) {
      const level = levelOf(item, levels);
      if (level === null) continue;
      const known = item.id === null ? undefined : byId.get(item.id);
      if (known !== undefined) {
        known.parents.push(...item.parents);
        continue;
      }
      const merged = { ...item, parents: [...item.parents], level };
      if (item.id !== null) byId.set(item.id, merged);
      chain.push(merged);
    }
  }
  return { byId, chain };
}

// @purity pure
function childIndex(chain, codeRefs) {
  const children = new Map();
  // @purity semi-pure-mutable
  const add = (parent, child) => {
    for (const key of new Set([parent, baseIdOf(parent)])) {
      if (!children.has(key)) children.set(key, []);
      children.get(key).push(child);
    }
  };
  for (const item of chain) for (const parent of new Set(item.parents)) add(parent, { kind: item.level, id: item.id });
  for (const ref of codeRefs) for (const parent of new Set(ref.ids)) add(parent, { kind: ref.kind, id: null });
  return children;
}

// @purity pure
function coverageOf(id, children, byId) {
  const direct = children.get(id) || [];
  const viaParents = direct.filter((child) => child.kind === "otherParent").flatMap((child) => children.get(child.id) || []);
  const all = [...direct, ...viaParents];
  return {
    hasChildRequirement: direct.some((child) => child.kind === "requirement" && child.id !== id && byId.has(child.id)),
    hasImplementation: all.some((child) => child.kind === "implementation"),
    hasTest: all.some((child) => child.kind === "test-code" || child.kind === "test"),
  };
}

// @purity pure
function countGaps(specs, codeRefs, levels) {
  const { byId, chain } = mergeItems(specs, levels);
  const children = childIndex(chain, codeRefs);
  const verified = new Set(specs.flatMap((spec) => spec.verified));
  const deferred = new Set(specs.flatMap((spec) => spec.deferred));
  const marks = new Set(specs.flatMap((spec) => spec.marks));
  const noParent = [];
  const noChild = [];
  const leafGaps = [];
  const otherParentGaps = [];
  for (const item of chain) {
    const parents = item.parents.filter((parent) => parent !== item.id);
    if (item.level !== "top" && parents.length === 0) noParent.push(itemLabel(item));
    if (item.id === null) continue;
    if ((item.level === "top" || item.level === "above") && !children.has(item.id)) noChild.push(itemLabel(item));
    const coverage = coverageOf(item.id, children, byId);
    if (item.level === "requirement" && !coverage.hasChildRequirement && !deferred.has(item.id)) {
      const hasCheck = coverage.hasTest || verified.has(item.id);
      if (!coverage.hasImplementation || !hasCheck) {
        leafGaps.push({ ...itemLabel(item), hasImplementation: coverage.hasImplementation, hasCheck });
      }
    }
    if (item.level === "otherParent" && (!coverage.hasImplementation || !coverage.hasTest)) {
      otherParentGaps.push({ ...itemLabel(item), hasImplementation: coverage.hasImplementation, hasTest: coverage.hasTest });
    }
  }
  const referenced = new Set([...chain.flatMap((item) => item.parents), ...codeRefs.flatMap((ref) => ref.ids)]);
  const unknownParents = [...referenced].filter((id) => !byId.has(id) && !marks.has(id)).sort();
  const byLevel = {};
  for (const item of chain) byLevel[item.level] = (byLevel[item.level] || 0) + 1;
  return { chainItems: chain.length, byLevel, noParent, noChild, leafGaps, otherParentGaps, unknownParents };
}

module.exports = { countGaps, levelOf };
