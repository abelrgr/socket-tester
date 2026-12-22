import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'apps/web/e2e',
  fullyParallel: true,
  workers: 6,
  timeout: 30_000,
  reporter: 'list',
  use: {
    // The Chrome of the computer, or the one Playwright installs in CI.
    ...(!process.env.CI && { channel: 'chrome' }),
    viewport: { width: 1440, height: 900 },
    locale: 'en-US',
    screenshot: 'only-on-failure',
  },
  outputDir: 'node_modules/.cache/playwright',
});
