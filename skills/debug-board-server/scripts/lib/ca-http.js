"use strict";

// Summary: CaHttp (Adapter) serves the CA certificate of LAN mode, and nothing else, over plain http on its own port.
// Spec: FR-166, NG-3
// Why: iPad Safari does not install a profile from an https page that it does not trust yet, so the CA file comes
// over http. The file is public (no key).

const dgram = require("dgram");
const http = require("http");

// Spec: FR-166, IMPS-208
// @purity non-pure
function createCaHttpServer(caDer) {
  return http.createServer((req, res) => {
    // @purity non-pure
    const pathname = String(req.url || "").split("?")[0];
    if ((req.method === "GET" || req.method === "HEAD") && pathname === "/ca.crt") {
      res.writeHead(200, {
        "content-type": "application/x-x509-ca-cert",
        "content-length": caDer.length,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : caDer);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" });
    res.end("not found\n");
  });
}

// Summary: defaultRouteAddress shall resolve to the local address that the default route uses, or null.
// Spec: IMPS-206
// Why: A UDP socket that only connects sends no packet; the system picks the interface of the route. 192.0.2.1 is a
// documentation address.
// @purity non-pure
function defaultRouteAddress() {
  return new Promise((resolve) => {
    // @purity non-pure
    const socket = dgram.createSocket("udp4");
    // @purity non-pure
    function done(value) {
      try {
        socket.close();
      } catch (error) {
        // Why: A socket that an error already closed throws ERR_SOCKET_DGRAM_NOT_RUNNING; any other error is a fault.
        if (error.code !== "ERR_SOCKET_DGRAM_NOT_RUNNING") throw error;
      }
      resolve(value);
    }
    socket.on("error", () => done(null));
    // Why: IMPS-206 asks for null when the computer has no default route: connect and address then throw.
    try {
      socket.connect(9, "192.0.2.1", () => {
        // @purity non-pure
        try {
          done(socket.address().address);
        } catch (error) {
          done(null);
        }
      });
    } catch (error) {
      done(null);
    }
  });
}

module.exports = { createCaHttpServer, defaultRouteAddress };
