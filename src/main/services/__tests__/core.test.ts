/**
 * Testes do Core SQLite (Spec 02).
 * Banco real em arquivo temporário por teste.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';

const electronAppState = vi.hoisted(() => ({ isPackaged: false }));

vi.mock('electron', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-test-'));
  return {
    app: {
      get isPackaged() { return electronAppState.isPackaged; },
      getPath: () => tmpDir,
      requestSingleInstanceLock: () => true,
      on: vi.fn(),
      whenReady: () => Promise.resolve(),
      quit: vi.fn(),
    },
    BrowserWindow: vi.fn(),
    ipcMain: { handle: vi.fn(), on: vi.fn() },
    dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
  } as any;
});

import { openDb, closeDb, getDb } from '../../db/db';
import { initDb, getNomeLojaPadrao } from '../../db/init';
import {
  listProducts, saveProduct as saveProductReal, createCategory, desativarProduct, getProductById,
  getProductByBarcode, getProductsByBarcode, createBrand, listBatchesForProduct, createBatch,
  entradaEstoque, entradaEstoqueMultipla, getStockMovements,
} from '../products';
import {
  confirmarVenda, alterarVenda, cancelarVenda, estornarItens,
  listSales, getSaleById, listSaleItems,
} from '../sales';
import {
  abrirCaixa, fecharCaixa, getSessaoAtual, adicionarMovimentoCaixa,
  getMovimentoCaixa,
} from '../cash';
import {
  salvarFinanceiro, quitarFinanceiro, cancelarFinanceiro,
  listFinanceiro, getResumoFinanceiro, listProximasMovimentacoes,
} from '../finance';
import {
  gerarAlertas, listarAlertas, getAlertaResumo,
  listOutbox, claimProximoOutbox, marcarOutboxEnviado,
  marcarOutboxFalha, reenviarOutbox, proximaTentativaBackoff,
} from '../alertas';

let dbPath: string;
const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-test-'));


// Fixtures mant?m os campos obrigat?rios do cadastro sem repetir valores em cada cen?rio.
let sequenciaCodigoBarrasTeste = 0;
function saveProduct(input: Parameters<typeof saveProductReal>[0], ator: string) {
  return saveProductReal({
    ...input,
    codigoBarras: input.codigoBarras ?? (input.tipoVenda === 'G' ? undefined : 'TEST-' + (++sequenciaCodigoBarrasTeste)),
    plu: input.plu ?? (input.tipoVenda === 'G' ? String(100000 + ++sequenciaCodigoBarrasTeste).slice(-6) : undefined),
  }, ator);
}

beforeEach(() => {
  closeDb();
  dbPath = path.join(testTmpDir, `test-${Date.now()}.sqlite`);
});

afterEach(() => {
  closeDb();
});

function openTestDb() {
  return openDb(dbPath);
}

function criarProdutoUN(nome = 'Item UN', estoque = 10, preco = 1000): string {
  const r = saveProduct(
    { nome, tipoVenda: 'UN', precoVendaCentavos: preco, custoCentavos: 600, estoqueAtual: estoque, ativo: true },
    'op'
  );
  expect(r.ok).toBe(true);
  return (r as any).data.id;
}

function criarProdutoG(nome = 'Item G', estoque = 1000, precoKg = 4000): string {
  const r = saveProduct(
    { nome, tipoVenda: 'G', precoVendaCentavos: precoKg, custoCentavos: 2000, estoqueAtual: 0, ativo: true },
    'op'
  );
  expect(r.ok).toBe(true);
  const id = (r as any).data.id as string;
  if (estoque > 0) {
    const lote = createBatch({ productId: id, codigoLote: 'SEM-VALIDADE', quantidade: estoque }, 'op');
    expect(lote.ok).toBe(true);
  }
  return id;
}

/* ── Teste 1: Migração ───────────────────────────────────────── */

