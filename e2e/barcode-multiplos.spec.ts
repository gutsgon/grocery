import { test, expect } from '@playwright/test';
import { iniciarApp, abrirJanelaGestao, type AppTeste } from './helpers/app';

let app: AppTeste;

test.beforeEach(async () => { app = await iniciarApp(); });
test.afterEach(async () => { await app.fechar(); });

test('barcode compartilhado na mesma marca exige escolha explícita no PDV', async () => {
  const marcaId = 'brand-e2e-shared';
  const agora = new Date().toISOString();
  const barcode = '9900000000001';
  app.executar('INSERT INTO brands (id, nome, nome_normalizado, ativo) VALUES (?, ?, ?, 1)', marcaId, 'Marca E2E', 'marca e2e');
  const inserir = app.executar;
  for (const [id, nome, preco] of [
    ['prd-e2e-250', 'Produto E2E 250g', 1200],
    ['prd-e2e-500', 'Produto E2E 500g', 2200],
  ] as const) {
    inserir(
      `INSERT INTO products (id, nome, codigo_barras, marca_id, tipo_venda, preco_venda_centavos, custo_centavos, estoque_atual, estoque_minimo, ativo, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'UN', ?, 0, 10, 1, 1, ?, ?)`,
      id, nome, barcode, marcaId, preco, agora, agora
    );
    inserir('INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, motivo, criado_em) VALUES (?, NULL, \'ENTRADA\', 10, \'Fixture E2E\', ?)', id, agora);
  }

  const { page } = app;
  await page.locator('#pdv-busca').fill(barcode);
  await page.locator('#pdv-busca').press('Enter');

  const dialogo = page.getByRole('dialog', { name: 'Escolha o produto' });
  await expect(dialogo).toBeVisible();
  await expect(dialogo.getByRole('button', { name: /Produto E2E 250g/ })).toBeVisible();
  await expect(dialogo.getByRole('button', { name: /Produto E2E 500g/ })).toBeVisible();
  await expect(page.getByTestId('item-carrinho')).toHaveCount(0);

  await dialogo.getByRole('button', { name: /Produto E2E 500g/ }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(page.getByTestId('item-carrinho')).toContainText('Produto E2E 500g');
  await expect(page.getByTestId('item-carrinho')).not.toContainText('Produto E2E 250g');
});

test('cancelar escolha de barcode compartilhado não altera o carrinho', async () => {
  const marcaId = 'brand-e2e-cancel';
  const agora = new Date().toISOString();
  const barcode = '9900000000002';
  app.executar('INSERT INTO brands (id, nome, nome_normalizado, ativo) VALUES (?, ?, ?, 1)', marcaId, 'Marca Cancel', 'marca cancel');
  for (const [id, nome] of [['prd-e2e-c1', 'Produto Cancel A'], ['prd-e2e-c2', 'Produto Cancel B']] as const) {
    app.executar(
      `INSERT INTO products (id, nome, codigo_barras, marca_id, tipo_venda, preco_venda_centavos, custo_centavos, estoque_atual, estoque_minimo, ativo, criado_em, atualizado_em)
       VALUES (?, ?, ?, ?, 'UN', 1000, 0, 0, 1, 1, ?, ?)`,
      id, nome, barcode, marcaId, agora, agora
    );
  }
  const { page } = app;
  await page.locator('#pdv-busca').fill(barcode);
  await page.locator('#pdv-busca').press('Enter');
  const dialogo = page.getByRole('dialog', { name: 'Escolha o produto' });
  await expect(dialogo).toBeVisible();
  await dialogo.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(page.getByTestId('item-carrinho')).toHaveCount(0);
});


test('cadastro cria marca e associa PLU somente a produto granel', async () => {
  const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');
  await gestao.click('[data-testid="catalogo-novo-produto"]');
  await gestao.fill('[data-testid="produto-nome"]', 'Farinha E2E a granel');
  await gestao.fill('[data-testid="produto-codigo-barras"]', '9900000000003');
  await gestao.fill('[data-testid="nova-marca-nome"]', 'Marca PLU E2E');
  await gestao.click('[data-testid="criar-marca"]');
  await expect(gestao.getByTestId('produto-marca')).toHaveValue(/.+/);
  await gestao.check('[data-testid="produto-tipo-G"]');
  await gestao.fill('[data-testid="produto-plu"]', '4567');
  await gestao.fill('[data-testid="produto-preco"]', '35,00');
  await gestao.fill('[data-testid="produto-estoque-minimo"]', '100');
  await gestao.click('[data-testid="salvar-produto"]');
  await expect(gestao.getByTestId('produto-nome')).toHaveCount(0);

  const gravado = app.consultar<{ marca_id: string; plu: string; tipo_venda: string }>(
    'SELECT marca_id, plu, tipo_venda FROM products WHERE nome = ?',
    'Farinha E2E a granel'
  );
  expect(gravado.marca_id).toBeTruthy();
  expect(gravado.plu).toBe('4567');
  expect(gravado.tipo_venda).toBe('G');
});
