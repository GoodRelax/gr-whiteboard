"use strict";

// Summary: Tests of the secret files: the private keys and the CA of LAN mode, and the Token of a Board, each in its own temporary folder.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { lanFolderPaths } = require("../../skills/debug-board-server/scripts/lib/board-folder");
const { saveBoardCa } = require("../../skills/debug-board-server/scripts/lib/cert");
const { loadOrCreateToken, protectSecretFile, writeSecretFile } = require("../../skills/debug-board-server/scripts/lib/board-folder-file-store");

const OWNER_ONLY = 0o600;
const HAS_FILE_MODES = process.platform !== "win32";

// @purity non-pure
function makeFolder(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbc-cert-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

// @purity semi-pure-mutable
function readText(filePath) {
  return fs.readFileSync(filePath, "utf8");
}

// Summary: tokenFileWithToken shall make the Token file of a Board in a new folder and return the file and its Token.
// @purity non-pure
function tokenFileWithToken(t) {
  const file = path.join(makeFolder(t), "token.txt");
  return { file, token: loadOrCreateToken(file) };
}

// Spec: FR-155, FR-860, FR-1041, IMPS-593
test("given an old temporary file, when a private key is written, then the key file has the rights of its owner only and the temporary file is gone", (t) => {
  const file = path.join(makeFolder(t), "ca-key.pem");
  fs.writeFileSync(`${file}.tmp`, "left over");
  const write = t.mock.method(fs, "writeFileSync");
  writeSecretFile(file, "KEY");
  assert.deepEqual(write.mock.calls.map((call) => call.arguments[2].mode), [OWNER_ONLY]);
  assert.equal(readText(file), "KEY");
  assert.equal(fs.existsSync(`${file}.tmp`), false);
  if (HAS_FILE_MODES) assert.equal(fs.statSync(file).mode & 0o777, OWNER_ONLY);
});

// Spec: FR-155, FR-1041, IMPS-593
test("given a key file of an earlier version, when the file is protected, then the rights of other users are gone", (t) => {
  const file = path.join(makeFolder(t), "key.pem");
  fs.writeFileSync(file, "KEY");
  const chmod = t.mock.method(fs, "chmodSync");
  protectSecretFile(file);
  assert.deepEqual(chmod.mock.calls.map((call) => call.arguments), [[file, OWNER_ONLY]]);
  if (HAS_FILE_MODES) assert.equal(fs.statSync(file).mode & 0o777, OWNER_ONLY);
});

// Spec: FR-155, FR-1041, IMPS-593
test("given no key file, when the missing file is protected, then no error comes and no rights change", (t) => {
  const chmod = t.mock.method(fs, "chmodSync");
  protectSecretFile(path.join(makeFolder(t), "missing.pem"));
  assert.deepEqual(chmod.mock.calls.map((call) => call.arguments), []);
});

// Spec: FR-045, IMPS-420, FR-1041, IMPS-593
test("given no Token file, when the Token of a Board is made, then the file is written for its owner only", (t) => {
  const file = path.join(makeFolder(t), "token.txt");
  const write = t.mock.method(fs, "writeFileSync");
  loadOrCreateToken(file);
  assert.deepEqual(write.mock.calls.map((call) => call.arguments[2].mode), [OWNER_ONLY]);
});

// Spec: FR-045, IMPS-420, FR-1041, IMPS-593
test("given a Token file that an earlier run wrote, when the Token is read again, then the Token stays the same and the file is for its owner only", (t) => {
  const { file, token } = tokenFileWithToken(t);
  const chmod = t.mock.method(fs, "chmodSync");
  assert.equal(loadOrCreateToken(file), token);
  assert.deepEqual(chmod.mock.calls.map((call) => call.arguments), [[file, OWNER_ONLY]]);
  if (HAS_FILE_MODES) assert.equal(fs.statSync(file).mode & 0o777, OWNER_ONLY);
});

// Spec: FR-045, FR-1041, IMPS-593
test("given a disk that takes no rights, when the Token is read again, then the same Token comes back", (t) => {
  const { file, token } = tokenFileWithToken(t);
  t.mock.method(fs, "chmodSync", () => { throw Object.assign(new Error("EPERM"), { code: "EPERM" }); });
  assert.equal(loadOrCreateToken(file), token, "a disk that takes no rights stops no Board");
});

// Spec: FR-155, FR-1042, IMPS-594
test("given the files of an old CA, when a new CA is saved, then the old files stay under another name", (t) => {
  const paths = lanFolderPaths(makeFolder(t));
  const ca = { caKeyPem: "NEW KEY", caCertPem: "NEW CA" };
  fs.writeFileSync(paths.ca, "OLD CA");
  saveBoardCa(paths, ca, 7000);
  assert.deepEqual([readText(paths.caKey), readText(paths.ca), readText(`${paths.ca}.broken-7000`)], ["NEW KEY", "NEW CA", "OLD CA"]);
  assert.equal(fs.readdirSync(paths.folder).length, 3);
});

// Summary: realForge shall return node-forge of the skill folder, or null when the folder has none.
// @purity semi-pure-mutable
function realForge() {
  try {
    return require(require.resolve("node-forge", { paths: [path.join(__dirname, "..", "..", "skills", "debug-board-server")] }));
  } catch (error) {
    return null;
  }
}

// Spec: SCN-617, UC-9.OK, FR-558
test("SCN-617: A server certificate ends no later than the CA", { skip: realForge() === null && "needs node-forge in the skill folder" }, () => {
  const forge = realForge();
  const { SERVER_CERT_KEY_BITS, createBoardCa, createServerCert } = require("../../skills/debug-board-server/scripts/lib/cert");
  const { CA_NOT_AFTER_MS } = require("../../skills/debug-board-server/scripts/lib/cert-lifetime");
  const nowMs = CA_NOT_AFTER_MS - 100 * 24 * 60 * 60 * 1000;
  const ca = createBoardCa(forge, { nowMs });
  const made = createServerCert(forge, { caCertPem: ca.caCertPem, caKeyPem: ca.caKeyPem, lanAddresses: ["192.168.0.2"], nowMs });
  const cert = forge.pki.certificateFromPem(made.certPem);
  assert.equal(cert.publicKey.n.bitLength(), SERVER_CERT_KEY_BITS);
  assert.equal(cert.validity.notAfter.getTime(), forge.pki.certificateFromPem(ca.caCertPem).validity.notAfter.getTime());
  assert.equal(made.certSettings.notAfterMs, CA_NOT_AFTER_MS);
});

// Section: the reads of a start of LAN mode (readLanStart, 4.4.14)

const { readLanStart } = require("../../skills/debug-board-server/scripts/lib/server-start");
const { dataRootPaths } = require("../../skills/debug-board-server/scripts/lib/board-folder");

// Summary: writeSelfSignedLan shall write a self-signed certificate that ends at `notAfterMs` as the server certificate and the CA of `lan/`.
// @purity non-pure
function writeSelfSignedLan(dataRoot, notAfterMs) {
  const forge = realForge();
  const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keyPem = privateKey.export({ type: "pkcs1", format: "pem" });
  const forgeKey = forge.pki.privateKeyFromPem(keyPem);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.UTC(2026, 0, 1));
  cert.validity.notAfter = new Date(notAfterMs);
  cert.setSubject([{ name: "commonName", value: "localhost" }]);
  cert.setIssuer([{ name: "commonName", value: "localhost" }]);
  cert.setExtensions([{ name: "subjectAltName", altNames: [{ type: 2, value: "localhost" }, ...["127.0.0.1", "192.168.10.3"].map((ip) => ({ type: 7, ip }))] }]);
  cert.sign(forgeKey, forge.md.sha256.create());
  const lan = dataRootPaths(dataRoot).lan;
  fs.mkdirSync(path.dirname(lan.cert), { recursive: true });
  fs.writeFileSync(lan.cert, forge.pki.certificateToPem(cert));
  fs.writeFileSync(lan.key, keyPem);
  fs.writeFileSync(lan.ca, forge.pki.certificateToPem(cert));
}

