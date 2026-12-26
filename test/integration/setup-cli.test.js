"use strict";

// Summary: Tests of setup.js as a child process, each with its own temporary Data Root, free ports, and no network (moved from test/unit, T-30).

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { lanAddresses } = require("../../skills/debug-board-server/scripts/lib/lan");
const { execFile } = require("child_process");

const SETUP = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "setup.js");
const OLD_NAMES = ["board.json", "ca-key.pem", "ca.crt", "cert.pem", "key.pem"];

// Summary: runSetup shall run setup.js with `args` and return the exit code and the JSON that it prints.
// @purity non-pure
function runSetup(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [SETUP, ...args], { encoding: "utf8", windowsHide: true }, (error, stdout) => {
      resolve({ code: error ? error.code : 0, json: JSON.parse(stdout) });
    });
  });
}

// @purity non-pure
function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wbc-setup-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// @purity non-pure
function makeOldBoard(root) {
  fs.mkdirSync(path.join(root, "board"));
  for (const name of OLD_NAMES) fs.writeFileSync(path.join(root, "board", name), `old ${name}`);
  fs.writeFileSync(path.join(root, "board", "board.json"), "{\"formatVersion\":1,\"elements\":[]}");
  fs.writeFileSync(path.join(root, "board", "token.txt"), "token-0123456789-abcdef\n");
}

// Why: setup.js finds this folder first, so no test asks npm. It reads every CA as a CA that ends at `caNotAfterMs`
// (default: far in the future), and it makes nothing.
// @purity non-pure
function makeFakeForge(t, caNotAfterMs = 8.64e15) {
  const folder = path.join(makeRoot(t), "forge");
  fs.mkdirSync(path.join(folder, "node_modules", "node-forge"), { recursive: true });
  const fakeCa = `({ serialNumber: "01", validity: { notAfter: new Date(${caNotAfterMs}) } })`;
  fs.writeFileSync(path.join(folder, "node_modules", "node-forge", "index.js"), `exports.pki = { certificateFromPem: () => ${fakeCa} };`);
  return folder;
}

