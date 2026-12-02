import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './test/browser',
  timeout: 60_000,
  expect: { timeout: 35_000 },
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:8790',
    trace: 'off',
    screenshot: 'only-on-failure',
    video: process.env.NEON_RECORD_VIDEO ? 'on' : 'off',
  },
  projects: [
    { name: 'automation', testMatch: /automation\.setup\.mjs/ },
    {
      name: 'desktop',
      testMatch: /desk\.spec\.mjs/,
      dependencies: ['automation'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile',
      testMatch: /desk\.spec\.mjs/,
      dependencies: ['automation'],
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: 'npm exec --yes --package=n8n@2.49.8 -- node scripts/stack.mjs',
    url: 'http://127.0.0.1:8790/readyz',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
