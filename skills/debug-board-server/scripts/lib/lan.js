"use strict";

// Summary: Lan (Entity) chooses the LAN addresses of this computer and makes the links of one Board.
// Spec: FR-044, FR-046, FR-952, IMPS-206

// Why: The rule of a permitted address is a rule with no I/O, so it lives in this Entity; cert.js (Adapter) imports it.
// Why: The CA may sign only for these networks (R-040); each entry is [address, mask].
const PERMITTED_NETWORKS = Object.freeze([
  ["127.0.0.0", "255.0.0.0"],
  ["10.0.0.0", "255.0.0.0"],
  ["172.16.0.0", "255.240.0.0"],
  ["192.168.0.0", "255.255.0.0"],
]);

// @purity pure
function ipToNumber(ip) {
  return ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
}

// Summary: isPermittedAddress shall be true for an IPv4 address inside one of PERMITTED_NETWORKS.
// Why: An address outside the name constraints would make the whole server certificate invalid.
// Spec: FR-860
// @purity pure
function isPermittedAddress(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const value = ipToNumber(ip);
  return PERMITTED_NETWORKS.some(([net, mask]) => {
    // @purity pure
    const size = 2 ** 32 - ipToNumber(mask);
    return Math.floor(value / size) === Math.floor(ipToNumber(net) / size);
  });
}

const MASKED_TOKEN = "***";

// Summary: isLanAddress shall be true for an address entry of os.networkInterfaces() that is IPv4, not internal, and
// not link-local (169.254.0.0/16).
// Spec: FR-859
// @purity pure
function isLanAddress(networkInterface) {
  const isV4 = networkInterface.family === "IPv4" || networkInterface.family === 4;
  return isV4 && !networkInterface.internal && !networkInterface.address.startsWith("169.254.");
}

// Why: `interfaces` is the result of os.networkInterfaces(), passed in so this function stays pure.
// Spec: FR-859
// @purity pure
function lanAddresses(interfaces) {
  const addresses = [];
  for (const list of Object.values(interfaces || {})) {
    for (const networkInterface of list || []) {
      if (isLanAddress(networkInterface)) addresses.push(networkInterface.address);
    }
  }
  return [...new Set(addresses)].sort();
}

// Spec: FR-952
// Why: The Token is in the part after "#", so the browser does not send it with the page request
// and it does not appear in a Referer header.
// @purity pure
function boardLink(origin, boardId, token) {
  return `${origin}/b/${boardId}/#t=${token}`;
}

// Summary: boardUrls shall return { local, lan }, the links of one Board on this computer and, while LAN mode is on, on each LAN address.
// Spec: FR-044, FR-046, FR-952, FR-859, R-315
// Why: The local link is always http on 127.0.0.1, also in LAN mode, so the browser of this computer needs no trust of the CA (ADR-57).
// @purity pure
function boardUrls({ isLanMode, port, lanPort, token, lanAddresses: hosts, boardId }) {
  const local = boardLink(`http://127.0.0.1:${port}`, boardId, token);
  if (!isLanMode) return { local, lan: [] };
  return { local, lan: hosts.map((address) => boardLink(`https://${address}:${lanPort}`, boardId, token)) };
}

// Summary: maskedLink shall return the link with `***` in place of everything after `#t=`.
// Spec: FR-266
// @purity pure
function maskedLink(link) {
  return String(link).replace(/#t=.*$/s, `#t=${MASKED_TOKEN}`);
}

// Why: The kind of a network interface comes from its name (IMPS-206). Names differ by OS; a wrong guess only
// changes the text that the Page shows, because the recommended address comes from the route (see lanLinksOf).
const VIRTUAL_NAME = /vethernet|virtual|vmware|vmnet|vbox|hyper-v|wsl|docker|podman|^br-|virbr/i;
// Why: A VPN joins separate devices, so the text of `virtual`, for virtual machines on this computer, is false for it.
const VPN_NAME = /^utun|tailscale|zerotier/i;
const WIFI_NAME = /wi-?fi|wlan|wireless|airport|^wl/i;
const WIRED_NAME = /ethernet|^eth|^en\d|^enp|^eno|^\u30a4\u30fc\u30b5\u30cd\u30c3\u30c8(?: \d+)?$/i;
const KIND_ORDER = Object.freeze(["wifi", "wired", "other", "virtual"]);

// @purity pure
function kindOf(name) {
  if (VPN_NAME.test(name)) return "other";
  if (VIRTUAL_NAME.test(name)) return "virtual";
  if (WIFI_NAME.test(name)) return "wifi";
  if (WIRED_NAME.test(name)) return "wired";
  return "other";
}

// Summary: lanInterfaces shall return the addresses of lanAddresses with the name of their interface, as [{ address, name }].
// @purity pure
function lanInterfaces(interfaces) {
  const seen = new Map();
  for (const [name, list] of Object.entries(interfaces || {})) {
    for (const networkInterface of list || []) {
      if (isLanAddress(networkInterface) && !seen.has(networkInterface.address)) seen.set(networkInterface.address, name);
    }
  }
  return [...seen].map(([address, name]) => ({ address, name })).sort((a, b) => (a.address < b.address ? -1 : 1));
}

// Summary: offeredInterfacesOf shall return the entries of `interfaces` (from lanInterfaces) whose address lies inside the permitted
// networks of FR-155 and is named by the server certificate (`certAddresses`).
// Spec: FR-859, FR-155, FR-860
// Why: A link on any other address (a public address, CGNAT 100.64.0.0/10) always fails in TLS, so it is never offered (BOSS decision
// under R-315, review N No 5).
// @purity pure
function offeredInterfacesOf(interfaces, certAddresses) {
  return interfaces.filter(({ address }) => isPermittedAddress(address) && certAddresses.includes(address));
}

// Summary: lanLinksOf shall return what the "Join" dialog shows for each LAN address, the recommended address first, then by kind.
// Spec: IMPS-206, IMPS-207, FR-941, 5.14
// Why: The Board Server sends the code `networkKind` and no screen text; the Page shows the text of its wording ID (5.14).
// `caPort` is null without the CA port, and then the entry has no `caUrl`. The recommended address is the one that the
// default route uses. The links use `--lan-port` (R-315).
// @purity pure
function lanLinksOf({ interfaces, lanPort, caPort, token, routeAddress, boardId }) {
  const links = interfaces.map(({ address, name }) => ({
    url: boardLink(`https://${address}:${lanPort}`, boardId, token),
    ...(caPort ? { caUrl: `http://${address}:${caPort}/ca.crt` } : {}),
    lanAddress: address,
    interfaceName: name,
    networkKind: kindOf(name),
    isRecommended: address === routeAddress,
  }));
  return links.sort((a, b) => Number(b.isRecommended) - Number(a.isRecommended)
    || KIND_ORDER.indexOf(a.networkKind) - KIND_ORDER.indexOf(b.networkKind) || (a.lanAddress < b.lanAddress ? -1 : 1));
}

module.exports = { PERMITTED_NETWORKS, isPermittedAddress, isLanAddress, lanAddresses, lanInterfaces, boardUrls, lanLinksOf, kindOf, maskedLink, offeredInterfacesOf };
