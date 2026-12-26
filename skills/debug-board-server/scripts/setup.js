#!/usr/bin/env node
"use strict";

// Summary: setup.js (Framework) makes LAN mode ready (5.8 of the spec), and prints one JSON line.
// Spec: FR-047, FR-155, FR-156, IMPS-256, IMPS-270, FR-860, FR-861
// Why: `--checks-lan-mode` uses no network, changes nothing, and reports what is there. `--prepares-lan-mode` installs node-forge (fixed version) and makes the
// CA and the certificate for the LAN addresses of this computer, in `<Data Root>/lan/`.
// Why: `--data-root DIR` is the Data Root (default `<skill folder>/.data`). `--forge-dir DIR` says where node-forge goes (default the
// skill folder); the plugin passes its data folder, because the plugin folder changes at each update (FR-131).
// Why: `--control-port N` (default 47831) is where `--prepares-lan-mode` looks for a Server of 0.7.x before it migrates the Data Root.
// Why: The exit code is 0 if ok, 1 if not, 2 for a wrong call, and 7 when the migration failed.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { AppError } = require("./lib/app-error");
const { dataRootPaths } = require("./lib/board-folder");
const { readFlags } = require("./lib/config");
const { protectSecretFile, readVersionedJson, uniqueTempPathOf, writeFileAtomic, writeSecretFile } = require("./lib/board-folder-file-store");
const { realLockPorts, takeFileLock } = require("./lib/file-lock");
const { lanAddresses } = require("./lib/lan");
const { CERT_SETTINGS_VERSION, isCaValidAt, isCertPairMismatched, isCertUsable, createBoardCa, createServerCert, saveBoardCa } = require("./lib/cert");
const { isLanModeEndedAt } = require("./lib/cert-lifetime");
const { formerLanPaths } = require("./lib/former-data-probe");
const { renameFormerFlags } = require("./lib/former-names");
const { migrateWithNoFormerServer } = require("./lib/former-server");
const { checkMigrationDue, migratedCertSettings, moveFormerCertSettings } = require("./lib/migration");

const SKILL_DIR = path.resolve(__dirname, "..");
const MIN_NODE_MAJOR = 20;
const TAIL_LINES = 20;
const MIGRATION_EXIT_CODE = 7;
const DEFAULT_CONTROL_PORT = 47831;
// Spec: IMPS-602
// Why: The version of the result line; 0.7.x wrote 1.
const RESULT_VERSION = 2;
// Spec: IMPS-728
const LAN_MODE_ENDED_TEXT = "LAN mode ended after 2035-12-31 (NIST IR 8547); nothing changed; the board works on this computer without LAN mode";
// Spec: IMPS-738, IMPS-739, 5.1 setupLockWaitMs
// Why: Another run of setup may make a CA of 3072 bits meanwhile, which takes some seconds on a slow computer; the MCP Server waits
// up to 300 s for setup.js (R4 race, review N No 1).
const SETUP_LOCK_NAME = "setup.lock";
const SETUP_LOCK_WAIT_MS = 120000;
const SETUP_LOCK_POLL_MS = 200;

// @purity pure
function isNodeNewEnough(version) {
  return Number(version.replace(/^v/, "").split(".")[0]) >= MIN_NODE_MAJOR;
}

// @purity pure
function tail(text, lines) {
  return String(text || "").split(/\r?\n/).filter((line) => line.trim() !== "").slice(-lines);
}

let forgeDir = SKILL_DIR;
const FORGE_VERSION = require("../package.json").dependencies["node-forge"];

// @purity semi-pure-mutable
function loadForge() {
  try {
    return require(require.resolve("node-forge", { paths: [forgeDir, SKILL_DIR] }));
  } catch (error) {
    return null;
  }
}

// Summary: readCaFile shall return the text of a CA file, null for a file that does not exist, and throw FileUnreadable otherwise.
// Spec: FR-155, FR-1043
// Why: A locked CA is not a missing one; a new CA would end the trust that the user gave to the old one.
// @purity semi-pure-mutable
function readCaFile(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    const name = path.basename(filePath);
    throw new AppError("FileUnreadable", 500, `${name} is there but cannot be read (${error.code}); nothing changed`, { file: name });
  }
}

