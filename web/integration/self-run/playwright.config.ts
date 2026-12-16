import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * The whole app, driven with nobody at the keyboard. Run it with
 * `scripts/self-run.sh`, never directly: the script starts the local Supabase
 * stack and sets every variable the app needs. Unlike `playwright.config.ts`,
 * this one loads no .env file, because web/.env.local names production.
 */
const PORT = process.env.SELF_RUN_PORT;
if (!PORT || !process.env.NEXT_PUBLIC_SUPABASE_URL?.startsWith("http://127.0.0.1:")) {
  throw new Error("Run scripts/self-run.sh. This suite only runs against its local stack.");
}

const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: __dirname,
  outputDir: path.resolve(__dirname, "../../../.self-run/results"),
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  // Every anchor waits for a Testnet ledger to close.
  timeout: 300_000,
  expect: { timeout: 20_000 },
  use: {
    ...devices["Desktop Chrome"],
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    navigationTimeout: 30_000,
  },
  webServer: {
    command: `npm run build && npm run start -- --port ${PORT}`,
    url: BASE_URL,
    // Never a server somebody else started: it could be using production.
    reuseExistingServer: false,
    timeout: 300_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
