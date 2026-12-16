"use strict";

// Provisional: OPI-1
// @purity pure
function sortFiles(files) {
  return [...files].sort();
}

// Why: The output file waits for a person to name the file.
// Unimplemented: OPI-2.
// @purity pure
function outputName() {
  return null;
}

module.exports = { sortFiles, outputName };
