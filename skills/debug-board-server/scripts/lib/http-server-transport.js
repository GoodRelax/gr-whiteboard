"use strict";

// Summary: HttpServerTransport (Adapter) holds the HTTP helpers that the Board API and the Control API share.

const crypto = require("crypto");
const { AppError } = require("./app-error");
const { OUTPUT_FORMAT_VERSION } = require("./output-format-version");

// Spec: IMPS-334, IMPS-335
// Why: A Board that does not exist has no Token, so the check compares with this text, and the work stays the same.
const DECOY_SECRET = crypto.randomBytes(18).toString("base64url");

// @purity non-pure
function sendJson(res, status, body) {
  if (res.destroyed || res.headersSent) return;
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify({ formatVersion: OUTPUT_FORMAT_VERSION, ...body }));
}

// @purity pure
function tooLarge(maxBytes) {
  return new AppError("TooLarge", 413, `body is larger than ${maxBytes} bytes`);
}

// Summary: readBody shall resolve to the body as text, or reject with TooLarge as soon as the body passes `maxBytes`.
// Spec: IMPS-428, FR-997, IMPS-552
// Why: It only stops to keep the parts; `refuse` drops the rest before the reply.
// @purity non-pure
function readBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    // @purity non-pure
    if (Number(req.headers["content-length"]) > maxBytes) {
      reject(tooLarge(maxBytes));
      return;
    }
    let chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      // @purity non-pure
      if (chunks === null) return;
      size += chunk.length;
      if (size > maxBytes) {
        chunks = null;
        reject(tooLarge(maxBytes));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      // @purity non-pure
      if (chunks !== null) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
    // Why: A client that leaves in the middle sends no "end"; a promise that is settled already ignores this.
    req.on("close", () => reject(new Error("the request ended before its body")));
  });
}

// Spec: IMPS-31
// @purity pure
function parseJsonBody(text, allowsEmpty) {
  if (text.trim() === "" && allowsEmpty) return {};
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    return value;
  } catch (error) {
    throw new AppError("InvalidJson", 400, "body is not a valid JSON object");
  }
}

// Summary: sameSecret shall be true when `given` is the Token `expected`, and false for every `given` when `expected` is null.
// Spec: IMPS-334, IMPS-335
// Why: The compare takes constant time, so the time of a wrong guess says nothing about the Token.
// @purity pure
function sameSecret(given, expected) {
  if (typeof given !== "string") return false;
  const isKnown = typeof expected === "string" && expected.length > 0;
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(isKnown ? expected : DECOY_SECRET).digest();
  return crypto.timingSafeEqual(a, b) && isKnown;
}

// Summary: sendError shall send the status and the code of an AppError, and 500 `Internal` for any other error.
// Why: `extra` holds fields for every reply of a Board (`board`, `sendCount`, `oldBoardId`); the fields of the error win.
// @purity non-pure
function sendError(res, error, redact, extra = {}) {
  const problemText = redact(String(error && error.message));
  if (error instanceof AppError) sendJson(res, error.status, { ...extra, ...(error.details || {}), errorCode: error.code, problemText });
  else sendJson(res, 500, { ...extra, errorCode: "Internal", problemText });
}

// Summary: listenOn shall resolve to the port when `server` listens, and reject when it cannot.
// @purity non-pure
function listenOn(server, port, address) {
  return new Promise((resolve, reject) => {
    // @purity non-pure
    server.once("error", reject);
    server.listen(port, address, () => resolve(server.address().port));
  });
}

// Why: A refused body larger than this, or slower than this, is cut off; the largest allowed body is 40 MB.
const DROP_LIMIT_BYTES = 64 * 1024 * 1024;
const DROP_LIMIT_MS = 2000;

// Summary: dropBody shall resolve when the rest of the body has come in and is dropped, or at a limit.
// @purity non-pure
function dropBody(req, clock) {
  const hasBody = Number(req.headers["content-length"]) > 0 || req.headers["transfer-encoding"] !== undefined;
  if (!hasBody || req.readableEnded || req.destroyed) return Promise.resolve();
  return new Promise((resolve) => {
    // @purity non-pure
    const finish = () => {
      clock.clearTimeout(timer);
      resolve();
    };
    const timer = clock.setTimeout(finish, DROP_LIMIT_MS);
    let dropped = 0;
    req.on("data", (chunk) => {
      // @purity non-pure
      dropped += chunk.length;
      if (dropped > DROP_LIMIT_BYTES) finish();
    });
    for (const name of ["end", "error", "close"]) req.on(name, finish);
    req.resume();
  });
}

// Summary: refuse shall send the error of a request after the rest of its body is dropped.
// Spec: IMPS-428
// Why: A reply before the end of the body closes the socket under a client that still sends, and then the client
// sees a broken connection, not the status.
// @purity non-pure
async function refuse(req, res, error, { redact, clock, extra = {} }) {
  await dropBody(req, clock);
  sendError(res, error, redact, extra);
}

const CLOSE_SWEEP_MS = 50;

// Summary: closeServer shall stop `server`, let each reply that runs end, and cut what is still open after `limitMs`.
// Spec: IMPS-10
// Why: A client keeps its connection open after a reply, and that would hold the port for seconds; the sweep closes those.
// @purity non-pure
function closeServer(server, clock, limitMs) {
  return new Promise((resolve) => {
    // @purity non-pure
    const sweep = clock.setInterval(() => server.closeIdleConnections(), CLOSE_SWEEP_MS);
    const limit = clock.setTimeout(() => server.closeAllConnections(), limitMs);
    server.close(() => {
      // @purity non-pure
      clock.clearInterval(sweep);
      clock.clearTimeout(limit);
      resolve();
    });
    server.closeIdleConnections();
  });
}

module.exports = { sendJson, readBody, parseJsonBody, sameSecret, refuse, listenOn, closeServer };
