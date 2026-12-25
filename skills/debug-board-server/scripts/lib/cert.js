"use strict";

// Summary: Cert makes and checks the certificates of LAN mode: a small CA of this plugin signs the server certificate.
// Spec: FR-047, FR-155, FR-156, FR-158
// Why: The CA may sign only for localhost, 127.0.0.0/8, and the private networks (nameConstraints, R-040), so the user
// trusts it once and a new LAN address needs only a new server certificate. Node makes the keys; node-forge signs.

const crypto = require("crypto");
const fs = require("fs");
const { keepBrokenFile, uniqueTempPathOf, writeFileAtomic, writeSecretFile } = require("./data-files");

// Spec: 5.1 serverCertValidityDays, FR-558
// Why: Browsers refuse server certificates that are valid for longer than 398 days.
const SERVER_CERT_VALIDITY_DAYS = 397;
// Spec: 5.1 serverCertRenewDays, FR-156, FR-861
const SERVER_CERT_RENEW_DAYS = 7;
// Spec: 5.1 caKeyBits, 5.1 caNotAfter, ADR-55, FR-155, R-314
// Why: NIST IR 8547 disallows every RSA signature after 2035 (R8), and node-forge signs RSA only. `caNotAfter` is also the end of LAN mode.
const CA_KEY_BITS = 3072;
const CA_NOT_AFTER_MS = Date.parse("2035-12-31T23:59:59Z");
// Spec: 5.1 certDeprecatedFrom, FR-1219, FR-1220, ADR-55, R-314
// Why: From this time to `caNotAfter`, NIST IR 8547 deprecates the keys of LAN mode, and the user hears it at each start of LAN mode.
const CERT_DEPRECATED_FROM_MS = Date.parse("2031-01-01T00:00:00Z");
// Spec: 5.1 serverCertKeyBits, FR-558, ADR-55
// Why: The certificate never outlives the CA nor `caNotAfter` (FR-558), so the key of 2048 bits ends at the end of 2035 at the latest.
const SERVER_CERT_KEY_BITS = 2048;
// Spec: IMPS-541
const CERT_INFO_VERSION = 2;
const CA_NAME = "gr-whiteboard local CA";
const SERVER_NAME = "gr-whiteboard board";
// Why: The CA may sign only for these networks (R-040); each entry is [address, mask].
const PERMITTED_NETWORKS = Object.freeze([
  ["127.0.0.0", "255.0.0.0"],
  ["10.0.0.0", "255.0.0.0"],
  ["172.16.0.0", "255.240.0.0"],
  ["192.168.0.0", "255.255.0.0"],
]);
const PERMITTED_HOSTS = Object.freeze(["localhost"]);

// @purity pure
function ipToNumber(ip) {
  return ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
}

// Summary: isPermittedAddress shall be true for an IPv4 address inside one of PERMITTED_NETWORKS.
// Why: An address outside the name constraints would make the whole server certificate invalid.
// Spec: FR-860
// @purity pure
function isPermittedAddress(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const value = ipToNumber(ip);
  return PERMITTED_NETWORKS.some(([net, mask]) => {
    // @purity pure
    const size = 2 ** 32 - ipToNumber(mask);
    return Math.floor(value / size) === Math.floor(ipToNumber(net) / size);
  });
}

// @purity pure
function ipBytes(ip) {
  return String.fromCharCode(...ip.split(".").map(Number));
}

// Summary: nameConstraints shall return the nameConstraints extension of RFC 5280 4.2.1.10 with permitted subtrees only.
// @purity pure
function nameConstraints(forge) {
  const { asn1 } = forge;
  const subtree = (generalName) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [generalName]);
  const subtrees = [
    ...PERMITTED_HOSTS.map((host) => subtree(asn1.create(asn1.Class.CONTEXT_SPECIFIC, 2, false, host))),
    ...PERMITTED_NETWORKS.map(([net, mask]) => subtree(asn1.create(asn1.Class.CONTEXT_SPECIFIC, 7, false, ipBytes(net) + ipBytes(mask)))),
  ];
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, subtrees),
  ]);
}

// Summary: addedDays shall return the time `days` calendar days after `timeMs`, in UTC.
// Why: R3 asks for date arithmetic without a fixed number of milliseconds a day.
// @purity pure
function addedDays(timeMs, days) {
  const date = new Date(timeMs);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

// @purity semi-pure-mutable
function newKey(forge, keyBits) {
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: keyBits });
  const keyPem = privateKey.export({ type: "pkcs1", format: "pem" });
  return { keyPem, forgeKey: forge.pki.privateKeyFromPem(keyPem) };
}

