import { defineConfig } from '@playwright/test';
import { resolve } from 'node:path';

export default defineConfig({
  testDir: '.',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  use: { headless: true, baseURL: 'http://localhost:4205' },
  webServer: {
    cwd: resolve(__dirname, '../..'),
    command: 'node node_modules/@angular/cli/bin/ng.js serve --port=4205',
    url: 'http://localhost:4205',
    reuseExistingServer: !process.env['CI'],
    timeout: 300_000,
  },
});
