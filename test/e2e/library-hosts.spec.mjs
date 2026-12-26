// Summary: Playwright test of the real hosts of a Page: a browser without the library cache loads the libraries from esm.sh itself.
// Why: Every other test takes the libraries from the local cache (page-actions.mjs), so this test alone needs the network; `@network`
// in its title lets a run without a network leave it out with `--grep-invert @network`.

import { expect, newTabs, openTab, test } from "./page-actions.mjs";

const LIBRARY_HOST = "esm.sh";

// Spec: NFR-011, NFR-24, FR-939
test("given a browser without the library cache, when a Page of a Board loads, then the Page asks only its Board Server and esm.sh @network", async ({ board, browser }) => {
  const context = await newTabs(browser, { isCacheUsed: false });
  try {
    const person = await openTab(context, board.server, board.id);
    await expect(person.palette).toBeVisible();
    const hosts = person.hosts();
    expect(hosts).toContain(LIBRARY_HOST);
    expect(hosts.filter((host) => host !== LIBRARY_HOST && host !== `127.0.0.1:${board.server.port}`)).toEqual([]);
  } finally {
    await context.close();
  }
});
