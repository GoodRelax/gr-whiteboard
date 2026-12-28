"use strict";

// Summary: PageLibraryFetcher (Adapter) fetches the libraries of the Page into `<Data Root>/vendor/<manifest ID>/` at the first start,
// checks each file against `vendor-manifest.json` of the plugin, and finds the checked file of a path under `/vendor/`.
// Spec: FR-1248, FR-1249, FR-1250, FR-1251, IMPS-754, IMPS-755, IMPS-756, IMPS-757, IMPS-758, IMPS-759, IMPS-760
// Why: The PageLibraryFetchStateMachine (4.4.15) holds the state of the copies in one value, `currentPageLibraryFetchState`.
// Why: The plugin holds only the list (R-332). The tool `tools/vendor-page-libraries` writes the copies through the same
// `fetchVendorCopies`, so the tool and the Board Server write the same bytes.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { AppError } = require("./app-error");
const { servedModuleOf } = require("./esm-module-rules");
const { isIntegrityMet, tarEntriesOf } = require("./npm-tarball");
const { createTimer } = require("./timer-state-machine");

// Spec: IMPS-754
const VENDOR_MANIFEST_NAME = "vendor-manifest.json";
const MANIFEST_ID_DIGITS = 16;
const MANIFEST_ID_PATTERN = /^[0-9a-f]{16}$/;
const FETCHING_PREFIX = ".fetching-";
// Spec: IMPS-756
const PARALLEL_FETCH_COUNT = 8;
const FETCH_TRY_COUNT = 3;
const FETCH_LIMIT_MS = 60000;
// Spec: IMPS-759
const OPEN_WAIT_MS = 60000;
// Why: A generic client name; the fetch sends no data of the user.
const USER_AGENT = "gr-whiteboard-page-library-fetcher/1.0";
const PAGE_LIBRARIES_UNAVAILABLE_CODE = "PageLibrariesUnavailable";
const PAGE_LIBRARIES_UNAVAILABLE_STATUS = 503;

// Summary: unavailableError shall return the AppError of FR-1249 with the cause.
// @purity pure
function unavailableError(cause) {
  return new AppError(PAGE_LIBRARIES_UNAVAILABLE_CODE, PAGE_LIBRARIES_UNAVAILABLE_STATUS, `the libraries of the page are not ready: ${cause}`);
}

// Summary: manifestIdOf shall return the manifest ID of the bytes of `vendor-manifest.json`, with each CRLF changed to LF first.
// Spec: IMPS-754
// @purity pure
function manifestIdOf(manifestBytes) {
  const lfBytes = Buffer.from(Buffer.from(manifestBytes).toString("latin1").replace(/\r\n/g, "\n"), "latin1");
  return crypto.createHash("sha256").update(lfBytes).digest("hex").slice(0, MANIFEST_ID_DIGITS);
}

// Summary: readVendorManifest shall return the bytes and the list of `vendor-manifest.json` at `manifestPath`, or throw the AppError
// Internal that names the list as the cause when the file is missing, cannot be read, or holds no list `servedFiles`.
// Spec: IMPS-764
// Why: The list is part of the plugin, so the cause is a broken install of the plugin and not the data folder; board.js and
// server.js tell the same sentence.
// @purity semi-pure-mutable
function readVendorManifest(manifestPath) {
  try {
    const manifestBytes = fs.readFileSync(manifestPath);
    const manifest = JSON.parse(manifestBytes.toString("utf8"));
    if (manifest === null || typeof manifest !== "object" || !Array.isArray(manifest.servedFiles)) throw new Error("no list servedFiles");
    return { manifestBytes, manifest };
  } catch (error) {
    const reason = error.code || error.message;
    const problemText = `${VENDOR_MANIFEST_NAME} of the plugin, the list of the libraries of the page, is missing or cannot be read`;
    throw new AppError("Internal", 500, `${problemText} (${reason}); install the plugin again`);
  }
}

