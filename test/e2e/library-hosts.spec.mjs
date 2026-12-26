// Summary: Playwright test of the hosts of a Page: with every other host refused, a Page loads all its libraries from its Board Server.
// Why: The browser context refuses each request to a host other than the Board Server, as a LAN with no internet does, so a library
// that still came from esm.sh would leave the Page without the palette.

import { expect, newTabs, openTab, test } from "./page-actions.mjs";

const VENDOR_PREFIX = "/vendor/packages/";

// Spec: SCN-658, FR-1246, NFR-011, NFR-24, FR-939, IMPS-749, IMPS-751
test("SCN-658: The Page opens with the libraries of the Board Server alone", async ({ board, browser }) => {
  const context = await newTabs(browser);
  const ownHost = `127.0.0.1:${board.server.port}`;
  const refused = [];
  await context.route((url) => url.host !== ownHost, (route) => {
    refused.push(new URL(route.request().url()).host);
    return route.abort("internetdisconnected");
  });
  try {
    const person = await openTab(context, board.server, board.id);
    await expect(person.palette).toBeVisible();
    const fontPaths = await person.page.evaluate(() => performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname)
      .filter((pathname) => pathname.endsWith(".woff2")));
    expect(refused).toEqual([]);
    expect(person.hosts().filter((host) => host !== ownHost)).toEqual([]);
    expect(fontPaths.every((pathname) => pathname.startsWith(VENDOR_PREFIX))).toBe(true);
  } finally {
    await context.close();
  }
});
