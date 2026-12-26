// Summary: Playwright tests of a Board at its limits: what a Person sees when a change does not fit any more.
// Why: They put 50,000 Items or 64 MB on a Board, so they stand apart from the fast tests.

import { box, expect, boardServerFixtures, note, staysOpen, test } from "./page-actions.mjs";

const MAX_ITEMS = 50000;
const ITEMS_PER_POST = 12500;
const MAX_CHARS = 67108864;
const LARGE_ITEM_CHARS = 7600000;

// Spec: SCN-522, GL-8, FR-1049, FR-1078, FR-1079
test("SCN-522: What the Person sees when the Board does not take a change (a rectangle on a Board with 50,000 Items)", async ({ board }) => {
  test.setTimeout(150000);
  for (let from = 0; from < MAX_ITEMS; from += ITEMS_PER_POST) {
    await board.seed(Array.from({ length: ITEMS_PER_POST }, (_, i) => boardServerFixtures.element(`i${from + i}`, { x: ((from + i) % 250) * 4, y: Math.floor((from + i) / 250) * 3, width: 2, height: 2 })));
  }
  const person = await board.open({ hasFakeClock: true });
  await person.page.keyboard.press("r");
  // Why: The drag starts at the lower right, because the left properties panel (FR-252) covers the upper left of the window.
  await person.drag({ x: 300, y: 300 }, { x: 100, y: 100 });
  await expect(person.notice).toContainText("the board is full", { timeout: 30000 });
  expect((await person.elements()).length).toBe(MAX_ITEMS);
  await staysOpen(person, "the board is full");
});

// Spec: SCN-522, GL-8, FR-1050, FR-1078, FR-1079
test("SCN-522: What the Person sees when the Board does not take a change (more words on a Board above the size limit)", async ({ board }) => {
  test.setTimeout(150000);
  await board.seed([note("n1", "known", 100, 100)]);
  const filler = "x".repeat(LARGE_ITEM_CHARS);
  for (let i = 0; i * LARGE_ITEM_CHARS <= MAX_CHARS; i += 1) await board.seed([box(`large${i}`, 100 + i * 60, 300, 40, 40, { customData: { filler } })]);
  const person = await board.open({ hasFakeClock: true });
  await person.openEditorAt({ x: 120, y: 110 });
  await person.page.keyboard.press("End");
  await person.page.keyboard.type(" and more words");
  await person.closeEditor();
  await expect(person.notice).toContainText("the board is full", { timeout: 30000 });
  await expect.poll(() => person.texts()).toEqual(["known"]);
  await staysOpen(person, "the board is full");
  expect((await board.item("n1")).text).toBe("known");
});
