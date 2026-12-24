"use strict";

// Summary: AsideNotes (Use Case) keeps what the user has to hear about the files of a Board that the Server left out or set aside.
// Spec: FR-041, FR-855
// Why: The Server finds such a file while it loads the Board, and then no Watcher and no Page is there. So each note waits for the reply
// of the next open and for the first watch stream, and each of them gets it once.
// Why: The Host keeps the notes, because a load that fails later throws the session away.

// Spec: IMPS-631
// @purity pure
function textWithBoard(id, text) {
  return `board ${id}: ${text}`;
}

// Spec: FR-1071, FR-1072, FR-1100
// Why: `onAdd()` runs after each new note, so the Host can keep it on the disk at once.
// @purity non-pure
function createAsideNotes(onAdd = () => undefined) {
  // Why: id -> { texts, lines }: the texts for the reply of an open, and the Event lines for a watch stream.
  const notes = new Map();

  // @purity non-pure
  function entryOf(id) {
    if (!notes.has(id)) notes.set(id, { texts: [], lines: [] });
    return notes.get(id);
  }

  // @purity non-pure
  function take(id, key) {
    const entry = notes.get(id);
    return entry ? entry[key].splice(0) : [];
  }

  return Object.freeze({
    // @purity non-pure
    add(id, text, line) {
      const entry = entryOf(id);
      entry.texts.push(text);
      entry.lines.push(line);
      onAdd();
    },
    takeTexts: (id) => take(id, "texts"),
    takeLines: (id) => take(id, "lines"),
    // Summary: allTexts shall return the texts that no reply held yet, each one with the ID of its Board.
    // @purity semi-pure-mutable
    allTexts() {
      return [...notes].flatMap(([id, entry]) => entry.texts.map((text) => textWithBoard(id, text)));
    },
    // Summary: move shall keep the notes of a Board that gets a new ID.
    // @purity non-pure
    move(oldId, newId) {
      if (notes.has(oldId)) notes.set(newId, notes.get(oldId));
      notes.delete(oldId);
    },
    // @purity non-pure
    forget(id) {
      notes.delete(id);
    },
  });
}

module.exports = { createAsideNotes, textWithBoard };
