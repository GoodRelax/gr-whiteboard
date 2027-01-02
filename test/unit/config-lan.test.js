"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { parseConfig, readFlags } = require("../../skills/debug-board-server/scripts/lib/config");
const { lanAddresses, lanLinksOf, boardUrls, maskedLink } = require("../../skills/debug-board-server/scripts/lib/lan");
const { contentSecurityPolicy, importMapOf, isSameOrigin } = require("../../skills/debug-board-server/scripts/lib/board-api");
const { assertAnswerRequest, isLocalTool } = require("../../skills/debug-board-server/scripts/lib/control-api");
const { isCertUsable } = require("../../skills/debug-board-server/scripts/lib/cert");
const { migratedCertRecord } = require("../../skills/debug-board-server/scripts/lib/migration");

const SKILL = path.resolve("skill");
const TEMP = path.resolve("temp");

// Spec: FR-044, FR-005, FR-060, FR-404, FR-046
test("given no flags, when the settings are parsed, then the ports are 47830, 47831, 47832, and 47833 and the data is in <skill>/.data", () => {
  const { isValid, config } = parseConfig([], TEMP, SKILL);
  assert.equal(isValid, true);
  assert.equal(config.isLanMode, undefined, "the settings hold no mode (ADR-57)");
  assert.deepEqual([config.port, config.controlPort, config.caPort, config.lanPort], [47830, 47831, 47832, 47833]);
  assert.equal(config.dataRoot, path.join(SKILL, ".data"));
  assert.equal(config.logPath, path.join(SKILL, ".data", "server.log"));
  assert.equal(config.screenshotDir, path.join(TEMP, "gr-whiteboard"));
});

// Spec: FR-046, FR-580
test("given --lan-port 5000, when the settings are parsed, then the port of LAN mode is 5000", () => {
  assert.equal(parseConfig(["--lan-port", "5000"], TEMP, SKILL).config.lanPort, 5000);
});

// Spec: FR-009, IMPS-14, ADR-57
test("given the retired flag --mode or the 0.7.x flag --lan, when the settings of server.js are parsed, then the reason is InvalidConfig", () => {
  for (const argv of [["--mode", "lan"], ["--mode", "local"], ["--lan"]]) {
    const parsed = parseConfig(argv, TEMP, SKILL);
    assert.deepEqual([parsed.isValid, parsed.reason], [false, "InvalidConfig"], argv.join(" "));
    assert.match(parsed.message, /board\.js start-lan-mode/);
  }
});

// Spec: FR-064, FR-1031
test("given the switch --checks-lan-mode before --data-root, when the flags are read, then --checks-lan-mode takes no value and --data-root keeps its own", () => {
  assert.equal(readFlags(["--checks-lan-mode", "--data-root", "d"]).get("--data-root"), "d");
});

// Spec: FR-009, FR-580
test("given a bad number or two equal ports, when the settings are parsed, then the reason is InvalidConfig", () => {
  assert.equal(parseConfig(["--port", "80"], TEMP, SKILL).reason, "InvalidConfig");
  assert.equal(parseConfig(["--settle-ms=x"], TEMP, SKILL).reason, "InvalidConfig");
  assert.equal(parseConfig(["--port", "5000", "--control-port", "5000"], TEMP, SKILL).reason, "InvalidConfig");
});

// Spec: FR-580
test("given --lan-port equal to one of the other three ports, when the settings are parsed, then the reason is InvalidConfig", () => {
  for (const port of ["47830", "47831", "47832"]) {
    const parsed = parseConfig(["--lan-port", port], TEMP, SKILL);
    assert.deepEqual([parsed.reason, parsed.message], ["InvalidConfig", "--port, --control-port, --ca-port, and --lan-port must differ"], port);
  }
});

// Spec: FR-859
test("given interfaces of loopback, IPv6, and link-local addresses, when lanAddresses reads them, then only the external IPv4 addresses stay", () => {
  const interfaces = {
    lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }],
    eth: [{ family: "IPv4", address: "192.168.1.5", internal: false }, { family: "IPv6", address: "fe80::1", internal: false }],
    wifi: [{ family: 4, address: "10.0.0.2", internal: false }, { family: "IPv4", address: "169.254.3.4", internal: false }],
  };
  assert.deepEqual(lanAddresses(interfaces), ["10.0.0.2", "192.168.1.5"]);
});

// Spec: FR-044, FR-952
test("given LAN mode off, when the Board links are made, then the one link is http on 127.0.0.1 with the Board ID in the path and the Token after #", () => {
  assert.deepEqual(boardUrls({ isLanMode: false, port: 47830, lanPort: 47833, token: "TOK", lanAddresses: ["10.0.0.2"], boardId: "dev" }), {
    local: "http://127.0.0.1:47830/b/dev/#t=TOK", lan: [],
  });
});

// Spec: FR-044, FR-046, FR-859, FR-952, SCN-359
test("given LAN mode on, when the Board links are made, then the local link stays http on 127.0.0.1 and each LAN link is https on --lan-port", () => {
  assert.deepEqual(boardUrls({ isLanMode: true, port: 47830, lanPort: 47833, token: "TOK", lanAddresses: ["10.0.0.2"], boardId: "dev" }), {
    local: "http://127.0.0.1:47830/b/dev/#t=TOK", lan: ["https://10.0.0.2:47833/b/dev/#t=TOK"],
  });
});

