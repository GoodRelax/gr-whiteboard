"use strict";

// Summary: EventFormat (Entity) holds the format version of an Event and of a reply of the Board Server.
// Spec: IMPS-541, 5.6
// Why: An Entity (brief.js) and several Adapters write `formatVersion`; the number is a rule with no I/O, so it lives
// in an Entity and no Entity imports the Adapter event-sink.js for it.

const SCHEMA_VERSION = 2;

module.exports = { SCHEMA_VERSION };
