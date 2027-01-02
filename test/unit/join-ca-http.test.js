"use strict";

// Summary: Tests of the targets of the "Join" dialog (IMPS-206), the CA over http (FR-166), and the ports.
// Why: The CA server has no timer, so its socket test needs no fake clock and stays a unit test.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "skills", "debug-board-server", "scripts", "lib");
const { lanInterfaces, lanLinksOf, kindOf, offeredInterfacesOf } = require(path.join(LIB, "lan"));
const { createCaHttpServer, defaultRouteAddress } = require(path.join(LIB, "ca-http"));
const { parseConfig } = require(path.join(LIB, "config"));

const INTERFACES = {
  "vEthernet (Default Switch)": [{ family: "IPv4", address: "172.21.144.1", internal: false }],
  "Wi-Fi": [{ family: "IPv4", address: "192.168.10.3", internal: false }, { family: "IPv6", address: "fe80::1", internal: false }],
  "vEthernet (Onboard-Internal)": [{ family: "IPv4", address: "192.168.100.1", internal: false }],
  Ethernet: [{ family: "IPv4", address: "169.254.11.218", internal: false }],
  "Loopback Pseudo-Interface 1": [{ family: "IPv4", address: "127.0.0.1", internal: true }],
};

// Summary: lanTargetsOf shall return the targets of the "Join" dialog for INTERFACES with the given route address and CA port.
function lanTargetsOf({ routeAddress = "192.168.10.3", caPort = 47832 } = {}) {
  return lanLinksOf({ interfaces: lanInterfaces(INTERFACES), lanPort: 47833, caPort, token: "TOK", routeAddress, boardId: "dev-fun" });
}

// Spec: IMPS-206, IMPS-207
test("given the interfaces of a computer, when lanInterfaces reads them, then it keeps each outer IPv4 address that is not link-local", () => {
  assert.deepEqual(lanInterfaces(INTERFACES), [
    { address: "172.21.144.1", name: "vEthernet (Default Switch)" },
    { address: "192.168.10.3", name: "Wi-Fi" },
    { address: "192.168.100.1", name: "vEthernet (Onboard-Internal)" },
  ]);
});

// Spec: FR-859, FR-155, FR-860
test("given addresses inside and outside the networks of FR-155, when the links are chosen, then only the addresses inside them that the certificate names get a link", () => {
  const interfaces = [
    { address: "10.0.0.2", name: "Ethernet" }, { address: "100.64.1.2", name: "Tailscale" }, { address: "172.16.5.4", name: "vEthernet" },
    { address: "192.168.10.3", name: "Wi-Fi" }, { address: "203.0.113.7", name: "Ethernet 2" },
  ];
  const certAddresses = ["127.0.0.1", "10.0.0.2", "100.64.1.2", "192.168.10.3", "203.0.113.7"];
  assert.deepEqual(offeredInterfacesOf(interfaces, certAddresses).map(({ address }) => address), ["10.0.0.2", "192.168.10.3"]);
});

// Spec: IMPS-206, FR-952
test("given a default route, when lanLinksOf makes the targets, then each has its networkKind and the address of the route comes first and recommended", () => {
  assert.deepEqual(lanTargetsOf().map((target) => [target.lanAddress, target.networkKind, target.isRecommended]), [
    ["192.168.10.3", "wifi", true], ["172.21.144.1", "virtual", false], ["192.168.100.1", "virtual", false],
  ]);
});

// Spec: IMPS-206, FR-166
test("given a CA port, when lanLinksOf makes a target, then it holds the link of the Board and the link of the CA", () => {
  const [first] = lanTargetsOf();
  assert.deepEqual([first.url, first.caUrl], ["https://192.168.10.3:47833/b/dev-fun/#t=TOK", "http://192.168.10.3:47832/ca.crt"]);
});

// Spec: IMPS-206
test("should give a target no screen text, because the Page shows the text", () => {
  assert.deepEqual(Object.keys(lanTargetsOf()[0]).sort(), ["caUrl", "interfaceName", "isRecommended", "lanAddress", "networkKind", "url"]);
});

