#!/usr/bin/env node
"use strict";

// Summary: server.js (Framework) starts the Board Server: it reads the settings, migrates the Data Root, and wires the Host to the two HTTP APIs.
// Spec: FR-005, FR-006, IMPS-12, IMPS-14, FR-044, IMPS-256, IMPS-270, ADR-57
// Why: board.js starts this file in the background. Events go to stdout and to `server.log`, one JSON line each (5.6).

const os = require("os");
const path = require("path");

const { AppError, faultCodeOf } = require("./lib/app-error");
const { createBoardApi } = require("./lib/board-api");
const { createBoardCatalog, dataRootPaths, deleteExpiredUnloadCopiesOfDataRoot } = require("./lib/board-folder");
const { BOARD_SERVER_PORTS } = require("./lib/board-server-ports");
const { createHostBoards } = require("./lib/host-boards");
const { defaultRouteAddress } = require("./lib/ca-http");
const { parseConfig } = require("./lib/config");
const { createControlApi } = require("./lib/control-api");
const { createDebugLog } = require("./lib/debug-log");
const { createEventSink, redact } = require("./lib/event-sink");
const { renameFormerFlags } = require("./lib/former-names");
const { lanInterfaces, offeredInterfacesOf } = require("./lib/lan");
const { migrateWithNoFormerServer } = require("./lib/former-server");
const { forgetKeptFolder, readKeptFolder, readKeptFolderNotices, rememberNotices } = require("./lib/migration");
const { logWriter, openServerLog, readLanStart, serverFailedLine } = require("./lib/server-start");
const { takeServerLock } = require("./lib/server-lock");
const { VENDOR_MANIFEST_NAME, createPageLibraryFetcher } = require("./lib/page-library-fetcher");

const SKILL_DIR = path.resolve(__dirname, "..");
const PAGE_DIR = path.join(SKILL_DIR, "page");
// Spec: IMPS-754, IMPS-764
const VENDOR_MANIFEST_PATH = path.join(SKILL_DIR, VENDOR_MANIFEST_NAME);
// Spec: IMPS-13, IMPS-15, IMPS-11, IMPS-270, IMPS-572
// Why: The code 3 stays unused: a missing certificate ends no start, because LAN mode starts later on request (FR-1227, 5.7).
const EXIT_CODE = Object.freeze({ ok: 0, InvalidConfig: 2, PortInUse: 4, DataRootInUse: 5, Internal: 6, MigrationFailed: 7 });
// Why: `now` is the wall clock for times that are saved or exchanged; `monoNowMs` is the monotonic clock for durations (R3 time).
const clock = Object.freeze({ now: Date.now, monoNowMs: () => performance.now(), setTimeout, clearTimeout, setInterval, clearInterval });
// Spec: IMPS-765
// Why: `fail` of the server log once the log is open, so an unexpected throw of the start leaves its ServerFailed line in the log.
let failInLog = null;

// Summary: readStart shall read the flags of the start and return the parsed settings and the Data Root.
// @purity non-pure
function readStart() {
  const { argv, renamedLines } = renameFormerFlags("server.js", process.argv.slice(2));
  // Spec: IMPS-565
  for (const line of renamedLines) process.stderr.write(`${line}\n`);
  const parsed = parseConfig(argv, os.tmpdir(), SKILL_DIR);
  const logPath = parsed.isValid ? parsed.config.logPath : parsed.logPath;
  // Why: A closed pipe at the output is no reason to end the Server.
  process.stdout.on("error", () => undefined);
  return { parsed, logPath, dataRoot: path.dirname(logPath) };
}

// Summary: lockDataRoot shall take `server.lock` and free it at the exit, or write ServerFailed, exit, and return false.
// Spec: IMPS-569, IMPS-571, IMPS-572, IMPS-574
// Why: The lock comes before every read and before the log is emptied, so a second start never touches the files of a running Server.
// @purity non-pure
function lockDataRoot(dataRoot) {
  try {
    const lock = takeServerLock(dataRoot);
    process.on("exit", () => lock.release());
    return true;
  } catch (error) {
    const reason = error.code === "DataRootInUse" ? error.code : "Internal";
    process.stdout.write(serverFailedLine(reason, error.message, clock.now()), () => process.exit(EXIT_CODE[reason]));
    return false;
  }
}

// Summary: migrateDataRoot shall migrate the Data Root of good settings and return `{migrationError, migrationResult}`.
// Spec: IMPS-256, IMPS-619
// @purity non-pure
async function migrateDataRoot({ parsed, dataRoot }) {
  if (!parsed.isValid) return { migrationError: null, migrationResult: {} };
  try {
    return { migrationError: null, migrationResult: await migrateWithNoFormerServer(dataRoot, parsed.config.controlPort) };
  } catch (error) {
    return { migrationError: error, migrationResult: {} };
  }
}

