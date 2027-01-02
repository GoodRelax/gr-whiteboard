"use strict";

// Summary: MigrationData builds a data folder with the files and the keys that version 0.7.16 wrote.
// Why: The keys are the former ones of 5.13 of the spec, so a test sees whether the migration gives each one its new name.

const fs = require("fs");
const path = require("path");

const OLD_TOKEN = "oldTokenOldTokenOldToken";
const OLD_IMAGE = Object.freeze({ id: "image0001abcd", mimeType: "image/png", dataURL: "data:image/png;base64,iVBORw0KGgo=", created: 5 });
const OLD_EXPORT_NAME = "whiteboard-20261101-120000.excalidraw";
const OLD_OP_ID = 3;
const CLAUDE_ITEM_ID = "drawn1";
const LAN_TEXTS = Object.freeze({ "ca.crt": "old ca\n", "ca-key.pem": "old ca key\n", "cert.pem": "old cert\n", "key.pem": "old key\n" });

function oldText(id, text, extra = {}) {
  return {
    id, type: "text", version: 1, versionNonce: 7, isDeleted: false, x: 50, y: 60, width: 80, height: 25, angle: 0,
    text, containerId: null, updated: 1000, ...extra,
  };
}

// Why: Four texts of a Person and one rectangle that Claude drew as the Operation OLD_OP_ID.
function oldElements() {
  const texts = [1, 2, 3, 4].map((number) => oldText(`note${number}`, `note ${number}`, { y: 60 * number }));
  const drawn = {
    id: CLAUDE_ITEM_ID, type: "rectangle", version: 1, versionNonce: 9, isDeleted: false, x: 400, y: 60, width: 100, height: 50, angle: 0,
    updated: 1000, customData: { grwbKind: "claudeItem" },
  };
  return [...texts, drawn];
}

// Why: The summary of one Element in `baseline.json` of 0.7.16, with the former keys `shape` and `byClaude`.
function oldSummary(element) {
  const { id, type, x, y, width, height, angle } = element;
  return {
    id, type, x, y, width, height, angle, text: type === "text" ? element.text : null, containerId: null, isAnswer: false,
    byClaude: element.customData !== undefined, style: {}, shape: "",
  };
}

function writeBoardFile(folder, elements) {
  fs.writeFileSync(path.join(folder, "board.json"), JSON.stringify({ v: 1, elements }));
}

// Summary: writeOldData shall write every file that 0.7.16 kept in its data folder `folder`.
function writeOldData(folder, { elements = oldElements(), token = OLD_TOKEN } = {}) {
  for (const name of ["files", "snapshots", "exports"]) fs.mkdirSync(path.join(folder, name), { recursive: true });
  writeBoardFile(folder, elements);
  fs.writeFileSync(path.join(folder, "token.txt"), `${token}\n`);
  fs.writeFileSync(path.join(folder, "baseline.json"), JSON.stringify({ v: 1, items: elements.map(oldSummary) }));
  fs.writeFileSync(path.join(folder, "files", `${OLD_IMAGE.id}.json`), JSON.stringify(OLD_IMAGE));
  fs.writeFileSync(path.join(folder, "snapshots", `${OLD_OP_ID}.json`), JSON.stringify({
    v: 1, opId: OLD_OP_ID, kind: "draw", atMs: 1000, elements: elements.filter((element) => element.id !== CLAUDE_ITEM_ID),
    changed: [{ id: CLAUDE_ITEM_ID, version: 1 }],
  }));
  fs.writeFileSync(path.join(folder, "snapshots", "last-op-id.json"), JSON.stringify({ opId: OLD_OP_ID }));
  fs.writeFileSync(path.join(folder, "exports", OLD_EXPORT_NAME), JSON.stringify({ type: "excalidraw", version: 2, elements: [] }));
  for (const [name, text] of Object.entries(LAN_TEXTS)) fs.writeFileSync(path.join(folder, name), text);
  fs.writeFileSync(path.join(folder, "cert-info.json"), JSON.stringify({
    addresses: ["192.168.0.2"], named: ["192.168.0.2"], caSerial: "01", createdMs: 1000, notAfterMs: 2000,
  }));
}

// Summary: bytesUnder shall return a Map of each file under `folder`, by its path from there, to its content in base64.
// Why: Two such Maps are equal only when no file came, went, or changed by one byte.
function bytesUnder(folder, inner = "") {
  const found = new Map();
  for (const entry of fs.readdirSync(path.join(folder, inner), { withFileTypes: true })) {
    const name = inner === "" ? entry.name : `${inner}/${entry.name}`;
    if (entry.isDirectory()) for (const [below, bytes] of bytesUnder(folder, name)) found.set(below, bytes);
    else found.set(name, fs.readFileSync(path.join(folder, name)).toString("base64"));
  }
  return new Map([...found].sort(([a], [b]) => (a < b ? -1 : 1)));
}

module.exports = {
  CLAUDE_ITEM_ID, LAN_TEXTS, OLD_EXPORT_NAME, OLD_IMAGE, OLD_OP_ID, OLD_TOKEN, bytesUnder, oldElements, oldText, writeBoardFile, writeOldData,
};
