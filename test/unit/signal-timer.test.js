"use strict";

// Summary: Tests of the AgentActivityStateMachine of the MCP Server: the table against state-machines.json, every cell, the ReadHoldTimer,
// and the sign of life of FR-1207.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const {
  AGENT_ACTIVITY_STATE_MACHINE, transitionOf, activityEventOf, createAgentActivityMachines, READING_SIGNAL_HOLD_MS,
} = require("../../skills/talk-on-board/scripts/lib/signal-timer");

const SPEC_MACHINE = require(path.join(__dirname, "..", "..", "docs", "data", "state-machines.json"))
  .stateMachines.find((machine) => machine.name === "AgentActivityStateMachine");

// Why: The timer of the machine by name, as state-machines.json writes it, with its delay. The MCP Server holds no timer for the
// end of the work (R-308, ADR-56).
const TIMER_DELAYS = Object.freeze({ ReadHoldTimer: READING_SIGNAL_HOLD_MS });
// Why: The timer that raises each timer event (xTriggerNotes of the machine).
const TIMER_OF_EVENT = Object.freeze({ ReadHoldExpired: "ReadHoldTimer" });
// Why: The guard of a ShowActivityCalled cell names the activity that the Agent asked for.
const ASKED_ACTIVITY = /^the asked activity is `(\w+)`$/;
const GUARD_TEXTS = Object.freeze({
  isAskedWorking: "the asked activity is `working`",
  isAskedReading: "the asked activity is `reading`",
  isAskedWaiting: "the asked activity is `waiting`",
});

