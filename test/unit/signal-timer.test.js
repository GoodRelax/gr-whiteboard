"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { TOOLS } = require("../../skills/talk-on-board/scripts/mcp");
const {
  AGENT_ACTIVITY_STATE_MACHINE, TIMER_STATE_MACHINE, READ_TOOL_NAMES, WORK_TOOL_NAMES, READING_SIGNAL_HOLD_MS,
  activityEventOf, createAgentActivityMachines, createOneShotTimer,
} = require("../../skills/talk-on-board/scripts/lib/signal-timer");
const { cellKeyOf, cellTitleOf, cellsOf, machineOf, pairsWithoutCellOf } = require("./state-machine-cells");

const SPEC_ACTIVITY = machineOf("AgentActivityStateMachine");
const SPEC_TIMER = machineOf("TimerStateMachine");

function fakeClock() {
  let nowMs = 0;
  const timers = [];
  const trace = [];
  const pending = () => timers.filter((timer) => !timer.isCleared);
  return {
    timers, trace, pending,
    monoNowMs: () => nowMs,
    setTimeout(run, ms) {
      const timer = { run, atMs: nowMs + ms, isCleared: false };
      timers.push(timer);
      trace.push(["start", ms]);
      return timer;
    },
    clearTimeout(timer) {
      timer.isCleared = true;
      trace.push(["clear"]);
    },
    advance(ms) {
      const deadlineMs = nowMs + ms;
      for (;;) {
        const timer = pending().sort((first, second) => first.atMs - second.atMs)[0];
        if (!timer || timer.atMs > deadlineMs) break;
        nowMs = timer.atMs;
        timer.isCleared = true;
        timer.run();
      }
      nowMs = deadlineMs;
    },
  };
}

function machineWithPosts() {
  const clock = fakeClock();
  const posts = [];
  const post = ({ boardId }, activity, source) => {
    posts.push(`${boardId}:${activity}`);
    clock.trace.push([source, activity]);
  };
  const machines = createAgentActivityMachines({ clock, postActivity: (machine, activity) => post(machine, activity, "automatic") });
  const machine = machines.machineOf("b");
  const send = (trigger, facts) => machines.dispatch(machine, trigger, facts);
  const read = (name = "read_board") => send(activityEventOf(name));
  const reply = (postIdentity) => send("ReadReplySent", { postIdentity });
  const postExplicitActivity = (owner, value) => post(owner, value, "explicit");
  const show = (askedActivity) => send("ShowActivityCalled", { askedActivity, postExplicitActivity });
  return { clock, posts, machines, machine, send, read, reply, show };
}

for (const [code, spec] of [[AGENT_ACTIVITY_STATE_MACHINE, SPEC_ACTIVITY], [TIMER_STATE_MACHINE, SPEC_TIMER]]) {
  test(`${spec.name} has every cell of the JSON master`, () => {
    const sorted = (machine) => cellsOf(machine).sort((first, second) => cellKeyOf(first).localeCompare(cellKeyOf(second)));
    const initial = (machine) => machine.transitions.filter((row) => row.source === "initial");
    assert.deepEqual(code.states, spec.states);
    assert.deepEqual(initial(code), initial(spec));
    assert.deepEqual(pairsWithoutCellOf(spec), []);
    assert.deepEqual(sorted(code), sorted(spec));
  });
}

for (const cell of cellsOf(SPEC_ACTIVITY)) {
  test(cellTitleOf(SPEC_ACTIVITY.name, cell), () => {
    const { clock, posts, machine, send, read, reply, show } = machineWithPosts();
    if (cell.source === "Reading") reply(read());
    if (cell.source === "Working") send("WorkToolCalled");
    assert.equal(machine.currentAgentActivityState, cell.source);
    clock.advance(10);
    clock.trace.length = 0;
    posts.length = 0;
    const postIdentity = cell.guard === "superseded post" ? Symbol() : machine.postIdentity;
    const workCallCount = cell.guard === "current post and work call running" ? 1 : 0;
    const asked = /^the asked activity is `(\w+)`$/.exec(cell.guard);
    if (asked) show(asked[1]);
    else if (cell.trigger === "ReadHoldExpired" && cell.source === "Reading") clock.advance(2990);
    else send(cell.trigger, { postIdentity, workCallCount });

    const expected = cell.effect ? cell.effect.split(", ").map((effect) => {
      if (effect === "start the ReadHoldTimer") return [["clear"], ["start", 3000]];
      if (effect === "clear the ReadHoldTimer") return [["clear"]];
      const [, source, value] = /^(post the activity|the tool posts) `(\w+)`$/.exec(effect);
      return [[source === "the tool posts" ? "explicit" : "automatic", value]];
    }).flat() : [];
    assert.equal(machine.currentAgentActivityState, cell.target);
    assert.deepEqual(clock.trace, expected);
    if (cell.handling === "ignore" && cell.source === "Reading") {
      assert.deepEqual(clock.pending().map((timer) => timer.atMs), [3000]);
    }
  });
}

