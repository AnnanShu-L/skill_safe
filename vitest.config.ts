import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['server/test/**/*.test.ts'],
    // 每个测试文件独立进程；用内存 SQLite，确保无 API key 走确定性规划器
    env: { LAS_DB: ':memory:', ANTHROPIC_API_KEY: '' },
    pool: 'forks',
    testTimeout: 15000,
  },
});
