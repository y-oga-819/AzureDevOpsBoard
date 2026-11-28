import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
    // 時刻の表示(トークンの有効期限など)を、利用者と同じ日本時間で確かめる
    env: { TZ: 'Asia/Tokyo' },
  },
});
