import { defineConfig } from 'vitest/config'

export default defineConfig({
  // PostCSS inline vacio: sin esto, vite busca config hacia arriba y carga el
  // postcss.config del monorepo (tailwindcss), que no esta instalado en el job
  // de CI del SDK — rompia el release (prepublishOnly → vitest).
  css: { postcss: {} },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/**/index.ts'],
      thresholds: {
        lines: 70,
        functions: 70,
        branches: 70,
        statements: 70,
      },
    },
  },
})
