import { defineConfig, devices } from "@playwright/test";

// Smoke tests against the static export (npm run build first). Live data comes
// from the hosted Edge Functions when reachable; the tests pass either way,
// because the dashboard falls back to the bundled snapshot.
const PORT = 3100;

export default defineConfig({
  testDir: "e2e",
  timeout: 45_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: {
    command: `PORT=${PORT} node scripts/serve-out.mjs`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env.CI,
  },
});
