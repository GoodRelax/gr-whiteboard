#!/usr/bin/env node
"use strict";

// Summary: setup.js makes LAN mode ready (5.8 of the spec), and prints one JSON line.
// Spec: FR-047, FR-155, FR-156, IMPS-256, IMPS-270, FR-860, FR-861
// Why: `--check` uses no network and reports what is there. `--lan` installs node-forge (fixed version) and makes the
// CA and the certificate for the LAN addresses of this computer, in `<Data Root>/lan/`.
// Why: `--data DIR` is the Data Root (default `<skill folder>/.data`). `--forge-dir DIR` says where node-forge goes (default the
// skill folder); the plugin passes its data folder, because the plugin folder changes at each update (FR-131).
// Why: The exit code is 0 if ok, 1 if not, 2 for a wrong call, and 7 when the migration failed.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const { dataLayout } = require("./lib/board-folder");
const { readFlags } = require("./lib/config");
const { readVersionedJson, writeFileAtomic } = require("./lib/data-files");
const { lanAddresses } = require("./lib/lan");
const { CERT_INFO_VERSION, createBoardCa, createServerCert, certIsUsable } = require("./lib/cert");
const { migrateIfNeeded } = require("./lib/migration");

const SKILL_DIR = path.resolve(__dirname, "..");
const MIN_NODE_MAJOR = 20;
const TAIL_LINES = 20;
const MIGRATION_EXIT_CODE = 7;

// @purity pure
function nodeIsNewEnough(version) {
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

// Summary: caSerialOf shall return the serial number of the CA in `lan/`, or null.
// Spec: FR-155
// @purity semi-pure-mutable
function caSerialOf(paths, forge) {
  if (!forge || !fs.existsSync(paths.ca) || !fs.existsSync(paths.caKey)) return null;
  try {
    return forge.pki.certificateFromPem(fs.readFileSync(paths.ca, "utf8")).serialNumber;
  } catch (error) {
    return null;
  }
}

// Summary: readCertInfo shall return the content of `cert-info.json`, or null without a good file.
// Spec: FR-771, IMPS-542
// Why: A newer `v` throws UnsupportedDataVersion, so setup never writes over a file of a newer version.
// @purity semi-pure-mutable
function readCertInfo(paths) {
  return readVersionedJson(paths.certInfo, CERT_INFO_VERSION).data || null;
}

// Spec: FR-064
// @purity semi-pure-mutable
function check(paths) {
  const addresses = lanAddresses(os.networkInterfaces());
  const info = readCertInfo(paths);
  const certFiles = fs.existsSync(paths.cert) && fs.existsSync(paths.key);
  const caSerial = caSerialOf(paths, loadForge());
  return {
    v: 1,
    ok: nodeIsNewEnough(process.version),
    node: process.version,
    nodeOk: nodeIsNewEnough(process.version),
    lanReady: loadForge() !== null && caSerial !== null && certFiles && certIsUsable(info, addresses, Date.now(), caSerial),
    forge: loadForge() !== null,
    ca: caSerial !== null,
    cert: certFiles,
    lanAddresses: addresses,
  };
}

// Why: npm is a .cmd file on Windows, so it needs a shell there. Its arguments have no spaces.
// @purity non-pure
function runNpm(args) {
  return spawnSync("npm", args, { cwd: forgeDir, encoding: "utf8", shell: process.platform === "win32" });
}

// Spec: FR-047, FR-155, FR-860
// @purity non-pure
function setupLan(paths) {
  if (!nodeIsNewEnough(process.version)) {
    return { v: 1, ok: false, step: "node", tail: [`Node.js ${process.version} is too old; version ${MIN_NODE_MAJOR} or later is needed`] };
  }
  if (loadForge() === null) {
    // Why: In the skill folder, its package.json pins the version. Elsewhere: the same fixed version, by name.
    const npm = forgeDir === SKILL_DIR
      ? runNpm(["install", "--omit=dev", "--no-audit", "--no-fund"])
      : runNpm(["install", `node-forge@${FORGE_VERSION}`, "--prefix", ".", "--no-save", "--no-package-lock", "--omit=dev", "--no-audit", "--no-fund"]);
    if (npm.status !== 0 || loadForge() === null) {
      return { v: 1, ok: false, step: "npm", tail: tail(`${npm.stdout}\n${npm.stderr}\n${npm.error || ""}`, TAIL_LINES) };
    }
  }
  const addresses = lanAddresses(os.networkInterfaces());
  if (addresses.length === 0) {
    return { v: 1, ok: false, step: "address", tail: ["this computer has no LAN address (IPv4); connect it to a network first"] };
  }
  const forge = loadForge();
  fs.mkdirSync(path.dirname(paths.cert), { recursive: true });
  // Spec: FR-155, FR-157
  // Why: The CA is made once and kept, because the user trusts it once.
  let caSerial = caSerialOf(paths, forge);
  const madeCa = caSerial === null;
  if (madeCa) {
    const ca = createBoardCa(forge, { nowMs: Date.now() });
    writeFileAtomic(paths.caKey, ca.caKeyPem);
    writeFileAtomic(paths.ca, ca.caCertPem);
    caSerial = ca.serial;
  }
  const info = readCertInfo(paths);
  const certFiles = fs.existsSync(paths.cert) && fs.existsSync(paths.key);
  const result = { v: 1, ok: true, step: "done", madeCa, madeCert: false, caPath: paths.ca, lanAddresses: addresses, tail: [] };
  if (certFiles && certIsUsable(info, addresses, Date.now(), caSerial)) return result;
  // Spec: FR-156, FR-861, IMPS-539
  const made = createServerCert(forge, {
    caCertPem: fs.readFileSync(paths.ca, "utf8"), caKeyPem: fs.readFileSync(paths.caKey, "utf8"), addresses, nowMs: Date.now(),
  });
  writeFileAtomic(paths.key, made.keyPem);
  writeFileAtomic(paths.cert, made.certPem);
  writeFileAtomic(paths.certInfo, JSON.stringify(made.info) + "\n");
  return { ...result, madeCert: true, namedAddresses: made.info.named };
}

// Summary: main shall migrate the Data Root before it reads or makes anything in it.
// Spec: IMPS-256, IMPS-270
// Why: The folder of node-forge may lie in the Data Root too, so it comes after the migration.
// @purity non-pure
function main() {
  const argv = process.argv.slice(2);
  const flags = readFlags(argv);
  const isCheck = argv.includes("--check");
  if (!isCheck && !argv.includes("--lan")) {
    process.stderr.write("usage: setup.js --check | --lan [--data DIR]\n");
    process.exit(2);
  }
  const dataRoot = path.resolve(flags.get("--data") || path.join(SKILL_DIR, ".data"));
  let step = "migration";
  let result;
  try {
    migrateIfNeeded(dataRoot);
    step = "setup";
    if (flags.get("--forge-dir")) {
      forgeDir = path.resolve(flags.get("--forge-dir"));
      fs.mkdirSync(forgeDir, { recursive: true });
    }
    const paths = dataLayout(dataRoot).lan;
    result = isCheck ? check(paths) : setupLan(paths);
  } catch (error) {
    result = { v: 1, ok: false, error: error.code || "Internal", step, message: error.message, tail: [error.message] };
  }
  process.stdout.write(JSON.stringify(result) + "\n");
  if (result.ok) process.exit(0);
  process.exit(result.error === "MigrationFailed" ? MIGRATION_EXIT_CODE : 1);
}

main();
