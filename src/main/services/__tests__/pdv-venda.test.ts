/**
 * Testes das regras de venda aplicadas pela Spec 03 (§3).
 *
 * Foco:
 * - O total do renderer é apenas uma conferência: divergência > 1 centavo
 *   recusa a venda com `VALIDACAO`.
 * - Preço enviado pelo renderer é SEMPRE ignorado (o servidor recalcula).
 * - Idempotência: a mesma chave devolve a MESMA venda (sem duplicar).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';

vi.mock('electron', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-test-'));
  return {
    app: {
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

import { openDb, closeDb } from '../../db/db';
import { initDb } from '../../db/init';
import { saveProduct as saveProductReal, createBatch } from '../products';
import { confirmarVenda, alterarVenda, listSales } from '../sales';

let dbPath: string;
const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-pdv-'));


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
  dbPath = path.join(testTmpDir, `pdv-${Date.now()}-${Math.random()}.sqlite`);
  openDb(dbPath);
  initDb();
});

afterEach(() => {
  closeDb();
});

function criarProdutoUN(nome: string, estoque: number, preco: number): string {
  const r = saveProduct(
    {
      nome,
      tipoVenda: 'UN',
      precoVendaCentavos: preco,
      custoCentavos: 500,
      estoqueAtual: estoque,
      ativo: true,
    },
    'op'
  );
  expect(r.ok).toBe(true);
  return (r as any).data.id;
}

describe('Regras de venda do PDV (Spec 03 §3)', () => {
  it('aceita a venda quando o total esperado bate com o do servidor', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const r = confirmarVenda({
      idempotencyKey: 'k-1',
      itens: [
        {
          productId: produtoId,
          productName: 'Chá',
          tipoVenda: 'UN',
          quantidade: 2,
          precoCentavos: 1200,
          custoCentavos: 500,
          totalCentavos: 2400,
        },
      ],
      formaPagamento: 'PIX',
      totalEsperadoCentavos: 2400,
      operador: 'Atendente',
    });
    expect(r.ok).toBe(true);
    expect((r as any).data.totalCentavos).toBe(2400);
  });

  it('recusa com VALIDACAO quando o total da tela divergiu do servidor', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const r = confirmarVenda({
      idempotencyKey: 'k-2',
      itens: [
        {
          productId: produtoId,
          productName: 'Chá',
          tipoVenda: 'UN',
          quantidade: 2,
          precoCentavos: 1200,
          custoCentavos: 500,
          totalCentavos: 2400,
        },
      ],
      formaPagamento: 'PIX',
      totalEsperadoCentavos: 2000, // preço velho em cache
      operador: 'Atendente',
    });
    expect(r.ok).toBe(false);
    expect((r as any).error.code).toBe('VALIDACAO');
    expect(listSales()).toHaveLength(0);
  });

  it('tolera divergência de 1 centavo (arredondamento de granel)', () => {
    const r = saveProduct(
      {
        nome: 'Canela',
        tipoVenda: 'G',
        plu: '123456',
        precoVendaCentavos: 4500,
        custoCentavos: 2000,
        estoqueAtual: 0,
        ativo: true,
      },
      'op'
    );
    const produtoId = (r as any).data.id;
    const lote = createBatch({ productId: produtoId, codigoLote: 'SEM-VALIDADE', quantidade: 1000 }, 'op');
    expect(lote.ok).toBe(true);
    const venda = confirmarVenda({
      idempotencyKey: 'k-3',
      itens: [
        {
          productId: produtoId,
          productName: 'Canela',
          tipoVenda: 'G',
          quantidade: 250,
          precoCentavos: 4500,
          custoCentavos: 2000,
          totalCentavos: 1125,
        },
      ],
      formaPagamento: 'PIX',
      totalEsperadoCentavos: 1126,
      operador: 'Atendente',
    });
    expect(venda.ok).toBe(true);
  });

  it('ignora preço e total enviados pelo renderer (recalcula no servidor)', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const r = confirmarVenda({
      idempotencyKey: 'k-4',
      itens: [
        {
          productId: produtoId,
          productName: 'Chá',
          tipoVenda: 'UN',
          quantidade: 2,
          precoCentavos: 1, // tentativa de fraude
          custoCentavos: 0,
          totalCentavos: 2,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'Atendente',
    });
    expect(r.ok).toBe(true);
    expect((r as any).data.totalCentavos).toBe(2400);
  });

  it('mesma chave de idempotência devolve a mesma venda (sem duplicar)', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const itens = [
      {
        productId: produtoId,
        productName: 'Chá',
        tipoVenda: 'UN' as const,
        quantidade: 1,
        precoCentavos: 1200,
        custoCentavos: 500,
        totalCentavos: 1200,
      },
    ];

    const primeiro = confirmarVenda({
      idempotencyKey: 'mesma-chave',
      itens,
      formaPagamento: 'PIX',
      operador: 'Atendente',
    });
    const segundo = confirmarVenda({
      idempotencyKey: 'mesma-chave',
      itens,
      formaPagamento: 'PIX',
      operador: 'Atendente',
    });

    expect(primeiro.ok).toBe(true);
    expect(segundo.ok).toBe(true);
    expect((segundo as any).data.id).toBe((primeiro as any).data.id);
    expect((segundo as any).data.replayed).toBe(true);
    expect(listSales()).toHaveLength(1);
  });

  it('recusa alteração com total divergente e mantém a venda original', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const venda = confirmarVenda({
      idempotencyKey: 'k-5',
      itens: [
        {
          productId: produtoId,
          productName: 'Chá',
          tipoVenda: 'UN',
          quantidade: 1,
          precoCentavos: 1200,
          custoCentavos: 500,
          totalCentavos: 1200,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'Atendente',
    });
    expect(venda.ok).toBe(true);
    const saleId = (venda as any).data.id as string;

    const alteracao = alterarVenda({
      saleId,
      idempotencyKey: 'k-6',
      itens: [
        {
          productId: produtoId,
          productName: 'Chá',
          tipoVenda: 'UN',
          quantidade: 2,
          precoCentavos: 1200,
          custoCentavos: 500,
          totalCentavos: 2400,
        },
      ],
      formaPagamento: 'PIX',
      totalEsperadoCentavos: 999,
      operador: 'Atendente',
    });

    expect(alteracao.ok).toBe(false);
    expect((alteracao as any).error.code).toBe('VALIDACAO');
    expect((listSales()[0] as any).totalCentavos).toBe(1200);
  });
});
