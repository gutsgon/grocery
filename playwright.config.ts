/**
 * Configuração do Playwright para E2E do app Electron (Spec 03 — §6).
 *
 * Os testes rodam contra o app real (Electron + SQLite), com banco isolado
 * por execução (EMPORIO_DB_PATH).
 */

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
});
