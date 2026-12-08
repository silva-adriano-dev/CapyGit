import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['electron/**/*.spec.ts', 'shared/**/*.spec.ts'],
    environment: 'node',
  },
});
