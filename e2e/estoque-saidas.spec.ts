import { expect, test } from '@playwright/test';
import { iniciarApp, abrirJanelaGestao, type AppTeste } from './helpers/app';

test.describe('Spec 09 - stock outflows and history', () => {
  let app: AppTeste;
  test.beforeEach(async () => { app = await iniciarApp(); });
  test.afterEach(async () => { await app.fechar(); });

  test('filters receipt products while typing', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'estoque');
    await gestao.fill('[data-testid="entrada-produto-busca"]', 'cafe');
    const opcoes = gestao.locator('[data-testid="entrada-produto"] option');
    await expect(opcoes).toHaveCount(2);
    await expect(gestao.getByTestId('entrada-produto')).toContainText('Café Moído 250g');
  });

  test('registers internal consumption by FEFO and displays it in history', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'movimentos');
    await expect(gestao.getByTestId('saida-produto')).toBeVisible();
    await gestao.selectOption('[data-testid="saida-produto"]', 'prd-cha-verde');
    await gestao.fill('[data-testid="saida-quantidade"]', '2');
    await gestao.click('[data-testid="saida-revisar"]');
    await expect(gestao.getByTestId('saida-confirmacao')).toContainText('2 un');
    await gestao.click('[data-testid="saida-confirmar"]');

    await expect(gestao.getByTestId('estoque-movimento').first()).toContainText('Consumo interno');
    await expect(gestao.getByTestId('estoque-movimento').first()).toContainText('2 un');

    const produto = app.consultar<{ estoque_atual: number }>(
      'SELECT estoque_atual FROM products WHERE id = ?', 'prd-cha-verde'
    );
    expect(produto.estoque_atual).toBe(28);

    const movimento = app.consultar<{ quantidade: number; tipo: string }>(
      'SELECT quantidade, tipo FROM stock_movements WHERE product_id = ? AND quantidade < 0 ORDER BY id DESC LIMIT 1',
      'prd-cha-verde'
    );
    expect(movimento).toEqual({ quantidade: -2, tipo: 'AJUSTE' });

    const auditoria = app.consultar<{ ator: string }>(
      "SELECT ator FROM audit_log WHERE acao = 'Stock Outflow' ORDER BY id DESC LIMIT 1"
    );
    expect(auditoria.ator).toBe('Dono');
  });

  test('allows choosing a specific batch for an avaria', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'movimentos');
    await gestao.selectOption('[data-testid="saida-produto"]', 'prd-cha-verde');
    await gestao.fill('[data-testid="saida-quantidade"]', '1');
    await gestao.locator('select').nth(1).selectOption('AVARIA');
    await gestao.locator('select').nth(2).selectOption('MANUAL');

    const lote = app.consultar<{ id: string }>(
      "SELECT id FROM product_batches WHERE product_id = 'prd-cha-verde' AND codigo_lote = 'LT-2026-001'"
    );
    await gestao.locator('select').nth(3).selectOption(lote.id);
    await gestao.click('[data-testid="saida-revisar"]');
    await gestao.click('[data-testid="saida-confirmar"]');

    await expect(gestao.getByTestId('estoque-movimento').first()).toContainText('Avaria');
    const saldoLote = app.consultar<{ quantidade_atual: number }>(
      "SELECT quantidade_atual FROM product_batches WHERE product_id = 'prd-cha-verde' AND codigo_lote = 'LT-2026-001'"
    );
    expect(saldoLote.quantidade_atual).toBe(29);
  });
});
