# Fixture spec

The user can send a text to the board. The call `send(text)` returns `sendCount`.

| ID | Requirement sentence | traces |
| -- | -- | -- |
| FR-01 | The system shall call "send" once. | UC-1.OK |
| FR-012 | The system shall keep `board_open`. | FR-01, FR-23a |
| FR-23 | See [the code](../src/send.js). | UC-1 |

| Name | Meaning |
| -- | -- |
| send | Gives a text to the board |

```js
// Why: The example shows how to send a text.
send(board, { "send": true });
```