for (const cell of cellsOf(SPEC_TIMER)) {
  test(cellTitleOf(SPEC_TIMER.name, cell), () => {
    const clock = fakeClock();
    const timer = createOneShotTimer(clock, 30, () => clock.trace.push(["expired"]));
    let saved;
    if (cell.source === "Running" || cell.trigger === "DurationElapsed") {
      timer.start();
      saved = clock.timers.at(-1).run;
      if (cell.source === "Idle") timer.clear();
      if (cell.guard === "superseded start") timer.start();
    }
    clock.advance(10);
    clock.trace.length = 0;
    if (cell.trigger === "TimerStarted") timer.start();
    if (cell.trigger === "TimerCleared") timer.clear();
    if (cell.guard === "current start") clock.advance(20);
    else if (cell.trigger === "DurationElapsed") saved();

    const expectedTraces = {
      "": [],
      "set the clock to the duration of the timer": [["start", 30]],
      "set the clock to the duration of the timer again": [["clear"], ["start", 30]],
      "clear the clock": [["clear"]],
      "raise the event of the timer (4.4.12) to the owner machine": [["expired"]],
    };
    assert.deepEqual(clock.trace, expectedTraces[cell.effect]);
    const deadlines = cell.target === "Idle" ? [] : [cell.trigger === "TimerStarted" ? 40 : 30];
    assert.deepEqual(clock.pending().map((start) => start.atMs), deadlines);
    if (saved) saved();
    if (cell.target === "Running") clock.advance(30);
    if (cell.source === "Idle" && cell.trigger === "TimerCleared") assert.deepEqual(clock.trace, []);
    else assert.equal(clock.trace.filter(([effect]) => effect === "expired").length,
      cell.target === "Running" || cell.guard === "current start" ? 1 : 0);
  });
}

test("given a long Timer start, when its first clock part ends, then only the full duration raises expiry", () => {
  const clock = fakeClock();
  const timer = createOneShotTimer(clock, 2147483650, () => clock.trace.push(["expired"]));
  timer.start();
  clock.advance(2147483647);
  assert.deepEqual(clock.trace, [["start", 2147483647], ["start", 3]]);
  clock.advance(3);
  assert.deepEqual(clock.trace.at(-1), ["expired"]);
});

// Spec: FR-180, FR-1114, FR-1269 to FR-1271
test("activityEventOf classifies all 30 tools and ignores an unknown name", () => {
  const groups = [
    ["ReadToolCalled", ["read_messages", "read_board", "take_screenshot", "find_cell_at"]],
    ["WorkToolCalled", [
      "draw_mermaid", "draw_skeletons", "draw_table", "draw_framework", "edit_items", "delete_items", "arrange_figures",
      "undo_operation", "import_png", "import_svg", "load_excalidraw", "save_excalidraw", "export_png", "export_svg", "scroll_view",
      "open_board", "create_board", "list_boards", "rename_board", "archive_board", "unarchive_board", "delete_board", "close_board",
    ]],
    ["StatusToolCalled", ["read_status"]],
    ["ShowActivityCalled", ["show_activity"]],
    [null, ["write_answer"]],
  ];
  assert.deepEqual(READ_TOOL_NAMES, groups[0][1]);
  assert.deepEqual(WORK_TOOL_NAMES, groups[1][1]);
  assert.deepEqual(groups.flatMap(([, names]) => names).sort(), TOOLS.map(({ name }) => name).sort());
  for (const [event, names] of groups) for (const name of names) assert.equal(activityEventOf(name), event, name);
  assert.equal(activityEventOf("unknown_tool"), null);
});

