/**
 * E2E da Spec 05 — Catálogo (CRUD + busca + filtros), Lotes, Entrada de
 * estoque e Relatórios mínimos.
 *
 * Roda contra o app real (Electron + SQLite), com banco isolado por execução.
 */

import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import {
  iniciarApp,
  abrirJanelaGestao,
  abrirCaixa,
  adicionarUnidade,
  escolherPagamento,
  confirmarComF2,
  fecharCupom,
  hojeMais,
  normalizar,
  type AppTeste,
} from './helpers/app';

const require = createRequire(import.meta.url);
const AXE_PATH = require.resolve('axe-core/axe.min.js');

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

/** Injeta o axe-core pelo CDP (a CSP do app bloqueia `<script>` inline). */
async function injetarAxe(page: import('@playwright/test').Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Runtime.evaluate', {
    expression: fs.readFileSync(AXE_PATH, 'utf8'),
    awaitPromise: false,
  });
  await cdp.detach();
}

/** Violações críticas/seriosas encontradas na página. */
async function violacoesCriticas(page: import('@playwright/test').Page): Promise<string[]> {
  const resultados = await page.evaluate(async () => {
    if (!window.axe) throw new Error('axe-core não foi injetado na página');
    return window.axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      },
    });
  });
  return resultados.violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
}

const CHA = 'Chá Verde 50g';
const CAFE = 'Café Moído 250g';