describe('Migração do banco', () => {
  it('usa Empório Nature como nome padrão quando SHOP_NAME não está definido', () => {
    const anterior = process.env.SHOP_NAME;
    delete process.env.SHOP_NAME;
    try {
      expect(getNomeLojaPadrao()).toBe('Empório Nature');
    } finally {
      if (anterior === undefined) delete process.env.SHOP_NAME;
      else process.env.SHOP_NAME = anterior;
    }
  });

  it('permite configurar o nome padrão por SHOP_NAME', () => {
    const anterior = process.env.SHOP_NAME;
    process.env.SHOP_NAME = 'Loja de Teste';
    try {
      expect(getNomeLojaPadrao()).toBe('Loja de Teste');
    } finally {
      if (anterior === undefined) delete process.env.SHOP_NAME;
      else process.env.SHOP_NAME = anterior;
    }
  });

  it('atualiza somente o nome padrão legado e preserva nome personalizado', () => {
    const anterior = process.env.SHOP_NAME;
    delete process.env.SHOP_NAME;
    try {
      const db = openTestDb();
      initDb();
      db.prepare("UPDATE settings SET nome_loja = 'Empório Natural' WHERE id = 1").run();
      initDb();
      let row = db.prepare('SELECT nome_loja FROM settings WHERE id = 1').get() as { nome_loja: string };
      expect(row.nome_loja).toBe('Empório Nature');

      db.prepare("UPDATE settings SET nome_loja = 'Minha Loja' WHERE id = 1").run();
      initDb();
      row = db.prepare('SELECT nome_loja FROM settings WHERE id = 1').get() as { nome_loja: string };
      expect(row.nome_loja).toBe('Minha Loja');
    } finally {
      if (anterior === undefined) delete process.env.SHOP_NAME;
      else process.env.SHOP_NAME = anterior;
    }
  });

  it('não insere produtos fictícios no primeiro boot empacotado', () => {
    const envDemoAnterior = process.env.EMPORIO_SEED_DEMO;
    delete process.env.EMPORIO_SEED_DEMO;
    electronAppState.isPackaged = true;
    try {
      const db = openTestDb();
      initDb();
      expect((db.prepare('SELECT COUNT(*) AS c FROM products').get() as { c: number }).c).toBe(0);
      expect((db.prepare('SELECT COUNT(*) AS c FROM categories').get() as { c: number }).c).toBeGreaterThan(0);
      expect((db.prepare('SELECT COUNT(*) AS c FROM settings').get() as { c: number }).c).toBe(1);

      // O catálogo vazio em produção é intencional; o próximo boot não pode
      // repetir o seed nem falhar pela chave primária de settings.
      expect(() => initDb()).not.toThrow();
      expect((db.prepare('SELECT COUNT(*) AS c FROM products').get() as { c: number }).c).toBe(0);
      expect((db.prepare('SELECT COUNT(*) AS c FROM settings').get() as { c: number }).c).toBe(1);
      expect((db.prepare('SELECT COUNT(*) AS c FROM counters').get() as { c: number }).c).toBe(1);
    } finally {
      electronAppState.isPackaged = false;
      if (envDemoAnterior === undefined) delete process.env.EMPORIO_SEED_DEMO;
      else process.env.EMPORIO_SEED_DEMO = envDemoAnterior;
    }
  });

  it('grava SHOP_NAME no seed inicial do banco', () => {
    const anterior = process.env.SHOP_NAME;
    process.env.SHOP_NAME = 'Mercado Exemplo';
    try {
      const db = openTestDb();
      initDb();
      const row = db.prepare('SELECT nome_loja FROM settings WHERE id = 1').get() as { nome_loja: string };
      expect(row.nome_loja).toBe('Mercado Exemplo');
    } finally {
      if (anterior === undefined) delete process.env.SHOP_NAME;
      else process.env.SHOP_NAME = anterior;
    }
  });

  it('cria todas as tabelas e define user_version = 5', () => {
    const db = openTestDb();
    initDb();

    const version = db.pragma('user_version', { simple: true }) as number;
    expect(version).toBe(5);

    const tabelas = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const nomes = tabelas.map((t) => t.name);
    for (const t of [
      'settings', 'categories', 'products', 'product_batches',
      'stock_movements', 'cash_sessions', 'sales', 'sale_items',
      'sale_returns', 'cash_movements', 'finance_entries',
      'whatsapp_outbox', 'counters', 'audit_log',
      'idempotency_keys', 'sale_item_batches', 'alert_resolutions', 'brands',
    ]) {
      expect(nomes).toContain(t);
    }

    const fk = db.pragma('foreign_key_check') as any[];
    expect(fk.length).toBe(0);

    closeDb();
  });

  it('não reaplica migration se já existe', () => {
    const db = openTestDb();
    initDb();
    initDb();
    const version = db.pragma('user_version', { simple: true }) as number;
    expect(version).toBe(5);
    closeDb();
  });
});

/* ── Teste 2: Produtos e Estoque ─────────────────────────────── */

