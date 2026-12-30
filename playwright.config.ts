import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.SMOKE_BASE_URL ?? 'http://127.0.0.1:4173';

export default defineConfig({
  testDir: './tests',
  testMatch: [
    '**/smoke.spec.ts',
    '**/shark-city.spec.ts',
    '**/mobile-pad.spec.ts',
    '**/manuals.spec.ts',
    '**/cabinet-play.spec.ts',
    '**/phone-player.spec.ts',
    '**/void-relic.spec.ts',
    '**/floor.spec.ts',
  ],
  // Gnome Rangers and Shark City compete for the same software renderer on
  // hosted CI. Run one browser test at a time there, keeping local defaults.
  workers: process.env.CI ? 1 : undefined,
  fullyParallel: false,
  retries: 0,
  reporter: [['list']],
  timeout: 120_000,
  use: {
    baseURL: BASE_URL,
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 800 },
  },
});