// Why: A fake clock: `advance(ms)` runs each timer that is due, in the order of its time; `expire(ms)` runs the pending timer
// of that delay at its time at once.
function fakeClock() {
  let nowMs = 0;
  const timers = [];
  return {
    setTimeout: (run, ms) => {
      const timer = { run, ms, atMs: nowMs + ms, isCleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      timer.isCleared = true;
    },
    advance(ms) {
      nowMs += ms;
      for (const timer of timers.filter((each) => !each.isCleared && each.atMs <= nowMs).sort((a, b) => a.atMs - b.atMs)) {
        timer.isCleared = true;
        timer.run();
      }
    },
    expire(ms) {
      const timer = timers.find((each) => !each.isCleared && each.ms === ms);
      assert.ok(timer, `a pending timer of ${ms} ms`);
      timer.isCleared = true;
      nowMs = timer.atMs;
      timer.run();
    },
    now: () => nowMs,
    pendingCount: () => timers.filter((each) => !each.isCleared).length,
    pendingTimers: () => timers.filter((each) => !each.isCleared).map((each) => ({ ms: each.ms, atMs: each.atMs })),
  };
}

function machineWithPosts() {
  const clock = fakeClock();
  const posts = [];
  const timers = createAgentActivityMachines({ clock, postActivity: (boardId, activity) => posts.push(`${boardId}:${activity}`) });
  return { clock, posts, timers };
}

// Section: the cells of the AgentActivityStateMachine

// Why: The events that put the machine of Board "b" in each state; Reading holds a running ReadHoldTimer.
const STEPS_TO_STATE = Object.freeze({
  Waiting: [],
  Reading: ["ReadToolCalled", "ReadReplySent"],
  Working: ["ReadToolCalled", "OtherToolCalled"],
});

// Summary: pendingTimerTimes shall return a Map timer name -> the time at which the pending timer runs out.
function pendingTimerTimes(clock) {
  const names = new Map(Object.entries(TIMER_DELAYS).map(([name, ms]) => [ms, name]));
  return new Map(clock.pendingTimers().map((timer) => [names.get(timer.ms), timer.atMs]));
}

// Summary: fireAgentActivityEvent shall put the machine of Board "b" in `source`, raise `trigger`, and return what the checks need.
// Why: A timer event comes from its timer when the timer runs, else straight to the machine (the timer is not running there).
// The clock moves 10 ms before the event, so a restarted timer shows a later time.
function fireAgentActivityEvent(source, trigger, askedActivity) {
  const fixture = machineWithPosts();
  for (const step of STEPS_TO_STATE[source]) fixture.timers.dispatch("b", step);
  assert.equal(fixture.timers.currentStateOf("b"), source, "the machine is in the source state");
  fixture.clock.advance(10);
  fixture.posts.splice(0);
  const timersBefore = pendingTimerTimes(fixture.clock);
  const timerName = TIMER_OF_EVENT[trigger];
  if (timerName && timersBefore.has(timerName)) {
    fixture.clock.expire(TIMER_DELAYS[timerName]);
    timersBefore.delete(timerName);
  } else {
    fixture.timers.dispatch("b", trigger, askedActivity);
  }
  return { ...fixture, timersBefore };
}

// Summary: expectedTimerTimes shall apply the timer parts of an effect to the timers that ran before the event.
function expectedTimerTimes(parts, timersBefore, nowMs) {
  const expected = new Map(timersBefore);
  for (const part of parts) {
    const found = /^(start|restart|clear) the (\w+)$/.exec(part);
    if (!found) continue;
    assert.ok(TIMER_DELAYS[found[2]], `a known timer in "${part}"`);
    if (found[1] === "clear") expected.delete(found[2]);
    else expected.set(found[2], nowMs + TIMER_DELAYS[found[2]]);
  }
  return expected;
}

function cellNameOf(cell) {
  const outcome = cell.handling ? cell.handling : `-> ${cell.target}`;
  const guard = cell.guard ? ` [${cell.guard}]` : "";
  return `AgentActivityStateMachine: given ${cell.source}, when ${cell.trigger}${guard}, then ${outcome}`;
}

// Why: A part of an effect that the machine does: a post (also the post again of FR-1207), a timer step, or a post that the tool
// `show_activity` makes itself (IMPS-723), which the machine does not repeat.
const POST_PART = /^post the activity `(\w+)`(?: again \(the sign of life, FR-1207\))?$/;
const TOOL_POST_PART = /^the tool posts `\w+`$/;

// Spec: FR-039, FR-180, FR-418, FR-1113, FR-1114, FR-1207, FR-1211, IMPS-678, IMPS-723
for (const cell of [...SPEC_MACHINE.transitions.filter((row) => row.source !== "initial"), ...SPEC_MACHINE.unhandled]) {
  test(cellNameOf(cell), () => {
    const asked = cell.guard ? ASKED_ACTIVITY.exec(cell.guard)[1] : undefined;
    const fired = fireAgentActivityEvent(cell.source, cell.trigger, asked);
    if (cell.handling === "ignore") {
      assert.deepEqual([fired.timers.currentStateOf("b"), fired.posts], [cell.source, []]);
      assert.deepEqual(pendingTimerTimes(fired.clock), fired.timersBefore, "the timers stay as they were");
      return;
    }
    assert.ok(!cell.handling, `no check for the handling ${cell.handling}`);
    assert.equal(fired.timers.currentStateOf("b"), cell.target);
    // Why: A comma inside parentheses belongs to the part (FR-1207 in the post again).
    const parts = cell.effect.split(/, (?![^(]*\))/);
    for (const part of parts) {
      assert.ok(POST_PART.test(part) || TOOL_POST_PART.test(part) || /^(start|restart|clear) the \w+$/.test(part), `no check for the effect part "${part}"`);
    }
    const posted = parts.map((part) => POST_PART.exec(part)).filter(Boolean).map((found) => `b:${found[1]}`);
    assert.deepEqual(fired.posts, posted);
    assert.deepEqual(pendingTimerTimes(fired.clock), expectedTimerTimes(parts, fired.timersBefore, fired.clock.now()));
  });
}

// Spec: IMPS-678
test("AgentActivityStateMachine: given the initial pseudostate, when a Board gets its first event, then the machine starts in Waiting", () => {
  const { timers } = machineWithPosts();
  assert.equal(timers.currentStateOf("b"), SPEC_MACHINE.transitions.find((row) => row.source === "initial").target);
});

// Spec: IMPS-678
test("should find a cell for every pair of a state and an event of the AgentActivityStateMachine", () => {
  const cells = [...SPEC_MACHINE.transitions, ...SPEC_MACHINE.unhandled].filter((cell) => cell.source !== "initial");
  const pairs = new Set(cells.map((cell) => `${cell.source} ${cell.trigger}`));
  assert.deepEqual([...new Set(cells.map((cell) => cell.trigger))].sort(), [...AGENT_ACTIVITY_STATE_MACHINE.events].sort());
  assert.equal(pairs.size, SPEC_MACHINE.states.length * AGENT_ACTIVITY_STATE_MACHINE.events.length, "every pair has a cell");
  assert.equal(cells.length, 24, "18 transitions (9 of them the guard branches of ShowActivityCalled) and 6 ignore cells");
});

// Spec: IMPS-678
test("should hold in the table of signal-timer.js the transitions of state-machines.json, cell for cell", () => {
  const specCells = SPEC_MACHINE.transitions.filter((entry) => entry.source !== "initial")
    .map((entry) => `${entry.source} ${entry.trigger} [${entry.guard || ""}] ${entry.target}`).sort();
  const codeCells = AGENT_ACTIVITY_STATE_MACHINE.transitions
    .map((entry) => `${entry.source} ${entry.trigger} [${entry.guard === null ? "" : GUARD_TEXTS[entry.guard]}] ${entry.target}`).sort();
  assert.deepEqual(codeCells, specCells);
  assert.deepEqual([...AGENT_ACTIVITY_STATE_MACHINE.states].sort(), [...SPEC_MACHINE.states].sort());
  assert.equal(AGENT_ACTIVITY_STATE_MACHINE.initial, SPEC_MACHINE.transitions.find((entry) => entry.source === "initial").target);
  for (const cell of SPEC_MACHINE.unhandled) assert.equal(transitionOf(cell.source, cell.trigger), null, `${cell.source} ${cell.trigger} is ${cell.handling}`);
  assert.equal(SPEC_MACHINE.unhandled.every((cell) => cell.handling === "ignore"), true);
});

// Section: the tools and the scenarios

// Spec: FR-180, FR-1114
test("activityEventOf should map the read tools, write_answer, show_activity, list_boards, and every other tool to their events", () => {
  for (const name of ["read_messages", "read_board", "take_screenshot"]) assert.equal(activityEventOf(name), "ReadToolCalled", name);
  assert.equal(activityEventOf("write_answer"), "AnswerWritten");
  assert.equal(activityEventOf("show_activity"), "ShowActivityCalled");
  assert.equal(activityEventOf("list_boards"), null);
  for (const name of ["edit_items", "draw_table", "find_cell_at", "read_status", "scroll_view"]) assert.equal(activityEventOf(name), "OtherToolCalled", name);
});

// Spec: SCN-570, FR-180, FR-1113
test("SCN-570: The eye, then the spinner after a read", () => {
  const { clock, posts, timers } = machineWithPosts();
  timers.dispatch("b", "ReadToolCalled");
  assert.deepEqual(posts, ["b:reading"]);
  timers.dispatch("b", "ReadReplySent");
  clock.advance(READING_SIGNAL_HOLD_MS - 1);
  assert.equal(timers.currentStateOf("b"), "Reading");
  clock.advance(1);
  assert.deepEqual(posts, ["b:reading", "b:working"]);
  assert.equal(timers.currentStateOf("b"), "Working");
});

// Spec: SCN-571, FR-1113
test("SCN-571: A second read keeps the eye", () => {
  const { clock, posts, timers } = machineWithPosts();
  timers.dispatch("b", "ReadToolCalled");
  timers.dispatch("b", "ReadReplySent");
  clock.advance(READING_SIGNAL_HOLD_MS - 10);
  timers.dispatch("b", "ReadToolCalled");
  clock.advance(READING_SIGNAL_HOLD_MS);
  assert.deepEqual(posts, ["b:reading", "b:reading"], "no working while a read runs");
  assert.equal(timers.currentStateOf("b"), "Reading");
});

// Spec: SCN-572, FR-1114
test("SCN-572: A drawing right after a read", () => {
  const { posts, timers } = machineWithPosts();
  timers.dispatch("b", "ReadToolCalled");
  timers.dispatch("b", "OtherToolCalled");
  assert.deepEqual(posts, ["b:reading", "b:working"]);
});

// Spec: SCN-625, FR-1207
test("given a Working Board, when the Agent calls another tool of the Board, then the activity working is posted again as the sign of life", () => {
  const { clock, posts, timers } = machineWithPosts();
  timers.dispatch("b", "ReadToolCalled");
  timers.dispatch("b", "OtherToolCalled");
  timers.dispatch("b", "OtherToolCalled");
  timers.dispatch("b", "OtherToolCalled");
  assert.deepEqual(posts, ["b:reading", "b:working", "b:working", "b:working"]);
  assert.deepEqual([timers.currentStateOf("b"), clock.pendingCount()], ["Working", 0], "no timer for the end of the work");
});

// Summary: spinnerEndedBy shall put Board "b" in Working after a read, raise `trigger` with `askedActivity`, and return the posts
// and the state.
function spinnerEndedBy(trigger, askedActivity) {
  const { clock, posts, timers } = machineWithPosts();
  timers.dispatch("b", "ReadToolCalled");
  timers.dispatch("b", "ReadReplySent");
  clock.advance(READING_SIGNAL_HOLD_MS);
  posts.splice(0);
  timers.dispatch("b", trigger, askedActivity);
  return { posts, state: timers.currentStateOf("b"), pendingCount: clock.pendingCount(), timers };
}

// Spec: SCN-573, FR-039
test("SCN-573: The end of the spinner (the Agent calls write_answer)", () => {
  const ended = spinnerEndedBy("AnswerWritten");
  assert.deepEqual([ended.state, ended.posts, ended.pendingCount], ["Waiting", ["b:waiting"], 0]);
});

// Spec: SCN-573, FR-1211, IMPS-723
test("SCN-573: The end of the spinner (the watch prints AliveCheckRequested, and the Agent calls show_activity with waiting)", () => {
  const ended = spinnerEndedBy("ShowActivityCalled", "waiting");
  assert.deepEqual([ended.state, ended.posts, ended.pendingCount], ["Waiting", [], 0], "the tool posts waiting itself");
});

// Spec: SCN-573, FR-1211, FR-1207, IMPS-723
test("SCN-573: The end of the spinner (the watch prints AliveCheckRequested, and the Agent calls show_activity with working)", () => {
  const ended = spinnerEndedBy("ShowActivityCalled", "working");
  assert.deepEqual([ended.state, ended.posts], ["Working", []], "the tool posts working itself");
  ended.timers.dispatch("b", "OtherToolCalled");
  assert.deepEqual(ended.posts, ["b:working"], "a later tool call keeps the sign of life");
});

// Spec: IMPS-723, FR-418
test("given a Waiting Board, when show_activity asks for working, then the machine goes to Working and the next tool call posts working again", () => {
  const { posts, timers } = machineWithPosts();
  timers.dispatch("b", "ShowActivityCalled", "working");
  timers.dispatch("b", "OtherToolCalled");
  assert.deepEqual([timers.currentStateOf("b"), posts], ["Working", ["b:working"]]);
});

// Spec: SCN-574, NFR-39, IMPS-679
// Why: The machine part of the scenario: a post whose reply never comes does not hold the event; mcp-tools.test.js checks the reply of the tool.
test("SCN-574: No wait for the Signal (the machine moves on while the post of the activity waits for its reply)", () => {
  const clock = fakeClock();
  const posts = [];
  const timers = createAgentActivityMachines({ clock, postActivity: (boardId, activity) => { posts.push(`${boardId}:${activity}`); return new Promise(() => {}); } });
  timers.dispatch("b", "ReadToolCalled");
  timers.dispatch("b", "OtherToolCalled");
  assert.deepEqual([timers.currentStateOf("b"), posts], ["Working", ["b:reading", "b:working"]]);
});

// Spec: IMPS-678
test("should run one machine per Board, so a Working Board and a Reading Board keep their own states", () => {
  const { timers } = machineWithPosts();
  timers.dispatch("a", "ReadToolCalled");
  timers.dispatch("a", "OtherToolCalled");
  timers.dispatch("b", "ReadToolCalled");
  assert.deepEqual([timers.currentStateOf("a"), timers.currentStateOf("b"), timers.currentStateOf("c")], ["Working", "Reading", "Waiting"]);
});

// Spec: IMPS-678, FR-180, ADR-56
test("given a Working Board, when a read tool is called and no call follows, then the MCP Server posts no waiting by itself", () => {
  const { clock, posts, timers } = machineWithPosts();
  timers.dispatch("a", "ReadToolCalled");
  timers.dispatch("a", "OtherToolCalled");
  timers.dispatch("b", "ReadToolCalled");
  timers.dispatch("a", "ReadToolCalled");
  clock.advance(3600000);
  assert.deepEqual(posts, ["a:reading", "a:working", "b:reading", "a:reading"], "the Board Server asks the Agent; the MCP Server holds no end timer");
});