describe('Produtos', () => {
  beforeEach(() => {
    openTestDb();
    initDb();
  });

  afterEach(() => closeDb());

  it('cria e lista produto', () => {
    const r = saveProduct(
      {
        nome: 'Chá Verde 50g',
        tipoVenda: 'UN',
        precoVendaCentavos: 1200,
        custoCentavos: 800,
        estoqueMinimo: 5,
        alertaValidadeDias: 7,
        ativo: true,
      },
      'operador-teste'
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    const p = getProductById((r as any).data.id);
    expect(p).toBeDefined();
    expect(p!.nome).toBe('Chá Verde 50g');
    expect(p!.tipoVenda).toBe('UN');
    expect(p!.precoVendaCentavos).toBe(1200);
    expect(p!.estoqueAtual).toBe(0);
  });

  it('exige c?digo de barras e estoque m?nimo maior que zero', () => {
    const semCodigo = saveProductReal(
      { nome: 'Sem codigo', tipoVenda: 'UN', precoVendaCentavos: 1000, estoqueMinimo: 1 },
      'op'
    );
    expect(semCodigo.ok).toBe(false);
    expect((semCodigo as any).error.code).toBe('VALIDACAO');

    const minimoZero = saveProductReal(
      { nome: 'Minimo zero', codigoBarras: 'MINIMO-ZERO', tipoVenda: 'UN', precoVendaCentavos: 1000, estoqueMinimo: 0 },
      'op'
    );
    expect(minimoZero.ok).toBe(false);
    expect((minimoZero as any).error.code).toBe('VALIDACAO');
  });

  it('cria categoria personalizada e rejeita duplicata sem diferenciar maiusculas', () => {
    const criada = createCategory('  Bebidas   quentes  ');
    expect(criada.ok).toBe(true);
    if (!criada.ok) return;
    expect(criada.data.nome).toBe('Bebidas quentes');

    const duplicada = createCategory('bebidas quentes');
    expect(duplicada.ok).toBe(false);
    expect((duplicada as any).error.code).toBe('CONFLITO');
  });

  it('busca por código de barras', () => {
    saveProduct(
      {
        nome: 'Canela Granel',
        codigoBarras: '7891000000001',
        tipoVenda: 'G',
        precoVendaCentavos: 4500,
        custoCentavos: 2200,
        estoqueMinimo: 200,
        ativo: true,
      },
      'op'
    );
    const p = getProductByBarcode('7891000000001');
    expect(p).toBeDefined();
    expect(p!.tipoVenda).toBe('G');
  });

  it('desativa produto', () => {
    const r = saveProduct(
      { nome: 'Produto Temporário', tipoVenda: 'UN', precoVendaCentavos: 1000, ativo: true },
      'op'
    );
    expect(r.ok).toBe(true);

    const d = desativarProduct((r as any).data.id, 'op');
    expect(d.ok).toBe(true);

    const p = getProductById((r as any).data.id);
    expect(p!.ativo).toBe(false);
  });

  it('permite barcode repetido na mesma marca e bloqueia compartilhamento entre marcas', () => {
    const marcaA = createBrand('Marca A');
    const marcaB = createBrand('Marca B');
    expect(marcaA.ok).toBe(true);
    expect(marcaB.ok).toBe(true);
    if (!marcaA.ok || !marcaB.ok) return;

    const primeiro = saveProduct({ nome: 'Produto A 250g', codigoBarras: '111', marcaId: marcaA.data.id, tipoVenda: 'UN', precoVendaCentavos: 1000 }, 'op');
    const segundo = saveProduct({ nome: 'Produto A 500g', codigoBarras: '111', marcaId: marcaA.data.id, tipoVenda: 'UN', precoVendaCentavos: 2000 }, 'op');
    expect(primeiro.ok).toBe(true);
    expect(segundo.ok).toBe(true);
    expect(getProductsByBarcode('111')).toHaveLength(2);

    const conflito = saveProduct({ nome: 'Produto Marca B', codigoBarras: '111', marcaId: marcaB.data.id, tipoVenda: 'UN', precoVendaCentavos: 3000 }, 'op');
    expect(conflito.ok).toBe(false);
    if (!conflito.ok) expect(conflito.error.code).toBe('CONFLITO');
  });

  it('PLU é exclusivo e só pode ser usado em produto a granel', () => {
    const granel = saveProduct({ nome: 'Castanha a granel', plu: '001234', tipoVenda: 'G', precoVendaCentavos: 5000 }, 'op');
    expect(granel.ok).toBe(true);
    const duplicado = saveProduct({ nome: 'Amendoim a granel', plu: '001234', tipoVenda: 'G', precoVendaCentavos: 3000 }, 'op');
    expect(duplicado.ok).toBe(false);
    if (!duplicado.ok) expect(duplicado.error.code).toBe('CONFLITO');
    const unidade = saveProduct({ nome: 'Produto UN com PLU', codigoBarras: 'PLU-3', plu: '9999', tipoVenda: 'UN', precoVendaCentavos: 1000 }, 'op');
    expect(unidade.ok).toBe(false);
    if (!unidade.ok) expect(unidade.error.code).toBe('VALIDACAO');
  });

  it('exige PLU de at? 6 d?gitos para granel e permite cadastro sem c?digo de barras', () => {
    const valido = saveProductReal({ nome: 'Cha a granel', tipoVenda: 'G', plu: '066200', precoVendaCentavos: 4500, ativo: true }, 'op');
    expect(valido.ok).toBe(true);
    if (valido.ok) expect(valido.data.plu).toBe('066200');

    const semPlu = saveProductReal({ nome: 'Sem PLU', tipoVenda: 'G', precoVendaCentavos: 4500 }, 'op');
    expect(semPlu.ok).toBe(false);
    if (!semPlu.ok) expect(semPlu.error.code).toBe('VALIDACAO');

    const pluLongo = saveProductReal({ nome: 'PLU longo', tipoVenda: 'G', plu: '1234567', precoVendaCentavos: 4500 }, 'op');
    expect(pluLongo.ok).toBe(false);
    if (!pluLongo.ok) expect(pluLongo.error.code).toBe('VALIDACAO');
  });

  it('entrada de estoque com lote', () => {
    const prod = saveProduct(
      { nome: 'Granel Teste', tipoVenda: 'G', precoVendaCentavos: 4500, ativo: true },
      'op'
    );
    expect(prod.ok).toBe(true);

    const lote = createBatch(
      {
        productId: (prod as any).data.id,
        codigoLote: 'LT-001',
        quantidade: 1000,
        validade: '2027-12-31',
        custoCentavos: 2000,
      },
      'op'
    );
    expect(lote.ok).toBe(true);

    const entrada = entradaEstoque(
      {
        productId: (prod as any).data.id,
        quantidade: 500,
        codigoLote: 'LT-002',
        validade: '2028-01-31',
        custoCentavos: 2100,
        idempotencyKey: 'ent-001',
      },
      'op'
    );
    expect(entrada.ok).toBe(true);

    const p = getProductById((prod as any).data.id);
    expect(p!.estoqueAtual).toBe(1500);

    const movimentos = getStockMovements((prod as any).data.id);
    expect(movimentos.length).toBeGreaterThanOrEqual(2);
  });

  it('entrada de estoque é idempotente', () => {
    const prod = saveProduct(
      { nome: 'Idem', tipoVenda: 'UN', precoVendaCentavos: 1000, ativo: true },
      'op'
    );
    expect(prod.ok).toBe(true);

    const r1 = entradaEstoque(
      { productId: (prod as any).data.id, quantidade: 10, idempotencyKey: 'idem-1' },
      'op'
    );
    expect(r1.ok).toBe(true);

    const r2 = entradaEstoque(
      { productId: (prod as any).data.id, quantidade: 10, idempotencyKey: 'idem-1' },
      'op'
    );
    expect(r2.ok).toBe(true);

    const p = getProductById((prod as any).data.id);
    expect(p!.estoqueAtual).toBe(10);
  });

  it('recebimento multi-produto gera código compartilhado, mantém saldo legado e é idempotente', () => {
    const primeiro = criarProdutoUN('Recebimento A', 8);
    const segundo = criarProdutoUN('Recebimento B', 0);
    const payload = {
      itens: [
        { productId: primeiro, quantidade: 5 },
        { productId: segundo, quantidade: 3 },
      ],
      idempotencyKey: 'recebimento-multi-1',
    };
    const resultado = entradaEstoqueMultipla(payload, 'op');
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.data.codigoLote).toMatch(/^LT-\d{8}-\d{8}$/);
    const agora = new Date();
    const dataBR = `${String(agora.getDate()).padStart(2, '0')}${String(agora.getMonth() + 1).padStart(2, '0')}${agora.getFullYear()}`;
    expect(resultado.data.codigoLote).toMatch(new RegExp(`^LT-${dataBR}-\\d{8}$`));
    const lotesA = listBatchesForProduct(primeiro);
    const lotesB = listBatchesForProduct(segundo);
    expect(lotesA.map((l) => l.codigoLote)).toContain('SALDO-ANTERIOR');
    expect(lotesA.find((l) => l.codigoLote === resultado.data.codigoLote)?.quantidadeAtual).toBe(5);
    expect(lotesB[0].codigoLote).toBe(resultado.data.codigoLote);
    expect(getProductById(primeiro)?.estoqueAtual).toBe(13);
    expect(getProductById(segundo)?.estoqueAtual).toBe(3);
    const repeticao = entradaEstoqueMultipla(payload, 'op');
    expect(repeticao.ok).toBe(true);
    expect(getProductById(primeiro)?.estoqueAtual).toBe(13);
    expect(getProductById(segundo)?.estoqueAtual).toBe(3);
  });

  it('lote duplicado é rejeitado e não altera estoque', () => {
    const prod = saveProduct(
      { nome: 'Rollback', tipoVenda: 'UN', precoVendaCentavos: 1000, ativo: true },
      'op'
    );
    expect(prod.ok).toBe(true);

    const r1 = createBatch(
      { productId: (prod as any).data.id, codigoLote: 'LT-RB', quantidade: 10, custoCentavos: 100 },
      'op'
    );
    expect(r1.ok).toBe(true);

    const r2 = createBatch(
      { productId: (prod as any).data.id, codigoLote: 'LT-RB', quantidade: 10, custoCentavos: 100 },
      'op'
    );
    expect(r2.ok).toBe(false);
    expect((r2 as any).error.code).toBe('CONFLITO');

    const p = getProductById((prod as any).data.id);
    expect(p!.estoqueAtual).toBe(10);
  });
});

