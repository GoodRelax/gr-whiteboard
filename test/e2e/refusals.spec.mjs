// Summary: Playwright tests of what a Person sees when the Server does not take a change or gives no reply.
// Why: The tests without a reply wait for the real limit of the Page: a jump of the fake clock over 60 s would also pass the
// stall time of the stream (STREAM_STALL_MS, 50 s, page/lib/stream-connection.mjs) and open the stream again, which these scenarios do not have.

import { CLEAR_X, expect, settlePageTasks, skipUnlessClipboardTestable, staysOpen, test } from "./page-actions.mjs";
import { noisePngOf } from "./pictures.mjs";

// Why: The Page gives up a request without a reply after 60 s.
const NO_REPLY_LIMIT_MS = 70000;

// Spec: SCN-524, UC-11.OK, FR-1083
test("SCN-524: A Send which does not arrive", async ({ board }) => {
  test.setTimeout(NO_REPLY_LIMIT_MS + 50000);
  const sender = await board.open();
  // Why: A route that never answers is a Server that gives no reply.
  await sender.page.route("**/api/send", () => {});
  await sender.writeText({ x: CLEAR_X, y: 100 }, "hello");
  await sender.send();
  await expect(sender.notice).toContainText("Not sent", { timeout: NO_REPLY_LIMIT_MS });
  await expect(sender.notice).toContainText("Your changes stay on this page");
  await expect(sender.count).toHaveText("1");
  expect(await sender.texts()).toEqual(["hello"]);
  expect((await board.status()).unsentChangeCount).toBe(1);
  expect(board.sends().length).toBe(0);
  await sender.page.unrouteAll();
  await sender.send();
  await board.waitForSend(1);
});

// Spec: SCN-539, UC-11.OK, FR-1099
test("SCN-539: A change of the auto send which does not arrive", async ({ board }) => {
  test.setTimeout(NO_REPLY_LIMIT_MS + 50000);
  const writer = await board.open();
  const person = await board.open();
  await person.page.route("**/api/auto-send", () => {});
  await writer.writeText({ x: CLEAR_X, y: 100 }, "hello");
  await expect(person.count).toHaveText("1");
  await expect(person.autoButton).toHaveAttribute("aria-pressed", "false");
  await person.autoButton.click();
  await expect(person.notice).toContainText("Auto send did not change", { timeout: NO_REPLY_LIMIT_MS });
  await expect(person.autoButton).toHaveAttribute("aria-pressed", "false");
});

// Spec: SC-223, UC-11.OK, FR-1110, IMPS-670
// Why: The other row of SC-223, a Send with nothing new, is in talk.spec.mjs.
test("SC-223: The words after a Send (one new text while the disk is full)", async ({ board }) => {
  const person = await board.open({ hasFakeClock: true });
  const { page, notice } = person;
  // Summary: changeReply shall let the Send reach the Server and change only its reply, because a test cannot fill the disk.
  const changeReply = (change) => page.route("**/api/send", async (route) => {
    // @purity non-pure
    const response = await route.fetch();
    await route.fulfill({ response, json: change(await response.json()) });
  });
  await changeReply(({ isSaved, ...reply }) => reply);
  await person.writeText({ x: CLEAR_X, y: 100 }, "first");
  const replied = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/api/send"));
  await person.send();
  await board.waitForSend(1);
  await expect(person.count).toHaveCount(0);
  // Why: The notice of a Send that was not saved would come with the reply, so the check waits until the Page has handled the reply.
  await replied;
  await settlePageTasks(page);
  await expect(notice.filter({ hasText: "could not be saved" })).toHaveCount(0);
  await page.unrouteAll();

  await changeReply((reply) => ({ ...reply, isSaved: false }));
  await person.writeText({ x: CLEAR_X, y: 200 }, "second");
  await person.send();
  await board.waitForSend(2);
  const words = "Sent, but the board could not be saved. Check the free disk space of the computer that runs the board, and keep this page open.";
  await expect(notice).toContainText(words);
  // Why: The first Send was saved, so it left no notice (IMPS-670, FR-1146), and this notice stays until the Person closes it.
  await staysOpen(person, words);
});

// Spec: SCN-567, UC-20.RJ1, FR-1078, IMPS-675
test("SCN-567: A pasted picture above 4 MB", async ({ board }) => {
  const person = await board.open();
  skipUnlessClipboardTestable(person.page);
  // Why: Random pixels do not pack, so 1500 x 1500 pixels give about 9 MB.
  const data = noisePngOf(1500);
  expect(data.length).toBeGreaterThan(8 * 1024 * 1024);
  await person.page.evaluate(async (base64) => {
    // @purity non-pure
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([bytes], "large.png", { type: "image/png" }));
    document.querySelector(".excalidraw-container").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dataTransfer, bubbles: true, cancelable: true }));
  }, data.toString("base64"));
  await expect(person.page.locator(".ErrorDialog, [role=dialog]").first()).toContainText("File is too big. Maximum allowed size is 4MB.");
  expect(await person.elements()).toEqual([]);
  expect(await person.files()).toEqual([]);
  // Why: Excalidraw adds a placeholder image before it refuses the file, and the Page sends its deletion a moment later.
  await expect.poll(() => board.items()).toEqual([]);
});
