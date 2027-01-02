"use strict";

// Spec: FR-999
// @purity pure
function missing() {
  return [];
}

// Spec: { shape, prefix } (see BUILDERS)
// @purity pure
function noId() {
  return [];
}

// Spec: UC-1.RJ2
// @purity pure
function missingMark() {
  return [];
}

// Spec: OPI-1
// @purity pure
function openItemAsSpec() {
  return [];
}

module.exports = { missing, noId, missingMark, openItemAsSpec };
