"use strict";

// Summary: FileTree (Adapter) copies and removes files and folders with the plain file calls of Node.js.
// Spec: FR-653, FR-712, IMPS-258
// Why: On Windows, `fs.cpSync` and `fs.rmSync` of Node.js 24 end the process, or do nothing with no error, when the path has a letter
// outside ASCII. So no code of the plugin calls them.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const RIGHTS_MASK = 0o777;
// Why: The owner must be able to write a copy, also when the original is read-only.
const OWNER_RIGHTS = 0o600;

// @purity pure
function hashOf(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

// Summary: copyFile shall copy one file with its rights and its time, and throw CopyDiffers when the copy on the disk is not the same.
// Spec: IMPS-610, IMPS-628
// Why: The rights come with the first byte, so a private key is never open to others.
// @purity non-pure
function copyFile(from, to, stats) {
  const bytes = fs.readFileSync(from);
  fs.writeFileSync(to, bytes, { mode: (stats.mode & RIGHTS_MASK) | OWNER_RIGHTS, flush: true });
  const copy = fs.readFileSync(to);
  if (copy.length !== bytes.length || hashOf(copy) !== hashOf(bytes)) {
    throw Object.assign(new Error(`the copy of ${path.basename(from)} differs from the original`), { code: "CopyDiffers" });
  }
  fs.utimesSync(to, stats.atime, stats.mtime);
}

// Summary: checkEntryExists shall be true for a file, a folder, or a link, also for a link that leads to nothing.
// @purity semi-pure-mutable
function checkEntryExists(target) {
  try {
    fs.lstatSync(target);
    return true;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

// Summary: targetStats shall return the stats of what a path leads to, or null for a link that leads to nothing or to itself.
// @purity semi-pure-mutable
function targetStats(target) {
  try {
    return fs.statSync(target);
  } catch (error) {
    if (["ENOENT", "ELOOP"].includes(error.code) && fs.lstatSync(target).isSymbolicLink()) return null;
    throw error;
  }
}

// Summary: copyTree shall copy a file, or a folder with all that is in it, and call `tellLeftOut(path)` for each link that has no end.
// Spec: IMPS-258, FR-1088, IMPS-628
// Why: A link to nothing holds no data, so it must not stop the copy of the rest. A link back to a folder above it would never end.
// @purity non-pure
function copyTree(from, to, tellLeftOut = () => undefined, foldersAbove = []) {
  const stats = targetStats(from);
  if (stats !== null && !stats.isDirectory()) {
    copyFile(from, to, stats);
    return;
  }
  const realPath = stats === null ? null : fs.realpathSync(from);
  if (realPath === null || foldersAbove.includes(realPath)) {
    tellLeftOut(from);
    return;
  }
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) copyTree(path.join(from, name), path.join(to, name), tellLeftOut, [...foldersAbove, realPath]);
}

// Summary: removeFile shall remove one file, and do nothing for a file that does not exist.
// @purity non-pure
function removeFile(filePath) {
  try {
    fs.unlinkSync(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

// Summary: removeTree shall remove a file, or a folder with all that is in it, and do nothing for a path that does not exist.
// Spec: FR-712, IMPS-628
// Why: A link goes away as a link; nothing behind it is touched.
// @purity non-pure
function removeTree(target) {
  let stats;
  try {
    stats = fs.lstatSync(target);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (!stats.isDirectory()) {
    removeFile(target);
    return;
  }
  for (const name of fs.readdirSync(target)) removeTree(path.join(target, name));
  fs.rmdirSync(target);
}

// Summary: removeEmptyFolder shall remove a folder with nothing in it, and leave any other one as it is.
// @purity non-pure
function removeEmptyFolder(folder) {
  try {
    fs.rmdirSync(folder);
  } catch (error) {
    // Why: The folder has content or does not exist, so there is nothing to do.
  }
}

module.exports = { copyTree, checkEntryExists, removeEmptyFolder, removeFile, removeTree };
