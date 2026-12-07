import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "*.pw.ts",
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: { baseURL: "http://127.0.0.1:3100", timezoneId: "UTC", trace: "retain-on-failure" },
  webServer: [
    { command: "node e2e/openai.mjs", port: 3101 },
    {
      command: "npm run dev -- --hostname 127.0.0.1 --port 3100",
      url: "http://127.0.0.1:3100/login",
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:55421",
        OPENAI_BASE_URL: "http://127.0.0.1:3101/v1",
        OPENAI_API_KEY: "local-browser-fixture",
        DAILIUS_TEST_PLANNING_INSTANT: "2026-12-02T06:00:00Z",
      },
    },
  ],
});
