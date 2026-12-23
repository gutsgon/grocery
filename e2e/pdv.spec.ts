/**
 * E2E do PDV (Spec 03 — §6).
 *
 * Os 7 cenários normativos rodam contra o app real (Electron + SQLite),
 * com banco isolado por teste.
 */

import { test, expect } from '@playwright/test';
import {
  iniciarApp,
  abrirCaixa,
  adicionarGranel,
  adicionarUnidade,
  buscarVendaParaEstorno,
  confirmarComF2,
  escolherPagamento,
  fecharCupom,
  normalizar,
  type AppTeste,
} from './helpers/app';

const CHA = 'Chá Verde 50g';
const CANELA = 'Canela em Pó (granel)';
const CAFE = 'Café Moído 250g';

let app: AppTeste;

test.beforeEach(async () => {
  app = await iniciarApp();
});

test.afterEach(async () => {
  await app.fechar();
});

/* ── 0. Limite do campo de gramas ──────────────────────────────── */

test('campo de peso limita a entrada a 10 caracteres', async () => {
  const { page } = app;
  await expect(page.getByTestId('pdv-historico')).toBeVisible();
  await expect(page.getByTestId('pdv-cancelar-venda')).toBeVisible();
  await page.locator('[data-testid="produto-card"][data-produto="Canela em Pó (granel)"]').click();

  const campo = page.locator('#pdv-gramas');
  await expect(campo).toHaveAttribute('maxlength', '10');
  await campo.fill('12345678901');
  await expect(campo).toHaveValue('1234567890');
});

/* ── 1. Venda de granel + unidades ─────────────────────────────── */

test('1. vende 250 g de granel + 2 UN: total correto, cupom e estoque', async () => {
  const { page } = app;

  await adicionarGranel(page, CANELA, 250);
  await adicionarUnidade(page, CHA, 2);

  // 250 g × R$ 45,00/kg = R$ 11,25 · 2 × R$ 12,00 = R$ 24,00 → R$ 35,25
  await expect(page.getByTestId('total-venda')).toHaveText('R$ 35,25');

  await escolherPagamento(page, 'PIX');
  await confirmarComF2(page);
  await expect(page.getByTestId('cupom')).toBeVisible();

  const cupom = normalizar(await page.getByTestId('cupom').innerText());
  expect(cupom).toContain('Canela em Pó (granel)');
  expect(cupom).toContain('250 g');
  expect(cupom).toContain('Chá Verde 50g');
  expect(cupom).toContain('2 un');
  expect(cupom).toContain('R$ 35,25');

  await fecharCupom(page);

  const venda = app.consultar<{ id: string; total_centavos: number; status: string }>(
    'SELECT id, total_centavos, status FROM sales ORDER BY criado_em DESC LIMIT 1'
  );
  expect(venda.total_centavos).toBe(3525);
  expect(venda.status).toBe('CONFIRMADA');

  const itens = app.listar<{ descricao: string; quantidade: number; total_centavos: number }>(
    'SELECT descricao, quantidade, total_centavos FROM sale_items WHERE sale_id = ?',
    venda.id
  );
  expect(itens).toHaveLength(2);

  const canela = app.consultar<{ estoque_atual: number }>(
    'SELECT estoque_atual FROM products WHERE nome = ?',
    CANELA
  );
  const cha = app.consultar<{ estoque_atual: number }>(
    'SELECT estoque_atual FROM products WHERE nome = ?',
    CHA
  );
  expect(canela.estoque_atual).toBe(750); // 1000 − 250 g
  expect(cha.estoque_atual).toBe(28); // 30 − 2 un
});

/* ── 2. Idempotência visível ────────────────────────────────────── */