// Summary: newSerial shall return a positive serial number of 16 bytes whose first hex digit is below 8.
// Why: An even number of hex digits reads back from the certificate as the same text, and setup compares it (FR-156).
// @purity semi-pure-mutable
function newSerial() {
  return `1${crypto.randomBytes(16).toString("hex").slice(1)}`;
}

// Summary: isCaValidAt shall be true while the CA which ends at `caNotAfterMs` is still valid at `nowMs`.
// Why: A CA of an earlier version (RSA 2048, 3650 days) stays valid until it ends (ADR-55, FR-1203).
// Spec: FR-155, ADR-55
// @purity pure
function isCaValidAt(caNotAfterMs, nowMs) {
  return Number.isFinite(caNotAfterMs) && caNotAfterMs > nowMs;
}

// Summary: isLanModeEnded shall be true when `nowMs` lies after `caNotAfter`, the end of LAN mode.
// Spec: FR-1214, FR-1216, FR-1218, ADR-55, R-314
// @purity pure
function isLanModeEnded(nowMs) {
  return nowMs > CA_NOT_AFTER_MS;
}

// Summary: isCertDeprecatedAt shall be true from `certDeprecatedFrom` until `caNotAfter`, both included.
// Spec: FR-1219, ADR-55, R-314
// @purity pure
function isCertDeprecatedAt(nowMs) {
  return nowMs >= CERT_DEPRECATED_FROM_MS && !isLanModeEnded(nowMs);
}

// Summary: serverCertNotAfter shall return the end of a server certificate made at `nowMs`: the earliest of
// `serverCertValidityDays` later, the end of the CA which signs it, and `caNotAfter`.
// Why: A server certificate cannot work after its CA ends, and FR-156 then makes a new one before that end. A CA of 0.7.x ends
// in 2036, after `caNotAfter`, so `caNotAfter` caps the certificate too (R-314).
// Spec: FR-558, FR-156, ADR-55
// @purity pure
function serverCertNotAfter(nowMs, caNotAfterMs) {
  const plannedEnd = addedDays(nowMs, SERVER_CERT_VALIDITY_DAYS);
  const latestMs = Math.min(caNotAfterMs, CA_NOT_AFTER_MS);
  return plannedEnd.getTime() > latestMs ? new Date(latestMs) : plannedEnd;
}

// Summary: createBoardCa shall make the CA of this plugin (R-040): RSA with `caKeyBits`, valid until `caNotAfter`.
// Why: Its name has a random part, so two computers never share a CA name.
// Spec: FR-155, ADR-55, R-314
// @purity semi-pure-mutable
function createBoardCa(forge, { nowMs }) {
  const { keyPem, forgeKey } = newKey(forge, CA_KEY_BITS);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);
  cert.serialNumber = newSerial();
  cert.validity.notBefore = addedDays(nowMs, -1);
  cert.validity.notAfter = new Date(CA_NOT_AFTER_MS);
  const subject = [{ name: "commonName", value: `${CA_NAME} ${crypto.randomBytes(3).toString("hex")}` }];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([
    { name: "basicConstraints", cA: true, pathLenConstraint: 0, critical: true },
    { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
    { id: "2.5.29.30", critical: true, value: nameConstraints(forge) },
    { name: "subjectKeyIdentifier" },
  ]);
  cert.sign(forgeKey, forge.md.sha256.create());
  return { caCertPem: forge.pki.certificateToPem(cert), caKeyPem: keyPem, serial: cert.serialNumber };
}

