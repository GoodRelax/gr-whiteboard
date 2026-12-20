"use strict";

// Summary: Lan (Entity) chooses the LAN addresses of this computer and makes the links of one Board.
// Spec: FR-044, FR-046, FR-952, IMPS-206

const MASKED_TOKEN = "***";

// Why: `interfaces` is the result of os.networkInterfaces(), passed in so this function stays pure.
// Spec: FR-859
// @purity pure
function lanAddresses(interfaces) {
  const addresses = [];
  for (const list of Object.values(interfaces || {})) {
    for (const info of list || []) {
      const isV4 = info.family === "IPv4" || info.family === 4;
      if (isV4 && !info.internal && !info.address.startsWith("169.254.")) addresses.push(info.address);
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

// Summary: boardUrls shall return { local, lan }, the links of one Board on this computer and on each LAN address.
// Spec: FR-044, FR-046, FR-952, FR-859
// @purity pure
function boardUrls({ lan, port, token, addresses, boardId }) {
  if (!lan) return { local: boardLink(`http://127.0.0.1:${port}`, boardId, token), lan: [] };
  return {
    local: boardLink(`https://localhost:${port}`, boardId, token),
    lan: addresses.map((address) => boardLink(`https://${address}:${port}`, boardId, token)),
  };
}

// Summary: maskedLink shall return the link with `***` in place of everything after `#t=`.
// Spec: FR-266
// @purity pure
function maskedLink(link) {
  return String(link).replace(/#t=.*$/s, `#t=${MASKED_TOKEN}`);
}

// Why: The kind of a network interface comes from its name (IMPS-206). Names differ by OS; a wrong guess only
// changes a label, because the recommended address comes from the route (see joinTargets).
const VIRTUAL_NAME = /vethernet|virtual|vmware|vmnet|vbox|hyper-v|wsl|docker|podman|^br-|virbr|utun|tailscale|zerotier/i;
const WIFI_NAME = /wi-?fi|wlan|wireless|airport|^wl/i;
const WIRED_NAME = /ethernet|^eth|^en\d|^enp|^eno/i;
const KIND_LABEL = Object.freeze({
  wifi: "Wi-Fi",
  wired: "Wired LAN",
  other: "Other network",
  virtual: "Virtual switch (usually not reachable from other devices)",
});
const KIND_ORDER = Object.freeze(["wifi", "wired", "other", "virtual"]);

// @purity pure
function kindOf(name) {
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
    for (const info of list || []) {
      const isV4 = info.family === "IPv4" || info.family === 4;
      if (isV4 && !info.internal && !info.address.startsWith("169.254.") && !seen.has(info.address)) seen.set(info.address, name);
    }
  }
  return [...seen].map(([address, name]) => ({ address, name })).sort((a, b) => (a.address < b.address ? -1 : 1));
}

// Summary: joinTargets shall return what the "Join" dialog shows for each LAN address, the recommended address first, then by kind.
// Spec: IMPS-206, IMPS-207
// Why: `caPort` is null without the CA port, and then `caUrl` is null. The recommended address is the one that the default route uses.
// @purity pure
function joinTargets({ interfaces, port, caPort, token, routeAddress, boardId }) {
  const targets = interfaces.map(({ address, name }) => {
    // @purity pure
    const kind = kindOf(name);
    return {
      url: boardLink(`https://${address}:${port}`, boardId, token),
      caUrl: caPort ? `http://${address}:${caPort}/ca.crt` : null,
      address,
      name,
      kind,
      label: KIND_LABEL[kind],
      recommended: address === routeAddress,
    };
  });
  return targets.sort((a, b) => Number(b.recommended) - Number(a.recommended)
    || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || (a.address < b.address ? -1 : 1));
}

module.exports = { lanAddresses, lanInterfaces, boardUrls, joinTargets, kindOf, maskedLink };