const CA_END_MS = Date.parse("2035-12-31T23:59:59Z");

// Spec: SCN-413, FR-998, IMPS-553
test("SCN-413 (reads): given a Data Root with no folder lan/, when LAN mode starts, then the reads throw CertMissing", (t) => {
  assert.throws(() => readLanStart(makeFolder(t), Date.UTC(2027, 0, 1)), { code: "CertMissing", status: 409, message: "no certificate; run setup.js --prepares-lan-mode first" });
});

// Spec: SCN-643, FR-1218, IMPS-729
test("SCN-643 (reads): given the clock at 2036-01-01 and certificate files, when LAN mode starts, then the reads throw CertMissing with the text of IMPS-729", { skip: realForge() === null && "needs node-forge in the skill folder" }, (t) => {
  const root = makeFolder(t);
  writeSelfSignedLan(root, Date.UTC(2036, 5, 1));
  assert.throws(() => readLanStart(root, Date.parse("2036-01-01T00:00:00Z")), {
    code: "CertMissing", message: "LAN mode ended after 2035-12-31; the board works on this computer",
  });
});

// Spec: SCN-637, SCN-638, FR-1219, IMPS-726
test("SCN-637 and SCN-638 (reads): given good certificate files, when LAN mode starts, then the reads tell the deprecated years from 2031-01-01 until caNotAfter", { skip: realForge() === null && "needs node-forge in the skill folder" }, (t) => {
  const root = makeFolder(t);
  writeSelfSignedLan(root, CA_END_MS);
  const deprecatedOf = (iso) => readLanStart(root, Date.parse(iso)).isDeprecated;
  assert.deepEqual(["2030-12-31T23:59:59Z", "2031-01-01T00:00:00Z", "2031-06-01T00:00:00Z", "2035-12-31T23:59:58Z"].map(deprecatedOf), [false, true, true, true]);
  const read = readLanStart(root, Date.parse("2031-06-01T00:00:00Z"));
  assert.deepEqual([Buffer.isBuffer(read.tls.cert), Buffer.isBuffer(read.tls.key), Buffer.isBuffer(read.caDer)], [true, true, true]);
});

