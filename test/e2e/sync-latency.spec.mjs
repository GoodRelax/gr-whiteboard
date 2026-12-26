// Summary: The performance check of the sync: how fast a move on one Page shows on the other Page (NFR-38).
// Why: It measures real time, so it has `@perf` in its title and runs only with GRWB_E2E_PERF=1 (playwright.config.mjs);
// the functional check of the same move is in sync.spec.mjs.

import { performance } from "node:perf_hooks";
import { box, expect, boardServerFixtures, test } from "./page-actions.mjs";

// Why: NFR-38 gives a change 1000 ms to show on every other Page.
const SYNC_LIMIT_MS = 1000;
const MOVE_COUNT = 5;
const STEP_PX = 100;

// Spec: SCN-417, UC-10.OK, NFR-38, IMPS-23
test("SCN-417: The time of a change to the other Page @perf", async ({ board }) => {
  await board.seed([box("r1", 200, 200, 200, 100, { backgroundColor: "#ffec99" })]);
  const first = await board.open();
  const second = await board.open();
  const durations = [];
  for (let move = 0; move < MOVE_COUNT; move += 1) {
    const { x, y, width, height } = await first.element("r1");
    const from = { x: x + width / 2, y: y + height / 2 };
    const step = move % 2 === 0 ? STEP_PX : -STEP_PX;
    await first.drag(from, { x: from.x + step, y: from.y }, { releases: false });
    await first.page.mouse.up();
    const releasedAtMs = performance.now();
    const placed = (await first.element("r1")).x;
    expect(Math.abs(placed - (x + step))).toBeLessThanOrEqual(1);
    await boardServerFixtures.until(async () => (await second.element("r1")).x === placed, `the new place ${move + 1} on the second Page`, 5000);
    durations.push(performance.now() - releasedAtMs);
  }
  expect(Math.max(...durations), `the times of the moves: ${durations.map(Math.round).join(", ")} ms`).toBeLessThanOrEqual(SYNC_LIMIT_MS);
});