// @purity pure
function sha256Of(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

// @purity pure
function filePathOf(folder, vendorPath) {
  return path.join(folder, ...vendorPath.split("/"));
}

// Summary: fetchBytes shall return the bytes of one address, with `finalAddress` and `contentType`, after at most 3 tries.
// Spec: IMPS-756
// Why: Only a missing reply or a 5xx status comes again; a 4xx status is the answer.
// @purity non-pure
async function fetchBytes(address) {
  let lastError = null;
  for (let attempt = 1; attempt <= FETCH_TRY_COUNT; attempt += 1) {
    let reply;
    try {
      reply = await fetch(address, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(FETCH_LIMIT_MS) });
    } catch (error) {
      lastError = new Error(`no reply from ${new URL(address).host} (${error.cause && error.cause.code ? error.cause.code : error.name})`);
      continue;
    }
    if (!reply.ok) {
      lastError = new Error(`HTTP ${reply.status} for ${address}`);
      if (reply.status >= 500) continue;
      break;
    }
    const bytes = Buffer.from(await reply.arrayBuffer());
    bytes.finalAddress = reply.url || address;
    bytes.contentType = reply.headers.get("content-type") || "";
    return bytes;
  }
  throw lastError;
}

// Summary: readServedBytes shall return the bytes of one file of the list as the Board Server serves them, from its source.
// Spec: IMPS-756, IMPS-758
// @purity non-pure
async function readServedBytes(file, sources) {
  if (sources.sourceFolder !== null) {
    try {
      return await fs.promises.readFile(filePathOf(sources.sourceFolder, file.vendorPath));
    } catch (error) {
      throw unavailableError(`GRWB_VENDOR_COPIES_FOLDER holds no readable file ${file.vendorPath} (${error.code || error.name})`);
    }
  }
  if (file.esmShAddress !== undefined) {
    const fetched = await sources.fetchBytes(file.esmShAddress);
    return Buffer.from(servedModuleOf(fetched.toString("utf8"), file.esmShAddress, sources.manifest.addressAliases), "utf8");
  }
  const entries = await sources.readTarballEntries(file.tarballPackage);
  const data = entries.get(file.pathInTarball);
  if (data === undefined) throw unavailableError(`the npm tarball ${file.tarballPackage} holds no file ${file.pathInTarball}`);
  return data;
}

// Summary: tarballReaderOf shall return a function that fetches each tarball of the list once, checks its integrity, and returns
// its files by their paths.
// Spec: IMPS-756, IMPS-757
// @purity non-pure
function tarballReaderOf(manifest, fetcher) {
  const read = new Map();
  return (packageName) => {
    // @purity non-pure
    if (!read.has(packageName)) {
      read.set(packageName, (async () => {
        // @purity non-pure
        const tarball = manifest.tarballs.find((entry) => entry.package === packageName);
        if (tarball === undefined) throw unavailableError(`the list names no tarball ${packageName}`);
        const bytes = await fetcher(tarball.address);
        if (!isIntegrityMet(bytes, tarball.integrity)) {
          throw unavailableError(`the npm tarball ${packageName} differs from its integrity in vendor-manifest.json`);
        }
        return new Map(tarEntriesOf(zlib.gunzipSync(bytes)).map((entry) => [entry.name, entry.data]));
      })());
    }
    return read.get(packageName);
  };
}

// @purity non-pure
function removeFolder(folder) {
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
}

// Summary: removeOtherFolders shall remove each folder of a former list and each working folder in the vendor folder.
// Spec: IMPS-755
// Why: Only the names that the fetch gives go; another name in the folder stays.
// @purity non-pure
function removeOtherFolders(vendorRoot, keptName) {
  for (const name of fs.readdirSync(vendorRoot)) {
    if (name !== keptName && (MANIFEST_ID_PATTERN.test(name) || name.startsWith(FETCHING_PREFIX))) removeFolder(path.join(vendorRoot, name));
  }
}

// Summary: writeCopy shall write one checked file, as a hard link to the checked file of GRWB_VENDOR_COPIES_FOLDER when the disk allows it.
// Spec: IMPS-758
// Why: Each Board Server of the tests takes the copies from one cache; a link saves the 48 MB of a copy at each start. The fetch
// only reads the copies, so the link and the cache never differ.
// @purity non-pure
async function writeCopy(target, bytes, sourcePath) {
  if (sourcePath !== null) {
    try {
      await fs.promises.link(sourcePath, target);
      return;
    } catch {
      // Why: Another disk, or a file system with no hard links: the copy below.
    }
  }
  await fs.promises.writeFile(target, bytes);
}

