"use strict";

// Summary: Reads the tracked files and the uncommitted changes from git, and reads and writes the text of one file byte for byte.

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const CLOSED_FOLDERS = Object.freeze(["node_modules", ".git", "temp"]);
const REGULAR_FILE_MODE = /^100/;

class RepoError extends Error {}

// @purity semi-pure-mutable
function runGit(root, args) {
  // Why: A git hook sets these variables, and then git would answer for another repository; the lock variable keeps git status read-only.
  const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, ...rest } = process.env;
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"], env: { ...rest, GIT_OPTIONAL_LOCKS: "0" } });
  } catch (error) {
    throw new RepoError(`git ${args[0]} failed in ${root}: ${String(error.stderr || error.message).trim()}`);
  }
}

// @purity semi-pure-mutable
function checkTopFolder(root) {
  // Why: In a plain folder inside another repository, git would name the files of the outer repository.
  if (runGit(root, ["rev-parse", "--show-prefix"]).trim() !== "") throw new RepoError(`${root} is not the top folder of a git repository`);
}

// @purity pure
function isOpenPath(filePath) {
  return !filePath.split("/").some((part) => CLOSED_FOLDERS.includes(part.toLowerCase()));
}

// @purity pure
function parseStagedList(output) {
  const paths = new Set();
  for (const record of output.split("\0")) {
    const tab = record.indexOf("\t");
    if (tab > 0 && REGULAR_FILE_MODE.test(record) && isOpenPath(record.slice(tab + 1))) paths.add(record.slice(tab + 1));
  }
  return [...paths].sort();
}

// @purity semi-pure-mutable
function listTracked(root) {
  return parseStagedList(runGit(root, ["ls-files", "-s", "-z"]));
}

// @purity pure
function parseStatus(output) {
  return output.split("\0").filter((record) => record !== "").map((record) => record.slice(3));
}

// @purity semi-pure-mutable
function listDirty(root) {
  return parseStatus(runGit(root, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=no"]));
}

// @purity pure
function decodeText(bytes) {
  const isWide = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe;
  const encoding = isWide ? "utf16le" : "utf8";
  const text = bytes.toString(encoding);
  // Why: A text that does not encode back to the same bytes would lose bytes on --write.
  if (!Buffer.from(text, encoding).equals(bytes) || text.includes("\0")) return null;
  return { text, encoding };
}

// @purity semi-pure-mutable
function readFile(root, filePath) {
  const full = path.join(root, filePath);
  const stat = fs.lstatSync(full, { throwIfNoEntry: false });
  if (stat === undefined || !stat.isFile()) return null;
  const decoded = decodeText(fs.readFileSync(full));
  return decoded === null ? null : { path: filePath, ...decoded };
}

// @purity non-pure
function writeFile(root, file, text) {
  fs.writeFileSync(path.join(root, file.path), Buffer.from(text, file.encoding));
}

module.exports = { RepoError, checkTopFolder, decodeText, listDirty, listTracked, parseStagedList, parseStatus, readFile, writeFile };
