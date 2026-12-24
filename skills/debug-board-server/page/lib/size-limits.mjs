// Summary: SizeLimits (Entity) shall hold the size limits of the Board that the Page checks before it sends, and the byte counts of UTF-8.
// Spec: FR-083, FR-795, FR-796, FR-1008, FR-1014, FR-1045, 5.1

const MB = 1024 * 1024;
// Why: One UTF-16 unit takes at most three UTF-8 bytes (a pair of units, four bytes, is one character of two units).
export const MAX_UTF8_BYTES_PER_UTF16_UNIT = 3;
// Why: One character takes at most four UTF-8 bytes, so a file above four bytes per allowed character has too many characters for sure.
export const MAX_UTF8_BYTES_PER_CHARACTER = 4;
// Why: 5.2 allows a body of at most 8 MB for `elements` and 40 MB for `files`.
export const ELEMENTS_BODY_BYTES = 8 * MB;
export const FILES_BODY_BYTES = 40 * MB;
// Spec: FR-083
export const MAX_DATA_URL_CHARS = 8 * MB;
// Why: Base64 writes three bytes as four characters, so the picture of a data URL of 8 MB has about 6 MB.
export const MAX_PICTURE_BYTES = (MAX_DATA_URL_CHARS * 3) / 4;
// Spec: FR-1045
export const MAX_POINTS = 50000;
// Spec: FR-1008, FR-795, FR-796, FR-1014
export const PASTE_LIMITS = Object.freeze({
  plainChars: 50000,
  figureChars: 5000000,
  sceneBytes: 64 * MB,
  elementBytes: ELEMENTS_BODY_BYTES,
});