test('2. F2 repetido / duplo clique cria apenas 1 venda', async () => {
  const { page } = app;

  await abrirCaixa(page);
  await adicionarUnidade(page, CHA, 1);
  await escolherPagamento(page, 'PIX');

  const botao = page.getByTestId('confirmar-venda');
  await expect(botao).toBeEnabled();

  // Duplo clique: o botão desabilita durante o envio
  await botao.dblclick();

  await expect(page.getByTestId('cupom')).toBeVisible();

  // F2 repetido com o cupom aberto não cria outra venda
  await confirmarComF2(page);
  await page.waitForTimeout(300);

  const vendas = app.listar<{ id: string; idempotency_key: string }>(
    'SELECT id, idempotency_key FROM sales'
  );
  expect(vendas).toHaveLength(1);
  expect(vendas[0].idempotency_key).toBeTruthy();
});

/* ── 3. Alterar venda ───────────────────────────────────────────── */

test('3. altera venda de 2 itens para 1: estoque volta e histórico é mantido', async () => {
  const { page } = app;

  await adicionarUnidade(page, CHA, 1);
  await adicionarUnidade(page, CAFE, 1);
  await escolherPagamento(page, 'PIX');
  await confirmarComF2(page);
  await fecharCupom(page);

  const estoqueAntes = app.consultar<{ estoque_atual: number }>(
    'SELECT estoque_atual FROM products WHERE nome = ?',
    CAFE
  );
  expect(estoqueAntes.estoque_atual).toBe(19); // 20 − 1

  // F4 → escolher a venda na lista das últimas
  await page.keyboard.press('F4');
  await page.waitForSelector('[data-testid="venda-recente"]');
  await page.locator('[data-testid="venda-recente"]').first().click();

  // Diff de total visível
  await expect(page.getByTestId('diff-total')).toBeVisible();
  await expect(page.getByTestId('diff-total')).toContainText('De R$ 24,00');
  await expect(page.getByTestId('diff-total')).toContainText('para R$ 24,00');

  // Remove o item do café (2 itens → 1)
  await page
    .locator('[data-testid="item-carrinho"][data-produto="Café Moído 250g"]')
    .getByTestId('remover-item')
    .click();

  await expect(page.getByTestId('total-venda')).toHaveText('R$ 12,00');

  await confirmarComF2(page);
  await page.waitForSelector('[data-testid="toast"]');

  const venda = app.consultar<{ id: string; total_centavos: number; status: string }>(
    'SELECT id, total_centavos, status FROM sales ORDER BY criado_em DESC LIMIT 1'
  );
  expect(venda.status).toBe('CONFIRMADA');
  expect(venda.total_centavos).toBe(1200);

  // Estoque do item removido voltou
  const estoqueDepois = app.consultar<{ estoque_atual: number }>(
    'SELECT estoque_atual FROM products WHERE nome = ?',
    CAFE
  );
  expect(estoqueDepois.estoque_atual).toBe(20);

  // Histórico: os 2 itens originais ficam substituídos e o novo entra como atual
  const historico = app.listar<{ substituido: number }>(
    'SELECT substituido FROM sale_items WHERE sale_id = ?',
    venda.id
  );
  expect(historico).toHaveLength(3);
  expect(historico.filter((i) => i.substituido === 1)).toHaveLength(2);
  expect(historico.filter((i) => i.substituido === 0)).toHaveLength(1);
});

/* ── 4. Estorno parcial ─────────────────────────────────────────── */

