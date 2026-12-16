"use strict";

// Spec: FR-2,
// FR-4
// @purity pure
function showThing() {
  return 1;
}

// Spec: IMPS-1
// @purity pure
function logThing() {
  return 2;
}

module.exports = { showThing, logThing };
