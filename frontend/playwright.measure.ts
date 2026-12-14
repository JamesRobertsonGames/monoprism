import { defineConfig } from '@playwright/test'
import config from './playwright.config'
export default defineConfig(config, {
  testDir: 'measure',
  timeout: 120000,
  workers: 1,
  use: { trace: 'off' },
})
