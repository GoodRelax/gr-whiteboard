"use strict";

// Summary: CertLifetime (Entity) holds the end of LAN mode and the deprecated years of its keys, as rules with no I/O.
// Spec: 5.1 caNotAfter, 5.1 certDeprecatedFrom, ADR-55, R-314
// Why: cert.js (Adapter), setup.js, server-start.js and ensure-server.js (Use Case) read the same dates; a Use Case
// imports no Adapter, so the dates live in this Entity.

// Spec: 5.1 caNotAfter, FR-155
const CA_NOT_AFTER_MS = Date.parse("2035-12-31T23:59:59Z");
// Spec: 5.1 certDeprecatedFrom, FR-1219, FR-1220, ADR-55, R-314
// Why: From this time to `caNotAfter`, NIST IR 8547 deprecates the keys of LAN mode, and the user hears it at each start of LAN mode.
const CERT_DEPRECATED_FROM_MS = Date.parse("2031-01-01T00:00:00Z");

// Summary: isLanModeEndedAt shall be true when `nowMs` lies after `caNotAfter`, the end of LAN mode.
// Spec: FR-1214, FR-1216, FR-1218, ADR-55, R-314
// @purity pure
function isLanModeEndedAt(nowMs) {
  return nowMs > CA_NOT_AFTER_MS;
}

// Summary: isCertDeprecatedAt shall be true from `certDeprecatedFrom` until `caNotAfter`, both included.
// Spec: FR-1219, ADR-55, R-314
// @purity pure
function isCertDeprecatedAt(nowMs) {
  return nowMs >= CERT_DEPRECATED_FROM_MS && !isLanModeEndedAt(nowMs);
}

module.exports = { CA_NOT_AFTER_MS, CERT_DEPRECATED_FROM_MS, isCertDeprecatedAt, isLanModeEndedAt };
