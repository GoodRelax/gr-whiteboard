// Summary: The settings of the Playwright tests: Chromium (and on request Firefox and WebKit) without a window, few workers, and no
// trace or video.
// Why: The address of a Page holds a Board Token, and a trace or a video would keep it. The results go to the temporary folder of the computer.

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

// Why: The JUnit report of each run is the test record of the automated tests (R6 Test records); `.run/` stays out of git.
const RECORD_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".run", "test-records", "e2e.xml");
const PERF_RECORD_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".run", "test-records", "e2e-perf.xml");
// Why: A performance check has `@perf` in its title and measures time, so a functional run leaves it out.
// `GRWB_E2E_PERF=1` runs only the performance checks, with their own record.
const RUNS_PERF = process.env.GRWB_E2E_PERF === "1";
const PERF_TAG = /@perf/;
// Spec: R-324 (Firefox and WebKit run on the computer of the BOSS)
// Why: `GRWB_E2E_BROWSERS` names the browsers of a run, for example `firefox,webkit` after `npx playwright install firefox webkit`;
// without it a run uses Chromium alone, as before, so no run needs the other browsers installed.
const KNOWN_BROWSERS = Object.freeze(["chromium", "firefox", "webkit"]);
const BROWSERS = (process.env.GRWB_E2E_BROWSERS || "chromium").split(",").map((name) => name.trim()).filter((name) => name !== "");
const UNKNOWN_BROWSERS = BROWSERS.filter((name) => !KNOWN_BROWSERS.includes(name));
if (UNKNOWN_BROWSERS.length > 0) throw new Error(`GRWB_E2E_BROWSERS names unknown browsers: ${UNKNOWN_BROWSERS.join(", ")}`);

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.mjs",
  outputDir: path.join(os.tmpdir(), "grwb-e2e-results"),
  // Why: The tests of one worker share one Board Server, which the fixture `host` brings back to the anchor Board after each test,
  // so a file stays in one worker.
  fullyParallel: false,
  workers: 2,
  // Why: A test that passes only on a retry is flaky, and R6 allows no flaky test, so a failure counts at once.
  retries: 0,
  timeout: 60000,
  expect: { timeout: 10000 },
  ...(RUNS_PERF ? { grep: PERF_TAG } : { grepInvert: PERF_TAG }),
  reporter: [["list"], ["junit", { outputFile: RUNS_PERF ? PERF_RECORD_FILE : RECORD_FILE }]],
  use: { headless: true, actionTimeout: 10000, trace: "off", video: "off", screenshot: "off" },
  projects: BROWSERS.map((name) => ({ name, use: { browserName: name } })),
});
