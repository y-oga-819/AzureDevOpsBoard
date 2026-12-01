import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.mjs'],
    // 統合テストはプロセスを起動してポートを待つので、既定の 5 秒では足りないことがある
    testTimeout: 20000,
  },
});
