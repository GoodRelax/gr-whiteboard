"use strict";

// Summary: The cells of a state machine of docs/data/state-machines.json, for the tests that drive the code cell by cell.
// Why: R4 asks one test per cell (one per guard branch); the JSON is the master of the tables (R-286), so the tests read the
// cells from it and a change of the JSON changes the tests.

const STATE_MACHINES = require("../../docs/data/state-machines.json").stateMachines;

// Summary: machineOf shall return the machine of the JSON with the name `name`, or throw.
// @purity semi-pure-mutable
function machineOf(name) {
  const machine = STATE_MACHINES.find((each) => each.name === name);
  if (!machine) throw new Error(`no state machine ${name} in state-machines.json`);
  return machine;
}

// Summary: cellsOf shall return every cell of a machine: each transition but the initial one, and each unhandled pair.
// Why: A cell is `{source, trigger, guard, target, effect, handling}`; `handling` is null for a transition, and
// "ignore" or "error" for an unhandled pair, whose `target` is its source (the state stays).
// @purity pure
function cellsOf(machine) {
  const transitions = machine.transitions.filter((each) => each.source !== "initial").map((each) => ({
    source: each.source, trigger: each.trigger, guard: each.guard || "", target: each.target, effect: each.effect || "", handling: null,
  }));
  const unhandled = (machine.unhandled || []).map((each) => ({
    source: each.source, trigger: each.trigger, guard: each.guard || "", target: each.source, effect: "", handling: each.handling,
  }));
  return [...transitions, ...unhandled];
}

// Summary: cellKeyOf shall return the name of a cell: source, trigger, and guard (R4: a transition is named by these three).
// @purity pure
function cellKeyOf(cell) {
  return `${cell.source} + ${cell.trigger}${cell.guard ? ` [${cell.guard}]` : ""}`;
}

// Summary: cellTitleOf shall return a test name of the form precondition -> action -> expected for a cell.
// @purity pure
function cellTitleOf(machineName, cell) {
  const expected = cell.handling === null ? `${machineName} goes to ${cell.target}` : `${machineName} handles it as ${cell.handling} and stays`;
  return `given ${cell.source}, when ${cell.trigger}${cell.guard ? ` [${cell.guard}]` : ""} comes, then the ${expected}`;
}

// Summary: pairsWithoutCellOf shall return the pairs "source + trigger" of all states and events that have no cell, for the check
// that the JSON names every pair of a machine.
// @purity pure
function pairsWithoutCellOf(machine, cells = cellsOf(machine)) {
  const finals = new Set(machine.finalStates || []);
  const states = machine.states.map((each) => (typeof each === "string" ? each : each.name)).filter((name) => !finals.has(name));
  const triggers = [...new Set(cells.map((cell) => cell.trigger))];
  return states.flatMap((source) => triggers.map((trigger) => `${source} + ${trigger}`))
    .filter((pair) => !cells.some((cell) => `${cell.source} + ${cell.trigger}` === pair));
}

function assertMachineCells(assert, machine) {
  const master = machineOf(machine.name);
  const byKey = (left, right) => cellKeyOf(left).localeCompare(cellKeyOf(right));
  assert.deepEqual([...machine.states].sort(), [...master.states].sort());
  assert.deepEqual(machine.finalStates ?? [], master.finalStates ?? []);
  assert.deepEqual(master.transitions.filter((row) => row.source === "initial"), [{ source: "initial", target: machine.initial }]);
  assert.deepEqual(pairsWithoutCellOf(master), []);
  assert.deepEqual(cellsOf(machine).sort(byKey), cellsOf(master).sort(byKey));
}

module.exports = { assertMachineCells, cellKeyOf, cellTitleOf, cellsOf, machineOf, pairsWithoutCellOf };