// Summary: validCaSerialOf shall return the serial number of the CA in `lan/` while that CA is valid at `nowMs`, or null.
// Spec: FR-155, FR-1202, FR-1203, ADR-55, R-314
// Why: A CA is valid when `ca.crt` reads as a certificate, `ca-key.pem` exists, and the CA ends after now (FR-1202). A valid CA of an
// earlier version (RSA 2048, or an end after caNotAfter) stays the CA (FR-1203); only a Data Root with no valid CA gets a new one.
// @purity semi-pure-mutable
function validCaSerialOf(paths, forge, nowMs) {
  const caPem = readCaFile(paths.ca);
  const caKeyPem = readCaFile(paths.caKey);
  if (!forge || caPem === null || caKeyPem === null) return null;
  let ca;
  try {
    ca = forge.pki.certificateFromPem(caPem);
  } catch (error) {
    return null;
  }
  return isCaValidAt(ca.validity.notAfter.getTime(), nowMs) ? ca.serialNumber : null;
}

// Summary: readCertSettings shall return the content of `cert-settings.json`, or of `cert-info.json` while `cert-settings.json` is missing,
// or null without a good file.
// Spec: FR-771, IMPS-542, IMPS-746
// Why: A newer `formatVersion` throws UnsupportedDataVersion, so setup never writes over a file of a newer version.
// @purity semi-pure-mutable
function readCertSettings(paths) {
  const isFormerNameOnly = !fs.existsSync(paths.certSettings) && fs.existsSync(paths.formerCertSettings);
  const filePath = isFormerNameOnly ? paths.formerCertSettings : paths.certSettings;
  return readVersionedJson(filePath, CERT_SETTINGS_VERSION).data || null;
}

// Summary: check shall return the result of `--checks-lan-mode` for the LAN files in `paths`; `certSettings` is the content of
// `cert-settings.json`.
// Spec: FR-064
// Why: With no node-forge, nobody can read the serial of the CA, so then the certificate counts by its addresses and its end.
// @purity semi-pure-mutable
function check(paths, certSettings, nowMs) {
  const addresses = lanAddresses(os.networkInterfaces());
  const hasCertFiles = fs.existsSync(paths.cert) && fs.existsSync(paths.key);
  const caSerial = validCaSerialOf(paths, loadForge(), nowMs);
  const isCertReady = hasCertFiles && isCertUsable(certSettings, addresses, nowMs, caSerial === null ? undefined : caSerial);
  return {
    formatVersion: RESULT_VERSION,
    isOk: isNodeNewEnough(process.version),
    node: process.version,
    isNodeSupported: isNodeNewEnough(process.version),
    isLanReady: loadForge() !== null && caSerial !== null && isCertReady,
    isForgeInstalled: loadForge() !== null,
    hasCa: caSerial !== null,
    isCertUsable: isCertReady,
    lanAddresses: addresses,
  };
}

// Why: npm is a .cmd file on Windows, so it needs a shell there. Its arguments have no spaces.
// @purity non-pure
function runNpm(args) {
  return spawnSync("npm", args, { cwd: forgeDir, encoding: "utf8", shell: process.platform === "win32" });
}

// Summary: hasMatchingCertFiles shall be true when the certificate files exist and do not belong to another key or to another CA.
// Spec: FR-156, FR-861
// Why: Two runs of an earlier version side by side may have left the key of one run beside the certificate of the other.
// @purity semi-pure-mutable
function hasMatchingCertFiles(paths) {
  if (!fs.existsSync(paths.cert) || !fs.existsSync(paths.key)) return false;
  return !isCertPairMismatched(fs.readFileSync(paths.cert, "utf8"), fs.readFileSync(paths.key, "utf8"), readCaFile(paths.ca) || "");
}

// Summary: setupLockFailed shall turn the fault of `lan/setup.lock` into the error `LanSetupFailed` with a text that names the cause and
// the way out.
// Spec: FR-1243, IMPS-615, IMPS-740
// Why: Every fault of the lock is a failed setup of LAN mode, in the form of `MigrationFailed` for `migration.lock`; `DataRootInUse`
// (another Board Server) and `Internal` (any other error) would name another thing (one meaning per value, review N No 1).
// @purity pure
function setupLockFailed(error) {
  const { lockFault, pid, reason } = error.details || { lockFault: "unwritable", reason: error.code || error.message };
  const texts = {
    held: `another setup.js --prepares-lan-mode (process ${pid === null || pid === undefined ? "unknown" : pid}) held lan/${SETUP_LOCK_NAME} for `
      + `${SETUP_LOCK_WAIT_MS / 1000} s; try again when it ends`,
    stale: `the old lock file lan/${SETUP_LOCK_NAME} cannot be removed (${reason}); close the program that holds it, or delete the file`,
    foreign: `a file lan/${SETUP_LOCK_NAME} that the whiteboard did not make lies in the data folder; nothing changed. Move it away, then run again`,
    unwritable: `the folder lan/ cannot be written (${reason}); check its rights and the free room of the disk; nothing changed`,
  };
  return new AppError("LanSetupFailed", 500, texts[lockFault] || texts.unwritable);
}

