"use strict";

// Summary: SvgLinks (Adapter) keeps the links from image file ids to original SVG files in `<Board Folder>/svg-links.json`.
// Spec: IMPS-404, IMPS-405, IMPS-548, IMPS-537, IMPS-426, IMPS-413
// Why: The Board Server stores a link as data and never opens the linked path (ADR-016); only the MCP Server reads it.
// Why: The store reads its path through `pathsOf()` at each write, so a renamed Board Folder is used at once (ADR-013).

const crypto = require("crypto");
const fs = require("fs");
const { keepBrokenFile, readVersionedJson, writeFileAtomic } = require("./board-folder-file-store");

const SVG_LINKS_FILE_VERSION = 1;
const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const MAX_LINK_PATH_CHARS = 4096;

// Summary: fileIdOfDataUrl shall return the SHA-1 (hex) of the dataURL text, as the Page names a placed image file.
// Spec: IMPS-404
// @purity pure
function fileIdOfDataUrl(dataUrl) {
  return crypto.createHash("sha1").update(String(dataUrl), "utf8").digest("hex");
}

// Summary: isPlacedFileId shall be true when the file id of a placed import equals the SHA-1 of its dataURL.
// Spec: IMPS-404, IMPS-405
// @purity pure
function isPlacedFileId(fileId, dataUrl) {
  return typeof fileId === "string" && typeof dataUrl === "string" && fileIdOfDataUrl(dataUrl) === fileId;
}

// Summary: linkRecord shall return the stored form of a link, or null for a link that breaks the form of 5.4.
// Spec: IMPS-548
// @purity pure
function linkRecord(link, createdMs) {
  if (!link || typeof link !== "object") return null;
  if (typeof link.path !== "string" || link.path.length === 0 || link.path.length > MAX_LINK_PATH_CHARS) return null;
  if (typeof link.sha256 !== "string" || !SHA256_PATTERN.test(link.sha256)) return null;
  if (!Number.isInteger(link.sizeBytes) || link.sizeBytes < 0) return null;
  return { path: link.path, sha256: link.sha256, sizeBytes: link.sizeBytes, createdMs };
}

// Summary: linkMap shall return the good links of a parsed `svg-links.json` as a Map.
// @purity pure
function linkMap(data) {
  const links = new Map();
  const raw = data && data.originalSvgFiles && typeof data.originalSvgFiles === "object" ? data.originalSvgFiles : {};
  for (const [fileId, link] of Object.entries(raw)) {
    const createdMs = link && Number.isFinite(link.createdMs) ? link.createdMs : 0;
    const record = FILE_ID_PATTERN.test(fileId) ? linkRecord(link, createdMs) : null;
    if (record) links.set(fileId, record);
  }
  return links;
}

// Summary: createSvgLinks shall read `svg-links.json` once and return { add, of, pruneTo, size, takeWarnings }.
// Spec: IMPS-548, IMPS-537, IMPS-413, IMPS-346
// Why: A broken file is kept as `.broken-<ms>` with a warning, and the export keeps the PNG (10 of the architecture).
// Why: The file is made only by the first `add`, so a Board with no import has none (FR-203).
// @purity non-pure
function createSvgLinks(pathsOf, nowMs = Date.now) {
  const warnings = [];
  const initial = readVersionedJson(pathsOf().svgLinks, SVG_LINKS_FILE_VERSION);
  if (initial.broken) {
    const keptAs = keepBrokenFile(pathsOf().svgLinks, nowMs());
    warnings.push(`svg-links.json could not be read (${initial.broken}); kept as ${keptAs}`);
  }
  let links = linkMap(initial.data);

  // @purity non-pure
  function writeLinks(next) {
    writeFileAtomic(pathsOf().svgLinks, JSON.stringify({ formatVersion: SVG_LINKS_FILE_VERSION, originalSvgFiles: Object.fromEntries(next) }));
    links = next;
  }

  return Object.freeze({
    // Summary: add shall store the link of one placed import and write the file; a bad link is refused with false.
    // Spec: IMPS-548
    // @purity non-pure
    add(fileId, link) {
      const record = typeof fileId === "string" && FILE_ID_PATTERN.test(fileId) ? linkRecord(link, nowMs()) : null;
      if (!record) return false;
      const next = new Map(links);
      next.set(fileId, record);
      writeLinks(next);
      return true;
    },
    // Summary: linksOf shall return the links of the given file ids, for the Control API reply of an SVG export only.
    // Spec: IMPS-426
    // @purity semi-pure-mutable
    linksOf(fileIds) {
      const found = [];
      for (const fileId of new Set(fileIds)) {
        const link = links.get(fileId);
        if (link) found.push({ fileId, path: link.path, sha256: link.sha256, sizeBytes: link.sizeBytes });
      }
      return found;
    },
    // Summary: pruneTo shall drop every link whose file id no Element holds, and write the file when one went.
    // Spec: IMPS-413
    // @purity non-pure
    pruneTo(fileIdsInUse) {
      const inUse = new Set(fileIdsInUse);
      const next = new Map([...links].filter(([fileId]) => inUse.has(fileId)));
      if (next.size === links.size) return 0;
      const dropped = links.size - next.size;
      if (next.size === 0 && !fs.existsSync(pathsOf().svgLinks)) {
        links = next;
        return dropped;
      }
      writeLinks(next);
      return dropped;
    },
    // @purity semi-pure-mutable
    size() {
      return links.size;
    },
    // @purity non-pure
    takeWarnings() {
      return warnings.splice(0, warnings.length);
    },
  });
}

module.exports = { createSvgLinks, fileIdOfDataUrl, isPlacedFileId };