// Summary: fetchVendorCopies shall write the checked files of the list into `<vendorRoot>/<manifest ID>/` through a working folder,
// and then remove the folders of the former lists; it rejects with PageLibrariesUnavailable and keeps nothing on a failure.
// Spec: FR-1248, FR-1249, FR-1250, FR-1251, IMPS-755, IMPS-756, IMPS-757, IMPS-758
// Why: `fetcher` is `fetchBytes` in the Board Server, a reader of the walked bytes in the tool, and a fake in the tests.
// @purity non-pure
async function fetchVendorCopies({ manifest, manifestId, vendorRoot, fetcher = fetchBytes, sourceFolder = null }) {
  const readyFolder = path.join(vendorRoot, manifestId);
  const workFolder = path.join(vendorRoot, `${FETCHING_PREFIX}${manifestId}`);
  fs.mkdirSync(vendorRoot, { recursive: true });
  for (const name of fs.readdirSync(vendorRoot)) if (name.startsWith(FETCHING_PREFIX)) removeFolder(path.join(vendorRoot, name));
  fs.mkdirSync(workFolder);
  const sources = { manifest, sourceFolder, fetchBytes: fetcher, readTarballEntries: tarballReaderOf(manifest, fetcher) };
  try {
    for (let start = 0; start < manifest.servedFiles.length; start += PARALLEL_FETCH_COUNT) {
      // Why: Every write of the batch ends before a failure removes the working folder, so no late write makes the folder again.
      const results = await Promise.allSettled(manifest.servedFiles.slice(start, start + PARALLEL_FETCH_COUNT).map(async (file) => {
        // @purity non-pure
        const bytes = await readServedBytes(file, sources);
        if (sha256Of(bytes) !== file.servedSha256) throw unavailableError(`a fetched library differs from vendor-manifest.json: ${file.vendorPath}`);
        const target = filePathOf(workFolder, file.vendorPath);
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await writeCopy(target, bytes, sourceFolder === null ? null : filePathOf(sourceFolder, file.vendorPath));
      }));
      const failed = results.find((result) => result.status === "rejected");
      if (failed !== undefined) throw failed.reason;
    }
  } catch (error) {
    removeFolder(workFolder);
    throw error instanceof AppError && error.code === PAGE_LIBRARIES_UNAVAILABLE_CODE
      ? error
      : unavailableError(`cannot fetch from esm.sh and registry.npmjs.org (${error.message}); the first start needs the internet once`);
  }
  if (fs.existsSync(readyFolder)) removeFolder(workFolder);
  else fs.renameSync(workFolder, readyFolder);
  removeOtherFolders(vendorRoot, manifestId);
}

// @purity pure
function transition(source, trigger, target, effects) {
  return Object.freeze({ source, trigger, target, effects: Object.freeze(effects) });
}

// @purity pure
function unhandled(source, trigger, handling) {
  return Object.freeze({ source, trigger, handling });
}

// Summary: PAGE_LIBRARY_FETCH_STATE_MACHINE is the PageLibraryFetchStateMachine of `docs/data/state-machines.json` (4.4.15), one
// row per cell.
// Why: The effects are the names of the effect functions of createPageLibraryFetcher, in the order of the words of the JSON. The
// initial state has a guard on the folder of the manifest ID, so `initialStateOf` holds it.
const PAGE_LIBRARY_FETCH_STATE_MACHINE = Object.freeze({
  name: "PageLibraryFetchStateMachine",
  states: Object.freeze(["NotFetched", "Fetching", "Ready", "Unavailable"]),
  transitions: Object.freeze([
    transition("NotFetched", "ListenCompleted", "Fetching", ["startFetch"]),
    transition("NotFetched", "OpenRequested", "Fetching", ["startFetch", "holdOpen", "startOpenWaitTimer"]),
    transition("Fetching", "OpenRequested", "Fetching", ["holdOpen", "startOpenWaitTimer"]),
    transition("Ready", "OpenRequested", "Ready", ["goOnWithOpen"]),
    transition("Unavailable", "OpenRequested", "Fetching", ["startNewFetch", "holdOpen", "startOpenWaitTimer"]),
    transition("Fetching", "FetchSucceeded", "Ready", ["clearOpenWaitTimers", "goOnWithHeldOpens"]),
    transition("Fetching", "FetchFailed", "Unavailable", ["keepCause", "clearOpenWaitTimers", "replyCauseToHeldOpens"]),
    transition("Fetching", "OpenWaitTimerExpired", "Fetching", ["replyStillFetchingToOpen"]),
  ]),
  unhandled: Object.freeze([
    unhandled("Fetching", "ListenCompleted", "error"),
    unhandled("Ready", "ListenCompleted", "ignore"),
    unhandled("Unavailable", "ListenCompleted", "error"),
    unhandled("NotFetched", "FetchSucceeded", "error"),
    unhandled("Ready", "FetchSucceeded", "error"),
    unhandled("Unavailable", "FetchSucceeded", "error"),
    unhandled("NotFetched", "FetchFailed", "error"),
    unhandled("Ready", "FetchFailed", "error"),
    unhandled("Unavailable", "FetchFailed", "error"),
    unhandled("NotFetched", "OpenWaitTimerExpired", "error"),
    unhandled("Ready", "OpenWaitTimerExpired", "ignore"),
    unhandled("Unavailable", "OpenWaitTimerExpired", "ignore"),
  ]),
});