// Summary: startAnswerer shall answer every request with `status` on a free port, and return the port.
// @purity non-pure
async function startAnswerer(t, status) {
  const server = http.createServer((incoming, response) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end("{\"formatVersion\":1}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return server.address().port;
}

// Why: A port that was free a moment ago, so no program of this computer answers on it.
// @purity non-pure
async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

// Summary: writeDirectLanData shall write the LAN files, token.txt, board.json, and cert-info.json of 0.7.x directly into the Data Root `root`.
// @purity non-pure
function writeDirectLanData(root) {
  for (const name of ["ca-key.pem", "ca.crt", "cert.pem", "key.pem"]) fs.writeFileSync(path.join(root, name), `old ${name}`);
  fs.writeFileSync(path.join(root, "token.txt"), "token-0123456789-abcdef\n");
  fs.writeFileSync(path.join(root, "board.json"), "{\"formatVersion\":1,\"elements\":[]}");
  const certSettings = { addresses: lanAddresses(os.networkInterfaces()), named: [], caSerial: "01", createdMs: 1, notAfterMs: Date.now() + 1e10 };
  fs.writeFileSync(path.join(root, "cert-info.json"), JSON.stringify(certSettings));
}

// Spec: FR-064, FR-1031, IMPS-581
test("given a 0.7.x data folder with LAN files in board/, when setup.js --checks-lan-mode runs, then it reports the usable certificate and changes nothing", async (t) => {
  const root = makeRoot(t);
  makeOldBoard(root);
  const certSettings = { addresses: lanAddresses(os.networkInterfaces()), named: [], caSerial: "01", createdMs: 1, notAfterMs: Date.now() + 1e10 };
  fs.writeFileSync(path.join(root, "board", "cert-info.json"), JSON.stringify(certSettings));
  const reply = await runSetup(["--checks-lan-mode", "--data-root", root, "--forge-dir", path.join(root, "forge")]);
  assert.deepEqual([reply.code, reply.json.isCertUsable, reply.json.isLanReady], [0, true, false]);
  assert.deepEqual(fs.readdirSync(root), ["board"]);
  assert.deepEqual(fs.readdirSync(path.join(root, "board")).sort(), [...OLD_NAMES, "cert-info.json", "token.txt"].sort());
});

// Spec: FR-064, FR-1031, IMPS-581
test("given LAN files of 0.7.x directly in the data folder, when setup.js --checks-lan-mode runs, then it finds the CA and changes nothing", async (t) => {
  const root = makeRoot(t);
  writeDirectLanData(root);
  const names = fs.readdirSync(root).sort();
  const checked = await runSetup(["--checks-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t)]);
  assert.deepEqual([checked.code, checked.json.isCertUsable, checked.json.hasCa], [0, true, true]);
  assert.deepEqual(fs.readdirSync(root).sort(), names);
});

// Spec: FR-653, FR-953
test("given LAN files of 0.7.x directly in the data folder, when setup.js --prepares-lan-mode runs, then the CA of 0.7.x is the CA of lan/", async (t) => {
  const root = makeRoot(t);
  writeDirectLanData(root);
  await runSetup(["--prepares-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t), "--control-port", String(await freePort())]);
  assert.equal(fs.readFileSync(path.join(root, "lan", "ca.crt"), "utf8"), "old ca.crt");
});

// Summary: makeLanCaRoot shall make a Data Root of 0.8.0 with the files ca.crt and ca-key.pem in lan/.
// @purity non-pure
function makeLanCaRoot(t) {
  const root = makeRoot(t);
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  fs.mkdirSync(path.join(root, "lan"));
  for (const name of ["ca.crt", "ca-key.pem"]) fs.writeFileSync(path.join(root, "lan", name), `ended ${name}`);
  return root;
}

// Spec: FR-155, ADR-55
test("given a CA that has ended, when setup.js --checks-lan-mode runs, then it reports no CA", async (t) => {
  const root = makeLanCaRoot(t);
  const ended = await runSetup(["--checks-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t, Date.now() - 1000)]);
  assert.deepEqual([ended.code, ended.json.hasCa], [0, false]);
});

// Spec: FR-155, ADR-55
test("given a CA that ends in the future, when setup.js --checks-lan-mode runs, then it reports the CA", async (t) => {
  const root = makeLanCaRoot(t);
  const valid = await runSetup(["--checks-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t)]);
  assert.deepEqual([valid.code, valid.json.hasCa], [0, true]);
});

// Spec: FR-064, FR-1031
test("given a Data Root that does not exist, when setup.js --checks-lan-mode runs, then it reports no CA and makes no data folder", async (t) => {
  const root = path.join(makeRoot(t), "not-there");
  const reply = await runSetup(["--checks-lan-mode", "--data-root", root]);
  assert.deepEqual([reply.code, reply.json.hasCa, reply.json.isCertUsable], [0, false, false]);
  assert.equal(fs.existsSync(root), false);
});

// Spec: SCN-462, GL-4, FR-1032, FR-1033, IMPS-582
for (const [program, status, code] of [["a Board Server of 0.7.x answers on the control port", 200, "ServerOutdated"], ["another program answers on the control port", 404, "PortInUse"]]) {
  test(`SCN-462: A start or a LAN setup while a program answers - ${program}`, async (t) => {
    const root = makeRoot(t);
    makeOldBoard(root);
    const port = await startAnswerer(t, status);
    const reply = await runSetup(["--prepares-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t), "--control-port", String(port)]);
    assert.deepEqual([reply.code, reply.json.errorCode, reply.json.step], [1, code, "migration"]);
    assert.deepEqual(fs.readdirSync(root), ["board"]);
  });
}

// Spec: SC-189, UC-9.OK, FR-953, IMPS-256, IMPS-539
test("SC-189: The first start after the update is LAN - setup.js --prepares-lan-mode migrates first, and the CA of 0.7.x stays the CA", async (t) => {
  const root = makeRoot(t);
  makeOldBoard(root);
  await runSetup(["--prepares-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t), "--control-port", String(await freePort())]);
  assert.ok(fs.existsSync(path.join(root, "board.migrated")));
  for (const name of ["ca.crt", "ca-key.pem"]) assert.equal(fs.readFileSync(path.join(root, "lan", name), "utf8"), `old ${name}`);
});

// Spec: SCN-473, UC-9.OK, FR-155, FR-1043, IMPS-595
test("SCN-473: A CA file which another program holds", async (t) => {
  const root = makeRoot(t);
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  fs.mkdirSync(path.join(root, "lan", "ca.crt"), { recursive: true });
  fs.writeFileSync(path.join(root, "lan", "ca-key.pem"), "old key");
  const port = await startAnswerer(t, 200);
  const reply = await runSetup(["--prepares-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t), "--control-port", String(port)]);
  assert.deepEqual([reply.code, reply.json.errorCode, reply.json.step], [1, "FileUnreadable", "setup"]);
  assert.deepEqual(fs.readdirSync(path.join(root, "lan")).sort(), ["ca-key.pem", "ca.crt"]);
  assert.equal(fs.readFileSync(path.join(root, "lan", "ca-key.pem"), "utf8"), "old key");
});

// Why: The certificate library is in the skill folder only after a LAN setup, and no test asks the network for it.
// @purity semi-pure-mutable
function hasRealForge() {
  try {
    return Boolean(require.resolve("node-forge", { paths: [path.join(path.dirname(SETUP), "..")] }));
  } catch (error) {
    return false;
  }
}

// @purity semi-pure-mutable
function textsOf(folder) {
  return fs.readdirSync(folder, { recursive: true }).map(String).sort()
    .map((name) => [name, fs.statSync(path.join(folder, name)).isFile() ? fs.readFileSync(path.join(folder, name), "utf8") : null]);
}

// Spec: SCN-461, UC-1.OK, FR-1031, IMPS-581
test("SCN-461: A check before the migration", async (t) => {
  const root = makeRoot(t);
  makeOldBoard(root);
  const before = textsOf(root);
  const reply = await runSetup(["--checks-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t)]);
  assert.deepEqual([reply.code, reply.json.isForgeInstalled, reply.json.hasCa], [0, true, true]);
  assert.deepEqual(textsOf(root), before);
});

// Spec: SCN-472, UC-9.OK, FR-1042, IMPS-594
test("SCN-472: A new CA beside an older CA file", {
  skip: !(hasRealForge() && lanAddresses(os.networkInterfaces()).length > 0) && "needs node-forge in the skill folder and a LAN address",
}, async (t) => {
  const root = makeRoot(t);
  const lan = path.join(root, "lan");
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  fs.mkdirSync(lan);
  const older = { "ca.crt": "not a certificate", "ca-key.pem": "older key" };
  for (const [name, text] of Object.entries(older)) fs.writeFileSync(path.join(lan, name), text);
  const reply = await runSetup(["--prepares-lan-mode", "--data-root", root, "--control-port", String(await freePort())]);
  assert.deepEqual([reply.code, reply.json.isOk, reply.json.isCaCreated], [0, true, true], JSON.stringify(reply.json));
  for (const [name, text] of Object.entries(older)) {
    const kept = fs.readdirSync(lan).filter((each) => new RegExp(`^${name.replace(".", "\\.")}\\.broken-\\d+$`).test(each));
    assert.equal(kept.length, 1, name);
    assert.equal(fs.readFileSync(path.join(lan, kept[0]), "utf8"), text);
  }
  assert.match(fs.readFileSync(path.join(lan, "ca.crt"), "utf8"), /^-----BEGIN CERTIFICATE-----/);
});

// Summary: writeCaFiles shall write a self-signed CA with an RSA key of `keyBits` that ends at `notAfterMs` into `lan/`, and return its texts.
// @purity non-pure
function writeCaFiles(lan, { keyBits, notAfterMs }) {
  const forge = require(require.resolve("node-forge", { paths: [path.join(path.dirname(SETUP), "..")] }));
  const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: keyBits });
  const keyPem = privateKey.export({ type: "pkcs1", format: "pem" });
  const forgeKey = forge.pki.privateKeyFromPem(keyPem);
  const caCert = forge.pki.createCertificate();
  caCert.publicKey = forge.pki.setRsaPublicKey(forgeKey.n, forgeKey.e);
  caCert.serialNumber = "0a";
  caCert.validity.notBefore = new Date(notAfterMs - 3650 * 24 * 60 * 60 * 1000);
  caCert.validity.notAfter = new Date(notAfterMs);
  const subject = [{ name: "commonName", value: "earlier test CA" }];
  caCert.setSubject(subject);
  caCert.setIssuer(subject);
  caCert.setExtensions([{ name: "basicConstraints", cA: true, critical: true }, { name: "keyUsage", keyCertSign: true, critical: true }]);
  caCert.sign(forgeKey, forge.md.sha256.create());
  fs.mkdirSync(lan, { recursive: true });
  const texts = { "ca.crt": forge.pki.certificateToPem(caCert), "ca-key.pem": keyPem };
  for (const [name, text] of Object.entries(texts)) fs.writeFileSync(path.join(lan, name), text);
  return texts;
}

const CAN_MAKE_CERTS = hasRealForge() && lanAddresses(os.networkInterfaces()).length > 0;

// Spec: SCN-615, UC-9.OK, FR-1202, FR-1203
test("SCN-615: A valid CA of an earlier version stays", {
  skip: !CAN_MAKE_CERTS && "needs node-forge in the skill folder and a LAN address",
}, async (t) => {
  const root = makeRoot(t);
  const lan = path.join(root, "lan");
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  const before = writeCaFiles(lan, { keyBits: 2048, notAfterMs: Date.parse("2036-06-30T00:00:00Z") });
  const reply = await runSetup(["--prepares-lan-mode", "--data-root", root, "--control-port", String(await freePort())]);
  assert.deepEqual([reply.code, reply.json.isOk, reply.json.isCaCreated], [0, true, false], JSON.stringify(reply.json));
  for (const [name, text] of Object.entries(before)) assert.equal(fs.readFileSync(path.join(lan, name), "utf8"), text, name);
});

// Spec: SCN-616, UC-9.OK, FR-1202, FR-155, FR-1042
test("SCN-616: An ended CA gets a new CA", {
  skip: !CAN_MAKE_CERTS && "needs node-forge in the skill folder and a LAN address",
}, async (t) => {
  const { CA_KEY_BITS } = require("../../skills/debug-board-server/scripts/lib/cert");
  const { CA_NOT_AFTER_MS } = require("../../skills/debug-board-server/scripts/lib/cert-lifetime");
  const forge = require(require.resolve("node-forge", { paths: [path.join(path.dirname(SETUP), "..")] }));
  const root = makeRoot(t);
  const lan = path.join(root, "lan");
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  const before = writeCaFiles(lan, { keyBits: 2048, notAfterMs: Date.now() - 24 * 60 * 60 * 1000 });
  const reply = await runSetup(["--prepares-lan-mode", "--data-root", root, "--control-port", String(await freePort())]);
  assert.deepEqual([reply.code, reply.json.isOk, reply.json.isCaCreated], [0, true, true], JSON.stringify(reply.json));
  const newCa = forge.pki.certificateFromPem(fs.readFileSync(path.join(lan, "ca.crt"), "utf8"));
  assert.deepEqual([newCa.publicKey.n.bitLength(), newCa.validity.notAfter.getTime()], [CA_KEY_BITS, CA_NOT_AFTER_MS]);
  for (const [name, text] of Object.entries(before)) {
    const kept = fs.readdirSync(lan).filter((each) => each.startsWith(`${name}.broken-`));
    assert.deepEqual(kept.map((each) => fs.readFileSync(path.join(lan, each), "utf8")), [text], name);
  }
});

// Summary: setupLanAt shall run the LAN setup of setup.js in this process on the `lan/` folder of `root` at the time `nowMs`.
// Why: The fake clock of SCN-639 and SCN-642: setup.js takes the time as an argument, so no test waits for a year.
// @purity non-pure
function setupLanAt(root, nowMs) {
  const { setupLan } = require(SETUP);
  const { dataRootPaths } = require("../../skills/debug-board-server/scripts/lib/board-folder");
  return setupLan(dataRootPaths(root).lan, nowMs);
}

// Summary: lanTextsOf shall return the name and the text of each file in `lan/`.
// @purity semi-pure-mutable
function lanTextsOf(lan) {
  return Object.fromEntries(fs.readdirSync(lan).sort().map((name) => [name, fs.readFileSync(path.join(lan, name), "utf8")]));
}

// Spec: SCN-642, UC-9.RJ2, FR-1214, FR-1215, IMPS-728
test("SCN-642: setup.js after the end of LAN mode", (t) => {
  const root = makeRoot(t);
  const lan = path.join(root, "lan");
  fs.mkdirSync(lan, { recursive: true });
  for (const name of ["ca.crt", "ca-key.pem", "cert.pem", "key.pem"]) fs.writeFileSync(path.join(lan, name), `earlier ${name}`);
  const before = lanTextsOf(lan);
  const reply = setupLanAt(root, Date.parse("2036-01-01T00:00:00Z"));
  assert.deepEqual(reply, {
    formatVersion: 2, isOk: false, step: "ca", tail: ["LAN mode ended after 2035-12-31 (NIST IR 8547); nothing changed; the board works on this computer without LAN mode"],
  });
  assert.deepEqual(lanTextsOf(lan), before, "no file in lan/ changed");
});

// Spec: SCN-639, UC-9.OK, FR-558, FR-1203, ADR-55
test("SCN-639: A server certificate under a CA of an earlier version ends no later than caNotAfter", {
  skip: !CAN_MAKE_CERTS && "needs node-forge in the skill folder and a LAN address",
}, (t) => {
  const { CA_NOT_AFTER_MS } = require("../../skills/debug-board-server/scripts/lib/cert-lifetime");
  const root = makeRoot(t);
  const lan = path.join(root, "lan");
  const before = writeCaFiles(lan, { keyBits: 2048, notAfterMs: Date.parse("2036-06-30T00:00:00Z") });
  const reply = setupLanAt(root, Date.parse("2035-06-01T00:00:00Z"));
  assert.deepEqual([reply.isOk, reply.isCaCreated, reply.isCertCreated], [true, false, true], JSON.stringify(reply));
  const leaf = new (require("crypto").X509Certificate)(fs.readFileSync(path.join(lan, "cert.pem")));
  assert.equal(Date.parse(leaf.validTo), CA_NOT_AFTER_MS);
  assert.equal(fs.readFileSync(path.join(lan, "ca.crt"), "utf8"), before["ca.crt"], "ca.crt is unchanged");
});

// Spec: SCN-653, FR-155, FR-156, FR-860, IMPS-738, IMPS-739, IMPS-741
// Why: Two sessions, or two tool calls, may run setup.js --prepares-lan-mode at once on a new Data Root; the second run must take the CA of the first
// one, and the key, the certificate, and the CA must fit each other (R4 race, review N No 1).
test("SCN-653: Two runs of setup.js --prepares-lan-mode side by side", {
  skip: !CAN_MAKE_CERTS && "needs node-forge in the skill folder and a LAN address",
}, async (t) => {
  const { isCertPairMismatched } = require("../../skills/debug-board-server/scripts/lib/cert");
  const root = makeRoot(t);
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  const args = ["--prepares-lan-mode", "--data-root", root, "--control-port", String(await freePort())];
  const replies = await Promise.all([runSetup(args), runSetup(args)]);
  assert.deepEqual(replies.map((reply) => [reply.code, reply.json.isOk]), [[0, true], [0, true]], JSON.stringify(replies.map((reply) => reply.json)));
  assert.equal(replies.filter((reply) => reply.json.isCaCreated).length, 1, "only one run makes the CA");
  const lan = path.join(root, "lan");
  assert.deepEqual(fs.readdirSync(lan).sort(), ["ca-key.pem", "ca.crt", "cert-settings.json", "cert.pem", "key.pem"], "no temporary file, no lock, no kept CA");
  const textOf = (name) => fs.readFileSync(path.join(lan, name), "utf8");
  assert.equal(isCertPairMismatched(textOf("cert.pem"), textOf("key.pem"), textOf("ca.crt")), false);
});

// Spec: SCN-654, FR-1243, IMPS-740
test("SCN-654: setup.js --prepares-lan-mode cannot take the lock of setup", async (t) => {
  const root = makeRoot(t);
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  const lan = path.join(root, "lan");
  fs.mkdirSync(lan);
  fs.writeFileSync(path.join(lan, "setup.lock"), "my notes");
  const reply = await runSetup(["--prepares-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t), "--control-port", String(await freePort())]);
  assert.deepEqual([reply.code, reply.json.isOk, reply.json.step, reply.json.errorCode], [1, false, "setup", "LanSetupFailed"], JSON.stringify(reply.json));
  assert.match(reply.json.problemText, /lan\/setup\.lock/);
  assert.deepEqual(fs.readdirSync(lan), ["setup.lock"], "no CA and no certificate");
  assert.equal(fs.readFileSync(path.join(lan, "setup.lock"), "utf8"), "my notes", "the file of the user stays");
});

// Spec: FR-156, FR-861
test("given a key.pem that does not fit cert.pem, when setup.js --prepares-lan-mode runs, then it makes a new certificate that fits", {
  skip: !CAN_MAKE_CERTS && "needs node-forge in the skill folder and a LAN address",
}, (t) => {
  const { isCertPairMismatched } = require("../../skills/debug-board-server/scripts/lib/cert");
  const root = makeRoot(t);
  const lan = path.join(root, "lan");
  writeCaFiles(lan, { keyBits: 2048, notAfterMs: Date.parse("2035-06-30T00:00:00Z") });
  const nowMs = Date.parse("2030-06-01T00:00:00Z");
  assert.equal(setupLanAt(root, nowMs).isCertCreated, true);
  const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
  fs.writeFileSync(path.join(lan, "key.pem"), privateKey.export({ type: "pkcs1", format: "pem" }));
  const reply = setupLanAt(root, nowMs);
  assert.deepEqual([reply.isOk, reply.isCaCreated, reply.isCertCreated], [true, false, true], JSON.stringify(reply));
  const textOf = (name) => fs.readFileSync(path.join(lan, name), "utf8");
  assert.equal(isCertPairMismatched(textOf("cert.pem"), textOf("key.pem"), textOf("ca.crt")), false);
});

// Spec: SCN-503, UC-9.OK, FR-1059, IMPS-625
test("SCN-503: The LAN setup beside later work", { skip: lanAddresses(os.networkInterfaces()).length === 0 && "this computer has no LAN address" }, async (t) => {
  const root = makeRoot(t);
  const lan = path.join(root, "lan");
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  fs.mkdirSync(lan);
  for (const name of ["ca.crt", "ca-key.pem", "cert.pem", "key.pem"]) fs.writeFileSync(path.join(lan, name), `good ${name}`);
  const addresses = lanAddresses(os.networkInterfaces());
  const certSettings = { formatVersion: 2, lanAddresses: addresses, certAddresses: addresses, caSerial: "01", createdMs: 1, notAfterMs: Date.now() + 1e10 };
  fs.writeFileSync(path.join(lan, "cert-settings.json"), JSON.stringify(certSettings));
  makeOldBoard(root);
  const before = textsOf(path.join(root, "board"));
  const reply = await runSetup(["--prepares-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t), "--control-port", String(await freePort())]);
  assert.deepEqual([reply.code, reply.json.isOk], [0, true], JSON.stringify(reply.json));
  assert.deepEqual(textsOf(path.join(root, "board")), before);
});

// Spec: IMPS-745, IMPS-746
// Why: A build of 0.8.0 before the rename wrote `lan/cert-info.json` into a Data Root of version 2.
test("given a Data Root of version 2 with lan/cert-info.json and no cert-settings.json, when setup.js --prepares-lan-mode runs, then lan/ holds cert-settings.json and no cert-info.json", { skip: lanAddresses(os.networkInterfaces()).length === 0 && "this computer has no LAN address" }, async (t) => {
  const root = makeRoot(t);
  const lan = path.join(root, "lan");
  fs.writeFileSync(path.join(root, "data-version.json"), "{\"formatVersion\":2}");
  fs.mkdirSync(lan);
  for (const name of ["ca.crt", "ca-key.pem", "cert.pem", "key.pem"]) fs.writeFileSync(path.join(lan, name), `good ${name}`);
  const addresses = lanAddresses(os.networkInterfaces());
  const certSettings = { formatVersion: 2, lanAddresses: addresses, certAddresses: addresses, caSerial: "01", createdMs: 1, notAfterMs: Date.now() + 1e10 };
  fs.writeFileSync(path.join(lan, "cert-info.json"), JSON.stringify(certSettings));
  const reply = await runSetup(["--prepares-lan-mode", "--data-root", root, "--forge-dir", makeFakeForge(t), "--control-port", String(await freePort())]);
  assert.deepEqual([reply.code, reply.json.isOk], [0, true], JSON.stringify(reply.json));
  assert.deepEqual([fs.existsSync(path.join(lan, "cert-settings.json")), fs.existsSync(path.join(lan, "cert-info.json"))], [true, false]);
});
