/**
 * Helper de inicialização do app Electron para os testes E2E (Spec 03).
 *
 * Cada teste roda com:
 * - banco SQLite novo (EMPORIO_DB_PATH) → seed de produtos de exemplo;
 * - userData próprio (--user-data-dir) → lock de instância e backups isolados.
 */

import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const require = createRequire(import.meta.url);
const electronPath = require('electron') as string;

export interface AppTeste {
  app: ElectronApplication;
  page: Page;
  dbPath: string;
  fechar: () => Promise<void>;
  consultar: <T>(sql: string, ...params: unknown[]) => T;
  listar: <T>(sql: string, ...params: unknown[]) => T[];
  /** Executa um INSERT/UPDATE/DELETE no banco do app (WAL, multi-conexão). */
  executar: (sql: string, ...params: unknown[]) => void;
}

export async function iniciarApp(): Promise<AppTeste> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-e2e-'));
  const dbPath = path.join(dir, 'emporio.sqlite');
  const userDataDir = path.join(dir, 'userdata');

  const app = await electron.launch({
    executablePath: electronPath,
    args: [`--user-data-dir=${userDataDir}`, path.resolve(process.cwd())],
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      EMPORIO_DB_PATH: dbPath,
    },
  });

  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForSelector('[data-testid="produto-card"]', { timeout: 30_000 });

  const consultar = <T,>(sql: string, ...params: unknown[]): T => {
    const db = new Database(dbPath, { readonly: true });
    try {
      return db.prepare(sql).get(...params) as T;
    } finally {
      db.close();
    }
  };

  const listar = <T,>(sql: string, ...params: unknown[]): T[] => {
    const db = new Database(dbPath, { readonly: true });
    try {
      return db.prepare(sql).all(...params) as T[];
    } finally {
      db.close();
    }
  };

  const executar = (sql: string, ...params: unknown[]): void => {
    const db = new Database(dbPath);
    try {
      db.pragma('busy_timeout = 5000');
      db.prepare(sql).run(...params);
    } finally {
      db.close();
    }
  };

  return {
    app,
    page,
    dbPath,
    consultar,
    listar,
    executar,
    fechar: async () => {
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          app.close(),
          new Promise<void>((resolve) => {
            timeout = setTimeout(() => {
              // Fallback limitado ao processo Electron isolado do teste.
              if (app.process().exitCode === null) app.process().kill();
              resolve();
            }, 5_000);
          }),
        ]);
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    },
  };
}

/* ── Utilidades de UI ───────────────────────────────────────────── */

/** Normaliza o espaço não separável do Intl (R$ 35,25 → "R$ 35,25"). */
export function normalizar(texto: string): string {
  return texto.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

export function cartao(page: Page, nomeProduto: string) {
  return page.locator(`[data-testid="produto-card"][data-produto="${nomeProduto}"]`);
}

/** Adiciona um produto UN ao carrinho (clica no card N vezes). */
export async function adicionarUnidade(page: Page, nomeProduto: string, vezes = 1) {
  for (let i = 0; i < vezes; i++) {
    await cartao(page, nomeProduto).click();
  }
}

/** Adiciona um produto granel ao carrinho informando as gramas. */
export async function adicionarGranel(page: Page, nomeProduto: string, gramas: number) {
  await cartao(page, nomeProduto).click();
  await page.waitForSelector('#pdv-gramas');
  await page.fill('#pdv-gramas', String(gramas));
  await page.click('[data-testid="confirmar-gramas"]');
}

/** Escolhe a forma de pagamento no carrinho. */
export async function escolherPagamento(
  page: Page,
  forma: 'Dinheiro' | 'PIX' | 'Cartão' | 'Fiado'
) {
  await page.getByRole('radio', { name: forma, exact: true }).click();
}

/** Abre o caixa (sessão ABERTA) pelo diálogo do PDV. */
export async function abrirCaixa(page: Page) {
  await page.click('[data-testid="alternar-caixa"]');
  await page.waitForSelector('[data-testid="caixa-operador"]');
  await page.fill('[data-testid="caixa-operador"]', 'Atendente');
  await page.click('[data-testid="confirmar-abrir-caixa"]');
  await page.waitForSelector('[data-testid="caixa-operador"]', { state: 'detached' });
}

/** Fecha o cupom (após confirmar). */
export async function fecharCupom(page: Page) {
  await page.waitForSelector('[data-testid="cupom"]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="cupom"]', { state: 'detached' });
}

/** Confirma a venda pelo teclado (F2). */
export async function confirmarComF2(page: Page) {
  await page.keyboard.press('F2');
}

/** Busca uma venda pelo número no diálogo de estorno. */
export async function buscarVendaParaEstorno(page: Page, numero: string) {
  await page.fill('#pdv-estorno-numero', numero);
  await page.click('[data-testid="buscar-venda-estorno"]');
  await page.waitForSelector('[data-testid="venda-estorno-numero"]');
}

/* ── Spec 04: janelas e datas ───────────────────────────────────── */

/** Data local (YYYY-MM-DD) de hoje + N dias — base dos testes de validade. */
export function hojeMais(dias: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + dias);
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/**
 * Abre a janela Gestão a partir do PDV e devolve a `Page` da Gestão.
 *
 * Usa a mesma API do preload que o botão "Gestão" usa — sem `any` explícito
 * no teste (o global é declarado em `src/lib/ipc-client.ts`).
 */
export async function abrirJanelaGestao(
  app: ElectronApplication,
  pdvPage: Page,
  rota?: string
): Promise<Page> {
  const [, gestao] = await Promise.all([
    pdvPage.evaluate((destino) => window.electronAPI?.openGestao(destino), rota),
    app.waitForEvent('window'),
  ]);
  await gestao.waitForLoadState('domcontentloaded');
  await gestao.waitForSelector('[data-testid="nav-alertas"]', { timeout: 30_000 });
  return gestao;
}
