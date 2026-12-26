"use strict";

// Summary: FormerServer (Adapter) runs the migration only while no Server of 0.7.x works on the Data Root.
// Spec: IMPS-256, IMPS-582, FR-1032, FR-1033
// Why: A Server of 0.7.x takes no lock, and it saves into the folder that the migration moves, so its later work would be lost.

const http = require("http");
const { AppError } = require("./app-error");
const { dataRootPaths } = require("./board-folder");
const { readFormerControlPorts } = require("./former-layout-probe");
const { checkOldVersionDataBeside, checkMigrationDue, migrateIfNeeded } = require("./migration");

const REQUEST_TIMEOUT_MS = 3000;
const MAX_STATUS_CHARS = 100000;

// Why: The kinds of program that answer on a port; `nothing` when no program answers (OMPV: no null for it).
const ANSWERERS = Object.freeze({ nothing: "Nothing", formerServer: "FormerServer", server: "Server", otherProgram: "OtherProgram" });

// Summary: answererOf shall resolve to the kind of program that answers on the port, one of ANSWERERS.
// Spec: IMPS-618
// Why: Only a Server of 0.7.x gives a status with no `controlApiVersion`.
// @purity non-pure
function answererOf(port) {
  return new Promise((resolve) => {
    // @purity non-pure
    const req = http.get({ host: "127.0.0.1", port, path: "/v1/status", agent: false, timeout: REQUEST_TIMEOUT_MS }, (res) => {
      // @purity non-pure
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        // @purity non-pure
        if (text.length < MAX_STATUS_CHARS) text += chunk;
      });
      res.on("error", () => resolve(ANSWERERS.otherProgram));
      res.on("end", () => {
        // @purity non-pure
        if (res.statusCode !== 200) return resolve(ANSWERERS.otherProgram);
        try {
          return resolve(JSON.parse(text).controlApiVersion === undefined ? ANSWERERS.formerServer : ANSWERERS.server);
        } catch (error) {
          return resolve(ANSWERERS.otherProgram);
        }
      });
    });
    req.on("timeout", () => {
      // @purity non-pure
      resolve(ANSWERERS.otherProgram);
      req.destroy();
    });
    req.on("error", (error) => resolve(error.code === "ECONNREFUSED" ? ANSWERERS.nothing : ANSWERERS.otherProgram));
  });
}

// Summary: formerServerFault shall resolve to the error that names the program which may work on the data of 0.7.x, or to null.
// Spec: FR-1033, IMPS-582, IMPS-618
// Why: The log of 0.7.x names the port of its last Server, which may be another one than the control port of this start.
// @purity non-pure
async function formerServerFault(dataRoot, controlPort) {
  for (const port of new Set([controlPort, ...readFormerControlPorts(dataRootPaths(dataRoot))])) {
    const answerer = await answererOf(port);
    if (answerer === ANSWERERS.formerServer) return new AppError("ServerOutdated", 409, `an older Board Server is running on the control port ${port}; stop it first, then try again`);
    if (answerer === ANSWERERS.otherProgram && port === controlPort) {
      return new AppError("PortInUse", 409, `another program uses port ${port}, so a running Board Server cannot be ruled out`);
    }
  }
  return null;
}

// Summary: migrateWithNoFormerServer shall migrate the Data Root, or throw while a Server of 0.7.x may work on its data.
// Spec: IMPS-256, IMPS-270, FR-653, FR-1032, FR-1065, FR-1068
// Why: Later work of 0.7.x stops no start: while its Server runs, the work stays where it is, and the caller tells why.
// @purity non-pure
async function migrateWithNoFormerServer(dataRoot, controlPort, options = {}) {
  if (checkMigrationDue(dataRoot)) {
    const fault = await formerServerFault(dataRoot, controlPort);
    if (fault !== null) throw fault;
  } else if (!options.skipsLaterWork && checkOldVersionDataBeside(dataRoot)) {
    const fault = await formerServerFault(dataRoot, controlPort);
    if (fault !== null && fault.code === "ServerOutdated") {
      return { migrationOutcome: "LaterWorkLeft", problemText: `work that 0.7.x did after the update stays where it is: ${fault.message}` };
    }
  }
  return migrateIfNeeded(dataRoot, options);
}

module.exports = { migrateWithNoFormerServer };
