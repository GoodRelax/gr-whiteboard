"use strict";

// Summary: ServerStart (Adapter) prepares the files of a start of the Board Server and of LAN mode: `server.log`, `debug.log`, and the
// LAN certificates.
// Spec: IMPS-270, FR-287, FR-166
// Why: `server.js` keeps only the order of the start; the file work of each step is here.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const { AppError, faultCodeOf } = require("./app-error");
const { dataRootPaths } = require("./board-folder");
const { certAddressesOf, isCertPairMismatched } = require("./cert");
const { isCertDeprecatedAt, isLanModeEndedAt } = require("./cert-lifetime");
const { OUTPUT_FORMAT_VERSION } = require("./output-format-version");
const { eventLine } = require("./event-sink");
const { heldLogText, keepForeignLog } = require("./migration");

// Spec: IMPS-729
const LAN_MODE_ENDED_TEXT = "LAN mode ended after 2035-12-31; the board works on this computer";

// Summary: readOrNull shall return what `read` gives, or null when the file is missing; it shall throw every other error.
// @purity semi-pure-mutable
function readOrNull(read) {
  try {
    return read();
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Summary: serverFailedLine shall return the JSON line of the Event ServerFailed for a fault before the event sink exists.
// Spec: IMPS-270, IMPS-713
// @purity pure
function serverFailedLine(reason, problemText, atMs) {
  return `${eventLine({ event: "ServerFailed", reason, problemText }, undefined, atMs)}\n`;
}

// Summary: isLogOfFailureWritable shall be true when the fault of a start before the end of the migration may go into `server.log`.
// Spec: FR-663, FR-969, FR-1056, IMPS-620
// Why: Such a start changes nothing, so the log of 0.7.x stays as it is, and a folder of unclear origin gets no file.
// @purity semi-pure-mutable
function isLogOfFailureWritable(logPath, migrationError) {
  if (migrationError !== null && migrationError.details && migrationError.details.step === "check") return false;
  if (!fs.existsSync(logPath)) return true;
  let first;
  try {
    first = JSON.parse(fs.readFileSync(logPath, "utf8").split("\n", 1)[0]);
  } catch (error) {
    // Why: A first line that is no JSON is no log of 0.8.x, so the log of another program stays as it is.
    if (error instanceof SyntaxError) return false;
    throw error;
  }
  return Boolean(first && first.formatVersion === OUTPUT_FORMAT_VERSION);
}

// Summary: freeDebugLog shall keep the debug logs that no Server wrote under other names, and return null, or the sentence for the user when one keeps its name.
// Spec: FR-287, FR-1090, FR-1091, FR-1111, FR-1112, FR-1171, FR-1172
// Why: Another program can hold the file. The whiteboard works without a debug log, so this is no reason to end the start.
// @purity non-pure
function freeDebugLog(dataRoot) {
  const { debugLog, debugLogOld } = dataRootPaths(dataRoot);
  let heldText = null;
  for (const each of [debugLog, debugLogOld]) {
    try {
      keepForeignLog(dataRoot, each);
    } catch (error) {
      heldText = `${path.basename(each)} in the data folder cannot be read or renamed (${faultCodeOf(error)}); it stays as it is, and the whiteboard writes no debug log until its next start`;
    }
  }
  return heldText;
}

// Summary: openServerLog shall free and open `server.log` and `debug.log` after the migration, and return the open log and the held texts.
// Spec: IMPS-256, IMPS-270, FR-889, IMPS-619
// Why: `server.log` is under the Data Root, so nothing opens it before the migration ended. `logFd` is null when the log stays closed.
// Why: The Server writes the log itself, so it is UTF-8 in every shell (PowerShell redirection is not).
// @purity non-pure
function openServerLog({ isConfigValid, dataRoot, logPath, migrationError }) {
  const isMigrationPassed = isConfigValid && migrationError === null;
  let heldServerLogText = null;
  try {
    if (isMigrationPassed) keepForeignLog(dataRoot, logPath);
  } catch (error) {
    heldServerLogText = heldLogText(path.basename(logPath), error);
  }
  const heldDebugLogText = isMigrationPassed ? freeDebugLog(dataRoot) : null;
  const isLogWritable = heldServerLogText === null && (isMigrationPassed || isLogOfFailureWritable(logPath, migrationError));
  const logFd = isLogWritable ? fs.openSync(logPath, "w") : null;
  return { logFd, heldServerLogText, heldDebugLogText };
}

// Summary: logWriter shall return the writer of an Event line to stdout and to the open `server.log`.
// @purity non-pure
function logWriter(logFd) {
  return function writeLine(line) {
    // @purity non-pure
    process.stdout.write(line);
    if (logFd === null) return;
    try {
      fs.writeSync(logFd, line);
    } catch (error) {
      // Why: The log is on the same full disk as the Boards; a line that is lost must not end the Server (FR-040).
    }
  };
}

// Summary: readLanStart shall return `{tls, caDer, certAddresses, isDeprecated, certEndMs}` for a start of LAN mode at `nowMs`, or throw the AppError
// `CertMissing` when LAN mode may use no certificate: after `caNotAfter`, with no certificate or no CA file, with one that cannot be read,
// with a key or a CA that does not belong to the certificate, or with one that has ended.
// Spec: FR-998, FR-1218, FR-1219, IMPS-208, IMPS-553, IMPS-729, ADR-55
// Why: The check of the time belongs to the reads of the effect of `Off` (4.4.14), so no guard of the LanModeStateMachine reads the
// clock.
// Why: setup.js always makes the CA with the certificate, so a Data Root with no `ca.crt` was set up in part; LAN mode would show a
// link of the CA file that gives 404 (FR-941, review N No 8), so setup must run again.
// Why: `certAddresses` are the IPv4 addresses that the server certificate names; only these get a link (FR-859). `certEndMs` is the
// end (`notAfter`) of the server certificate, where the ServerCertEndTimer ends LAN mode (FR-1238, IMPS-742).
// @purity semi-pure-mutable
function readLanStart(dataRoot, nowMs) {
  if (isLanModeEndedAt(nowMs)) throw new AppError("CertMissing", 409, LAN_MODE_ENDED_TEXT);
  const lanPaths = dataRootPaths(dataRoot).lan;
  let tls;
  let caPem;
  let certEndMs;
  try {
    tls = readOrNull(() => ({ cert: fs.readFileSync(lanPaths.cert), key: fs.readFileSync(lanPaths.key) }));
    caPem = readOrNull(() => fs.readFileSync(lanPaths.ca));
    certEndMs = tls ? Date.parse(new crypto.X509Certificate(tls.cert).validTo) : null;
  } catch (error) {
    // Why: A certificate that exists but cannot be read or parsed names its cause, so the user sees more than "missing".
    throw new AppError("CertMissing", 409, `cannot read the certificate files of LAN mode (${faultCodeOf(error)}); run setup.js --prepares-lan-mode again`);
  }
  if (!tls) throw new AppError("CertMissing", 409, "no certificate; run setup.js --prepares-lan-mode first");
  if (!caPem) throw new AppError("CertMissing", 409, "no CA file (ca.crt); run setup.js --prepares-lan-mode again");
  let caDer;
  try {
    caDer = new crypto.X509Certificate(caPem).raw;
  } catch (error) {
    throw new AppError("CertMissing", 409, `cannot read the certificate files of LAN mode (${faultCodeOf(error)}); run setup.js --prepares-lan-mode again`);
  }
  if (isCertPairMismatched(tls.cert, tls.key, caPem)) {
    throw new AppError("CertMissing", 409, "the key or the CA does not belong to the certificate of LAN mode; run setup.js --prepares-lan-mode again");
  }
  if (!(certEndMs > nowMs)) throw new AppError("CertMissing", 409, "the certificate of LAN mode has ended; run setup.js --prepares-lan-mode again");
  return { tls, caDer, certAddresses: certAddressesOf(tls.cert), isDeprecated: isCertDeprecatedAt(nowMs), certEndMs };
}

module.exports = { LAN_MODE_ENDED_TEXT, logWriter, openServerLog, readLanStart, serverFailedLine };
