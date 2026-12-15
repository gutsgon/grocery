import { expect, test } from '@playwright/test';
import { iniciarApp, abrirJanelaGestao, hojeMais, type AppTeste } from './helpers/app';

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
    await gestao.getByTestId('saida-produto').fill('cha');
    await expect(gestao.locator('#saida-produto-opcoes [role="option"]')).toHaveCount(1);
    await gestao.getByTestId('saida-produto').press('Enter');
    await expect(gestao.getByTestId('saida-produto')).toHaveValue(/Ch/);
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

  test('allows choosing an expired batch for a vencimento outflow', async () => {
    app.executar("UPDATE product_batches SET validade = ? WHERE product_id = 'prd-cha-verde' AND codigo_lote = 'LT-2026-001'", hojeMais(-1));
    const gestao = await abrirJanelaGestao(app.app, app.page, 'movimentos');
    await gestao.getByTestId('saida-produto').fill('cha');
    await gestao.locator('#saida-produto-opcoes [role="option"]').click();
    await expect(gestao.getByTestId('saida-produto')).toHaveValue(/Ch/);
    await gestao.fill('[data-testid="saida-quantidade"]', '1');
    await gestao.locator('select').nth(0).selectOption('VENCIMENTO');
    await gestao.locator('select').nth(1).selectOption('MANUAL');

    const validadeBR = hojeMais(-1).split('-').reverse().join('/');
    await gestao.getByTestId('saida-lote').fill(validadeBR);
    await expect(gestao.locator('#saida-lote-opcoes [role="option"]')).toHaveCount(1);
    await gestao.getByTestId('saida-lote').fill('LT-2026-001');
    await expect(gestao.locator('#saida-lote-opcoes [role="option"]')).toHaveCount(1);
    await gestao.getByTestId('saida-lote-validade-de').fill(hojeMais(-1));
    await gestao.getByTestId('saida-lote-validade-ate').fill(hojeMais(-1));
    await expect(gestao.locator('#saida-lote-opcoes [role="option"]')).toHaveCount(1);
    await gestao.getByTestId('saida-lote-validade-de').fill('');
    await gestao.getByTestId('saida-lote-validade-ate').fill('');
    await gestao.getByTestId('saida-lote').press('Enter');
    await expect(gestao.getByTestId('saida-lote')).toHaveValue(/LT-2026-001/);
    await gestao.click('[data-testid="saida-revisar"]');
    await gestao.click('[data-testid="saida-confirmar"]');

    await expect(gestao.getByTestId('estoque-movimento').first()).toContainText('Produto vencido');
    const saldoLote = app.consultar<{ quantidade_atual: number }>(
      "SELECT quantidade_atual FROM product_batches WHERE product_id = 'prd-cha-verde' AND codigo_lote = 'LT-2026-001'"
    );
    expect(saldoLote.quantidade_atual).toBe(29);
  });
});