// Summary: createServerCert shall make the server certificate for localhost, 127.0.0.1, and the LAN addresses inside
// the name constraints, signed by the CA; `certPem` holds the server certificate and then the CA (the chain).
// Spec: FR-558, FR-860, IMPS-541, FR-562
// @purity semi-pure-mutable
function createServerCert(forge, { caCertPem, caKeyPem, lanAddresses, nowMs }) {
  const ca = forge.pki.certificateFromPem(caCertPem);
  const caKey = forge.pki.privateKeyFromPem(caKeyPem);
  const { keyPem, forgeKey } = newKey(forge, SERVER_CERT_KEY_BITS);
  const certAddresses = lanAddresses.filter(isPermittedAddress);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);
  cert.serialNumber = newSerial();
  cert.validity.notBefore = addedDays(nowMs, -1);
  cert.validity.notAfter = serverCertNotAfter(nowMs, ca.validity.notAfter.getTime());
  cert.setSubject([{ name: "commonName", value: SERVER_NAME }]);
  cert.setIssuer(ca.subject.attributes);
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, keyEncipherment: true, critical: true },
    { name: "extKeyUsage", serverAuth: true },
    { name: "subjectKeyIdentifier" },
    { name: "authorityKeyIdentifier", keyIdentifier: ca.generateSubjectKeyIdentifier().getBytes() },
    {
      name: "subjectAltName",
      altNames: [
        { type: 2, value: "localhost" },
        { type: 7, ip: "127.0.0.1" },
        ...certAddresses.map((ip) => ({ type: 7, ip })),
      ],
    },
  ]);
  cert.sign(caKey, forge.md.sha256.create());
  return {
    certPem: forge.pki.certificateToPem(cert) + caCertPem,
    keyPem,
    info: { formatVersion: CERT_INFO_VERSION, lanAddresses, certAddresses, caSerial: ca.serialNumber, createdMs: nowMs, notAfterMs: cert.validity.notAfter.getTime() },
  };
}

// Summary: saveBoardCa shall write a new CA, after it keeps each CA file that is already there under another name.
// Spec: FR-155, FR-1042, IMPS-594
// Why: The user may have trusted the old CA on an iPad, so its files are never written over.
// @purity non-pure
function saveBoardCa(paths, ca, nowMs) {
  for (const filePath of [paths.caKey, paths.ca]) {
    if (fs.existsSync(filePath)) keepBrokenFile(filePath, nowMs);
  }
  writeSecretFile(paths.caKey, ca.caKeyPem, uniqueTempPathOf(paths.caKey));
  writeFileAtomic(paths.ca, ca.caCertPem, uniqueTempPathOf(paths.ca));
}

// Summary: isCertPairMismatched shall be true when the files read as a certificate, a private key, and a CA, and the key does not fit the
// first certificate of `certPem`, or the CA did not issue and sign that certificate.
// Spec: FR-156, FR-998
// Why: Two runs of setup side by side could leave the key of one run beside the certificate of the other, or a certificate of
// another CA (R4 race, review N No 1); such files are no certificate that LAN mode may use. A file that does not read is a case of
// its own: the reads of the Board Server name it.
// @purity semi-pure-mutable
function isCertPairMismatched(certPem, keyPem, caPem) {
  let cert;
  let key;
  let ca;
  try {
    cert = new crypto.X509Certificate(certPem);
    key = crypto.createPrivateKey(keyPem);
    ca = new crypto.X509Certificate(caPem);
  } catch (error) {
    return false;
  }
  return !cert.checkPrivateKey(key) || !cert.checkIssued(ca) || !cert.verify(ca.publicKey);
}

// Summary: certAddressesOf shall return the IPv4 addresses that the first certificate of `certPem` names (subjectAltName).
// Spec: FR-859, FR-860
// @purity semi-pure-mutable
function certAddressesOf(certPem) {
  const names = new crypto.X509Certificate(certPem).subjectAltName || "";
  return names.split(/,\s*/).filter((name) => name.startsWith("IP Address:")).map((name) => name.slice("IP Address:".length))
    .filter((address) => /^\d{1,3}(\.\d{1,3}){3}$/.test(address));
}

// Summary: isCertUsable shall be true when the certificate comes from this CA, names every LAN address, and does not end soon.
// Spec: FR-156
// Why: A `cert-info.json` with no `formatVersion` reads as version 1 (R-277), and the migration turns that version into this one (FR-1019).
// @purity pure
function isCertUsable(info, lanAddresses, nowMs, caSerial) {
  if (!info || !Array.isArray(info.lanAddresses)) return false;
  if (info.formatVersion !== CERT_INFO_VERSION) return false;
  if (caSerial !== undefined && info.caSerial !== caSerial) return false;
  if (!(info.notAfterMs > addedDays(nowMs, SERVER_CERT_RENEW_DAYS).getTime())) return false;
  return lanAddresses.every((address) => info.lanAddresses.includes(address));
}

module.exports = {
  CA_KEY_BITS, CA_NOT_AFTER_MS, CERT_DEPRECATED_FROM_MS, CERT_INFO_VERSION, PERMITTED_NETWORKS, SERVER_CERT_KEY_BITS, addedDays, certAddressesOf,
  isCaValidAt, isCertDeprecatedAt, isCertPairMismatched, isCertUsable, isLanModeEnded, createBoardCa, createServerCert, isPermittedAddress, saveBoardCa,
  serverCertNotAfter,
};