/* ── Teste 3: Vendas, Idempotência e Transações ──────────────── */

describe('Vendas', () => {
  beforeEach(() => {
    openTestDb();
    initDb();
  });

  afterEach(() => closeDb());

  it('confirma venda UN e debitando estoque', () => {
    const pid = criarProdutoUN();
    const r = confirmarVenda({
      idempotencyKey: 'venda-001',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 3,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 3000,
      }],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 5000,
      operador: 'op',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect((r as any).data.numero).toMatch(/^V-\d{8}-0001$/);
    const agora = new Date();
    const dataBR = `${String(agora.getDate()).padStart(2, '0')}${String(agora.getMonth() + 1).padStart(2, '0')}${agora.getFullYear()}`;
    expect((r as any).data.numero).toBe(`V-${dataBR}-0001`);
    expect((r as any).data.totalCentavos).toBe(3000);
    expect((r as any).data.trocoCentavos).toBe(2000);
    expect((r as any).data.status).toBe('CONFIRMADA');

    const p = getProductById(pid);
    expect(p!.estoqueAtual).toBe(7);
  });

  it('venda granel calcula preço por kg (250g a R$ 40/kg = R$ 10,00)', () => {
    const pid = criarProdutoG(); // 4000 centavos/kg
    const r = confirmarVenda({
      idempotencyKey: 'venda-g-001',
      itens: [{
        productId: pid, productName: 'Item G', quantidade: 250,
        tipoVenda: 'G', precoCentavos: 4000, custoCentavos: 2000, totalCentavos: 1000,
      }],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;

    expect((r as any).data.totalCentavos).toBe(1000);

    const p = getProductById(pid);
    expect(p!.estoqueAtual).toBe(750);
  });

  it('idempotência: mesma chave não duplica venda', () => {
    const pid = criarProdutoUN();
    const r1 = confirmarVenda({
      idempotencyKey: 'idem-venda',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 1,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000,
      }],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 1000,
      operador: 'op',
    });
    expect(r1.ok).toBe(true);

    const r2 = confirmarVenda({
      idempotencyKey: 'idem-venda',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 5,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 5000,
      }],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 1000,
      operador: 'op',
    });
    expect(r2.ok).toBe(true);
    expect((r2 as any).data.numero).toBe((r1 as any).data.numero);
    expect((r2 as any).data.totalCentavos).toBe(1000);

    const p = getProductById(pid);
    expect(p!.estoqueAtual).toBe(9);
  });

  it('numeração sequencial diária', () => {
    const pid = criarProdutoUN();
    for (let i = 1; i <= 3; i++) {
      const r = confirmarVenda({
        idempotencyKey: `num-${i}`,
        itens: [{
          productId: pid, productName: 'Item UN', quantidade: 1,
          tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000,
        }],
        formaPagamento: 'DINHEIRO',
        recebidoCentavos: 1000,
        operador: 'op',
      });
      expect(r.ok).toBe(true);
      expect((r as any).data.numero).toMatch(new RegExp(`-${String(i).padStart(4, '0')}$`));
    }
  });

  it('estoque insuficiente bloqueia venda', () => {
    const pid = criarProdutoUN(); // estoque 10
    const r = confirmarVenda({
      idempotencyKey: 'sem-estoque',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 15,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 15000,
      }],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 15000,
      operador: 'op',
    });
    expect(r.ok).toBe(false);
    expect((r as any).error.code).toBe('ESTOQUE_INSUFICIENTE');
  });

  it('venda cancelada não libera número (sem furos na sequência)', () => {
    const pid = criarProdutoUN();

    const r1 = confirmarVenda({
      idempotencyKey: 'furo-001',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 1,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000,
      }],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(r1.ok).toBe(true);
    expect((r1 as any).data.numero).toMatch(/-0001$/);

    const cancelamento = cancelarVenda({
      saleId: (r1 as any).data.id,
      idempotencyKey: 'furo-002',
      motivo: 'Cancelada pelo teste',
      operador: 'op',
    });
    expect(cancelamento.ok).toBe(true);

    const r2 = confirmarVenda({
      idempotencyKey: 'furo-003',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 1,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000,
      }],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(r2.ok).toBe(true);
    // O número 0002 foi consumido pela venda cancelada
    expect((r2 as any).data.numero).toMatch(/-0002$/);
  });

  it('preço granel: 250 g a R$ 39,90/kg = 998 centavos (arredondamento do servidor)', () => {
    const r = saveProduct(
      {
        nome: 'Chá a granel',
        tipoVenda: 'G',
        precoVendaCentavos: 3990, // R$ 39,90 por kg
        custoCentavos: 2000,
        estoqueAtual: 0,
        ativo: true,
      },
      'op'
    );
    expect(r.ok).toBe(true);
    const pid = (r as any).data.id;
    const lote = createBatch({ productId: pid, codigoLote: 'SEM-VALIDADE', quantidade: 1000 }, 'op');
    expect(lote.ok).toBe(true);

    const venda = confirmarVenda({
      idempotencyKey: 'round-001',
      itens: [{
        productId: pid, productName: 'Chá a granel', quantidade: 250,
        tipoVenda: 'G', precoCentavos: 0, custoCentavos: 0, totalCentavos: 0,
      }],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);
    expect((venda as any).data.totalCentavos).toBe(998);
  });

  it('lista vendas e itens', () => {
    const pid = criarProdutoUN();
    confirmarVenda({
      idempotencyKey: 'list-001',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 2,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 2000,
      }],
      formaPagamento: 'CARTAO',
      operador: 'op',
    });

    const vendas = listSales();
    expect(vendas.length).toBe(1);
    const itens = listSaleItems(vendas[0].id);
    expect(itens.length).toBe(1);
    expect(itens[0].quantidade).toBe(2);
    expect(itens[0].totalCentavos).toBe(2000);
  });
});

