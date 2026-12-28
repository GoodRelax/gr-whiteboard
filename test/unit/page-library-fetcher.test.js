"use strict";

// Summary: Tests the fetch of the libraries of the Page into the Data Root (page-library-fetcher.js) with a fake esm.sh, a fake npm
// registry, and a fake clock; no test reaches the network.
// Why: The PageLibraryFetchStateMachine (4.4.15) gets the table against state-machines.json and one test per cell (R4).

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const {
  PAGE_LIBRARY_FETCH_STATE_MACHINE, createPageLibraryFetcher, fetchVendorCopies, manifestIdOf, pageLibraryFetchTransitionOf, readVendorManifest,
  unavailableError,
} = require(path.join(LIB, "page-library-fetcher"));
const { cellKeyOf, cellTitleOf, cellsOf, machineOf, pairsWithoutCellOf } = require("./state-machine-cells");

const ESM = "https://esm.sh";
const TARBALL_ADDRESS = "https://registry.npmjs.org/lib/-/lib-1.0.0.tgz";

// Summary: tarOf shall make an uncompressed tar archive of { name, text } files with ustar headers.
function tarOf(files) {
  const blocks = [];
  for (const { name, text } of files) {
    const data = Buffer.from(text, "utf8");
    const header = Buffer.alloc(512, 0);
    header.write(name, 0, "utf8");
    header.write(data.length.toString(8).padStart(11, "0"), 124, "utf8");
    header.write("0", 156, "utf8");
    blocks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512, 0));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024, 0)]);
}

function sha256Of(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

// Summary: sourcesOf shall return a list of three files (a module that imports through a stub, its target, and a CSS file of a
// tarball), the replies of the fake hosts, and the bytes that the Board Server serves.
function sourcesOf() {
  const stub = `${ESM}/dep@^1.0.0?target=es2022`;
  const raw = {
    [`${ESM}/app@1.0.0/es2022/app.mjs`]: 'import d from"/dep@^1.0.0?target=es2022";const f=`https://esm.sh/${"app"}@1.0.0/fonts/`;',
    [`${ESM}/dep@1.2.0/es2022/dep.mjs`]: "export default 1;",
  };
  const served = {
    "packages/app@1.0.0/es2022/app.mjs": 'import d from"../../dep@1.2.0/es2022/dep.mjs";const f=`${self.location.origin}/vendor/packages/${"app"}@1.0.0/fonts/`;',
    "packages/dep@1.2.0/es2022/dep.mjs": "export default 1;",
    "packages/lib@1.0.0/dist/index.css": "body{}",
  };
  const tarball = zlib.gzipSync(tarOf([{ name: "package/dist/index.css", text: "body{}" }, { name: "package/LICENSE", text: "MIT" }]));
  const manifest = {
    formatVersion: 2,
    tarballs: [{ package: "lib@1.0.0", address: TARBALL_ADDRESS, integrity: `sha512-${crypto.createHash("sha512").update(tarball).digest("base64")}` }],
    addressAliases: { [new URL(stub).href]: `${ESM}/dep@1.2.0/es2022/dep.mjs` },
    servedFiles: [
      { vendorPath: "packages/app@1.0.0/es2022/app.mjs", esmShAddress: `${ESM}/app@1.0.0/es2022/app.mjs` },
      { vendorPath: "packages/dep@1.2.0/es2022/dep.mjs", esmShAddress: `${ESM}/dep@1.2.0/es2022/dep.mjs` },
      { vendorPath: "packages/lib@1.0.0/dist/index.css", tarballPackage: "lib@1.0.0", pathInTarball: "package/dist/index.css" },
    ].map((file) => ({ ...file, byteCount: Buffer.byteLength(served[file.vendorPath]), servedSha256: sha256Of(served[file.vendorPath]) })),
  };
  const replies = new Map([...Object.entries(raw).map(([address, text]) => [address, Buffer.from(text, "utf8")]), [TARBALL_ADDRESS, tarball]]);
  return { manifest, replies, served };
}

// Summary: fakeFetcherOf shall return a fetcher that answers from `replies` and counts its requests.
function fakeFetcherOf(replies) {
  const asked = [];
  const fetcher = async (address) => {
    asked.push(address);
    if (!replies.has(address)) throw new Error(`no reply from ${new URL(address).host} (ENOTFOUND)`);
    return replies.get(address);
  };
  return { fetcher, asked };
}

function tempFolder(t) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "wbc-vendor-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  return folder;
}