// Spec: FR-998, FR-156
// Why: Two runs of setup side by side could leave the key of one run beside the certificate of the other, or a CA file of another run
// (review N No 1); a Data Root with no CA file shows a link of the CA file that gives 404 (review N No 8).
test("given a key of another certificate, a CA file of another CA, or no CA file, when LAN mode starts, then the reads throw CertMissing", { skip: realForge() === null && "needs node-forge in the skill folder" }, (t) => {
  const otherKey = makeFolder(t);
  writeSelfSignedLan(otherKey, CA_END_MS);
  const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
  fs.writeFileSync(dataRootPaths(otherKey).lan.key, privateKey.export({ type: "pkcs1", format: "pem" }));
  assert.throws(() => readLanStart(otherKey, Date.UTC(2027, 0, 1)), { code: "CertMissing", message: /does not belong to the certificate/ });
  const otherCa = makeFolder(t);
  writeSelfSignedLan(otherCa, CA_END_MS);
  const elsewhere = makeFolder(t);
  writeSelfSignedLan(elsewhere, CA_END_MS);
  fs.copyFileSync(dataRootPaths(elsewhere).lan.ca, dataRootPaths(otherCa).lan.ca);
  assert.throws(() => readLanStart(otherCa, Date.UTC(2027, 0, 1)), { code: "CertMissing", message: /does not belong to the certificate/ });
  const noCa = makeFolder(t);
  writeSelfSignedLan(noCa, CA_END_MS);
  fs.rmSync(dataRootPaths(noCa).lan.ca);
  assert.throws(() => readLanStart(noCa, Date.UTC(2027, 0, 1)), { code: "CertMissing", message: "no CA file (ca.crt); run setup.js --prepares-lan-mode again" });
});

// Spec: FR-859, FR-860
test("given good certificate files, when LAN mode starts, then the reads give the addresses that the server certificate names", { skip: realForge() === null && "needs node-forge in the skill folder" }, (t) => {
  const root = makeFolder(t);
  writeSelfSignedLan(root, CA_END_MS);
  assert.deepEqual(readLanStart(root, Date.UTC(2027, 0, 1)).certAddresses, ["127.0.0.1", "192.168.10.3"]);
});

// Spec: FR-998
test("given a server certificate that has ended or a file that is no certificate, when LAN mode starts, then the reads throw CertMissing", { skip: realForge() === null && "needs node-forge in the skill folder" }, (t) => {
  const ended = makeFolder(t);
  writeSelfSignedLan(ended, Date.UTC(2027, 0, 1));
  assert.throws(() => readLanStart(ended, Date.UTC(2027, 5, 1)), { code: "CertMissing", message: /has ended/ });
  const broken = makeFolder(t);
  writeSelfSignedLan(broken, CA_END_MS);
  fs.writeFileSync(dataRootPaths(broken).lan.cert, "no certificate");
  assert.throws(() => readLanStart(broken, Date.UTC(2027, 0, 1)), { code: "CertMissing", message: /^cannot read the certificate files of LAN mode/ });
});
