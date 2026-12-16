import { defineConfig } from 'vitest/config';

// Used by `npm run test:coverage`. Writes coverage/lcov.info with paths relative to the repo root.
export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/vitest.config.ts', 'src/**/*.d.ts'],
      reportsDirectory: './coverage',
      reporter: ['text-summary', ['lcov', { projectRoot: '..' }]],
    },
  },
});
