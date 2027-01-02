"use strict";

// Provisional: OPI-1 sorts the files by name
// @purity pure
function sortByName(files) {
  return [...files].sort();
}

// Unimplemented: OPI-1, OPI-2
// @purity pure
function twoIds() {
  return null;
}

// Provisional: OPI-2
// @purity pure
function stoppedAsProvisional() {
  return null;
}

// Unimplemented: OPI-1
// @purity pure
function provisionalAsUnimplemented() {
  return null;
}

// Provisional: OPI-9
// @purity pure
function unknownItem() {
  return null;
}

// Provisional: OPI-3
// @purity pure
function closedItem() {
  return null;
}

// Provisional:
// the order is by name
// @purity pure
function noId() {
  return null;
}

module.exports = { sortByName, twoIds, stoppedAsProvisional, provisionalAsUnimplemented, unknownItem, closedItem, noId };