test.describe('Spec 05 — Catálogo, lotes e relatórios', () => {
  let app: AppTeste;

  test.beforeEach(async () => {
    app = await iniciarApp();
  });

  test.afterEach(async () => {
    await app.fechar();
  });

  /* ── Catálogo ────────────────────────────────────────────────── */

  test('1. catálogo lista o seed e a busca por nome ignora acento', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');

    await expect(gestao.getByTestId('linha-produto')).toHaveCount(5);
    await expect(gestao.getByTestId('linha-produto').first()).toBeVisible();

    // "cafe" tem que achar "Café" (busca sem acento).
    await gestao.fill('[data-testid="catalogo-busca"]', 'cafe');
    await expect(gestao.getByTestId('linha-produto')).toHaveCount(1);
    await expect(gestao.getByTestId('linha-produto')).toContainText(CAFE);

    // Código de barras também encontra.
    await gestao.fill('[data-testid="catalogo-busca"]', '7891000000002');
    await expect(gestao.getByTestId('linha-produto')).toHaveCount(1);
    await expect(gestao.getByTestId('linha-produto')).toContainText(CAFE);

    // Filtro por situação: "Inativos" não traz nenhum do seed.
    await gestao.fill('[data-testid="catalogo-busca"]', '');
    await gestao.selectOption('[data-testid="catalogo-filtro-ativo"]', 'false');
    await expect(gestao.getByTestId('catalogo-vazio')).toBeVisible();
  });

  test('2. filtro por categoria e por estoque baixo', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');

    // Categoria "Cafés" → só o café.
    await gestao.selectOption('[data-testid="catalogo-filtro-categoria"]', 'cat-cafe');
    await expect(gestao.getByTestId('linha-produto')).toHaveCount(1);
    await expect(gestao.getByTestId('linha-produto')).toContainText(CAFE);

    // Limpa os filtros.
    await gestao.click('[data-testid="catalogo-limpar-filtros"]');
    await expect(gestao.getByTestId('linha-produto')).toHaveCount(5);

    // Estoque baixo: no seed nada está abaixo do mínimo.
    await gestao.check('[data-testid="catalogo-filtro-estoque-baixo"]');
    await expect(gestao.getByTestId('catalogo-vazio')).toBeVisible();
  });

  test('3. criar produto: valida, salva e aparece na lista', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');

    await gestao.click('[data-testid="catalogo-novo-produto"]');
    await gestao.waitForSelector('[data-testid="produto-nome"]');

    // Foco inicial no primeiro campo (Spec 05 §3).
    await expect(gestao.getByTestId('produto-nome')).toBeFocused();

    // Validação: sem nome e sem preço → erro junto ao campo + foco nele.
    await gestao.click('[data-testid="salvar-produto"]');
    await expect(gestao.locator('#erro-produto-nome')).toContainText('Informe o nome');
    await expect(gestao.getByTestId('produto-nome')).toBeFocused();

    await gestao.fill('[data-testid="produto-nome"]', 'Mel Silvestre 20g');
    await gestao.click('[data-testid="salvar-produto"]');
    await expect(gestao.getByTestId('produto-codigo-barras')).toHaveAttribute('aria-invalid', 'true');
    await gestao.fill('[data-testid="produto-codigo-barras"]', '7891000000099');
    await gestao.fill('[data-testid="produto-estoque-minimo"]', '0');
    await gestao.click('[data-testid="salvar-produto"]');
    await expect(gestao.getByTestId('produto-estoque-minimo')).toHaveAttribute('aria-invalid', 'true');
    await gestao.fill('[data-testid="nova-categoria-nome"]', 'Produtos artesanais');
    await gestao.click('[data-testid="criar-categoria"]');
    await expect(gestao.getByTestId('produto-categoria')).toHaveValue(/.+/);
    await gestao.fill('[data-testid="produto-preco"]', '7,50');
    await gestao.fill('[data-testid="produto-custo"]', '4,00');
    await gestao.fill('[data-testid="produto-estoque-minimo"]', '3');
    await gestao.fill('[data-testid="produto-estoque-inicial"]', '12');
    await gestao.click('[data-testid="salvar-produto"]');

    // O modal fecha e o produto aparece.
    await expect(gestao.getByTestId('produto-nome')).toHaveCount(0);
    await expect(gestao.getByTestId('linha-produto')).toHaveCount(6);

    const gravado = app.consultar<{
      nome: string;
      codigo_barras: string;
      preco_venda_centavos: number;
      estoque_atual: number;
      ativo: number;
    }>('SELECT nome, codigo_barras, preco_venda_centavos, estoque_atual, ativo FROM products WHERE nome = ?', 'Mel Silvestre 20g');
    expect(gravado.preco_venda_centavos).toBe(750);
    expect(gravado.estoque_atual).toBe(12);
    expect(gravado.codigo_barras).toBe('7891000000099');
    expect(gravado.ativo).toBe(1);

    // E a busca encontra o produto novo.
    await gestao.fill('[data-testid="catalogo-busca"]', 'mel');
    await expect(gestao.getByTestId('linha-produto')).toHaveCount(1);
  });

  test('4. editar produto muda o preço e ativa/desativa', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');

    await gestao.fill('[data-testid="catalogo-busca"]', CHA);
    await gestao.click('[data-testid="acao-editar-produto"]');
    await gestao.waitForSelector('[data-testid="produto-nome"]');

    // O formulário abre com os dados do produto.
    await expect(gestao.getByTestId('produto-nome')).toHaveValue(CHA);
    await expect(gestao.getByTestId('produto-preco')).toHaveValue('12,00');

    // O produto de seed n?o possui c?digo de barras; o novo cadastro exige preencher.
    await gestao.fill('[data-testid="produto-codigo-barras"]', '7891000000103');
    await gestao.fill('[data-testid="produto-preco"]', '13,25');
    await gestao.click('[data-testid="salvar-produto"]');

    await expect(gestao.getByTestId('produto-nome')).toHaveCount(0);
    const preco = app.consultar<{ preco_venda_centavos: number }>(
      'SELECT preco_venda_centavos FROM products WHERE nome = ?',
      CHA
    );
    expect(preco.preco_venda_centavos).toBe(1325);
  });

  test('5. desativar produto pede confirmação e some dos ativos', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');

    await gestao.fill('[data-testid="catalogo-busca"]', CAFE);
    await gestao.click('[data-testid="acao-desativar-produto"]');

    // Modal destrutivo — nada de `confirm()` nativo.
    await gestao.waitForSelector('[data-testid="confirmar-desativar-produto"]');
    await expect(gestao.getByRole('dialog')).toContainText('deixará de aparecer no');
    await expect(gestao.getByTestId('confirmar-desativar-produto')).toBeVisible();

    await gestao.click('[data-testid="confirmar-desativar-produto"]');

    // Some do filtro padrão (todos) porque agora está inativo? Não: some do
    // filtro "Ativos" — com o filtro "Todos" continua listado como inativo.
    await gestao.fill('[data-testid="catalogo-busca"]', '');
    await gestao.selectOption('[data-testid="catalogo-filtro-ativo"]', 'true');
    await expect(gestao.getByTestId('linha-produto')).toHaveCount(4);

    const ativo = app.consultar<{ ativo: number }>(
      'SELECT ativo FROM products WHERE nome = ?',
      CAFE
    );
    expect(ativo.ativo).toBe(0);
  });

  test('6. Esc fecha o modal de produto sem salvar', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');

    await gestao.click('[data-testid="catalogo-novo-produto"]');
    await gestao.waitForSelector('[data-testid="produto-nome"]');
    await gestao.fill('[data-testid="produto-nome"]', 'Produto descartado');

    await gestao.keyboard.press('Escape');
    await expect(gestao.getByTestId('produto-nome')).toHaveCount(0);

    const gravados = app.listar<{ nome: string }>(
      'SELECT nome FROM products WHERE nome = ?',
      'Produto descartado'
    );
    expect(gravados).toHaveLength(0);
  });

  /* ── Lotes e entrada de estoque ──────────────────────────────── */

  test('7. tela de lotes mostra os lotes do seed e filtra por vencimento', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'lotes');

    await expect(gestao.getByTestId('linha-lote')).toHaveCount(2);
    await expect(gestao.getByTestId('linha-lote').first()).toContainText(/\d{2}\/\d{2}\/\d{4}.*\d{2}:\d{2}/);

    // Filtro de 30 dias pega o lote de validade próxima (o LT-2026-002 vence
    // em poucos dias; o LT-2026-001 vence em 2027).
    await gestao.click('[data-testid="lotes-filtro-30"]');
    await expect(gestao.getByTestId('linha-lote')).toHaveCount(1);
    await expect(gestao.getByTestId('linha-lote')).toContainText('Pimenta-do-Reino');

    await gestao.click('[data-testid="lotes-filtro-todos"]');
    await expect(gestao.getByTestId('linha-lote')).toHaveCount(2);
  });

  test('8. recebimento multi-produto gera um código único e atualiza os estoques', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'estoque');
    await gestao.selectOption('[data-testid="entrada-produto"]', 'prd-cha-verde');
    await gestao.click('[data-testid="entrada-adicionar-produto"]');
    await gestao.fill('[data-testid="entrada-quantidade-prd-cha-verde"]', '10');
    await gestao.fill('[data-testid="entrada-quantidade-comum"]', '6');
    await gestao.click('[data-testid="entrada-aplicar-quantidade"]');
    const pimenta = app.consultar<{ id: string }>('SELECT id FROM products WHERE tipo_venda = ? AND id <> ? LIMIT 1', 'UN', 'prd-cha-verde');
    await gestao.selectOption('[data-testid="entrada-produto"]', pimenta.id);
    await gestao.click('[data-testid="entrada-adicionar-produto"]');
    await gestao.fill('[data-testid="entrada-quantidade-' + pimenta.id + '"]', '4');
    await gestao.click('[data-testid="entrada-registrar"]');
    await expect(gestao.getByTestId('toast').filter({ hasText: 'Recebimento registrado. Lote: LT-' })).toBeVisible();
    const lotes = app.listar<{ codigo_lote: string; quantidade_inicial: number }>(
      'SELECT codigo_lote, quantidade_inicial FROM product_batches WHERE codigo_lote LIKE ? AND product_id IN (?, ?) ORDER BY criado_em DESC LIMIT 2',
      'LT-%', 'prd-cha-verde', pimenta.id
    );
    expect(lotes).toHaveLength(2);
    expect(lotes[0].codigo_lote).toBe(lotes[1].codigo_lote);
    expect(lotes[0].codigo_lote).toMatch(/^LT-\d{8}-\d{8}$/);
    const agora = new Date();
    const dataBR = `${String(agora.getDate()).padStart(2, '0')}${String(agora.getMonth() + 1).padStart(2, '0')}${agora.getFullYear()}`;
    expect(lotes[0].codigo_lote).toMatch(new RegExp(`^LT-${dataBR}-\\d{8}$`));
    expect(lotes.map((l) => l.quantidade_inicial).sort((x,y) => x-y)).toEqual([4,6]);
  });

  test('9. primeira entrada de produto UN sem estoque também gera lote rastreável', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');
    await gestao.click('[data-testid="catalogo-novo-produto"]');
    await gestao.fill('[data-testid="produto-nome"]', 'Produto Inicial Zero E2E');
    await gestao.fill('[data-testid="produto-codigo-barras"]', '7891000000100');
    await gestao.fill('[data-testid="produto-preco"]', '9,90');
    await gestao.click('[data-testid="salvar-produto"]');
    const produto = app.consultar<{ id: string; estoque_atual: number }>('SELECT id, estoque_atual FROM products WHERE nome = ?', 'Produto Inicial Zero E2E');
    expect(produto.estoque_atual).toBe(0);
    await gestao.click('[data-testid="nav-estoque"]');
    await gestao.selectOption('[data-testid="entrada-produto"]', produto.id);
    await gestao.click('[data-testid="entrada-adicionar-produto"]');
    await gestao.fill('[data-testid="entrada-quantidade-' + produto.id + '"]', '15');
    await gestao.click('[data-testid="entrada-registrar"]');
    await expect(gestao.getByTestId('toast').filter({ hasText: 'Recebimento registrado' })).toBeVisible();
    const depois = app.consultar<{ estoque_atual: number }>('SELECT estoque_atual FROM products WHERE id = ?', produto.id);
    expect(depois.estoque_atual).toBe(15);
    const movimento = app.consultar<{ batch_id: string | null }>('SELECT batch_id FROM stock_movements WHERE product_id = ?', produto.id);
    expect(movimento.batch_id).not.toBeNull();
  });

  test('10. produto G exige validade e registra quantidade em gramas e custo', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');
    await gestao.click('[data-testid="catalogo-novo-produto"]');
    await gestao.fill('[data-testid="produto-nome"]', 'Castanha Granel E2E');
    await gestao.fill('[data-testid="produto-codigo-barras"]', '7891000000101');
    await gestao.check('[data-testid="produto-tipo-G"]');
    await gestao.fill('[data-testid="produto-plu"]', '008501');
    await gestao.fill('[data-testid="produto-preco"]', '45,00');
    await gestao.click('[data-testid="salvar-produto"]');
    const produto = app.consultar<{ id: string; estoque_atual: number }>('SELECT id, estoque_atual FROM products WHERE nome = ?', 'Castanha Granel E2E');
    await gestao.click('[data-testid="nav-estoque"]');
    await gestao.selectOption('[data-testid="entrada-produto"]', produto.id);
    await gestao.click('[data-testid="entrada-adicionar-produto"]');
    await gestao.fill('[data-testid="entrada-quantidade-' + produto.id + '"]', '750');
    await gestao.fill('[data-testid="entrada-validade-' + produto.id + '"]', hojeMais(30));
    await gestao.fill('[data-testid="entrada-custo-' + produto.id + '"]', '8,00');
    await gestao.click('[data-testid="entrada-registrar"]');
    await expect(gestao.getByTestId('toast').filter({ hasText: 'Recebimento registrado' })).toBeVisible();
    const lote = app.consultar<{ quantidade_atual: number; custo_centavos: number; validade: string; codigo_lote: string }>('SELECT quantidade_atual, custo_centavos, validade, codigo_lote FROM product_batches WHERE product_id = ?', produto.id);
    expect(lote).toEqual({ quantidade_atual: 750, custo_centavos: 800, validade: hojeMais(30), codigo_lote: expect.stringMatching(/^LT-\d{8}-\d{8}$/) });
  });

  test('11. relatórios: 7 dias, top 10 e formas de pagamento', async () => {
    // Uma venda no PDV (Pix) alimenta o relatório.
    await adicionarUnidade(app.page, CHA, 2);
    await escolherPagamento(app.page, 'PIX');
    await confirmarComF2(app.page);
    await fecharCupom(app.page);

    const gestao = await abrirJanelaGestao(app.app, app.page, 'relatorios');

    await gestao.waitForSelector('[data-testid="relatorios-lista-dias"]');

    // Janela de 7 dias → 7 linhas (uma por dia, sem buracos).
    await expect(gestao.getByTestId('relatorio-dia')).toHaveCount(7);

    // A venda de hoje aparece no último dia.
    const ultimoDia = gestao.getByTestId('relatorio-dia').last();
    const valorDia = normalizar(await ultimoDia.getByTestId('relatorio-dia-valor').innerText());
    expect(valorDia).toBe('R$ 24,00');

    // Top 10: o chá vendeu 2 un.
    await expect(gestao.getByTestId('relatorio-top-produto')).toHaveCount(1);
    await expect(gestao.getByTestId('relatorio-top-produto')).toContainText(CHA);

    // Formas de pagamento: as 4 sempre presentes; Pix com o total da venda.
    await expect(gestao.getByTestId('relatorio-forma')).toHaveCount(4);
    const pix = gestao.locator('[data-testid="relatorio-forma"][data-forma="PIX"]');
    const textoPix = normalizar(await pix.innerText());
    expect(textoPix).toContain('R$ 24,00');
    const dinheiro = gestao.locator('[data-testid="relatorio-forma"][data-forma="DINHEIRO"]');
    const textoDinheiro = normalizar(await dinheiro.innerText());
    expect(textoDinheiro).toContain('R$ 0,00');
  });

  test('12. relatórios: trocar para 30 dias mostra 30 linhas', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'relatorios');

    await gestao.waitForSelector('[data-testid="relatorios-lista-dias"]');
    await expect(gestao.getByTestId('relatorio-dia')).toHaveCount(7);

    await gestao.click('[data-testid="relatorios-periodo-30"]');
    await expect(gestao.getByTestId('relatorio-dia')).toHaveCount(30);
  });

  test('13. o total do relatório bate com a venda do PDV', async () => {
    await adicionarUnidade(app.page, CHA, 1);
    await escolherPagamento(app.page, 'PIX');
    await confirmarComF2(app.page);
    await fecharCupom(app.page);

    const gestao = await abrirJanelaGestao(app.app, app.page, 'relatorios');
    await gestao.waitForSelector('[data-testid="relatorios-total"]');
    const total = normalizar(await gestao.getByTestId('relatorios-total').innerText());
    expect(total).toBe('R$ 12,00');
  });

  /* ── Acessibilidade e layout ─────────────────────────────────── */

  test('14. axe-core: zero violações críticas no catálogo e nos relatórios', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');
    await gestao.waitForSelector('[data-testid="linha-produto"]');
    await injetarAxe(gestao);
    expect(await violacoesCriticas(gestao)).toEqual([]);

    await gestao.click('[data-testid="nav-relatorios"]');
    await gestao.waitForSelector('[data-testid="relatorios-lista-dias"]');
    await injetarAxe(gestao);
    expect(await violacoesCriticas(gestao)).toEqual([]);
  });

  test('15. layout em 1024×600 sem overflow horizontal', async () => {
    const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');
    await gestao.setViewportSize({ width: 1024, height: 600 });
    await gestao.waitForSelector('[data-testid="linha-produto"]');

    const overflow = await gestao.evaluate(() => {
      const el = document.documentElement;
      return el.scrollWidth - el.clientWidth;
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test.describe('Regressões finais do PDV e navegação da Gestão', () => {
  let app: AppTeste;

  test.beforeEach(async () => {
    app = await iniciarApp();
  });

  test.afterEach(async () => {
    await app.fechar();
  });

  test('16. produto cadastrado por código de barras é reconhecido e vendido no PDV', async () => {
  const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');

  await gestao.click('[data-testid="catalogo-novo-produto"]');
  await gestao.fill('[data-testid="produto-nome"]', 'Biscoito da Apresentação');
  await gestao.fill('[data-testid="produto-codigo-barras"]', '7899876543210');
  await gestao.fill('[data-testid="produto-preco"]', '7,50');
  await gestao.fill('[data-testid="produto-estoque-inicial"]', '8');
  await gestao.click('[data-testid="salvar-produto"]');

  await app.page.bringToFront();
  await abrirCaixa(app.page);
  await app.page.fill('#pdv-busca', '7899876543210');
  await app.page.keyboard.press('Enter');
  await expect(app.page.locator('[data-testid="item-carrinho"]')).toContainText('Biscoito da Apresentação');
  await expect(app.page.getByTestId('total-venda')).toHaveText('R$ 7,50');
  await escolherPagamento(app.page, 'PIX');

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

test('17. Gestão continua navegável após cadastrar e editar produto', async () => {
  const gestao = await abrirJanelaGestao(app.app, app.page, 'produtos');

  await gestao.click('[data-testid="catalogo-novo-produto"]');
  await gestao.fill('[data-testid="produto-nome"]', 'Produto Regressão Navegação');
  await gestao.fill('[data-testid="produto-codigo-barras"]', '7891000000102');
  await gestao.fill('[data-testid="produto-preco"]', '9,90');
  await gestao.click('[data-testid="salvar-produto"]');
  await expect(gestao.getByTestId('produto-nome')).toHaveCount(0);

  const criado = app.consultar<{ total: number }>(
    'SELECT COUNT(*) AS total FROM products WHERE nome = ?',
    'Produto Regressão Navegação'
  );
  expect(criado.total).toBe(1);

  await gestao.getByTestId('linha-produto').filter({ hasText: 'Produto Regressão Navegação' })
    .getByTestId('acao-editar-produto').click();
  await gestao.fill('[data-testid="produto-nome"]', 'Produto Regressão Editado');
  await gestao.click('[data-testid="salvar-produto"]');
  await expect(gestao.getByTestId('produto-nome')).toHaveCount(0);

  for (const rota of ['alertas', 'financeiro', 'relatorios', 'produtos']) {
    await gestao.click(`[data-testid="nav-${rota}"]`);
    await expect(gestao.locator('main')).toBeVisible();
    await expect(gestao.locator('main')).not.toBeEmpty();
    if (rota === 'alertas') await expect(gestao.locator('h1')).toHaveText('Alertas');
    if (rota === 'financeiro') await expect(gestao.locator('h1')).toHaveText('Financeiro');
    if (rota === 'relatorios') await expect(gestao.locator('h1')).toHaveText('Relatórios');
    if (rota === 'produtos') {
      await expect(gestao.getByTestId('linha-produto').filter({ hasText: 'Produto Regressão Editado' })).toHaveCount(1);
    }
  }
});

});