// Summary: createServerEvents shall return the EventSink of the Server, `hide` for its secrets, and `fail` that ends the start.
// Spec: IMPS-270
// Why: The sink adds every Token to `secrets`, and `hide` reads the same list.
// @purity non-pure
function createServerEvents(logFd) {
  const secrets = [];
  const hide = (text) => redact(text, secrets);
  const events = createEventSink({ write: logWriter(logFd), nowMs: clock.now, secrets });
  // @purity non-pure
  const fail = (reason, message) => {
    events.emit({ event: "ServerFailed", reason, problemText: hide(message) });
    process.exit(EXIT_CODE[reason]);
  };
  return { events, hide, fail };
}

// Summary: checkStart shall end the start for bad settings, a failed migration, or a held log.
// Spec: IMPS-270
// @purity non-pure
function checkStart({ parsed }, { migrationError }, { heldServerLogText }, fail) {
  if (!parsed.isValid) fail(parsed.reason, parsed.message);
  if (migrationError) fail(migrationError.code === "PortInUse" ? "PortInUse" : "MigrationFailed", String(migrationError.message));
  if (heldServerLogText !== null) fail("Internal", heldServerLogText);
}

// Summary: lanPortsOf shall return `{open, close}` of LAN mode for the Host: `open()` reads the certificate files at the time of the
// clock, binds the ports of LAN mode, and resolves to the listen result; it rejects with CertMissing or PortInUse.
// Spec: FR-046, FR-166, FR-859, FR-998, FR-1218, FR-1227, FR-1238, IMPS-206, IMPS-208
// Why: The CA port and the address of the default route are known before LAN mode is on, so no Page or Agent sees a link with no
// CA address in between (R4 glitch).
// Why: The addresses and the default route are read before the bind, so no step after the bind can fail and close a port that has
// just opened, and the ports never take a connection while the links are still unknown (R4 glitch, review N No 11).
// @purity non-pure
function lanPortsOf({ dataRoot, events, hide, boardApiOf }) {
  return Object.freeze({
    // @purity non-pure
    async open() {
      const { tls, caDer, certAddresses, isDeprecated, certEndMs } = readLanStart(dataRoot, clock.now());
      const interfaces = offeredInterfacesOf(lanInterfaces(os.networkInterfaces()), certAddresses);
      const routeAddress = await defaultRouteAddress();
      const { caPort, caProblemText } = await boardApiOf().listenLan({ tls, caDer });
      if (caProblemText) events.emit({ event: "CaPortFailed", problemText: hide(caProblemText) });
      return { caPort, addresses: interfaces.map(({ address }) => address), interfaces, routeAddress, isDeprecated, certEndMs };
    },
    // @purity non-pure
    close: () => boardApiOf().closeLan(),
  });
}

// Summary: pageLibraryFetcherOf shall return the PageLibraryFetcher of the Data Root, or end the start with ServerFailed Internal
// that names `vendor-manifest.json` when the list is missing or cannot be read.
// Spec: IMPS-754, IMPS-758, IMPS-764
// Why: `GRWB_VENDOR_COPIES_FOLDER` names a folder of checked copies for a computer with no internet, and for the tests. The failure goes
// into the log through `fail`, so board.js and the user read the cause and not an exit with no line.
// @purity non-pure
function pageLibraryFetcherOf({ dataRoot, debugLog, fail }) {
  try {
    return createPageLibraryFetcher({
      manifestPath: VENDOR_MANIFEST_PATH, vendorRoot: dataRootPaths(dataRoot).vendor,
      sourceFolder: process.env.GRWB_VENDOR_COPIES_FOLDER ? path.resolve(process.env.GRWB_VENDOR_COPIES_FOLDER) : null, clock,
      // Spec: FR-1054, IMPS-601
      onStateError: (eventName, stateName) => debugLog.write({ component: "PageLibraryFetchStateMachine", event: eventName, errorCode: `UnexpectedIn${stateName}` }),
    });
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return fail(error.code, error.message);
  }
}

