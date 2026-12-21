import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-stock-out-'));
vi.mock('electron', () => ({
  app: {
    getPath: () => tmpDir,
    requestSingleInstanceLock: () => true,
    on: vi.fn(),
    whenReady: () => Promise.resolve(),
    quit: vi.fn(),
    isPackaged: true,
  },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
}));

import { openDb, closeDb, getDb } from '../../db/db';
import { initDb } from '../../db/init';
import {
  saveProduct,
  createBatch,
  getProductById,
  listBatchesForProduct,
  saidaEstoque,
  editarSaidaEstoque,
  listarHistoricoEstoque,
  reconciliarEstoque,
} from '../products';

let barcodeSeq = 0;

beforeEach(() => {
  closeDb();
  openDb(path.join(tmpDir, 'stock-' + Date.now() + '-' + Math.random() + '.sqlite'));
  initDb();
});

afterEach(() => closeDb());

function criarProduto(tipoVenda: 'UN' | 'G', estoqueAtual = 0): string {
  const r = saveProduct({
    nome: 'Produto de teste ' + (++barcodeSeq),
    codigoBarras: 'STOCK-OUT-' + barcodeSeq,
    tipoVenda,
    plu: tipoVenda === 'G' ? '123456' : undefined,
    precoVendaCentavos: tipoVenda === 'G' ? 5000 : 1000,
    estoqueAtual,
  }, 'Dono');
  if (!r.ok) throw new Error(r.error.message);
  return r.data.id;
}

function adicionarLote(productId: string, codigoLote: string, quantidade: number, validade?: string): string {
  const r = createBatch({ productId, codigoLote, quantidade, validade }, 'Dono');
  if (!r.ok) throw new Error(r.error.message);
  return r.data.id;
}