// Summary: takeSetupLock shall return the lock `lan/setup.lock` of this run, after another run released it, or throw `LanSetupFailed`.
// Spec: FR-155, FR-860, FR-1243, IMPS-738, IMPS-739, IMPS-740
// @purity non-pure
function takeSetupLock(paths) {
  try {
    fs.mkdirSync(paths.folder, { recursive: true });
    return takeFileLock(path.join(paths.folder, SETUP_LOCK_NAME), realLockPorts(), { waitMs: SETUP_LOCK_WAIT_MS, pollMs: SETUP_LOCK_POLL_MS });
  } catch (error) {
    throw setupLockFailed(error);
  }
}

// Summary: setupLan shall make the CA and the server certificate of LAN mode in `paths` at the time `nowMs`, and return the result line.
// Spec: FR-047, FR-155, FR-860, FR-1042, IMPS-593, FR-1214, FR-1215, IMPS-728
// Why: `nowMs` comes in, so a test can run it at a time before or after `caNotAfter`.
// Why: Two runs side by side (two sessions, or two tool calls) take turns on `lan/setup.lock`, so the second run reads what the first
// one made and makes no CA of its own; each file goes in place through a temporary file of its own (R4 race, review N No 1).
// @purity non-pure
function setupLan(paths, nowMs) {
  if (!isNodeNewEnough(process.version)) {
    return { formatVersion: RESULT_VERSION, isOk: false, step: "node", tail: [`Node.js ${process.version} is too old; version ${MIN_NODE_MAJOR} or later is needed`] };
  }
  // Why: After `caNotAfter` no key of LAN mode may sign, so nothing is installed and nothing in `lan/` changes (ADR-55).
  if (isLanModeEndedAt(nowMs)) return { formatVersion: RESULT_VERSION, isOk: false, step: "ca", tail: [LAN_MODE_ENDED_TEXT] };
  if (loadForge() === null) {
    // Why: In the skill folder, its package.json pins the version. Elsewhere: the same fixed version, by name.
    const npm = forgeDir === SKILL_DIR
      ? runNpm(["install", "--omit=dev", "--no-audit", "--no-fund"])
      : runNpm(["install", `node-forge@${FORGE_VERSION}`, "--prefix", ".", "--no-save", "--no-package-lock", "--omit=dev", "--no-audit", "--no-fund"]);
    if (npm.status !== 0 || loadForge() === null) {
      return { formatVersion: RESULT_VERSION, isOk: false, step: "npm", tail: tail(`${npm.stdout}\n${npm.stderr}\n${npm.error || ""}`, TAIL_LINES) };
    }
  }
  const lock = takeSetupLock(paths);
  try {
    return makeLanFiles(paths, loadForge(), nowMs);
  } finally {
    lock.release();
  }
}

