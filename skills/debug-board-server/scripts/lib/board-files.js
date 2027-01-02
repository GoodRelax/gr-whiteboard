"use strict";

// Summary: BoardFiles (Entity) checks the image files that Pages put on the Board, as pure functions.
// Spec: FR-080, FR-083, FR-084, FR-453

// Why: SVG is left out, because an SVG file can hold scripts and links.
const IMAGE_TYPES = Object.freeze(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const FILE_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
// Why: The limit counts the characters of the dataURL; Base64 holds 3 bytes in 4 characters, so this is about 6 MB of picture.
const MAX_FILE_CHARS = 8 * 1024 * 1024;
const MAX_TOTAL_CHARS = 200 * 1024 * 1024;
// Spec: FR-453
// Why: The codes are the values of `reason` that the glossary row TRM-145 names; the Page shows a wording for each.
const REFUSAL_REASONS = Object.freeze({ typeNotAllowed: "typeNotAllowed", tooLarge: "tooLarge", noRoom: "noRoom", broken: "broken" });

// Summary: parsedImageFile shall return { file } with the known fields of a file that FR-083 takes, otherwise { reason } with a code of TRM-145.
// Spec: FR-083, FR-453
// @purity pure
function parsedImageFile(file) {
  if (!file || typeof file !== "object") return { reason: REFUSAL_REASONS.broken };
  if (typeof file.id !== "string" || !FILE_ID_PATTERN.test(file.id)) return { reason: REFUSAL_REASONS.broken };
  if (!IMAGE_TYPES.includes(file.mimeType)) return { reason: REFUSAL_REASONS.typeNotAllowed };
  if (typeof file.dataURL !== "string" || !file.dataURL.startsWith(`data:${file.mimeType};base64,`)) return { reason: REFUSAL_REASONS.broken };
  if (file.dataURL.length > MAX_FILE_CHARS) return { reason: REFUSAL_REASONS.tooLarge };
  const kept = { id: file.id, mimeType: file.mimeType, dataURL: file.dataURL };
  // Why: A file with no time of making keeps no `created`, because 0 would read as a time (OMPV).
  if (Number.isFinite(file.created)) kept.created = file.created;
  return { file: Object.freeze(kept) };
}

// @purity pure
function totalChars(files) {
  let sum = 0;
  for (const file of files.values()) sum += file.dataURL.length;
  return sum;
}

// Summary: addFiles shall add the new files of `list` that FR-083 takes to `files` (a Map of id to file) within the total limit,
// and return { added, rejected: [{ id, reason }] }.
// Why: A file id is the hash of the picture, so a known id is the same picture and is skipped.
// Spec: FR-083, FR-453
// @purity non-pure
function addFiles(files, list) {
  const added = [];
  const rejected = [];
  let total = totalChars(files);
  for (const raw of Array.isArray(list) ? list : []) {
    const parsed = parsedImageFile(raw);
    const id = raw && typeof raw.id === "string" ? raw.id.slice(0, 128) : "";
    if (!parsed.file) {
      rejected.push({ id, reason: parsed.reason });
      continue;
    }
    if (files.has(parsed.file.id)) continue;
    if (total + parsed.file.dataURL.length > MAX_TOTAL_CHARS) {
      rejected.push({ id, reason: REFUSAL_REASONS.noRoom });
      continue;
    }
    files.set(parsed.file.id, parsed.file);
    total += parsed.file.dataURL.length;
    added.push(parsed.file);
  }
  return { added, rejected };
}

module.exports = { parsedImageFile, addFiles, totalChars, IMAGE_TYPES, MAX_FILE_CHARS, MAX_TOTAL_CHARS, REFUSAL_REASONS };
