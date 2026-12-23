import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'classroom-local.spec.js',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 45000,
  expect: { timeout: 8000 },
  outputDir: process.env.CLASSROOM_TEST_OUTPUT_DIR || 'test-results/classroom-local',
  reporter: [['list'], ['html', { outputFolder: process.env.CLASSROOM_TEST_REPORT_DIR || 'playwright-report/classroom-local', open: 'never' }]],
  use: {
    baseURL: process.env.CLASSROOM_TEST_BASE_URL || 'http://127.0.0.1:3500',
    headless: process.env.CLASSROOM_TEST_HEADLESS === 'true',
    locale: 'ar-EG',
    timezoneId: 'Africa/Cairo',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'tablet', use: { viewport: { width: 820, height: 1180 }, hasTouch: true } },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
  ],
});
