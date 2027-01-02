// Summary: CertLifetime (Entity) shall tell the years in which the certificates of LAN mode are deprecated, and the end of LAN mode.
// Spec: FR-1220, FR-1221, IMPS-730
// Why: Copies of the values of 5.1: the Page compares its own clock with them, and the Board Server sends no new field. The Page runs
// on the computer of the Board Server, so both read the same clock (FR-154).

// Spec: 5.1 certDeprecatedFrom, 5.1 caNotAfter, IMPS-730, R-314
const CERT_DEPRECATED_FROM_MS = Date.parse("2031-01-01T00:00:00Z");
const CA_NOT_AFTER_MS = Date.parse("2035-12-31T23:59:59Z");

// Summary: isLanModeEndedAt shall be true when `nowMs` lies after `caNotAfter`, the end of LAN mode.
// Spec: FR-1221, IMPS-730
// @purity pure
export function isLanModeEndedAt(nowMs) {
  return nowMs > CA_NOT_AFTER_MS;
}

// Summary: isCertDeprecatedAt shall be true from `certDeprecatedFrom` until `caNotAfter`, both included.
// Spec: FR-1220, IMPS-730
// @purity pure
export function isCertDeprecatedAt(nowMs) {
  return nowMs >= CERT_DEPRECATED_FROM_MS && !isLanModeEndedAt(nowMs);
}