// Summary: makeLanFiles shall make what `lan/` lacks, under the lock of setup, and return the result line.
// Spec: FR-155, FR-156, FR-559, FR-860, FR-861, FR-1042, IMPS-539, IMPS-593, IMPS-741, IMPS-745
// @purity non-pure
function makeLanFiles(paths, forge, nowMs) {
  // Why: The CA is made once and kept, because the user trusts it once.
  let caSerial = validCaSerialOf(paths, forge, nowMs);
  const addresses = lanAddresses(os.networkInterfaces());
  if (addresses.length === 0) {
    return { formatVersion: RESULT_VERSION, isOk: false, step: "address", tail: ["this computer has no LAN address (IPv4); connect it to a network first"] };
  }
  protectSecretFile(paths.caKey);
  protectSecretFile(paths.key);
  const isCaCreated = caSerial === null;
  if (isCaCreated) {
    const ca = createBoardCa(forge, { nowMs });
    saveBoardCa(paths, ca, nowMs);
    caSerial = ca.serial;
  }
  moveFormerCertSettings(paths);
  const certSettings = readCertSettings(paths);
  const result = { formatVersion: RESULT_VERSION, isOk: true, step: "done", isCaCreated, isCertCreated: false, caPath: paths.ca, lanAddresses: addresses, tail: [] };
  if (hasMatchingCertFiles(paths) && isCertUsable(certSettings, addresses, nowMs, caSerial)) return result;
  const made = createServerCert(forge, {
    caCertPem: fs.readFileSync(paths.ca, "utf8"), caKeyPem: fs.readFileSync(paths.caKey, "utf8"), lanAddresses: addresses, nowMs,
  });
  writeSecretFile(paths.key, made.keyPem, uniqueTempPathOf(paths.key));
  writeFileAtomic(paths.cert, made.certPem, uniqueTempPathOf(paths.cert));
  writeFileAtomic(paths.certSettings, JSON.stringify(made.certSettings) + "\n", uniqueTempPathOf(paths.certSettings));
  return { ...result, isCertCreated: true, certAddresses: made.certSettings.certAddresses };
}

// Summary: runCheck shall report the LAN files where they are now, also in a 0.7.x data folder, and change nothing.
// Spec: FR-064, IMPS-256, FR-1031, IMPS-581
// Why: A Server of 0.7.x may still run on the folder, and a question must not move its files.
// @purity non-pure
function runCheck(dataRoot, nowMs) {
  const rootPaths = dataRootPaths(dataRoot);
  const formerPaths = checkMigrationDue(dataRoot) && !fs.existsSync(rootPaths.lan.folder) ? formerLanPaths(rootPaths) : null;
  const isOldLayout = formerPaths !== null;
  const paths = isOldLayout ? formerPaths : rootPaths.lan;
  const certSettings = readCertSettings(paths);
  return check(paths, isOldLayout && certSettings !== null ? migratedCertSettings(certSettings) : certSettings, nowMs);
}

// Summary: main shall migrate the Data Root before `--prepares-lan-mode` reads or makes anything in it; `--checks-lan-mode` only reads.
// Spec: IMPS-256, IMPS-270, FR-1033, IMPS-582, IMPS-595, IMPS-625
// Why: The folder of node-forge may lie in the Data Root too, so it comes after the migration.
// @purity non-pure
async function main() {
  const { argv, renamedLines } = renameFormerFlags("setup.js", process.argv.slice(2));
  // Spec: IMPS-565
  for (const line of renamedLines) process.stderr.write(`${line}\n`);
  const flags = readFlags(argv);
  const isCheck = argv.includes("--checks-lan-mode");
  if (!isCheck && !argv.includes("--prepares-lan-mode")) {
    process.stderr.write("usage: setup.js --checks-lan-mode | --prepares-lan-mode [--data-root DIR] [--control-port N]\n");
    process.exit(2);
  }
  const dataRoot = path.resolve(flags.get("--data-root") || path.join(SKILL_DIR, ".data"));
  if (flags.get("--forge-dir")) forgeDir = path.resolve(flags.get("--forge-dir"));
  let step = "migration";
  let result;
  try {
    if (isCheck) {
      // Why: It throws for a data folder of a newer version, so that failure carries the step "migration".
      checkMigrationDue(dataRoot);
      step = "setup";
      result = runCheck(dataRoot, Date.now());
    } else {
      // Why: A Server of this version may be at work on the Data Root, so later work of 0.7.x waits for the next start of the Server.
      await migrateWithNoFormerServer(dataRoot, Number(flags.get("--control-port") || DEFAULT_CONTROL_PORT), { skipsLaterWork: true });
      step = "setup";
      fs.mkdirSync(forgeDir, { recursive: true });
      result = setupLan(dataRootPaths(dataRoot).lan, Date.now());
    }
  } catch (error) {
    result = { formatVersion: RESULT_VERSION, isOk: false, errorCode: error.code || "Internal", step, problemText: error.message, tail: [error.message] };
  }
  process.stdout.write(JSON.stringify(result) + "\n");
  if (result.isOk) process.exit(0);
  process.exit(result.errorCode === "MigrationFailed" ? MIGRATION_EXIT_CODE : 1);
}

if (require.main === module) main();

module.exports = { setupLan };