// Spec: SCN-570, FR-180, FR-1113
test("SCN-570: The eye, then the spinner after a read", () => {
  const { clock, posts, machine, read, reply } = machineWithPosts();
  assert.equal(machine.currentAgentActivityState, "Waiting");
  reply(read());
  assert.equal(READING_SIGNAL_HOLD_MS, 3000);
  clock.advance(2999);
  assert.deepEqual(posts, ["b:reading"]);
  clock.advance(1);
  assert.deepEqual(posts, ["b:reading", "b:working"]);
});

// Spec: SCN-571, FR-1272
test("SCN-571: A second read keeps the eye", () => {
  const { clock, posts, read, reply } = machineWithPosts();
  reply(read());
  const canceled = clock.timers[0].run;
  clock.advance(2990);
  const postIdentity = read();
  clock.advance(20);
  reply(postIdentity);
  canceled();
  clock.advance(2999);
  assert.deepEqual(posts, ["b:reading", "b:reading"]);
  clock.advance(1);
  assert.deepEqual(posts, ["b:reading", "b:reading", "b:working"]);
});

// Spec: SCN-572, FR-1114
test("SCN-572: A drawing starts work from chat or after a read", () => {
  for (const startsWithRead of [false, true]) {
    const { clock, posts, send, read, reply } = machineWithPosts();
    if (startsWithRead) reply(read());
    send(activityEventOf("draw_table"));
    clock.advance(3000);
    assert.deepEqual(posts, startsWithRead ? ["b:reading", "b:working"] : ["b:working"]);
  }
});

// Spec: SCN-573, FR-039, FR-1211, FR-1207
test("SCN-573: The end of the spinner", () => {
  const { clock, posts, machine, send, read, reply, show } = machineWithPosts();
  const postIdentity = read();
  reply(postIdentity);
  clock.advance(3000);
  send("AnswerAccepted", { postIdentity, workCallCount: 0 });
  assert.equal(machine.currentAgentActivityState, "Waiting");
  show("working");
  send("WorkToolCalled");
  show("waiting");
  assert.equal(machine.currentAgentActivityState, "Waiting");
  assert.deepEqual(clock.pending(), []);
  assert.deepEqual(posts, ["b:reading", "b:working", "b:waiting", "b:working", "b:working", "b:waiting"]);
});

// Spec: SCN-574, NFR-39
test("SCN-574: No wait for the Signal", () => {
  const clock = fakeClock();
  const posts = [];
  const machines = createAgentActivityMachines({ clock, postActivity: (_, activity) => {
    posts.push(activity);
    return new Promise(() => {});
  } });
  const machine = machines.machineOf("b");
  machines.dispatch(machine, "ReadToolCalled");
  machines.dispatch(machine, "WorkToolCalled");
  assert.deepEqual([machine.currentAgentActivityState, posts], ["Working", ["reading", "working"]]);
});

// Spec: SCN-672, FR-1273
test("SCN-672: Replies to overlapping reads arrive in reverse order", () => {
  const { clock, posts, read, reply } = machineWithPosts();
  const first = read();
  reply(read("find_cell_at"));
  clock.advance(2000);
  reply(first);
  clock.advance(999);
  assert.deepEqual(posts, ["b:reading", "b:reading"]);
  clock.advance(1);
  assert.deepEqual(posts, ["b:reading", "b:reading", "b:working"]);
});

test("given two Boards with read holds, when one reports waiting, then only the other promotes", () => {
  const { clock, posts, machines, machine, read, reply, show } = machineWithPosts();
  reply(read());
  const other = machines.machineOf("other");
  const postIdentity = machines.dispatch(other, "ReadToolCalled");
  machines.dispatch(other, "ReadReplySent", { postIdentity });
  show("waiting");
  clock.advance(3600000);
  assert.equal(machine.currentAgentActivityState, "Waiting");
  assert.equal(other.currentAgentActivityState, "Working");
  assert.deepEqual(posts, ["b:reading", "other:reading", "b:waiting", "other:working"]);
});
