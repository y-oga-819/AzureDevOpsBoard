import { defineConfig, devices } from '@playwright/test';

const PORT = 4871;

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'line' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // ブラウザを取りに行けない環境(既に入っている Chromium を使う)では、その場所を渡す
        ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
          ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } }
          : {}),
      },
    },
  ],
  // ビルドした画面(dist)を、モック版のサーバーが配る(画面の配り方は利用者の npm start と同じ。サーバーはビルドせずに tsx で動かす)
  webServer: {
    command: 'npx --prefix ../server tsx ../server/src/main.ts',
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    env: { BOARD_PORT: String(PORT), BOARD_STATIC_ROOT: 'dist', BOARD_DATA_SOURCE: 'mock' },
  },
});
