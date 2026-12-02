import { defineConfig } from 'vitest/config';

// Unit tests only; e2e/*.spec.ts are Playwright tests (npm run test:e2e).
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});
