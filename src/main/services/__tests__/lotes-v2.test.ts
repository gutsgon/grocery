/**
 * Testes de lotes/FEFO, idempotência e rollback (Spec 02 + base da Spec 03).
 * Banco real em arquivo temporário por teste.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';

vi.mock('electron', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-lotes-'));
  return {
    app: {
      getPath: () => tmpDir,
      requestSingleInstanceLock: () => true,
      on: vi.fn(),
      whenReady: () => Promise.resolve(),
      quit: vi.fn(),
    },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { handle: vi.fn(), on: vi.fn() },
    dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
  } as any;
});

import { openDb, closeDb, getDb } from '../../db/db';
import { initDb } from '../../db/init';
import {
  saveProduct as saveProductReal,
  createBatch,
  listBatchesForProduct,
  getProductById,
  getStockMovements,
  entradaEstoque,
} from '../products';
import {
  confirmarVenda,
  alterarVenda,
  cancelarVenda,
  estornarItens,
  listSaleItems,
  listSales,
} from '../sales';

const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-lotes-'));


// Fixtures mant?m os campos obrigat?rios do cadastro sem repetir valores em cada cen?rio.
let sequenciaCodigoBarrasTeste = 0;
function saveProduct(input: Parameters<typeof saveProductReal>[0], ator: string) {
  return saveProductReal({
    ...input,
    codigoBarras: input.codigoBarras ?? `TEST-${++sequenciaCodigoBarrasTeste}`,
  }, ator);
}

beforeEach(() => {
  closeDb();
  openDb(path.join(testTmpDir, `lotes-${Date.now()}.sqlite`));
  initDb();
});

afterEach(() => {
  closeDb();
});

function criarProdutoG(nome = 'Granel', precoKg = 4000): string {
  const r = saveProduct(
    { nome, tipoVenda: 'G', plu: '123456', precoVendaCentavos: precoKg, custoCentavos: 2000 },
    'op'
  );
  expect(r.ok).toBe(true);
  return (r as any).data.id;
}

function criarProdutoUN(nome = 'Unidade', preco = 1000, estoque = 10): string {
  const r = saveProduct(
    {
      nome,
      tipoVenda: 'UN',
      precoVendaCentavos: preco,
      custoCentavos: 600,
      estoqueAtual: estoque,
    },
    'op'
  );
  expect(r.ok).toBe(true);
  return (r as any).data.id;
}

/* ── FEFO ──────────────────────────────────────────────────────── */

