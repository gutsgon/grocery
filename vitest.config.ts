import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/main/services/**/*.test.ts'],
    globals: false,
  },
});