function writeFiles(folder, files) {
  for (const [vendorPath, text] of Object.entries(files)) {
    const target = path.join(folder, ...vendorPath.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
}

// Summary: manualClock shall return a clock whose timers run only when the test fires them; `durations` tells the time of each
// pending timer.
function manualClock() {
  const timers = new Map();
  let next = 1;
  return {
    setTimeout: (run, ms) => { timers.set(next, { run, ms }); return next++; },
    clearTimeout: (id) => { timers.delete(id); },
    fire: () => { for (const [id, { run }] of [...timers]) { timers.delete(id); run(); } },
    durations: () => [...timers.values()].map((timer) => timer.ms),
  };
}

// Spec: SCN-659, FR-1248, FR-1250, IMPS-755, IMPS-756, IMPS-757
test("SCN-659: The first start fetches the libraries of the Page into the Data Root", async (t) => {
  const vendorRoot = tempFolder(t);
  const { manifest, replies, served } = sourcesOf();
  const older = path.join(vendorRoot, "0123456789abcdef");
  fs.mkdirSync(older);
  fs.mkdirSync(path.join(vendorRoot, "notes-of-the-user"));
  const { fetcher, asked } = fakeFetcherOf(replies);
  await fetchVendorCopies({ manifest, manifestId: "fedcba9876543210", vendorRoot, fetcher });
  const ready = path.join(vendorRoot, "fedcba9876543210");
  for (const [vendorPath, text] of Object.entries(served)) {
    assert.equal(fs.readFileSync(path.join(ready, ...vendorPath.split("/")), "utf8"), text, vendorPath);
  }
  assert.doesNotMatch(fs.readFileSync(path.join(ready, "packages", "app@1.0.0", "es2022", "app.mjs"), "utf8"), /esm\.sh/);
  assert.deepEqual(fs.readdirSync(vendorRoot).sort(), ["fedcba9876543210", "notes-of-the-user"]);
  assert.equal(asked.filter((address) => address === TARBALL_ADDRESS).length, 1, "each tarball once");
});

// Spec: SCN-660, FR-1249, IMPS-755, IMPS-757
test("SCN-660: A fetch that fails keeps nothing and names the cause", async (t) => {
  const { manifest, replies } = sourcesOf();
  const changed = new Map(replies);
  changed.set(`${ESM}/dep@1.2.0/es2022/dep.mjs`, Buffer.from("export default 2;"));
  const cases = [
    [changed, /differs from vendor-manifest\.json: packages\/dep@1\.2\.0\/es2022\/dep\.mjs/],
    [new Map([...replies, [TARBALL_ADDRESS, Buffer.from("other")]]), /npm tarball lib@1\.0\.0 differs from its integrity/],
    [new Map(), /cannot fetch from esm\.sh and registry\.npmjs\.org \(no reply from esm\.sh \(ENOTFOUND\)\); the first start needs the internet once/],
  ];
  for (const [given, cause] of cases) {
    const vendorRoot = tempFolder(t);
    fs.mkdirSync(path.join(vendorRoot, ".fetching-0000000000000000"));
    const { fetcher } = fakeFetcherOf(given);
    await assert.rejects(fetchVendorCopies({ manifest, manifestId: "fedcba9876543210", vendorRoot, fetcher }), (error) => {
      assert.equal(error.code, "PageLibrariesUnavailable");
      assert.equal(error.status, 503);
      assert.match(error.message, cause);
      return true;
    });
    assert.deepEqual(fs.readdirSync(vendorRoot), [], String(cause));
  }
});

// Spec: SCN-661, FR-1251, IMPS-758
test("SCN-661: The libraries come from the folder of GRWB_VENDOR_COPIES_FOLDER", async (t) => {
  const { manifest, served } = sourcesOf();
  const sourceFolder = tempFolder(t);
  writeFiles(sourceFolder, served);
  const vendorRoot = tempFolder(t);
  const { fetcher, asked } = fakeFetcherOf(new Map());
  await fetchVendorCopies({ manifest, manifestId: "fedcba9876543210", vendorRoot, fetcher, sourceFolder });
  assert.deepEqual(asked, []);
  assert.equal(fs.readFileSync(path.join(vendorRoot, "fedcba9876543210", "packages", "lib@1.0.0", "dist", "index.css"), "utf8"), "body{}");
  writeFiles(sourceFolder, { "packages/lib@1.0.0/dist/index.css": "body{color:red}" });
  const otherRoot = tempFolder(t);
  await assert.rejects(fetchVendorCopies({ manifest, manifestId: "fedcba9876543210", vendorRoot: otherRoot, fetcher, sourceFolder }),
    { code: "PageLibrariesUnavailable", message: /packages\/lib@1\.0\.0\/dist\/index\.css/ });
  assert.deepEqual(fs.readdirSync(otherRoot), []);
});

// Summary: copiesOf shall write a list file and return createPageLibraryFetcher over a fresh vendor folder with a fake fetcher.
function copiesOf(t, replies) {
  const folder = tempFolder(t);
  const { manifest } = sourcesOf();
  const manifestPath = path.join(folder, "vendor-manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest));
  const clock = manualClock();
  const { fetcher, asked } = fakeFetcherOf(replies);
  const copies = createPageLibraryFetcher({ manifestPath, vendorRoot: path.join(folder, "vendor"), fetcher, clock });
  return { copies, clock, asked, folder, manifestPath };
}

// Spec: SCN-662, FR-1249, IMPS-754, IMPS-759, IMPS-760
test("SCN-662: The copies tell PageLibrariesUnavailable while the libraries are not ready, and an open after a failure fetches again", async (t) => {
  const { replies } = sourcesOf();
  const given = new Map();
  const { copies, asked } = copiesOf(t, given);
  assert.equal(copies.unreadyError().code, "PageLibrariesUnavailable");
  assert.equal(copies.checkedFilePathOf("packages/lib@1.0.0/dist/index.css") !== null, true);
  assert.equal(copies.checkedFilePathOf("vendor-manifest.json"), null);
  await assert.rejects(copies.whenReady(), { code: "PageLibrariesUnavailable", message: /the first start needs the internet once/ });
  assert.match(copies.unreadyError().message, /the first start needs the internet once/);
  const firstAsked = asked.length;
  for (const [address, bytes] of replies) given.set(address, bytes);
  await copies.whenReady();
  assert.ok(asked.length > firstAsked, "the open fetched again");
  assert.equal(copies.unreadyError(), null);
  assert.equal(fs.readFileSync(copies.checkedFilePathOf("packages/lib@1.0.0/dist/index.css"), "utf8"), "body{}");
});

// Section: the PageLibraryFetchStateMachine (4.4.15)

const SPEC_MACHINE = machineOf("PageLibraryFetchStateMachine");
// Why: The words of the effects of the PageLibraryFetchStateMachine, as state-machines.json writes them.
const EFFECT_TEXTS = Object.freeze({
  startFetch: "start the fetch of IMPS-755",
  startNewFetch: "start a new fetch of IMPS-755",
  holdOpen: "hold the open",
  startOpenWaitTimer: "start its OpenWaitTimer",
  goOnWithOpen: "go on with the open",
  clearOpenWaitTimers: "clear each OpenWaitTimer",
  goOnWithHeldOpens: "go on with each held open",
  keepCause: "keep the cause",
  replyCauseToHeldOpens: "reply 503 PageLibrariesUnavailable with the cause to each held open",
  replyStillFetchingToOpen: "reply 503 PageLibrariesUnavailable (the fetch still runs) to the open of the timer",
});
const OFFLINE = "offline";

// Summary: flush shall resolve after the Promise jobs that are due now, so the result of a fake fetch reaches the machine.
// Why: No timer and no real wait: the fake fetch settles in the same turn.
function flush() {
  return new Promise((resolve) => setImmediate(resolve));
}

// Summary: tracked shall return the Promise of an open with `settled`: "pending", "resolved", "rejected cause" (the cause of the
// failed fetch), or "rejected stillFetching" (the fetch still runs).
function tracked(promise) {
  const record = { settled: "pending" };
  promise.then(() => { record.settled = "resolved"; }, (error) => {
    assert.equal(error.code, "PageLibrariesUnavailable");
    record.settled = error.message.includes(OFFLINE) ? "rejected cause" : (/still fetches them/.test(error.message) ? "rejected stillFetching" : `rejected ${error.message}`);
  });
  return record;
}

// Summary: fetchFixtureOf shall return copies whose fetch is a fake that waits for the test, with a manual clock and a log of the
// cells "error"; `isReadyFolderPresent` makes the folder of the manifest ID before the creation.
function fetchFixtureOf(t, { isReadyFolderPresent = false } = {}) {
  const folder = tempFolder(t);
  const manifestBytes = Buffer.from(JSON.stringify(sourcesOf().manifest));
  const manifestPath = path.join(folder, "vendor-manifest.json");
  fs.writeFileSync(manifestPath, manifestBytes);
  if (isReadyFolderPresent) fs.mkdirSync(path.join(folder, "vendor", manifestIdOf(manifestBytes)), { recursive: true });
  const fetches = [];
  const heard = [];
  const fixture = { fetches, heard, fetchCount: 0, clock: manualClock() };
  fixture.copies = createPageLibraryFetcher({
    manifestPath, vendorRoot: path.join(folder, "vendor"), clock: fixture.clock,
    fetchCopies: () => new Promise((resolve, reject) => { fixture.fetchCount += 1; fetches.push({ resolve, reject }); }),
    onStateError: (eventName, stateName) => heard.push(`error ${eventName} ${stateName}`),
  });
  return fixture;
}

// Spec: FR-1248, R-332
test("should hold in the table of page-library-fetcher.js the rows of the PageLibraryFetchStateMachine of state-machines.json, with the effects", () => {
  const specRows = SPEC_MACHINE.transitions.filter((row) => row.source !== "initial")
    .map((row) => `${row.source} ${row.trigger} ${row.target} / ${row.effect || ""}`).sort();
  const codeRows = PAGE_LIBRARY_FETCH_STATE_MACHINE.transitions
    .map((row) => `${row.source} ${row.trigger} ${row.target} / ${row.effects.map((effect) => EFFECT_TEXTS[effect]).join(", ")}`).sort();
  assert.deepEqual(codeRows, specRows);
  assert.deepEqual([...PAGE_LIBRARY_FETCH_STATE_MACHINE.states].sort(), [...SPEC_MACHINE.states].sort());
  const codeUnhandled = PAGE_LIBRARY_FETCH_STATE_MACHINE.unhandled.map((cell) => `${cell.source} ${cell.trigger} ${cell.handling}`).sort();
  assert.deepEqual(codeUnhandled, SPEC_MACHINE.unhandled.map((cell) => `${cell.source} ${cell.trigger} ${cell.handling}`).sort());
  for (const cell of SPEC_MACHINE.unhandled) assert.equal(pageLibraryFetchTransitionOf(cell.source, cell.trigger), null, cellKeyOf(cell));
});

// Spec: FR-1248
test("should find a cell for every pair of a state and an event of the PageLibraryFetchStateMachine", () => {
  assert.deepEqual(pairsWithoutCellOf(SPEC_MACHINE), []);
  assert.equal(cellsOf(SPEC_MACHINE).length, 20, "8 transitions, 9 error cells, and 3 ignore cells");
});

// Spec: IMPS-754
test("given the two guards of the initial state, when the copies are made, then the folder of the manifest ID gives Ready and no folder gives NotFetched", (t) => {
  const initials = SPEC_MACHINE.transitions.filter((row) => row.source === "initial").map((row) => row.target).sort();
  assert.deepEqual(initials, ["NotFetched", "Ready"]);
  assert.equal(fetchFixtureOf(t, { isReadyFolderPresent: true }).copies.state(), "Ready");
  assert.equal(fetchFixtureOf(t).copies.state(), "NotFetched");
});

// Why: The steps that put the machine in each state; `first` is the open of the arrangement, when one waits.
const ARRANGE = Object.freeze({
  NotFetched: (t) => ({ fixture: fetchFixtureOf(t), first: null }),
  Fetching: async (t) => {
    const fixture = fetchFixtureOf(t);
    const first = tracked(fixture.copies.whenReady());
    await flush();
    return { fixture, first };
  },
  Ready: (t) => ({ fixture: fetchFixtureOf(t, { isReadyFolderPresent: true }), first: null }),
  Unavailable: async (t) => {
    const fixture = fetchFixtureOf(t);
    const first = tracked(fixture.copies.whenReady());
    await flush();
    fixture.fetches.shift().reject(new Error(OFFLINE));
    await flush();
    return { fixture, first };
  },
});

// Summary: actOn shall raise the event of a cell: the result of the pending fetch, the timer of the held open, or the event straight.
async function actOn(fixture, trigger) {
  let acted = null;
  const pending = fixture.fetches.shift();
  if (trigger === "ListenCompleted") fixture.copies.start();
  else if (trigger === "OpenRequested") acted = tracked(fixture.copies.whenReady());
  else if (trigger === "FetchSucceeded" && pending) pending.resolve();
  else if (trigger === "FetchFailed" && pending) pending.reject(new Error(OFFLINE));
  else if (trigger === "OpenWaitTimerExpired" && fixture.clock.durations().length > 0) fixture.clock.fire();
  else if (trigger === "FetchFailed") fixture.copies.dispatch({ trigger, cause: unavailableError(OFFLINE) });
  else fixture.copies.dispatch({ trigger, open: null });
  if (pending && !["FetchSucceeded", "FetchFailed"].includes(trigger)) fixture.fetches.unshift(pending);
  await flush();
  return acted;
}

// Summary: expectedOf shall return what the effects of a cell leave: the fetches started, the timers left, how the opens end, and
// the cells "error" heard.
function expectedOf(cell, { hasFirst, timerCount }) {
  const expected = { fetchCount: 0, timerCount, first: hasFirst ? "pending" : null, acted: cell.trigger === "OpenRequested" ? "pending" : null, heard: [] };
  for (const part of cell.effect.split(", ").filter((each) => each !== "")) {
    if (part === EFFECT_TEXTS.startFetch || part === EFFECT_TEXTS.startNewFetch) expected.fetchCount += 1;
    else if (part === EFFECT_TEXTS.holdOpen) expected.acted = "pending";
    else if (part === EFFECT_TEXTS.startOpenWaitTimer) expected.timerCount += 1;
    else if (part === EFFECT_TEXTS.goOnWithOpen) expected.acted = "resolved";
    else if (part === EFFECT_TEXTS.clearOpenWaitTimers) expected.timerCount = 0;
    else if (part === EFFECT_TEXTS.goOnWithHeldOpens) expected.first = "resolved";
    else if (part === EFFECT_TEXTS.keepCause) expected.cause = OFFLINE;
    else if (part === EFFECT_TEXTS.replyCauseToHeldOpens) expected.first = "rejected cause";
    else if (part === EFFECT_TEXTS.replyStillFetchingToOpen) {
      expected.first = "rejected stillFetching";
      expected.timerCount -= 1;
    } else assert.fail(`no check for the effect part "${part}"`);
  }
  if (cell.handling === "error") expected.heard.push(`error ${cell.trigger} ${cell.source}`);
  return expected;
}

// Spec: FR-1248, FR-1249, FR-1054, IMPS-754, IMPS-755, IMPS-759, IMPS-601
for (const cell of cellsOf(SPEC_MACHINE)) {
  test(cellTitleOf("PageLibraryFetchStateMachine", cell), async (t) => {
    const { fixture, first } = await ARRANGE[cell.source](t);
    assert.equal(fixture.copies.state(), cell.source, "the arrangement reaches the source state");
    const fetchCountBefore = fixture.fetchCount;
    const expected = expectedOf(cell, { hasFirst: first !== null && first.settled === "pending", timerCount: fixture.clock.durations().length });
    const acted = await actOn(fixture, cell.trigger);
    assert.equal(fixture.copies.state(), cell.target);
    assert.equal(fixture.fetchCount - fetchCountBefore, expected.fetchCount, "the fetches started");
    assert.equal(fixture.clock.durations().length, expected.timerCount, "the OpenWaitTimers left");
    assert.deepEqual(fixture.heard, expected.heard);
    if (expected.first !== null) assert.equal(first.settled, expected.first, "the open of the arrangement");
    if (acted !== null) assert.equal(acted.settled, expected.acted, "the open of the cell");
    if (expected.cause) assert.match(fixture.copies.unreadyError().message, new RegExp(expected.cause));
  });
}

// Spec: IMPS-760
test("given each state, when the Board API reads the copies, then Ready gives no error, Unavailable the kept cause, and the others that the fetch still runs", async (t) => {
  const seen = {};
  for (const state of SPEC_MACHINE.states) {
    const { fixture } = await ARRANGE[state](t);
    const error = fixture.copies.unreadyError();
    seen[state] = error === null ? null : error.message.replace(/^the libraries of the page are not ready: /, "");
  }
  assert.deepEqual(seen, {
    NotFetched: "the Board Server still fetches them (first start)", Fetching: "the Board Server still fetches them (first start)",
    Ready: null, Unavailable: OFFLINE,
  });
});

// Spec: IMPS-759
test("given a fetch that does not end, when an open waits 60 s, then the open gets PageLibrariesUnavailable, the fetch goes on, and its end lets the next open go on", async (t) => {
  const fixture = fetchFixtureOf(t);
  fixture.copies.start();
  const waiting = tracked(fixture.copies.whenReady());
  assert.deepEqual(fixture.clock.durations(), [60000]);
  fixture.clock.fire();
  await flush();
  assert.deepEqual([waiting.settled, fixture.copies.state(), fixture.fetchCount], ["rejected stillFetching", "Fetching", 1]);
  fixture.fetches.shift().resolve();
  await flush();
  const next = tracked(fixture.copies.whenReady());
  await flush();
  assert.deepEqual([next.settled, fixture.copies.state(), fixture.fetchCount], ["resolved", "Ready", 1]);
});

// Spec: IMPS-754
test("given the folder of the manifest ID in the Data Root, when the copies start, then they are ready and fetch nothing", (t) => {
  const { replies } = sourcesOf();
  const folder = tempFolder(t);
  const manifestBytes = Buffer.from(JSON.stringify(sourcesOf().manifest));
  const manifestPath = path.join(folder, "vendor-manifest.json");
  fs.writeFileSync(manifestPath, manifestBytes);
  fs.mkdirSync(path.join(folder, "vendor", manifestIdOf(manifestBytes)), { recursive: true });
  const { fetcher, asked } = fakeFetcherOf(replies);
  const copies = createPageLibraryFetcher({ manifestPath, vendorRoot: path.join(folder, "vendor"), fetcher, clock: manualClock() });
  copies.start();
  assert.equal(copies.unreadyError(), null);
  assert.deepEqual(asked, []);
  assert.match(manifestIdOf(manifestBytes), /^[0-9a-f]{16}$/);
});

// Spec: IMPS-754
test("given the same list with LF and with CRLF line ends, when the manifest ID is computed, then both give the same ID", () => {
  const lfText = `${JSON.stringify(sourcesOf().manifest, null, 2)}\n`;
  const crlfText = lfText.replace(/\n/g, "\r\n");
  assert.notEqual(crlfText, lfText);
  assert.equal(manifestIdOf(Buffer.from(crlfText)), manifestIdOf(Buffer.from(lfText)));
  assert.equal(manifestIdOf(Buffer.from(lfText)), sha256Of(lfText).slice(0, 16));
});

// Spec: IMPS-764
test("given a list that is missing, broken, or holds no files, when it is read, then the error is Internal and names vendor-manifest.json and the install of the plugin", (t) => {
  const folder = tempFolder(t);
  const cases = [["missing", null, /\(ENOENT\)/], ["broken", "{\"servedFiles\":", /\(.*JSON.*\)/], ["no files", "{\"servedFiles\":{}}", /\(no list servedFiles\)/]];
  for (const [label, text, reason] of cases) {
    const manifestPath = path.join(folder, `${label.replace(" ", "-")}.json`);
    if (text !== null) fs.writeFileSync(manifestPath, text);
    assert.throws(() => readVendorManifest(manifestPath), (error) => {
      assert.equal(error.code, "Internal", label);
      assert.match(error.message, /^vendor-manifest\.json of the plugin, the list of the libraries of the page, is missing or cannot be read /, label);
      assert.match(error.message, reason, label);
      assert.match(error.message, /; install the plugin again$/, label);
      return true;
    });
  }
  const goodPath = path.join(folder, "good.json");
  fs.writeFileSync(goodPath, "{\"servedFiles\":[]}");
  assert.deepEqual(readVendorManifest(goodPath).manifest, { servedFiles: [] });
});
