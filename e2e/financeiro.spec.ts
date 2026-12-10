/**
 * E2E da Spec 05 — Dashboard financeiro, contas e acessibilidade da Gestão.
 *
 * Roda contra o app real (Electron + SQLite), com banco isolado por execução.
 */

import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { iniciarApp, abrirJanelaGestao, hojeMais, type AppTeste } from './helpers/app';

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');

/** Converte "YYYY-MM-DD" nos dígitos "DDMMAAAA" (ordem do input date pt-BR). */
function ddmmAAAA(iso: string): string {
  const [ano, mes, dia] = iso.split('-');
  return `${dia}${mes}${ano}`;
}

/** Resultado do axe-core dentro da página (injetado à mão). */
interface ResultadoAxe {
  violations: Array<{
    id: string;
    impact?: string | null;
    help: string;
    nodes: Array<{ target: string[] }>;
  }>;
}

declare global {
  interface Window {
    axe?: {
      run: (
        contexto: Document,
        opcoes: { runOnly: { type: 'tag'; values: string[] } }
      ) => Promise<ResultadoAxe>;
    };
  }
}

test.describe('Spec 05 — Financeiro e UX da Gestão', () => {
  let app: AppTeste;

  test.beforeEach(async () => {
    app = await iniciarApp();
  });

  test.afterEach(async () => {
    await app.fechar();
  });

  test('1. dashboard mostra os 4 cards do dinheiro', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'dashboard');

    await expect(gestao.getByTestId('card-vendas-hoje')).toBeVisible();
    await expect(gestao.getByTestId('card-a-receber')).toBeVisible();
    await expect(gestao.getByTestId('card-a-pagar')).toBeVisible();
    await expect(gestao.getByTestId('card-saldo-previsto')).toBeVisible();

    // Valores monetários em pt-BR / BRL (espaço não separável → normaliza).
    const texto = (await gestao.getByTestId('card-a-pagar').innerText()).replace(/\u00a0/g, ' ');
    expect(texto).toContain('R$ 0,00');
    expect(gestao.getByTestId('card-saldo-previsto')).toContainText('Inclui caixa');
  });

  test('2. lançar conta → aparece no card → quitar → some do a pagar', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'dashboard');

    await gestao.click('[data-testid="dashboard-nova-conta"]');
    await gestao.waitForSelector('[data-testid="conta-descricao"]');

    await gestao.fill('[data-testid="conta-descricao"]', 'Aluguel da loja');
    await gestao.fill('[data-testid="conta-contraparte"]', 'Imobiliária');
    await gestao.fill('[data-testid="conta-valor"]', '150,00');
    await gestao.fill('[data-testid="conta-vencimento"]', hojeMais(5));
    await gestao.click('[data-testid="salvar-conta"]');

    // Modal fecha e o card "A Pagar" soma os R$ 150,00
    await expect(gestao.getByTestId('conta-descricao]')).toHaveCount(0);
    const aPagar = (await gestao.getByTestId('card-a-pagar').innerText()).replace(/\u00a0/g, ' ');
    expect(aPagar).toContain('R$ 150,00');

    // O dashboard mant?m os indicadores; a gest?o detalhada fica em Financeiro.
    await expect(gestao.getByTestId('bloco-contas')).toHaveCount(0);
    await gestao.click('[data-testid="dashboard-ver-financeiro"]');
    await expect(gestao.getByTestId('linha-conta')).toHaveCount(1);
    await expect(gestao.getByTestId('linha-conta')).toContainText('Aluguel da loja');

    // Quitar
    await gestao.click('[data-testid="acao-quitar"]');
    await gestao.waitForSelector('[data-testid="confirmar-quitacao"]');
    await gestao.click('[data-testid="confirmar-quitacao"]');

    // Some do "A Pagar"
    await expect(gestao.getByTestId('linha-conta')).toHaveCount(0);
    await gestao.click('[data-testid="nav-dashboard"]');
    const depois = (await gestao.getByTestId('card-a-pagar').innerText()).replace(/\u00a0/g, ' ');
    expect(depois).toContain('R$ 0,00');

    // No banco: quitada (e apenas um registro)
    const contas = app.listar<{ status: string; valor_centavos: number }>(
      'SELECT status, valor_centavos FROM finance_entries'
    );
    expect(contas).toHaveLength(1);
    expect(contas[0].status).toBe('QUITADA');
    expect(contas[0].valor_centavos).toBe(15000);
  });

  test('3. fluxo só de teclado: lançar conta com Enter', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'financeiro');

    await gestao.click('[data-testid="financeiro-nova-conta"]');
    await gestao.waitForSelector('[data-testid="conta-descricao"]');

    // O foco inicial fica no primeiro campo do formulário.
    await expect(gestao.getByTestId('conta-descricao')).toBeFocused();

    await gestao.keyboard.type('Luz');
    await gestao.keyboard.press('Tab');
    await gestao.keyboard.type('Concessionária');
    await gestao.keyboard.press('Tab'); // categoria (deixada vazia)
    await gestao.keyboard.press('Tab');
    await gestao.keyboard.type('89,90');
    await gestao.keyboard.press('Tab');
    // `input[type=date]` em pt-BR digita os segmentos na ordem DDMMAAAA.
    await gestao.keyboard.type(ddmmAAAA(hojeMais(3)));
    // Enter no último campo salva (o formulário tem submit).
    await gestao.keyboard.press('Enter');

    await expect(gestao.getByTestId('linha-conta')).toHaveCount(1);
    await expect(gestao.getByTestId('linha-conta')).toContainText('Luz');
  });

  test('4. erro de validação aparece junto ao campo e o foco vai para ele', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'financeiro');

    await gestao.click('[data-testid="financeiro-nova-conta"]');
    await gestao.waitForSelector('[data-testid="conta-descricao"]');

    await gestao.click('[data-testid="salvar-conta"]');

    await expect(gestao.locator('#erro-descricao')).toContainText('Descreva a conta');
    await expect(gestao.locator('#erro-valor')).toContainText('Informe o valor');
    await expect(gestao.getByTestId('conta-descricao')).toBeFocused();
  });

  test('5. cancelar conta pede confirmação em modal', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'financeiro');

    await gestao.click('[data-testid="financeiro-nova-conta"]');
    await gestao.waitForSelector('[data-testid="conta-descricao"]');
    await gestao.fill('[data-testid="conta-descricao"]', 'Conta antiga');
    await gestao.fill('[data-testid="conta-valor"]', '20,00');
    await gestao.fill('[data-testid="conta-vencimento"]', hojeMais(2));
    await gestao.click('[data-testid="salvar-conta"]');
    await expect(gestao.getByTestId('linha-conta')).toHaveCount(1);

    await gestao.click('[data-testid="acao-cancelar"]');
    await gestao.waitForSelector('[data-testid="cancelamento-motivo"]');
    await expect(gestao.getByRole('dialog')).toContainText('Esta ação não pode ser desfeita');

    await gestao.fill('[data-testid="cancelamento-motivo"]', 'Cobrança duplicada');
    await gestao.click('[data-testid="confirmar-cancelamento"]');

    await expect(gestao.getByTestId('linha-conta')).toHaveCount(0);
    const contas = app.listar<{ status: string }>('SELECT status FROM finance_entries');
    expect(contas[0].status).toBe('CANCELADA');
  });

  test('6. layout em 1024×600 sem overflow horizontal', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'dashboard');
    await gestao.setViewportSize({ width: 1024, height: 600 });

    await expect(gestao.getByTestId('card-vendas-hoje')).toBeVisible();

    const overflow = await gestao.evaluate(() => {
      const el = document.documentElement;
      return el.scrollWidth - el.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('7. axe-core: zero violações críticas na tela do dashboard', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'dashboard');
    await gestao.waitForSelector('[data-testid="card-vendas-hoje"]');

    // O Electron não permite `context.newPage()` (usado pelo builder do
    // axe-core) e a CSP do app bloqueia `<script>` inline. Injetamos o axe
    // pelo debugger do CDP (avaliação não passa pela CSP).
    const cdp = await gestao.context().newCDPSession(gestao);
    await cdp.send('Runtime.evaluate', {
      expression: fs.readFileSync(AXE_PATH, 'utf8'),
      awaitPromise: false,
    });
    await cdp.detach();

    const resultados = await gestao.evaluate(async () => {
      if (!window.axe) throw new Error('axe-core não foi injetado na página');
      return window.axe.run(document, {
        runOnly: {
          type: 'tag',
          values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
        },
      });
    });

    const criticas = resultados.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(
      criticas.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
    ).toEqual([]);
  });

  test('8. alternar filtros de contas nao deixa a tela em branco', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'financeiro');
    for (const filtro of ['QUITADA', 'TODAS', 'ABERTA', 'TODAS', 'QUITADA', 'ABERTA']) {
      await gestao.click(`[data-testid="filtro-${filtro}"]`);
      await expect(gestao.getByRole('heading', { name: 'Financeiro' })).toBeVisible();
      await expect(gestao.getByTestId('bloco-contas')).toHaveCount(2);
    }
  });

});