// Spec: IMPS-206
test("given no default route and no CA port, when lanLinksOf makes the targets, then Wi-Fi comes first, none is recommended, and none has caUrl", () => {
  const [first] = lanTargetsOf({ routeAddress: null, caPort: null });
  assert.deepEqual([first.lanAddress, first.isRecommended, "caUrl" in first], ["192.168.10.3", false, false]);
});

// Spec: IMPS-206, IMPS-207
test("given the names of interfaces, when kindOf reads them, then it names each wired, wifi, virtual, or other", () => {
  assert.deepEqual(["en0", "eth0", "wlan0", "docker0", "utun3", "ZeroTier One Virtual Port", "Mobile"].map(kindOf), ["wired", "wired", "wifi", "virtual", "other", "other", "other"]);
});

// Spec: IMPS-206
test("given Japanese Windows Ethernet names and a virtual switch, when kindOf classifies them, then it distinguishes wired and virtual", () => {
  const ethernet = "\u30a4\u30fc\u30b5\u30cd\u30c3\u30c8";
  assert.equal(kindOf(ethernet), "wired");
  assert.equal(kindOf(`${ethernet} 2`), "wired");
  assert.equal(kindOf("vEthernet (Default Switch)"), "virtual");
});

// Summary: withCaServer shall run `use` with a function that asks the CA server of `der` on a free port, and close the server after.
async function withCaServer(der, use) {
  const server = createCaHttpServer(der);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const askCa = (method, urlPath) => new Promise((resolve, reject) => {
    const request = http.request({ host: "127.0.0.1", port: server.address().port, method, path: urlPath }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, type: response.headers["content-type"], body: Buffer.concat(chunks) }));
    });
    request.on("error", reject);
    request.end();
  });
  try {
    await use(askCa);
  } finally {
    server.close();
  }
}

const CA_DER = Buffer.from([0x30, 0x03, 0x02, 0x01, 0x01]);

// Spec: IMPS-208, FR-166
test("given the CA port, when a device asks GET or HEAD /ca.crt, then it gets the certificate of the CA", async () => {
  await withCaServer(CA_DER, async (askCa) => {
    const got = await askCa("GET", "/ca.crt");
    assert.deepEqual([got.status, got.type, got.body.equals(CA_DER)], [200, "application/x-x509-ca-cert", true]);
    assert.equal((await askCa("GET", "/ca.crt?x=1")).status, 200);
    assert.deepEqual([(await askCa("HEAD", "/ca.crt")).status, (await askCa("HEAD", "/ca.crt")).body.length], [200, 0]);
  });
});

// Spec: IMPS-208, FR-166
test("given the CA port, when a device asks any other method or path, then it gets 404", async () => {
  await withCaServer(CA_DER, async (askCa) => {
    for (const [method, urlPath] of [["GET", "/"], ["GET", "/v1/status"], ["GET", "/api/stream"], ["GET", "/ca-key.pem"], ["POST", "/ca.crt"], ["GET", "/ca.crt/x"]]) {
      assert.equal((await askCa(method, urlPath)).status, 404, `${method} ${urlPath}`);
    }
  });
});

// Spec: FR-166, FR-580
test("given no --ca-port, when parseConfig reads the flags, then the CA port is 47832", () => {
  assert.equal(parseConfig([], "", "skill").config.caPort, 47832);
});

// Spec: FR-166, FR-580
test("given --ca-port equal to another port, when parseConfig reads it, then it refuses with InvalidConfig", () => {
  const same = parseConfig(["--ca-port", "47830"], "", "skill");
  assert.deepEqual([same.isValid, same.reason], [false, "InvalidConfig"]);
});

// Spec: IMPS-206
test("should give the address of the default route, or null when the computer has none", async () => {
  const route = await defaultRouteAddress();
  assert.ok(route === null || /^\d+\.\d+\.\d+\.\d+$/.test(route), String(route));
});
