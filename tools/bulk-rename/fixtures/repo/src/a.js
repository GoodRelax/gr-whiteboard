"use strict";

// Spec: FR-01, FR-23
// Why: People send a text, and `send` counts the calls.
const { send } = require("./send");

let sendCount = 0;
const board = { "send": send, board_open: true };

function run(kind) {
  sendCount += 1;
  switch (kind) {
    case "send": return board.send(sendCount-1);
    default: return kind === "open" ? "send" : "cannot send the text";
  }
}

module.exports = { run };