// Summary: initialStateOf shall return the state of the PageLibraryFetchStateMachine at its creation.
// Spec: IMPS-754
// @purity pure
function initialStateOf(isReadyFolderPresent) {
  return isReadyFolderPresent ? "Ready" : "NotFetched";
}

// Summary: pageLibraryFetchTransitionOf shall return the transition of the state and the event, or null for a pair that the
// table leaves unhandled.
// @purity pure
function pageLibraryFetchTransitionOf(stateName, eventName) {
  return PAGE_LIBRARY_FETCH_STATE_MACHINE.transitions.find((each) => each.source === stateName && each.trigger === eventName) || null;
}

// Summary: pageLibraryFetchUnhandledOf shall return the unhandled cell of the state and the event, or null.
// @purity pure
function pageLibraryFetchUnhandledOf(stateName, eventName) {
  return PAGE_LIBRARY_FETCH_STATE_MACHINE.unhandled.find((each) => each.source === stateName && each.trigger === eventName) || null;
}

// Summary: createPageLibraryFetcher shall return the copies of the libraries of one Data Root: `start`, `whenReady`, `unreadyError`,
// `checkedFilePathOf`, `state`, and `dispatch` of the one PageLibraryFetchStateMachine of the Board Server.
// Spec: IMPS-754, IMPS-759, IMPS-760, FR-1054
// Why: One generic dispatcher runs the table, with a queue of events and run-to-completion (R4). The fetch ends in one event,
// FetchSucceeded or FetchFailed, and each held open waits behind its own OpenWaitTimer (4.4.12), so no effect waits. `clock`
// gives the timers, so a test decides when the wait of an open ends. `fetchCopies()` runs one fetch of IMPS-755 and returns its
// Promise; the tests give a fake. `onStateError(eventName, stateName)` gets an event that the table marks `error` (it cannot
// happen by design; the Board Server writes it into debug.log, IMPS-601).
// @purity non-pure
function createPageLibraryFetcher({ manifestPath, vendorRoot, sourceFolder = null, fetcher = fetchBytes, clock, fetchCopies = null, onStateError = () => {} }) {
  const { manifestBytes, manifest } = readVendorManifest(manifestPath);
  const manifestId = manifestIdOf(manifestBytes);
  const readyFolder = path.join(vendorRoot, manifestId);
  const listedPaths = new Set(manifest.servedFiles.map((file) => file.vendorPath));
  const runFetch = fetchCopies || (() => fetchVendorCopies({ manifest, manifestId, vendorRoot, fetcher, sourceFolder }));
  let currentPageLibraryFetchState = initialStateOf(fs.existsSync(readyFolder));
  // Why: The cause of the last failed fetch; it holds a value only in `Unavailable` (OMPV).
  let keptCause = null;
  // Why: The opens that wait in `Fetching`, each with its waiter and its OpenWaitTimer.
  let heldOpens = [];
  let isRunning = false;
  const queue = [];

  // Summary: answerHeldOpens shall take every held open out of the list and give each to `answer`.
  // @purity non-pure
  function answerHeldOpens(answer) {
    const answered = heldOpens;
    heldOpens = [];
    for (const open of answered) answer(open);
  }

  const effects = Object.freeze({
    // Spec: FR-1248, IMPS-755
    // Why: The fetch starts here and raises its result later through `dispatch`; the effect does not wait for it.
    // @purity non-pure
    startFetch() {
      new Promise((resolve) => resolve(runFetch())).then(
        () => dispatch({ trigger: "FetchSucceeded" }),
        (error) => dispatch({ trigger: "FetchFailed", cause: error instanceof AppError ? error : unavailableError(error.message) }),
      );
    },
    // Spec: IMPS-759
    // Why: An open after a failed fetch fetches again, so a computer that comes back on the internet needs no restart.
    // @purity non-pure
    startNewFetch() {
      keptCause = null;
      effects.startFetch();
    },
    // @purity non-pure
    holdOpen(event) {
      heldOpens.push(event.open);
    },
    // Spec: IMPS-759
    // @purity non-pure
    startOpenWaitTimer(event) {
      const { open } = event;
      open.timer = createTimer({ clock, durationMs: open.limitMs, onExpired: () => dispatch({ trigger: "OpenWaitTimerExpired", open }) });
      open.timer.start();
    },
    // @purity non-pure
    goOnWithOpen(event) {
      event.open.waiter.resolve();
    },
    // @purity non-pure
    clearOpenWaitTimers() {
      for (const open of heldOpens) open.timer.clear();
    },
    // @purity non-pure
    goOnWithHeldOpens() {
      answerHeldOpens((open) => open.waiter.resolve());
    },
    // Spec: FR-1249
    // @purity non-pure
    keepCause(event) {
      keptCause = event.cause;
    },
    // Spec: FR-1249
    // @purity non-pure
    replyCauseToHeldOpens() {
      answerHeldOpens((open) => open.waiter.reject(keptCause));
    },
    // Spec: IMPS-759
    // @purity non-pure
    replyStillFetchingToOpen(event) {
      heldOpens = heldOpens.filter((open) => open !== event.open);
      event.open.waiter.reject(unavailableError("the Board Server still fetches them (first start, about 48 MB); open the board again in a minute"));
    },
  });

  // Summary: step shall move the machine by the table for one event and run the effects of the transition after the state changed.
  // @purity non-pure
  function step(event) {
    const sourceState = currentPageLibraryFetchState;
    const branch = pageLibraryFetchTransitionOf(sourceState, event.trigger);
    if (branch === null) {
      const cell = pageLibraryFetchUnhandledOf(sourceState, event.trigger);
      if (!cell || cell.handling === "error") onStateError(event.trigger, sourceState);
      return;
    }
    currentPageLibraryFetchState = branch.target;
    for (const effectName of branch.effects) effects[effectName](event);
  }

  // Summary: dispatch shall put the event into the queue and, unless the machine runs already, take the events one by one.
  // @purity non-pure
  function dispatch(event) {
    queue.push(event);
    if (isRunning) return;
    isRunning = true;
    try {
      while (queue.length > 0) step(queue.shift());
    } finally {
      isRunning = false;
    }
  }

  // Summary: start shall raise ListenCompleted, after the Board API and the Control API listen.
  // Spec: IMPS-754
  // @purity non-pure
  function start() {
    dispatch({ trigger: "ListenCompleted" });
  }

  // Summary: whenReady shall raise OpenRequested and return a Promise that resolves when the copies are ready, and rejects with
  // PageLibrariesUnavailable when the fetch fails or does not end within `limitMs`.
  // Spec: IMPS-759
  // @purity non-pure
  function whenReady(limitMs = OPEN_WAIT_MS) {
    return new Promise((resolve, reject) => dispatch({ trigger: "OpenRequested", open: { waiter: { resolve, reject }, limitMs, timer: null } }));
  }

  // Summary: unreadyError shall return the error of the state for the Board API, or null in `Ready`; it changes nothing.
  // Spec: IMPS-760
  // @purity semi-pure-mutable
  function unreadyError() {
    if (currentPageLibraryFetchState === "Ready") return null;
    if (currentPageLibraryFetchState === "Unavailable") return keptCause;
    return unavailableError("the Board Server still fetches them (first start)");
  }

  // Summary: checkedFilePathOf shall return the path of the checked file of a path under `/vendor/`, or null for a path outside the list.
  // Spec: IMPS-749
  // @purity semi-pure-mutable
  function checkedFilePathOf(vendorPath) {
    return listedPaths.has(vendorPath) ? filePathOf(readyFolder, vendorPath) : null;
  }

  return Object.freeze({ manifestId, start, whenReady, unreadyError, checkedFilePathOf, dispatch, state: () => currentPageLibraryFetchState });
}

module.exports = {
  FETCHING_PREFIX, OPEN_WAIT_MS, PAGE_LIBRARY_FETCH_STATE_MACHINE, PAGE_LIBRARIES_UNAVAILABLE_CODE, VENDOR_MANIFEST_NAME, createPageLibraryFetcher,
  fetchBytes, fetchVendorCopies, manifestIdOf, pageLibraryFetchTransitionOf, readVendorManifest, unavailableError,
};