// Summary: createServer shall wire the Host and the two APIs, and return them; a signal or an empty Host stops the Server.
// @purity non-pure
function createServer({ config, dataRoot, events, hide, debugLog, startNotices, fail }) {
  let isStopStarted = false;
  const pageLibraryFetcher = pageLibraryFetcherOf({ dataRoot, debugLog, fail });
  const keptFolder = readKeptFolder(dataRoot);
  const host = createHostBoards({
    catalog: createBoardCatalog(dataRoot, clock.now), config, events, clock, debugLog, keptFolder, ports: BOARD_SERVER_PORTS,
    lanPorts: lanPortsOf({ dataRoot, events, hide, boardApiOf: () => boardApi }),
    startNotices, onKeptFolderTold: (leftTexts) => forgetKeptFolder(dataRoot, leftTexts), onNoticesLeft: (texts) => rememberNotices(dataRoot, texts),
    // Why: The reply of the request that closed the last Board goes out first.
    onEmpty: (reason) => setImmediate(stop, reason),
  });
  const boardApi = createBoardApi({ host, config, clock, pageDir: PAGE_DIR, pageLibraryFetcher, redact: hide, debugLog });
  const controlApi = createControlApi({ host, config, clock, pageLibraryFetcher, redact: hide, debugLog, onStop: () => stop("request") });

  // Summary: stop shall save and close the streams in one step, then close the ports, then exit with 0.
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

  // Spec: FR-1053, IMPS-600
  // Why: The last net: an error in one callback belongs to one Board or one Page, and the other Boards have to live on.
  process.on("uncaughtException", (error) => debugLog.write({ component: "server", event: "ErrorCaught", errorCode: faultCodeOf(error) }));
  process.on("SIGINT", () => stop("request"));
  process.on("SIGTERM", () => stop("request"));
  return { host, boardApi, controlApi, pageLibraryFetcher };
}

// Summary: startApis shall open both ports, start the Host and the fetch of the libraries of the Page, and send ServerStarted and the notices of the start.
// Spec: FR-005, FR-044
// Why: LAN mode is off at the start; it starts later on request (4.4.14, ADR-57).
// @purity non-pure
async function startApis({ config, events, fail, startNotices }, { host, boardApi, controlApi, pageLibraryFetcher }) {
  try {
    await boardApi.listen();
    await controlApi.listen();
  } catch (error) {
    fail(error && error.code === "EADDRINUSE" ? "PortInUse" : "Internal", `cannot listen: ${error && error.message}`);
  }
  // Why: No `await` stands between the open Control port and this line, so no request finds the Host before its start.
  host.start();
  // Spec: IMPS-754
  pageLibraryFetcher.start();
  events.emit({ event: "ServerStarted", version: BOARD_SERVER_PORTS.version, port: config.port, controlPort: config.controlPort });
  // Spec: FR-1036, FR-1068, FR-1091, FR-1107, FR-1108, FR-1112
  for (const problemText of startNotices) events.emit({ event: "BoardFileSetAside", problemText });
}

// Summary: main shall lock and migrate the Data Root, then open the log, delete the old unload copies, then start the Server.
// Spec: IMPS-256, IMPS-270, FR-889, IMPS-569, IMPS-571, IMPS-572, IMPS-574, IMPS-619
// @purity non-pure
async function main() {
  const start = readStart();
  if (!lockDataRoot(start.dataRoot)) return;
  const migration = await migrateDataRoot(start);
  const { dataRoot, logPath } = start;
  const log = openServerLog({ isConfigValid: start.parsed.isValid, dataRoot, logPath, migrationError: migration.migrationError });
  const { events, hide, fail } = createServerEvents(log.logFd);
  failInLog = fail;
  checkStart(start, migration, log, fail);
  const { config } = start.parsed;
  const debugLog = createDebugLog(dataRoot, clock.now, { isOff: log.heldDebugLogText !== null });
  const startNotices = startNoticesOf(dataRoot, migration.migrationResult, log.heldDebugLogText);
  // Spec: FR-1252, IMPS-762
  // Why: After the migration, so the copies that it moved follow the same rule, and before any Board loads.
  deleteExpiredUnloadCopiesOfDataRoot(dataRoot, clock.now());
  const server = createServer({ config, dataRoot, events, hide, debugLog, startNotices, fail });
  await startApis({ config, events, fail, startNotices }, server);
}

// Summary: startNoticesOf shall return the sentences for the user from the start, each once.
// Spec: FR-1036, FR-1068, FR-1112
// Why: The sentence of a held debug log can be there from the start before.
// @purity semi-pure-mutable
function startNoticesOf(dataRoot, migrationResult, heldDebugLogText) {
  return [...new Set([...readKeptFolderNotices(dataRoot), migrationResult.problemText, heldDebugLogText].filter(Boolean))];
}

// Spec: IMPS-765
// Why: Before the log is open, only the output can carry the line; board.js then tells the exit code (IMPS-617).
main().catch((error) => {
  // @purity non-pure
  const problemText = String(error && error.stack);
  if (failInLog !== null) failInLog("Internal", problemText);
  process.stdout.write(serverFailedLine("Internal", problemText, clock.now()));
  process.exit(EXIT_CODE.Internal);
});
