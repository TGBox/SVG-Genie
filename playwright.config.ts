import { defineConfig } from "@playwright/test";

/**
 * UI tests in a real browser (Chromium, the engine of WebView2).
 * They run against the Vite dev server, i.e. the browser build without Tauri:
 * files are opened by drag & drop and "saved" as downloads.
 */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:4173",
    viewport: { width: 1280, height: 800 },
    browserName: "chromium",
    permissions: ["clipboard-read", "clipboard-write"],
    // Optional: a locally installed Chromium instead of Playwright's own download.
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npx vite --port 4173 --strictPort",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
  },
});