test('4. estorno parcial de 1 de 3 UN: status, valor devolvido e erro amigável', async () => {
  const { page } = app;

  await abrirCaixa(page);
  await adicionarUnidade(page, CHA, 3);
  await escolherPagamento(page, 'PIX');
  await confirmarComF2(page);
  await fecharCupom(page);

  const venda = app.consultar<{ id: string; numero: string; status: string }>(
    'SELECT id, numero, status FROM sales ORDER BY criado_em DESC LIMIT 1'
  );
  expect(venda.status).toBe('CONFIRMADA');

  // F9 → escolhe a venda recente pelo horário/código, sem digitar o número.
  await page.getByTestId('pdv-cancelar-venda').click();
  await page.waitForSelector('[data-testid="estorno-venda-recente"]');
  await page.locator('[data-testid="estorno-venda-recente"]').filter({ hasText: venda.numero }).click();

  await page.getByTestId('estorno-quantidade').fill('1');
  await page.getByTestId('estornar-itens').click();
  await page.waitForSelector('[data-testid="toast"]');

  const depois = app.consultar<{ status: string }>(
    'SELECT status FROM sales WHERE id = ?',
    venda.id
  );
  expect(depois.status).toBe('ESTORNO_PARCIAL');

  const item = app.consultar<{ quantidade: number; quantidade_estornada: number }>(
    'SELECT quantidade, quantidade_estornada FROM sale_items WHERE sale_id = ? AND substituido = 0',
    venda.id
  );
  expect(item.quantidade).toBe(3);
  expect(item.quantidade_estornada).toBe(1);

  const estoque = app.consultar<{ estoque_atual: number }>(
    'SELECT estoque_atual FROM products WHERE nome = ?',
    CHA
  );
  expect(estoque.estoque_atual).toBe(28); // 30 − 3 + 1 devolvida

  // Aguarda o fechamento real do modal antes de testar o atalho global.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // Tentar estornar 3 de novo: a venda já teve 1 unidade devolvida.
  await page.keyboard.press('F9');
  await expect(page.locator('#pdv-estorno-numero')).toBeVisible();
  await buscarVendaParaEstorno(page, venda.numero);

  await page.getByTestId('estorno-quantidade').fill('3');
  await expect(page.getByTestId('estorno-erro')).toContainText('Máximo estornável');
  await expect(page.getByTestId('estornar-itens')).toBeDisabled();
});

/* ── 5. Cancelamento com caixa aberto ───────────────────────────── */

test('5. cancela venda em dinheiro: movimento de estorno no caixa', async () => {
  const { page } = app;

  await abrirCaixa(page);
  await adicionarUnidade(page, CHA, 1);
  await escolherPagamento(page, 'Dinheiro');

  // Não pode finalizar dinheiro sem registrar o valor recebido.
  await confirmarComF2(page);
  await expect(page.getByText('Informe quanto o cliente entregou antes de confirmar a venda.')).toBeVisible();

  // Digitação sequencial deve preservar "15" até sair do campo; não pode
  // transformar cada tecla em centavos e reposicionar o cursor.
  const recebido = page.getByTestId('pdv-recebido');
  await recebido.fill('');
  await recebido.pressSequentially('15');
  await expect(recebido).toHaveValue('15');
  await page.getByTestId('confirmar-venda').click(); // blur formata para 15,00 e confirma
  await expect(page.getByTestId('cupom')).toBeVisible();
  await fecharCupom(page);

  const venda = app.consultar<{
    id: string;
    numero: string;
    total_centavos: number;
    recebido_centavos: number;
    troco_centavos: number;
  }>(
    'SELECT id, numero, total_centavos, recebido_centavos, troco_centavos FROM sales ORDER BY criado_em DESC LIMIT 1'
  );
  expect(venda.total_centavos).toBe(1200);
  expect(venda.recebido_centavos).toBe(1500);
  expect(venda.troco_centavos).toBe(300);

  const movimentoVenda = app.consultar<{ tipo: string; valor_centavos: number }>(
    'SELECT tipo, valor_centavos FROM cash_movements WHERE sale_id = ? AND tipo = ?',
    venda.id,
    'VENDA'
  );
  expect(movimentoVenda.valor_centavos).toBe(1200);

  // F9 → cancelar a venda inteira
  await page.keyboard.press('F9');
  await page.waitForSelector('[data-testid="estorno-venda-recente"]');
  await page.locator('[data-testid="estorno-venda-recente"]').filter({ hasText: venda.numero }).click();
  await page.getByLabel('Não devolver ao estoque').check();
  await page.getByTestId('cancelar-venda').click();
  await page.waitForSelector('[data-testid="toast"]');

  const cancelada = app.consultar<{ status: string }>(
    'SELECT status FROM sales WHERE id = ?',
    venda.id
  );
  expect(cancelada.status).toBe('CANCELADA');

  const movimentoEstorno = app.consultar<{ tipo: string; valor_centavos: number }>(
    'SELECT tipo, valor_centavos FROM cash_movements WHERE sale_id = ? AND tipo = ?',
    venda.id,
    'ESTORNO'
  );
  expect(movimentoEstorno.valor_centavos).toBe(1200);

  const estoque = app.consultar<{ estoque_atual: number }>(
    'SELECT estoque_atual FROM products WHERE nome = ?',
    CHA
  );
  expect(estoque.estoque_atual).toBe(29); // 30 − 1; cancelamento não repôs estoque
});

