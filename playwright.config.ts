import { defineConfig } from '@playwright/test'
import { executablePath } from './tests/harness/browser.mjs'

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  workers: 1,
  reporter: process.env.CI ? 'line' : 'list',
  use: { browserName: 'chromium', headless: true, viewport: { width: 1440, height: 900 }, launchOptions: { executablePath: executablePath() } },
})
