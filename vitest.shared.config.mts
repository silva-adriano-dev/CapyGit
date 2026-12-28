import { defineConfig } from 'vitest/config';

/** Testes do código TypeScript fora do Angular (`shared/`: gráfico de commits, diff). */
export default defineConfig({
  test: {
    include: ['shared/**/*.spec.ts'],
    environment: 'node',
  },
});