/* ── 6. Código inexistente ───────────────────────────────────────── */

test('6. bipar código inexistente mostra aviso sem quebrar a tela', async () => {
  const { page } = app;

  await page.fill('#pdv-busca', '7891009999999');
  await page.keyboard.press('Enter');

  await expect(page.getByTestId('banner-erro')).toContainText('Produto não encontrado');
  await expect(page.getByTestId('produto-card').first()).toBeVisible();

  // A busca por nome traz sugestões navegáveis
  await page.fill('#pdv-busca', 'Chá');
  await page.keyboard.press('Enter');
  await expect(page.locator('#pdv-sugestoes [role="option"]')).toHaveCount(1);
});

/* ── 7. Fluxo só de teclado ─────────────────────────────────────── */

test('7. fluxo completo pelo teclado, sem perder o foco', async () => {
  const { page } = app;

  await abrirCaixa(page);

  // Digita o nome e confirma com Enter → item entra no carrinho
  await page.click('#pdv-busca');
  await page.keyboard.type('Chá Verde 50g');
  await page.waitForSelector('#pdv-sugestoes [role="option"]');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('item-carrinho')).toHaveCount(1);

  // O foco volta para o campo de busca
  await expect(page.locator('#pdv-busca')).toBeFocused();

  // PIX é confirmado no fluxo de teclado; o teste de dinheiro com recebido
  // obrigatório está coberto no cenário 5.
  await escolherPagamento(page, 'PIX');
  await page.locator('#pdv-busca').focus();
  await confirmarComF2(page);
  await expect(page.getByTestId('cupom')).toBeVisible();

  // Esc fecha o cupom e devolve o foco à busca
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('cupom')).toBeHidden();
  await expect(page.locator('#pdv-busca')).toBeFocused();

  expect(app.listar('SELECT id FROM sales')).toHaveLength(1);
});

test('8. reimprime comprovante de uma venda recente em bobina 58 ou 80 mm', async () => {
  const { page } = app;

  await adicionarUnidade(page, CHA, 1);
  await escolherPagamento(page, 'PIX');
  await confirmarComF2(page);
  await expect(page.getByTestId('cupom')).toBeVisible();
  await fecharCupom(page);

  await page.getByTestId('pdv-historico').click();
  await expect(page.getByRole('heading', { name: 'Alterar venda' })).toBeVisible();
  await page.getByTestId('venda-recente-imprimir').first().click();

  await expect(page.getByTestId('cupom')).toBeVisible();
  await expect(page.getByTestId('cupom')).toContainText(CHA);
  await page.getByTestId('cupom-papel-58').click();
  await expect(page.getByTestId('cupom')).toHaveClass(/print-paper-58/);
  await page.getByTestId('cupom-papel-80').click();
  await expect(page.getByTestId('cupom')).toHaveClass(/print-paper-80/);
  await fecharCupom(page);

  const vendas = app.consultar<{ total: number }>('SELECT COUNT(*) AS total FROM sales');
  expect(vendas.total).toBe(1);
});
