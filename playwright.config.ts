import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: { ...devices['Pixel 7'], baseURL: 'http://127.0.0.1:8790' },
  webServer: {
    command: 'npm run build && bash scripts/test-server.sh',
    url: 'http://127.0.0.1:8790/api/auth/config',
    timeout: 90_000,
    reuseExistingServer: false,
  },
});
