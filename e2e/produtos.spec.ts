import { test, expect } from '@playwright/test';
import { iniciarApp, abrirJanelaGestao, abrirCaixa, type AppTeste } from './helpers/app';

let app: AppTeste;

test.beforeEach(async () => {
  app = await iniciarApp();
});

test.afterEach(async () => {
  await app.fechar();
});

test('cadastro, edição, busca e desativação de produto pela Gestão', async () => {
  const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');
  await expect(gestao.getByTestId('tela-produtos')).toBeVisible();

  await gestao.getByTestId('novo-produto').click();
  await gestao.getByLabel('Nome do produto *').fill('Produto Demonstração');
  await gestao.getByLabel('Código de barras').fill('7891234567895');
  await gestao.getByLabel('Preço de venda (por unidade) *').fill('19,90');
  await gestao.getByLabel('Custo (R$)').fill('10,00');
  await gestao.getByLabel('Estoque inicial (unidades)').fill('15');
  await gestao.getByRole('button', { name: 'Salvar produto' }).click();

  const linha = gestao.locator('[data-testid="linha-produto"]').filter({ hasText: 'Produto Demonstração' });
  await expect(linha).toBeVisible();
  await expect(linha).toContainText('7891234567895');
  await expect(linha).toContainText('R$ 19,90');

  const produto = app.consultar<{ id: string; estoque_atual: number; preco_venda_centavos: number }>(
    'SELECT id, estoque_atual, preco_venda_centavos FROM products WHERE codigo_barras = ?',
    '7891234567895'
  );
  expect(produto.estoque_atual).toBe(15);
  expect(produto.preco_venda_centavos).toBe(1990);

  await linha.getByRole('button', { name: 'Editar Produto Demonstração' }).click();
  await gestao.getByLabel('Nome do produto *').fill('Produto Demonstração Editado');
  await gestao.getByLabel('Preço de venda (por unidade) *').fill('21,50');
  await gestao.getByRole('button', { name: 'Salvar produto' }).click();

  const editado = gestao.locator('[data-testid="linha-produto"]').filter({ hasText: 'Produto Demonstração Editado' });
  await expect(editado).toBeVisible();
  expect(app.consultar<{ preco_venda_centavos: number }>(
    'SELECT preco_venda_centavos FROM products WHERE id = ?', produto.id
  ).preco_venda_centavos).toBe(2150);

  gestao.once('dialog', (dialog) => dialog.accept());
  await editado.getByRole('button', { name: 'Desativar Produto Demonstração Editado' }).click();
  await gestao.getByLabel('Filtrar produtos').selectOption('INATIVOS');
  await expect(gestao.locator('[data-testid="linha-produto"]').filter({ hasText: 'Produto Demonstração Editado' })).toBeVisible();
  expect(app.consultar<{ ativo: number }>(
    'SELECT ativo FROM products WHERE id = ?', produto.id
  ).ativo).toBe(0);
});

test('produto cadastrado por código de barras é reconhecido no PDV e vendido', async () => {
  const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');
  await gestao.getByTestId('novo-produto').click();
  await gestao.getByLabel('Nome do produto *').fill('Biscoito da Apresentação');
  await gestao.getByLabel('Código de barras').fill('7899876543210');
  await gestao.getByLabel('Preço de venda (por unidade) *').fill('7,50');
  await gestao.getByLabel('Estoque inicial (unidades)').fill('8');
  await gestao.getByRole('button', { name: 'Salvar produto' }).click();

  await app.page.bringToFront();
  await abrirCaixa(app.page);
  await app.page.fill('#pdv-busca', '7899876543210');
  await app.page.keyboard.press('Enter');
  await expect(app.page.locator('[data-testid="item-carrinho"]')).toContainText('Biscoito da Apresentação');
  await expect(app.page.getByTestId('total-venda')).toHaveText('R$ 7,50');

  await app.page.keyboard.press('F2');
  await expect(app.page.getByTestId('cupom')).toBeVisible();
  await expect(app.page.getByTestId('cupom')).toContainText('Biscoito da Apresentação');

  const venda = app.consultar<{ total_centavos: number; status: string }>(
    'SELECT total_centavos, status FROM sales ORDER BY criado_em DESC LIMIT 1'
  );
  expect(venda.total_centavos).toBe(750);
  expect(venda.status).toBe('CONFIRMADA');
  expect(app.consultar<{ estoque_atual: number }>(
    'SELECT estoque_atual FROM products WHERE codigo_barras = ?', '7899876543210'
  ).estoque_atual).toBe(7);
});
