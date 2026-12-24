"use strict";

// Summary: FileRule (Adapter) is the one rule for every path that the Agent names: what a tool may read and where it may write.
// Spec: FR-272, IMPS-378
// Why: An error names the path and the field, and never quotes the content of the file.

const fs = require("fs");
const path = require("path");
const { removeFile } = require("../../../debug-board-server/scripts/lib/file-tree");
const { cut, quoted } = require("./brief");
const { ToolError } = require("./control-client");

const MAX_READ_BYTES = 2 * 1024 * 1024;
const PATH_MAX_CHARS = 200;

// Summary: fileError shall return the ToolError of a bad path input.
// Spec: FR-631, FR-632
// @purity pure
function fileError(code, field, filePath, message, next) {
  return new ToolError(code, `field=${field} ${quoted(message)} path=${quoted(cut(filePath, PATH_MAX_CHARS))}`, next);
}

// Spec: IMPS-184, FR-272, FR-546
// @purity semi-pure-mutable
function realPathOf(field, filePath) {
  if (!path.isAbsolute(filePath)) {
    throw fileError("InvalidArguments", field, filePath, `${field} must be an absolute path`, `pass the absolute path of the ${field}`);
  }
  try {
    return fs.realpathSync(filePath);
  } catch (error) {
    throw fileError("UnknownRoute", field, filePath, `no such ${field}`);
  }
}

// Summary: readUserFile shall return { path, ext, data } of a file that the Agent names.
// Spec: FR-272, FR-546, FR-547
// Why: The type and the size count for the real file, so a link to another file does not pass. `data` is a
// Buffer, or a text without its byte order mark when `encoding` is given.
// @purity semi-pure-mutable
function readUserFile(filePath, { types, maxBytes = MAX_READ_BYTES, encoding = null }) {
  const fix = "fix that argument and call again";
  const full = realPathOf("file", filePath);
  const ext = path.extname(full).toLowerCase();
  if (!types.includes(ext)) throw fileError("InvalidSource", "file", filePath, `file must end in ${types.join(", ")}`, fix);
  const tooLarge = `file must be a file of at most ${maxBytes / (1024 * 1024)} MB`;
  const stat = fs.statSync(full);
  if (!stat.isFile() || stat.size > maxBytes) throw fileError("InvalidSource", "file", filePath, tooLarge, fix);
  const bytes = fs.readFileSync(full);
  if (bytes.length > maxBytes) throw fileError("InvalidSource", "file", filePath, tooLarge, fix);
  return { path: full, ext, data: encoding ? bytes.toString(encoding).replace(/^\uFEFF/, "") : bytes };
}

// Summary: resolveUserFolder shall return the real path of an existing folder that the Agent names.
// Spec: FR-272, FR-273, FR-275
// @purity semi-pure-mutable
function resolveUserFolder(folder) {
  const full = realPathOf("folder", folder);
  if (!fs.statSync(full).isDirectory()) throw fileError("InvalidArguments", "folder", folder, "folder must be a folder");
  return full;
}

// Summary: writeNewFile shall write one new file and return its path; it never writes over a file.
// Spec: IMPS-379, IMPS-387, FR-554
// Why: The flag "wx" makes the check and the creation one step. A write that fails half way takes its part back.
// @purity non-pure
function writeNewFile(folder, name, data) {
  const full = path.join(folder, name);
  let handle;
  try {
    handle = fs.openSync(full, "wx");
  } catch (error) {
    if (error.code === "EEXIST") throw new ToolError("FileExists", `path=${quoted(full)}`);
    throw error;
  }
  try {
    fs.writeFileSync(handle, data);
  } catch (error) {
    fs.closeSync(handle);
    removeFile(full);
    throw error;
  }
  fs.closeSync(handle);
  return full;
}

module.exports = { MAX_READ_BYTES, fileError, readUserFile, resolveUserFolder, writeNewFile };