// Spec: IMPS-206, FR-941, SCN-649
test("given LAN mode on, when the links of the Join dialog are made, then each url is https on --lan-port and caUrl is http on --ca-port", () => {
  const links = lanLinksOf({ interfaces: [{ address: "10.0.0.2", name: "Wi-Fi" }], lanPort: 47833, caPort: 47832, token: "TOK", routeAddress: "10.0.0.2", boardId: "dev" });
  assert.deepEqual(links.map((link) => [link.url, link.caUrl]), [["https://10.0.0.2:47833/b/dev/#t=TOK", "http://10.0.0.2:47832/ca.crt"]]);
});

// Spec: FR-266
test("given a Board link with or without a Token, when the link is masked, then the Board shows and no part of the Token does", () => {
  assert.equal(maskedLink("http://127.0.0.1:47830/b/dev/#t=TOK&x=#t=TOK"), "http://127.0.0.1:47830/b/dev/#t=***");
  assert.equal(maskedLink("http://127.0.0.1:47830/b/dev/"), "http://127.0.0.1:47830/b/dev/");
});

// Spec: FR-863, NFR-011, NFR-24, FR-1246
test("given the import map of the Page, when the Content Security Policy is made, then scripts load only from the Page itself and the hash of the import map, and the Page calls no other host", () => {
  const html = '<script type="importmap">{"imports":{}}</script>';
  assert.equal(importMapOf(html), '{"imports":{}}');
  const csp = contentSecurityPolicy("HASH");
  assert.match(csp, /script-src 'self' 'sha256-HASH'; /);
  assert.match(csp, /connect-src 'self'; /);
  assert.doesNotMatch(csp, /esm\.sh|https:/);
  assert.match(csp, /frame-ancestors 'none'/);
});

// Spec: FR-048, IMPS-422
test("given a request with an Origin of another site or the Origin null, when the Board API checks it, then the request is not of the same origin", () => {
  assert.equal(isSameOrigin({ headers: { host: "127.0.0.1:47830" } }), true);
  assert.equal(isSameOrigin({ headers: { host: "127.0.0.1:47830", origin: "http://127.0.0.1:47830" } }), true);
  assert.equal(isSameOrigin({ headers: { host: "127.0.0.1:47830", origin: "https://evil.example" } }), false);
  assert.equal(isSameOrigin({ headers: { host: "127.0.0.1:47830", origin: "null" } }), false);
});

// Spec: FR-049, IMPS-425
test("given a request with an Origin or with a host other than this computer, when the Control API checks it, then the request is no local tool", () => {
  assert.equal(isLocalTool({ headers: { host: "127.0.0.1:47831" } }, 47831), true);
  assert.equal(isLocalTool({ headers: { host: "localhost:47831" } }, 47831), true);
  assert.equal(isLocalTool({ headers: { host: "127.0.0.1:47831", origin: "http://127.0.0.1:47830" } }, 47831), false);
  assert.equal(isLocalTool({ headers: { host: "evil.example:47831" } }, 47831), false);
});

// Spec: IMPS-31
test("given a good text with or without a good at, when assertAnswerRequest checks the request, then it does not throw", () => {
  assert.doesNotThrow(() => assertAnswerRequest({ text: "hi" }, 10));
  assert.doesNotThrow(() => assertAnswerRequest({ text: "hi", at: { x: 1, y: 2 } }, 10));
});

// Spec: IMPS-31
test("given a blank text or a text above the limit, when assertAnswerRequest checks the request, then it throws InvalidText", () => {
  assert.throws(() => assertAnswerRequest({ text: "  " }, 10), { code: "InvalidText" });
  assert.throws(() => assertAnswerRequest({ text: "x".repeat(11) }, 10), { code: "InvalidText" });
});

// Spec: IMPS-31
test("given an at with no y, when assertAnswerRequest checks the request, then it throws InvalidAt", () => {
  assert.throws(() => assertAnswerRequest({ text: "hi", at: { x: 1 } }, 10), { code: "InvalidAt" });
});

// Spec: FR-156, FR-861
test("given a certificate, when isCertUsable checks it, then it is usable only if it names every LAN address and is not about to expire", () => {
  const day = 24 * 60 * 60 * 1000;
  const info = { formatVersion: 2, lanAddresses: ["10.0.0.2"], notAfterMs: 100 * day };
  assert.equal(isCertUsable(info, ["10.0.0.2"], 0), true);
  assert.equal(isCertUsable(info, ["10.0.0.3"], 0), false);
  assert.equal(isCertUsable(info, ["10.0.0.2"], 95 * day), false);
  assert.equal(isCertUsable(null, [], 0), false);
});

const CERT_END = Object.freeze({ notAfterMs: 100 * 24 * 60 * 60 * 1000 });

// Spec: IMPS-542
test("given a cert-info.json with no version or version 1, when it is migrated, then it reads as version 1 and the certificate is usable", () => {
  const former = [undefined, 1].map((formerVersion) => migratedCertRecord({ ...CERT_END, addresses: [], v: formerVersion }));
  assert.deepEqual(former.map((info) => isCertUsable(info, [], 0)), [true, true]);
});

// Spec: IMPS-542
test("given a cert-record.json of a newer version, when isCertUsable checks it, then the certificate is not usable", () => {
  assert.equal(isCertUsable({ ...CERT_END, lanAddresses: [], formatVersion: 3 }, [], 0), false);
});