describe('Baixa FEFO por lote', () => {
  it('consome primeiro o lote com validade mais próxima', () => {
    const pid = criarProdutoG();
    createBatch(
      { productId: pid, codigoLote: 'LT-2027-01', quantidade: 500, validade: '2027-01-10' },
      'op'
    );
    createBatch(
      { productId: pid, codigoLote: 'LT-2027-06', quantidade: 500, validade: '2027-06-10' },
      'op'
    );

    const venda = confirmarVenda({
      idempotencyKey: 'fefo-1',
      itens: [
        {
          productId: pid, productName: 'Granel', quantidade: 300,
          tipoVenda: 'G', precoCentavos: 4000, custoCentavos: 2000, totalCentavos: 1200,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const lotes = listBatchesForProduct(pid);
    const primeiro = lotes.find((l) => l.codigoLote === 'LT-2027-01')!;
    const segundo = lotes.find((l) => l.codigoLote === 'LT-2027-06')!;

    expect(primeiro.quantidadeAtual).toBe(200); // consumiu 300 do lote mais próximo
    expect(segundo.quantidadeAtual).toBe(500); // não tocou no lote mais distante
    expect(getProductById(pid)!.estoqueAtual).toBe(700);
  });

  it('lote vencido bloqueia a venda (LOTE_VENCIDO)', () => {
    const pid = criarProdutoG();
    createBatch(
      { productId: pid, codigoLote: 'LT-VENCIDO', quantidade: 500, validade: '2020-01-01' },
      'op'
    );

    const venda = confirmarVenda({
      idempotencyKey: 'vencido-1',
      itens: [
        {
          productId: pid, productName: 'Granel', quantidade: 100,
          tipoVenda: 'G', precoCentavos: 4000, custoCentavos: 2000, totalCentavos: 400,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });

    expect(venda.ok).toBe(false);
    expect((venda as any).error.code).toBe('LOTE_VENCIDO');
    // Nada foi gravado
    expect(listSales().length).toBe(0);
    expect(getProductById(pid)!.estoqueAtual).toBe(500);
  });

  it('lote válido é consumido e o vencido fica intacto', () => {
    const pid = criarProdutoG();
    createBatch(
      { productId: pid, codigoLote: 'LT-VENCIDO', quantidade: 500, validade: '2020-01-01' },
      'op'
    );
    createBatch(
      { productId: pid, codigoLote: 'LT-VALIDO', quantidade: 500, validade: '2030-01-01' },
      'op'
    );

    const venda = confirmarVenda({
      idempotencyKey: 'mistura-1',
      itens: [
        {
          productId: pid, productName: 'Granel', quantidade: 100,
          tipoVenda: 'G', precoCentavos: 4000, custoCentavos: 2000, totalCentavos: 400,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const lotes = listBatchesForProduct(pid);
    expect(lotes.find((l) => l.codigoLote === 'LT-VALIDO')!.quantidadeAtual).toBe(400);
    expect(lotes.find((l) => l.codigoLote === 'LT-VENCIDO')!.quantidadeAtual).toBe(500);
  });

  it('divergência entre estoque e lotes retorna LOTE_INCONSISTENTE', () => {
    const pid = criarProdutoG();
    createBatch(
      { productId: pid, codigoLote: 'LT-1', quantidade: 500, validade: '2030-01-01' },
      'op'
    );

    // Simula corrupção do estoque materializado (fora do app).
    getDb().prepare('UPDATE products SET estoque_atual = 999 WHERE id = ?').run(pid);

    const venda = confirmarVenda({
      idempotencyKey: 'inconsistente-1',
      itens: [
        {
          productId: pid, productName: 'Granel', quantidade: 10,
          tipoVenda: 'G', precoCentavos: 4000, custoCentavos: 2000, totalCentavos: 40,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });

    expect(venda.ok).toBe(false);
    expect((venda as any).error.code).toBe('LOTE_INCONSISTENTE');
  });
});

/* ── Devolução por lote ───────────────────────────────────────── */

describe('Estorno devolve ao lote de origem', () => {
  it('estorno parcial retorna a quantidade ao lote consumido', () => {
    const pid = criarProdutoG();
    createBatch(
      { productId: pid, codigoLote: 'LT-A', quantidade: 500, validade: '2027-01-10' },
      'op'
    );
    createBatch(
      { productId: pid, codigoLote: 'LT-B', quantidade: 500, validade: '2027-06-10' },
      'op'
    );

    const venda = confirmarVenda({
      idempotencyKey: 'lote-estorno-1',
      itens: [
        {
          productId: pid, productName: 'Granel', quantidade: 800,
          tipoVenda: 'G', precoCentavos: 4000, custoCentavos: 2000, totalCentavos: 3200,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const antes = listBatchesForProduct(pid);
    expect(antes.find((l) => l.codigoLote === 'LT-A')!.quantidadeAtual).toBe(0);
    expect(antes.find((l) => l.codigoLote === 'LT-B')!.quantidadeAtual).toBe(200);

    const item = listSaleItems((venda as any).data.id)[0];
    const estorno = estornarItens({
      saleId: (venda as any).data.id,
      idempotencyKey: 'lote-estorno-2',
      itens: [{ saleItemId: item.id, quantidade: 300 }],
      motivo: 'Devolução parcial',
      operador: 'op',
    });
    expect(estorno.ok).toBe(true);

    const depois = listBatchesForProduct(pid);
    const a = depois.find((l) => l.codigoLote === 'LT-A')!;
    const b = depois.find((l) => l.codigoLote === 'LT-B')!;

    // A devolução reverte a alocação na ordem inversa: LT-B (300 consumidos)
    expect(b.quantidadeAtual).toBe(500);
    expect(a.quantidadeAtual).toBe(0);
    expect(getProductById(pid)!.estoqueAtual).toBe(500);

    // Nenhum lote pode passar da quantidade inicial
    expect(a.quantidadeAtual).toBeLessThanOrEqual(a.quantidadeInicial);
    expect(b.quantidadeAtual).toBeLessThanOrEqual(b.quantidadeInicial);
  });
});

/* ── Idempotência ─────────────────────────────────────────────── */

describe('Idempotência das operações de venda', () => {
  it('alterar venda com a mesma chave não repete os efeitos', () => {
    const pid = criarProdutoUN();
    const venda = confirmarVenda({
      idempotencyKey: 'idem-alt-1',
      itens: [
        {
          productId: pid, productName: 'Unidade', quantidade: 3,
          tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 3000,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const payload = {
      saleId: (venda as any).data.id,
      idempotencyKey: 'idem-alt-2',
      itens: [
        {
          productId: pid, productName: 'Unidade', quantidade: 1,
          tipoVenda: 'UN' as const, precoCentavos: 1000, custoCentavos: 600, totalCentavos: 1000,
        },
      ],
      formaPagamento: 'PIX' as const,
      operador: 'op',
    };

    const r1 = alterarVenda(payload);
    expect(r1.ok).toBe(true);
    expect(getProductById(pid)!.estoqueAtual).toBe(9); // 10 - 3 + 3 - 1

    const r2 = alterarVenda(payload);
    expect(r2.ok).toBe(true);
    expect((r2 as any).data.replayed).toBe(true);
    expect(getProductById(pid)!.estoqueAtual).toBe(9); // sem novo efeito
    expect((r2 as any).data.totalCentavos).toBe(1000);
  });

  it('cancelar venda com a mesma chave não devolve estoque duas vezes', () => {
    const pid = criarProdutoUN();
    const venda = confirmarVenda({
      idempotencyKey: 'idem-can-1',
      itens: [
        {
          productId: pid, productName: 'Unidade', quantidade: 4,
          tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 4000,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const payload = {
      saleId: (venda as any).data.id,
      idempotencyKey: 'idem-can-2',
      motivo: 'Erro',
      operador: 'op',
    };

    const r1 = cancelarVenda(payload);
    expect(r1.ok).toBe(true);
    expect(getProductById(pid)!.estoqueAtual).toBe(10);

    const r2 = cancelarVenda(payload);
    expect(r2.ok).toBe(true);
    expect((r2 as any).data.replayed).toBe(true);
    expect(getProductById(pid)!.estoqueAtual).toBe(10);
  });

  it('estorno com a mesma chave não devolve estoque duas vezes', () => {
    const pid = criarProdutoUN();
    const venda = confirmarVenda({
      idempotencyKey: 'idem-est-1',
      itens: [
        {
          productId: pid, productName: 'Unidade', quantidade: 3,
          tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 3000,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });
    expect(venda.ok).toBe(true);

    const item = listSaleItems((venda as any).data.id)[0];
    const payload = {
      saleId: (venda as any).data.id,
      idempotencyKey: 'idem-est-2',
      itens: [{ saleItemId: item.id, quantidade: 1 }],
      motivo: 'Desistiu',
      operador: 'op',
    };

    const r1 = estornarItens(payload);
    expect(r1.ok).toBe(true);
    expect(getProductById(pid)!.estoqueAtual).toBe(8);

    const r2 = estornarItens(payload);
    expect(r2.ok).toBe(true);
    expect((r2 as any).data.replayed).toBe(true);
    expect(getProductById(pid)!.estoqueAtual).toBe(8);
  });

  it('não permite mudar produto com estoque de UN para G', () => {
    const pid = criarProdutoUN('Produto com saldo', 1000, 5);
    const resultado = saveProduct(
      { id: pid, nome: 'Produto com saldo', tipoVenda: 'G', precoVendaCentavos: 4000, estoqueAtual: 0 },
      'op'
    );

    expect(resultado.ok).toBe(false);
    expect((resultado as any).error.code).toBe('VALIDACAO');
    expect(getProductById(pid)!.estoqueAtual).toBe(5);
  });

  it('produto vendido por peso não pode ser criado com estoque inicial sem lote', () => {
    const resultado = saveProduct(
      { nome: 'Granel inicial inválido', tipoVenda: 'G', precoVendaCentavos: 4000, estoqueAtual: 500 },
      'op'
    );

    expect(resultado.ok).toBe(false);
    expect((resultado as any).error.code).toBe('VALIDACAO');
  });

  it('produto vendido por peso não recebe entrada sem lote', () => {
    const pid = criarProdutoG('Granel sem lote');
    const resultado = entradaEstoque(
      { productId: pid, quantidade: 500, idempotencyKey: 'granel-sem-lote' },
      'op'
    );

    expect(resultado.ok).toBe(false);
    expect((resultado as any).error.code).toBe('VALIDACAO');
    expect(getProductById(pid)!.estoqueAtual).toBe(0);
    expect(getStockMovements(pid)).toHaveLength(0);
  });

  it('entrada de estoque com a mesma chave não duplica o lote', () => {
    const pid = criarProdutoUN('Entrada', 1000, 0);
    const r1 = entradaEstoque(
      { productId: pid, quantidade: 10, idempotencyKey: 'idem-ent-1' },
      'op'
    );
    expect(r1.ok).toBe(true);

    const r2 = entradaEstoque(
      { productId: pid, quantidade: 10, idempotencyKey: 'idem-ent-1' },
      'op'
    );
    expect(r2.ok).toBe(true);

    expect(getProductById(pid)!.estoqueAtual).toBe(10);
    const movimentos = getStockMovements(pid);
    expect(movimentos.filter((m) => m.tipo === 'ENTRADA').length).toBe(1);
  });
});

/* ── Rollback ─────────────────────────────────────────────────── */

describe('Rollback transacional', () => {
  it('venda parcialmente inválida não deixa venda nem movimento', () => {
    const ok1 = criarProdutoUN('Produto OK');
    const semEstoque = criarProdutoUN('Sem estoque', 1000, 0);

    const antes = getStockMovements(ok1).length;

    const venda = confirmarVenda({
      idempotencyKey: 'rollback-1',
      itens: [
        {
          productId: ok1, productName: 'Produto OK', quantidade: 2,
          tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 2000,
        },
        {
          productId: semEstoque, productName: 'Sem estoque', quantidade: 99,
          tipoVenda: 'UN', precoCentavos: 1000, custoCentavos: 600, totalCentavos: 9900,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });

    expect(venda.ok).toBe(false);
    expect((venda as any).error.code).toBe('ESTOQUE_INSUFICIENTE');

    // Nenhuma venda, nenhum movimento, estoque intacto
    expect(listSales().length).toBe(0);
    expect(getStockMovements(ok1).length).toBe(antes);
    expect(getProductById(ok1)!.estoqueAtual).toBe(10);
    expect(getProductById(semEstoque)!.estoqueAtual).toBe(0);
  });

  it('venda com preço recalculado no servidor ignora total do renderer', () => {
    const pid = criarProdutoUN('Preço real', 1000);

    const venda = confirmarVenda({
      idempotencyKey: 'preco-servidor-1',
      itens: [
        {
          productId: pid, productName: 'Preço real', quantidade: 3,
          tipoVenda: 'UN', precoCentavos: 1, custoCentavos: 1, totalCentavos: 1,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'op',
    });

    expect(venda.ok).toBe(true);
    expect((venda as any).data.totalCentavos).toBe(3000);
    expect((venda as any).data.subtotalCentavos).toBe(3000);
  });
});