/* ── Teste 4: Alterar, Cancelar e Estornar ───────────────────── */

describe('Alterar, Cancelar e Estornar', () => {
  beforeEach(() => {
    openTestDb();
    initDb();
  });

  afterEach(() => closeDb());

  it('alterar venda: reduz itens e devolve estoque', () => {
    const pid = criarProdutoUN(); // estoque 10

    const venda = confirmarVenda({
      idempotencyKey: 'alt-001',
      itens: [
        { productId: pid, productName: 'Item UN', quantidade: 3, tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 3000 },
        { productId: pid, productName: 'Item UN', quantidade: 2, tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 2000 },
      ],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 5000,
      operador: 'op',
    });
    expect(venda.ok).toBe(true);
    expect(getProductById(pid)!.estoqueAtual).toBe(5);

    const alterada = alterarVenda({
      saleId: (venda as any).data.id,
      idempotencyKey: 'alt-002',
      itens: [{ productId: pid, productName: 'Item UN', quantidade: 1, tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000 }],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 1000,
      operador: 'op',
    });
    expect(alterada.ok).toBe(true);
    // 10 - 5 = 5; estorna 5 → 10; baixa 1 → 9
    expect(getProductById(pid)!.estoqueAtual).toBe(9);
    expect((alterada as any).data.totalCentavos).toBe(1000);
    expect((alterada as any).data.status).toBe('CONFIRMADA');
  });

  it('estorno parcial de item', () => {
    const pid = criarProdutoUN(); // estoque 10
    const venda = confirmarVenda({
      idempotencyKey: 'est-001',
      itens: [{ productId: pid, productName: 'Item UN', quantidade: 3, tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 3000 }],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const itens = listSaleItems((venda as any).data.id);
    const saleItemId = itens[0].id;

    const r1 = estornarItens({
      saleId: (venda as any).data.id,
      idempotencyKey: 'est-002',
      itens: [{ saleItemId, quantidade: 1 }],
      motivo: 'Cliente desistiu',
      operador: 'op',
    });
    expect(r1.ok).toBe(true);
    expect((r1 as any).data.status).toBe('ESTORNO_PARCIAL');
    expect(getProductById(pid)!.estoqueAtual).toBe(8);

    // Tenta estornar além do restante
    const r2 = estornarItens({
      saleId: (venda as any).data.id,
      idempotencyKey: 'est-003',
      itens: [{ saleItemId, quantidade: 3 }],
      motivo: 'Erro',
      operador: 'op',
    });
    expect(r2.ok).toBe(false);
    expect((r2 as any).error.code).toBe('ESTORNO_EXCEDE_QUANTIDADE');

    // Estorna o restante
    const r3 = estornarItens({
      saleId: (venda as any).data.id,
      idempotencyKey: 'est-004',
      itens: [{ saleItemId, quantidade: 2 }],
      motivo: 'Resto',
      operador: 'op',
    });
    expect(r3.ok).toBe(true);
    expect((r3 as any).data.status).toBe('CANCELADA');
    expect(getProductById(pid)!.estoqueAtual).toBe(10);
  });

  it('cancelar venda inteira devolve estoque', () => {
    const pid = criarProdutoUN(); // estoque 10
    abrirCaixa({ operador: 'caixa1', aberturaCentavos: 0 });

    const venda = confirmarVenda({
      idempotencyKey: 'can-001',
      itens: [{ productId: pid, productName: 'Item UN', quantidade: 4, tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 4000 }],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 4000,
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const r = cancelarVenda({
      saleId: (venda as any).data.id,
      idempotencyKey: 'can-002',
      motivo: 'Erro operacional',
      operador: 'op',
    });
    expect(r.ok).toBe(true);
    expect((r as any).data.status).toBe('CANCELADA');
    expect(getProductById(pid)!.estoqueAtual).toBe(10);
  });

  it('cancela venda sem devolver produtos ao estoque quando o cliente já os levou', () => {
    const pid = criarProdutoUN();
    const venda = confirmarVenda({
      idempotencyKey: 'can-sem-estoque-001',
      itens: [{ productId: pid, productName: 'Item UN', quantidade: 2, tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 2000 }],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);
    expect(getProductById(pid)!.estoqueAtual).toBe(8);

    const resultado = cancelarVenda({
      saleId: (venda as any).data.id,
      idempotencyKey: 'can-sem-estoque-002',
      motivo: 'Cliente já levou o produto',
      devolverEstoque: false,
      operador: 'op',
    });
    expect(resultado.ok).toBe(true);
    expect((resultado as any).data.status).toBe('CANCELADA');
    expect(getProductById(pid)!.estoqueAtual).toBe(8);
    const auditoria = getDb().prepare("SELECT detalhe_json FROM audit_log WHERE entidade_id = ? AND acao = 'Cancel Sale'").get((venda as any).data.id) as { detalhe_json: string };
    expect(JSON.parse(auditoria.detalhe_json).devolverEstoque).toBe(false);
  });

  it('cancelar venda em dinheiro sem caixa aberto retorna CAIXA_FECHADO', () => {
    const pid = criarProdutoUN();
    const venda = confirmarVenda({
      idempotencyKey: 'can-sess-001',
      itens: [{ productId: pid, productName: 'Item UN', quantidade: 1, tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000 }],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 1000,
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const r = cancelarVenda({
      saleId: (venda as any).data.id,
      idempotencyKey: 'can-sess-002',
      motivo: 'Sem caixa',
      operador: 'op',
    });
    expect(r.ok).toBe(false);
    expect((r as any).error.code).toBe('CAIXA_FECHADO');
    // Nenhum efeito colateral: estoque intacto e venda ainda confirmada
    expect(getProductById(pid)!.estoqueAtual).toBe(9);
    expect((venda as any).data.status).toBe('CONFIRMADA');
  });
});

/* ── Teste 5: Caixa ──────────────────────────────────────────── */

describe('Caixa', () => {
  beforeEach(() => {
    openTestDb();
    initDb();
  });

  afterEach(() => closeDb());

  it('abrir, sangrar e fechar caixa', () => {
    const aberta = abrirCaixa({ operador: 'caixa1', aberturaCentavos: 20000 });
    expect(aberta.ok).toBe(true);

    const sessao = getSessaoAtual();
    expect(sessao).toBeDefined();
    expect(sessao!.aberturaCentavos).toBe(20000);

    const m = adicionarMovimentoCaixa({
      tipo: 'SANGRIA',
      valorCentavos: 5000,
      motivo: 'Pagamento fornecedor',
      operador: 'caixa1',
    });
    expect(m.ok).toBe(true);

    const mov = getMovimentoCaixa((aberta as any).data.id);
    expect(mov.saidasCentavos).toBe(5000);

    const fechada = fecharCaixa({
      fechamentoCentavos: 15000,
      diferencaCentavos: 0,
      operador: 'caixa1',
    });
    expect(fechada.ok).toBe(true);
    expect((fechada as any).data.status).toBe('FECHADO');
  });

  it('não abre segunda sessão enquanto uma aberta', () => {
    const r1 = abrirCaixa({ operador: 'a', aberturaCentavos: 1000 });
    expect(r1.ok).toBe(true);

    const r2 = abrirCaixa({ operador: 'b', aberturaCentavos: 1000 });
    expect(r2.ok).toBe(false);
    expect((r2 as any).error.code).toBe('CONFLITO');
  });

  it('não fecha caixa sem sessão aberta', () => {
    const r = fecharCaixa({ fechamentoCentavos: 0, diferencaCentavos: 0, operador: 'x' });
    expect(r.ok).toBe(false);
    expect((r as any).error.code).toBe('CAIXA_FECHADO');
  });
});

/* ── Teste 6: Financeiro ─────────────────────────────────────── */

describe('Financeiro', () => {
  beforeEach(() => {
    openTestDb();
    initDb();
  });

  afterEach(() => closeDb());

  it('criar, quitar e listar contas', () => {
    const r = salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Aluguel do mês',
      categoria: 'Aluguel',
      valorCentavos: 150000,
      vencimento: '2026-12-10',
      idempotencyKey: 'fin-001',
    });
    expect(r.ok).toBe(true);

    const r2 = salvarFinanceiro({
      tipo: 'RECEBER',
      descricao: 'Venda fiado',
      valorCentavos: 50000,
      vencimento: '2026-12-15',
      idempotencyKey: 'fin-002',
    });
    expect(r2.ok).toBe(true);

    const todas = listFinanceiro();
    expect(todas.length).toBe(2);

    const pagar = listFinanceiro({ tipo: 'PAGAR' });
    expect(pagar.length).toBe(1);
    expect(pagar[0].status).toBe('ABERTA');

    const q1 = quitarFinanceiro({
      id: (r as any).data.id,
      idempotencyKey: 'quitar-001',
      valorCentavos: 150000,
      operador: 'op',
    });
    expect(q1.ok).toBe(true);

    // Idempotência da quitação
    const q2 = quitarFinanceiro({
      id: (r as any).data.id,
      idempotencyKey: 'quitar-001',
      valorCentavos: 150000,
      operador: 'op',
    });
    expect(q2.ok).toBe(true);

    const pagarApos = listFinanceiro({ tipo: 'PAGAR', status: 'ABERTA' });
    expect(pagarApos.length).toBe(0);

    const resumo = getResumoFinanceiro();
    expect(resumo.aPagarCentavos).toBe(0);
    expect(resumo.aReceberCentavos).toBe(50000);
  });

  it('cancelar conta', () => {
    const r = salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Conta a cancelar',
      valorCentavos: 10000,
      vencimento: '2026-12-20',
      idempotencyKey: 'fin-can-001',
    });
    expect(r.ok).toBe(true);

    const c = cancelarFinanceiro((r as any).data.id, 'Não vai pagar', 'op');
    expect(c.ok).toBe(true);

    const todas = listFinanceiro({ status: 'CANCELADA' });
    expect(todas.length).toBe(1);
  });

  it('próximas movimentações (7 dias)', () => {
    const hoje = new Date().toISOString().split('T')[0];
    salvarFinanceiro({
      tipo: 'PAGAR', descricao: 'Vence hoje', valorCentavos: 1000,
      vencimento: hoje, idempotencyKey: 'prox-001',
    });
    salvarFinanceiro({
      tipo: 'PAGAR', descricao: 'Vence em 30 dias', valorCentavos: 2000,
      vencimento: '2027-01-07', idempotencyKey: 'prox-002',
    });

    const proximas = listProximasMovimentacoes(7);
    expect(proximas.length).toBe(1);
    expect(proximas[0].descricao).toBe('Vence hoje');
  });
});

/* ── Teste 7: Alertas e Outbox WhatsApp ──────────────────────── */

describe('Alertas e Outbox', () => {
  beforeEach(() => {
    electronAppState.isPackaged = true;
    openTestDb();
    initDb();
  });

  afterEach(() => {
    closeDb();
    electronAppState.isPackaged = false;
  });

  it('alerta de estoque baixo', () => {
    saveProduct(
      { nome: 'Baixo', tipoVenda: 'UN', precoVendaCentavos: 1000, estoqueAtual: 2, estoqueMinimo: 5, ativo: true },
      'op'
    );

    const resultado = gerarAlertas('+5511999999999', true);
    expect(resultado.estoqueBaixo).toBe(1);

    const outbox = listOutbox({ status: 'PENDENTE' });
    expect(outbox.length).toBe(1);
    expect(outbox[0].tipo).toBe('ESTOQUE_BAIXO');
    expect(outbox[0].telefone).toBe('+5511999999999');
  });

  it('outbox: dedupe evita duplicados no mesmo dia', () => {
    saveProduct(
      { nome: 'Dedupe', tipoVenda: 'UN', precoVendaCentavos: 1000, estoqueAtual: 1, estoqueMinimo: 5, ativo: true },
      'op'
    );
    gerarAlertas('+5511999999999', true);
    gerarAlertas('+5511999999999', true);

    const pendentes = listOutbox({ status: 'PENDENTE' });
    const estoqueBaixos = pendentes.filter((o) => o.tipo === 'ESTOQUE_BAIXO');
    expect(estoqueBaixos.length).toBe(1);
  });

  it('outbox: claim atômico e marca enviado', () => {
    const db = getDb();
    const ts = new Date().toISOString();
    db.prepare(
      `INSERT INTO whatsapp_outbox (tipo, dedupe_key, telefone, mensagem, status, tentativas, criado_em, atualizado_em)
       VALUES ('VALIDADE', 'dedupe-1', '+5511999999999', 'Teste', 'PENDENTE', 0, ?, ?)`
    ).run(ts, ts);
    closeDb();
    openTestDb();
    initDb();

    const item = claimProximoOutbox();
    expect(item).not.toBeNull();
    expect(item!.status).toBe('ENVIANDO');
    expect(item!.tentativas).toBe(1);

    marcarOutboxEnviado(item!.id);
    const depois = listOutbox({ status: 'ENVIADO' });
    expect(depois.length).toBe(1);
  });

  it('outbox: reenviar item com falha volta para PENDENTE', () => {
    const db = getDb();
    const ts = new Date().toISOString();
    db.prepare(
      `INSERT INTO whatsapp_outbox (tipo, dedupe_key, telefone, mensagem, status, tentativas, criado_em, atualizado_em, ultimo_erro)
       VALUES ('VALIDADE', 'dedupe-2', '+5511999999999', 'Teste falha', 'FALHA', 3, ?, ?, 'erro temporário')`
    ).run(ts, ts);
    closeDb();
    openTestDb();
    initDb();

    const alvo = listOutbox().find((i) => i.dedupeKey === 'dedupe-2');
    expect(alvo).toBeDefined();

    const r = reenviarOutbox(alvo!.id);
    expect(r.ok).toBe(true);

    const atualizado = listOutbox().find((i) => i.id === alvo!.id);
    expect(atualizado!.status).toBe('PENDENTE');
    expect(atualizado!.ultimoErro).toBeUndefined();
  });

  it('backoff: após 5 tentativas retorna null (desiste)', () => {
    const atraso1 = proximaTentativaBackoff(1);
    const atraso6 = proximaTentativaBackoff(6);

    expect(atraso1).not.toBeNull();
    expect(atraso6).toBeNull();
    const atraso2 = proximaTentativaBackoff(2)!;
    expect(new Date(atraso2).getTime()).toBeGreaterThan(new Date(atraso1!).getTime());
  });

  it('resumo de alertas', () => {
    saveProduct(
      { nome: 'Baixo 1', tipoVenda: 'UN', precoVendaCentavos: 1000, estoqueAtual: 1, estoqueMinimo: 5, ativo: true },
      'op'
    );
    saveProduct(
      { nome: 'Baixo 2', tipoVenda: 'UN', precoVendaCentavos: 1000, estoqueAtual: 0, estoqueMinimo: 5, ativo: true },
      'op'
    );

    const resumo = getAlertaResumo();
    expect(resumo.estoqueBaixo).toBe(2);
    expect(resumo.total).toBe(2);
  });
});

/* ── Teste 8: Invariante de estoque ──────────────────────────── */

describe('Invariante de estoque', () => {
  beforeEach(() => {
    openTestDb();
    initDb();
  });

  afterEach(() => closeDb());

  it('estoque materializado reflete movimentos de venda', () => {
    const pid = criarProdutoUN();

    confirmarVenda({
      idempotencyKey: 'inv-001',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 3,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 3000,
      }],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 3000,
      operador: 'op',
    });

    const p = getProductById(pid)!;
    const movimentos = getStockMovements(pid);
    // Ledger assinado: entrada +, saída −. A soma do ledger é o estoque.
    const somaLedger = movimentos.reduce((s, m) => s + m.quantidade, 0);
    const saidas = movimentos
      .filter((m) => m.tipo === 'VENDA')
      .reduce((s, m) => s + Math.abs(m.quantidade), 0);

    expect(saidas).toBe(3);
    expect(somaLedger).toBe(p.estoqueAtual);
    expect(p.estoqueAtual).toBe(10 - saidas);
  });
});

describe('Spec 06 — recebimento explícito', () => {
  beforeEach(() => {
    openTestDb();
    initDb();
  });

  it('rejeita venda em dinheiro sem valor recebido explícito', () => {
    const pid = criarProdutoUN();
    const resultado = confirmarVenda({
      idempotencyKey: 'recebido-ausente',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 1,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000,
      }],
      formaPagamento: 'DINHEIRO',
      operador: 'op',
    });

    expect(resultado.ok).toBe(false);
    expect((resultado as any).error.code).toBe('VALIDACAO');
    expect(getProductById(pid)!.estoqueAtual).toBe(10);
  });

  it('registra FIADO como zero recebido e mantém a conta em aberto', () => {
    const pid = criarProdutoUN();
    const resultado = confirmarVenda({
      idempotencyKey: 'fiado-recebido-zero',
      itens: [{
        productId: pid, productName: 'Item UN', quantidade: 1,
        tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000,
      }],
      formaPagamento: 'FIADO',
      clienteNome: 'Cliente teste',
      operador: 'op',
    });

    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;
    expect(resultado.data.recebidoCentavos).toBe(0);
    const conta = getDb().prepare('SELECT valor_centavos, status FROM finance_entries WHERE sale_id = ?')
      .get(resultado.data.id) as { valor_centavos: number; status: string };
    expect(conta).toEqual({ valor_centavos: 1000, status: 'ABERTA' });
  });

});
