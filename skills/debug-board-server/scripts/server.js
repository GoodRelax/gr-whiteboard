#!/usr/bin/env node
"use strict";

// Summary: server.js starts the Board Server: it reads the settings, migrates the Data Root, and wires the Host to the two HTTP APIs.
// Spec: FR-005, FR-006, IMPS-12, IMPS-14, FR-044, IMPS-256, IMPS-270
// Why: board.js starts this file in the background. Events go to stdout and to `server.log`, one JSON line each (5.6).

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { version: PACKAGE_VERSION } = require("../package.json");
const { createBoardApi } = require("./lib/board-api");
const { createBoardCatalog, dataLayout } = require("./lib/board-folder");
const { createBoardHost } = require("./lib/board-host");
const { createCaHttpServer, defaultRouteAddress } = require("./lib/ca-http");
const { parseConfig } = require("./lib/config");
const { createControlApi } = require("./lib/control-api");
const { createDebugLog } = require("./lib/debug-log");
const { createEventSink, redact } = require("./lib/event-sink");
const { listenOn } = require("./lib/http-util");
const { lanAddresses, lanInterfaces } = require("./lib/lan");
const { migrateIfNeeded } = require("./lib/migration");

const SKILL_DIR = path.resolve(__dirname, "..");
const PAGE_DIR = path.join(SKILL_DIR, "page");
const EVERY_ADDRESS = "0.0.0.0";
// Spec: IMPS-13, IMPS-15, IMPS-11, IMPS-270
const EXIT_CODE = Object.freeze({ ok: 0, InvalidConfig: 2, CertMissing: 3, PortInUse: 4, Internal: 6, MigrationFailed: 7 });
const clock = Object.freeze({ now: Date.now, setTimeout, clearTimeout, setInterval, clearInterval });

// Summary: readOrNull shall return what `read` gives, or null when a file is missing or wrong.
// @purity semi-pure-mutable
function readOrNull(read) {
  try {
    return read();
  } catch (error) {
    return null;
  }
}

// Summary: serveCaFile shall serve the CA file over http on its own port and return the port, or null when it cannot.
// Spec: IMPS-208, FR-578, FR-579
// @purity non-pure
async function serveCaFile(caDer, config, warn) {
  if (!caDer) return null;
  try {
    await listenOn(createCaHttpServer(caDer), config.caPort, EVERY_ADDRESS);
    return config.caPort;
  } catch (error) {
    warn(`cannot serve the CA file on port ${config.caPort}: ${error && error.message}`);
    return null;
  }
}

// Summary: main shall migrate first, then open the log, then start the Server.
// Spec: IMPS-256, IMPS-270, FR-889
// Why: `server.log` is under the Data Root, so nothing opens it before the migration ended.
// @purity non-pure
async function main() {
  const parsed = parseConfig(process.argv.slice(2), os.tmpdir(), SKILL_DIR);
  const logPath = parsed.ok ? parsed.config.logPath : parsed.logPath;
  const dataRoot = path.dirname(logPath);
  let migrationError = null;
  try {
    migrateIfNeeded(dataRoot);
  } catch (error) {
    migrationError = error;
  }
  fs.mkdirSync(dataRoot, { recursive: true });
  // Why: The Server writes the log itself, so it is UTF-8 in every shell (PowerShell redirection is not).
  const logFd = fs.openSync(logPath, "w");
  // Why: The sink adds every Token to this list, and `hide` reads the same list.
  const secrets = [];
  const hide = (text) => redact(text, secrets);
  // @purity non-pure
  const write = (line) => {
    process.stdout.write(line);
    fs.writeSync(logFd, line);
  };
  const events = createEventSink({ write, nowMs: clock.now, secrets });

  // @purity non-pure
  function fail(reason, message) {
    events.emit({ event: "ServerFailed", reason, message: hide(message) });
    process.exit(EXIT_CODE[reason]);
  }

  if (!parsed.ok) fail(parsed.reason, parsed.message);
  if (migrationError) fail("MigrationFailed", String(migrationError.message));
  const { config } = parsed;
  const lanPaths = dataLayout(dataRoot).lan;
  const tls = config.lan ? readOrNull(() => ({ cert: fs.readFileSync(lanPaths.cert), key: fs.readFileSync(lanPaths.key) })) : null;
  const caDer = config.lan ? readOrNull(() => new crypto.X509Certificate(fs.readFileSync(lanPaths.ca)).raw) : null;
  if (config.lan && !tls) fail("CertMissing", "no certificate; run setup.js --lan first");

  const network = {
    addresses: config.lan ? lanAddresses(os.networkInterfaces()) : [],
    interfaces: config.lan ? lanInterfaces(os.networkInterfaces()) : [],
    caPort: null,
    routeAddress: null,
  };
  const debugLog = createDebugLog(dataRoot, clock.now);
  const host = createBoardHost({
    catalog: createBoardCatalog(dataRoot, clock.now),
    config,
    events,
    clock,
    debugLog,
    networkOf: () => network,
    // Why: The reply of the request that closed the last Board goes out first.
    onEmpty: (reason) => setImmediate(stop, reason),
  });
  const boardApi = createBoardApi({ host, config, clock, tls, caDer, pageDir: PAGE_DIR, redact: hide, debugLog });
  const controlApi = createControlApi({ host, config, clock, redact: hide, debugLog, onStop: () => stop("request") });

  let isStopStarted = false;

  // Summary: stop shall save and say goodbye in one step, then close the ports, then exit with 0.
  // Spec: FR-006, FR-007, IMPS-10, IMPS-11
  // @purity non-pure
  async function stop(reason) {
    if (isStopStarted) return;
    isStopStarted = true;
    host.stopAll(reason);
    controlApi.endStreams();
    await Promise.all([boardApi.close(), controlApi.close()]);
    process.exit(EXIT_CODE.ok);
  }

  process.on("SIGINT", () => stop("request"));
  process.on("SIGTERM", () => stop("request"));

  try {
    await boardApi.listen();
    await controlApi.listen();
  } catch (error) {
    fail(error && error.code === "EADDRINUSE" ? "PortInUse" : "Internal", `cannot listen: ${error && error.message}`);
  }
  // Why: No `await` stands between the open Control port and this line, so no request finds the Host before its start.
  host.start();
  events.emit({
    event: "ServerReady", version: PACKAGE_VERSION, lan: config.lan, port: config.port, controlPort: config.controlPort,
    itemCount: 0, lanAddressCount: network.addresses.length,
  });
  if (config.lan) {
    network.caPort = await serveCaFile(caDer, config, (message) => events.emit({ event: "BoardWarning", message: hide(message) }));
    network.routeAddress = await defaultRouteAddress();
  }
}

main().catch((error) => {
  // @purity non-pure
  const line = JSON.stringify({ v: 1, event: "ServerFailed", reason: "Internal", message: String(error && error.stack), atMs: Date.now() });
  process.stdout.write(line + "\n");
  process.exit(EXIT_CODE.Internal);
});