describe('SaÃ­das de estoque (Spec 09)', () => {
  it('baixa automaticamente por FEFO e nÃ£o consome lote vencido em motivos comuns', () => {
    const id = criarProduto('G');
    const antigo = adicionarLote(id, 'LT-PRIMEIRO', 100, '2099-01-10');
    const seguinte = adicionarLote(id, 'LT-SEGUNDO', 100, '2099-02-10');
    const vencido = adicionarLote(id, 'LT-VENCIDO', 80, '2000-01-01');

    const r = saidaEstoque({
      productId: id, quantidade: 150, modo: 'AUTOMATICO',
      motivo: 'CONSUMO_INTERNO', idempotencyKey: 'fefo-saida-1',
    }, 'Dono');

    expect(r.ok).toBe(true);
    const lotes = listBatchesForProduct(id);
    expect(lotes.find((l) => l.id === antigo)?.quantidadeAtual).toBe(0);
    expect(lotes.find((l) => l.id === seguinte)?.quantidadeAtual).toBe(50);
    expect(lotes.find((l) => l.id === vencido)?.quantidadeAtual).toBe(80);
    expect(getProductById(id)?.estoqueAtual).toBe(130);
    expect(reconciliarEstoque(id).consistente).toBe(true);

    const historico = listarHistoricoEstoque({ productId: id });
    expect(historico.filter((m) => m.quantidade < 0)).toHaveLength(2);
    expect(historico[0].ator).toBe('Dono');
  });

  it('baixa manualmente apenas do lote selecionado', () => {
    const id = criarProduto('G');
    const primeiro = adicionarLote(id, 'LT-MANUAL-A', 100, '2099-01-10');
    const segundo = adicionarLote(id, 'LT-MANUAL-B', 100, '2099-02-10');

    const r = saidaEstoque({
      productId: id, quantidade: 25, modo: 'MANUAL', motivo: 'AVARIA',
      loteId: segundo, idempotencyKey: 'manual-saida-1',
    }, 'Dono');

    expect(r.ok).toBe(true);
    const lotes = listBatchesForProduct(id);
    expect(lotes.find((l) => l.id === primeiro)?.quantidadeAtual).toBe(100);
    expect(lotes.find((l) => l.id === segundo)?.quantidadeAtual).toBe(75);
    expect(getProductById(id)?.estoqueAtual).toBe(175);
  });

  it('edita uma saída com lote e preserva o saldo do lote e o estoque materializado', () => {
    const id = criarProduto('G');
    const lote = adicionarLote(id, 'LT-EDITAR-SAIDA', 100, '2099-01-10');
    const criada = saidaEstoque({
      productId: id, quantidade: 20, modo: 'MANUAL', motivo: 'AVARIA',
      loteId: lote, idempotencyKey: 'editar-lote-saida-1',
    }, 'Dono');
    expect(criada.ok).toBe(true);

    const movimento = listarHistoricoEstoque({ productId: id })[0];
    const editada = editarSaidaEstoque({
      movimentoId: movimento.id, productId: id, quantidade: 35,
      motivo: 'PERDA', loteId: lote, observacao: 'Derramamento',
    }, 'Dono');

    expect(editada.ok).toBe(true);
    expect(getProductById(id)?.estoqueAtual).toBe(65);
    expect(listBatchesForProduct(id).find((l) => l.id === lote)?.quantidadeAtual).toBe(65);
    expect(reconciliarEstoque(id).consistente).toBe(true);
  });

  it('baixa por vencimento somente de lotes vencidos', () => {
    const id = criarProduto('UN');
    const vencido = adicionarLote(id, 'LT-EXPIRADO', 40, '2000-01-01');
    const valido = adicionarLote(id, 'LT-VALIDO', 60, '2099-01-01');

    const r = saidaEstoque({
      productId: id, quantidade: 20, modo: 'AUTOMATICO',
      motivo: 'VENCIMENTO', idempotencyKey: 'vencimento-saida-1',
    }, 'Dono');

    expect(r.ok).toBe(true);
    const lotes = listBatchesForProduct(id);
    expect(lotes.find((l) => l.id === vencido)?.quantidadeAtual).toBe(20);
    expect(lotes.find((l) => l.id === valido)?.quantidadeAtual).toBe(60);

    const loteValido = saidaEstoque({
      productId: id, quantidade: 10, modo: 'MANUAL',
      motivo: 'VENCIMENTO', loteId: valido, idempotencyKey: 'vencimento-saida-2',
    }, 'Dono');
    expect(loteValido.ok).toBe(false);
    expect(getProductById(id)?.estoqueAtual).toBe(80);
  });

  it('nÃ£o permite saldo negativo e faz rollback de toda a operaÃ§Ã£o', () => {
    const id = criarProduto('G');
    adicionarLote(id, 'LT-SALDO', 50, '2099-01-01');

    const r = saidaEstoque({
      productId: id, quantidade: 51, modo: 'AUTOMATICO',
      motivo: 'PERDA', idempotencyKey: 'saldo-saida-1',
    }, 'Dono');

    expect(r.ok).toBe(false);
    expect(getProductById(id)?.estoqueAtual).toBe(50);
    expect(listBatchesForProduct(id)[0].quantidadeAtual).toBe(50);
    expect(listarHistoricoEstoque({ productId: id })).toHaveLength(1);
    expect(reconciliarEstoque(id).consistente).toBe(true);
  });

  it('Ã© idempotente e nÃ£o debita duas vezes com a mesma chave', () => {
    const id = criarProduto('UN', 10);
    const payload = {
      productId: id, quantidade: 3, modo: 'AUTOMATICO' as const,
      motivo: 'CONSUMO_INTERNO' as const, idempotencyKey: 'idempotente-saida-1',
    };
    expect(saidaEstoque(payload, 'Dono').ok).toBe(true);
    const replay = saidaEstoque(payload, 'Dono');
    expect(replay.ok).toBe(true);
    if (replay.ok) expect(replay.data.replayed).toBe(true);
    expect(getProductById(id)?.estoqueAtual).toBe(7);
    expect(listarHistoricoEstoque({ productId: id }).filter((m) => m.quantidade < 0)).toHaveLength(1);
  });

  it('permite baixa direta de produto UN legado sem lote', () => {
    const id = criarProduto('UN', 12);
    const r = saidaEstoque({
      productId: id, quantidade: 2, modo: 'MANUAL',
      motivo: 'CONSUMO_INTERNO', idempotencyKey: 'un-sem-lote-1',
    }, 'Dono');
    expect(r.ok).toBe(true);
    expect(getProductById(id)?.estoqueAtual).toBe(10);
    expect(reconciliarEstoque(id).consistente).toBe(true);
  });

  it('exige observaÃ§Ã£o para motivo Outros e registra a observaÃ§Ã£o no histÃ³rico', () => {
    const id = criarProduto('UN', 5);
    const invalido = saidaEstoque({
      productId: id, quantidade: 1, modo: 'AUTOMATICO',
      motivo: 'OUTROS', idempotencyKey: 'outros-invalido-1',
    }, 'Dono');
    expect(invalido.ok).toBe(false);

    const valido = saidaEstoque({
      productId: id, quantidade: 1, modo: 'AUTOMATICO',
      motivo: 'OUTROS', observacao: 'Retirada para demonstraÃ§Ã£o',
      idempotencyKey: 'outros-valido-1',
    }, 'Dono');
    expect(valido.ok).toBe(true);
    expect(listarHistoricoEstoque({ productId: id })[0]).toMatchObject({ motivo: 'OUTROS', observacao: 'Retirada para demonstraÃ§Ã£o' });
  });

  it('edita motivo, quantidade e observação da saída e mantém o saldo consistente', () => {
    const id = criarProduto('UN', 20);
    const criada = saidaEstoque({
      productId: id, quantidade: 4, modo: 'MANUAL', motivo: 'PERDA',
      observacao: 'Embalagem danificada', idempotencyKey: 'editar-saida-1',
    }, 'Dono');
    expect(criada.ok).toBe(true);
    const movimento = listarHistoricoEstoque({ productId: id })[0];

    const editada = editarSaidaEstoque({
      movimentoId: movimento.id, productId: id, quantidade: 7,
      motivo: 'AVARIA', observacao: 'Produto amassado',
    }, 'Dono');

    expect(editada.ok).toBe(true);
    expect(getProductById(id)?.estoqueAtual).toBe(13);
    expect(listarHistoricoEstoque({ productId: id })[0]).toMatchObject({
      quantidade: -7, motivo: 'AVARIA', observacao: 'Produto amassado',
    });
    expect(reconciliarEstoque(id).consistente).toBe(true);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE acao = 'Edit Stock Outflow'").get()).toMatchObject({ n: 1 });
  });

  it('permite corrigir o produto da saída e move o saldo entre produtos atomicamente', () => {
    const original = criarProduto('UN', 20);
    const destino = criarProduto('UN', 15);
    expect(saidaEstoque({
      productId: original, quantidade: 5, modo: 'MANUAL', motivo: 'CONSUMO_INTERNO',
      idempotencyKey: 'editar-produto-saida-1',
    }, 'Dono').ok).toBe(true);
    const movimento = listarHistoricoEstoque({ productId: original })[0];

    const editada = editarSaidaEstoque({
      movimentoId: movimento.id, productId: destino, quantidade: 3,
      motivo: 'OUTROS', observacao: 'Correção de cadastro',
    }, 'Dono');

    expect(editada.ok).toBe(true);
    expect(getProductById(original)?.estoqueAtual).toBe(20);
    expect(getProductById(destino)?.estoqueAtual).toBe(12);
    expect(reconciliarEstoque(original).consistente).toBe(true);
    expect(reconciliarEstoque(destino).consistente).toBe(true);
    expect(listarHistoricoEstoque({ productId: destino })[0]).toMatchObject({
      quantidade: -3, motivo: 'OUTROS', observacao: 'Correção de cadastro',
    });
  });

  it('faz rollback da edição quando a nova quantidade excede o saldo', () => {
    const id = criarProduto('UN', 5);
    expect(saidaEstoque({
      productId: id, quantidade: 2, modo: 'MANUAL', motivo: 'PERDA',
      idempotencyKey: 'editar-saldo-insuficiente-1',
    }, 'Dono').ok).toBe(true);
    const movimento = listarHistoricoEstoque({ productId: id })[0];
    const resultado = editarSaidaEstoque({
      movimentoId: movimento.id, productId: id, quantidade: 999,
      motivo: 'PERDA',
    }, 'Dono');
    expect(resultado.ok).toBe(false);
    expect(getProductById(id)?.estoqueAtual).toBe(3);
    expect(listarHistoricoEstoque({ productId: id })[0].quantidade).toBe(-2);
    expect(reconciliarEstoque(id).consistente).toBe(true);
  });

  it('não permite editar venda, entrada ou estorno pelo editor de saídas', () => {
    const id = criarProduto('UN', 5);
    const entradaId = Number(getDb().prepare("INSERT INTO stock_movements (product_id, tipo, quantidade, motivo, criado_em) VALUES (?, 'ENTRADA', 1, 'teste', datetime('now'))").run(id).lastInsertRowid);
    const resultado = editarSaidaEstoque({
      movimentoId: entradaId, productId: id, quantidade: 1, motivo: 'PERDA',
    }, 'Dono');
    expect(resultado.ok).toBe(false);
  });

  it('nÃ£o permite baixa de produto inativo', () => {
    const id = criarProduto('UN', 5);
    getDb().prepare('UPDATE products SET ativo = 0 WHERE id = ?').run(id);
    const r = saidaEstoque({
      productId: id, quantidade: 1, modo: 'AUTOMATICO',
      motivo: 'PERDA', idempotencyKey: 'inativo-saida-1',
    }, 'Dono');
    expect(r.ok).toBe(false);
    expect(getProductById(id)?.estoqueAtual).toBe(5);
  });
});
