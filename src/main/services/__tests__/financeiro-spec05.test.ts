/**
 * Testes do Financeiro (Spec 05 §6).
 *
 * Foco:
 * 1. Cards: vendas do dia somam apenas CONFIRMADA; fiado entra em vendas e
 *    em a receber; cancelada não soma.
 * 2. A pagar/receber: criar, quitar (total), cancelar; saldo previsto
 *    recalcula; idempotência do Quitar (duplo clique = 1 quitação).
 * 3. Vencimentos: "próximas movimentações" ordena e respeita o dia local.
 * 4. Integração: venda fiado → conta criada; cancelar venda → conta
 *    cancelada; quitar conta não duplica movimento de caixa.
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
    net: { isOnline: () => true },
    shell: { openExternal: vi.fn() },
  } as any;
});

import { openDb, closeDb, getDb } from '../../db/db';
import { initDb } from '../../db/init';
import { saveProduct as saveProductReal } from '../products';
import { confirmarVenda, cancelarVenda, listSales } from '../sales';
import { abrirCaixa } from '../cash';
import {
  salvarFinanceiro,
  quitarFinanceiro,
  cancelarFinanceiro,
  listFinanceiro,
  getResumoFinanceiro,
  listProximasMovimentacoes,
} from '../finance';

const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-fin-'));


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
  openDb(path.join(testTmpDir, `fin-${Date.now()}-${Math.random()}.sqlite`));
  initDb();
  // Toda venda exige caixa aberto.
  const caixa = abrirCaixa({ operador: 'Atendente', aberturaCentavos: 10000 });
  expect(caixa.ok).toBe(true);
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

function hojeMais(dias: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + dias);
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

/** Item de carrinho completo (o servidor recalcula o total de qualquer forma). */
function itemUN(produtoId: string, nome: string, quantidade: number, preco: number) {
  return {
    productId: produtoId,
    productName: nome,
    tipoVenda: 'UN' as const,
    quantidade,
    precoCentavos: preco,
    custoCentavos: 500,
    totalCentavos: quantidade * preco,
  };
}

describe('Cards do dashboard (Spec 05 §6.1)', () => {
  it('soma apenas vendas CONFIRMADA de hoje', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const r = confirmarVenda({
      idempotencyKey: 'venda-1',
      itens: [itemUN(produtoId, 'Chá', 2, 1200)],
      formaPagamento: 'PIX',
      operador: 'Atendente',
    });
    expect(r.ok).toBe(true);

    const resumo = getResumoFinanceiro();
    expect(resumo.vendasHojeCentavos).toBe(2400);
    expect(resumo.aReceberCentavos).toBe(0);
    expect(resumo.aPagarCentavos).toBe(0);
  });

  it('venda cancelada não soma nas vendas do dia', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const r = confirmarVenda({
      idempotencyKey: 'venda-2',
      itens: [itemUN(produtoId, 'Chá', 1, 1200)],
      formaPagamento: 'PIX',
      operador: 'Atendente',
    });
    expect(r.ok).toBe(true);
    const venda = (r as any).data;

    const cancelamento = cancelarVenda({
      saleId: venda.id,
      idempotencyKey: 'cancel-1',
      motivo: 'teste',
      operador: 'op',
    });
    expect(cancelamento.ok).toBe(true);

    expect(getResumoFinanceiro().vendasHojeCentavos).toBe(0);
  });

  it('venda fiado entra em vendas E em a receber', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const r = confirmarVenda({
      idempotencyKey: 'venda-3',
      itens: [itemUN(produtoId, 'Chá', 2, 1200)],
      formaPagamento: 'FIADO',
      clienteNome: 'Dona Maria',
      operador: 'Atendente',
    });
    expect(r.ok).toBe(true);

    const resumo = getResumoFinanceiro();
    expect(resumo.vendasHojeCentavos).toBe(2400);
    expect(resumo.aReceberCentavos).toBe(2400);

    const contas = listFinanceiro({ tipo: 'RECEBER', status: 'ABERTA' });
    expect(contas).toHaveLength(1);
    expect(contas[0].valorCentavos).toBe(2400);
    expect(contas[0].contraparte).toContain('Dona Maria');
  });
});

describe('Contas a pagar e a receber (Spec 05 §6.2)', () => {
  it('criar, quitar e cancelar recalcula o saldo previsto', () => {
    const pagamento = salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Aluguel',
      contraparte: 'Imobiliária',
      valorCentavos: 50000,
      vencimento: hojeMais(5),
      idempotencyKey: 'conta-pagar-1',
    });
    expect(pagamento.ok).toBe(true);
    const conta = (pagamento as any).data;

    let resumo = getResumoFinanceiro();
    expect(resumo.aPagarCentavos).toBe(50000);
    // saldo = (0 - 50000) + caixa(10000 de abertura)
    expect(resumo.saldoPrevistoCentavos).toBe(-40000);
    expect(resumo.caixaAtualCentavos).toBe(10000);

    const quitacao = quitarFinanceiro({
      id: conta.id,
      idempotencyKey: 'quitar-1',
      valorCentavos: 50000,
      formaPagamento: 'PIX',
      operador: 'Dono',
    });
    expect(quitacao.ok).toBe(true);
    expect((quitacao as any).data.status).toBe('QUITADA');

    resumo = getResumoFinanceiro();
    expect(resumo.aPagarCentavos).toBe(0);
    expect(resumo.saldoPrevistoCentavos).toBe(10000);

    // Nova conta para o cancelamento
    const outra = salvarFinanceiro({
      tipo: 'RECEBER',
      descricao: 'Fatura antiga',
      valorCentavos: 10000,
      vencimento: hojeMais(2),
      idempotencyKey: 'conta-receber-1',
    });
    expect(outra.ok).toBe(true);

    const cancelamento = cancelarFinanceiro(
      (outra as any).data.id,
      'Cobrança duplicada',
      'Dono'
    );
    expect(cancelamento.ok).toBe(true);

    resumo = getResumoFinanceiro();
    expect(resumo.aReceberCentavos).toBe(0);
    expect(resumo.saldoPrevistoCentavos).toBe(10000);
  });

  it('quitar é idempotente: a mesma chave não duplica o efeito', () => {
    const pagamento = salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Luz',
      valorCentavos: 10000,
      vencimento: hojeMais(1),
      idempotencyKey: 'conta-pagar-2',
    });
    const conta = (pagamento as any).data;

    const primeira = quitarFinanceiro({
      id: conta.id,
      idempotencyKey: 'quitar-2',
      valorCentavos: 10000,
      formaPagamento: 'PIX',
      operador: 'Dono',
    });
    expect(primeira.ok).toBe(true);

    const segunda = quitarFinanceiro({
      id: conta.id,
      idempotencyKey: 'quitar-2',
      valorCentavos: 10000,
      formaPagamento: 'PIX',
      operador: 'Dono',
    });
    expect(segunda.ok).toBe(true);

    const db = getDb();
    const auditoria = db
      .prepare("SELECT COUNT(*) AS c FROM audit_log WHERE acao = 'Pay Finance Entry'")
      .get() as { c: number };
    expect(auditoria.c).toBe(1);
  });

  it('salvar com a mesma chave devolve a mesma conta (replay)', () => {
    const a = salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Internet',
      valorCentavos: 12000,
      vencimento: hojeMais(3),
      idempotencyKey: 'conta-pagar-3',
    });
    const b = salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Internet',
      valorCentavos: 12000,
      vencimento: hojeMais(3),
      idempotencyKey: 'conta-pagar-3',
    });
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    expect((a as any).data.id).toBe((b as any).data.id);
    expect(listFinanceiro({ tipo: 'PAGAR' })).toHaveLength(1);
  });
});

describe('Vencimentos (Spec 05 §6.3)', () => {
  it('lista as próximas 7 dias em ordem de vencimento e ignora o passado', () => {
    salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Atrasada',
      valorCentavos: 1000,
      vencimento: hojeMais(-2),
      idempotencyKey: 'v-1',
    });
    salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Depois',
      valorCentavos: 2000,
      vencimento: hojeMais(6),
      idempotencyKey: 'v-2',
    });
    salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Depois2',
      valorCentavos: 3000,
      vencimento: hojeMais(20),
      idempotencyKey: 'v-3',
    });

    const proximas = listProximasMovimentacoes(7);
    expect(proximas.map((c) => c.descricao)).toEqual(['Depois']);
  });
});

describe('Integração com venda e caixa (Spec 05 §6.4)', () => {
  it('venda fiado cria a conta; cancelar a venda cancela a conta', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const r = confirmarVenda({
      idempotencyKey: 'venda-4',
      itens: [itemUN(produtoId, 'Chá', 1, 1200)],
      formaPagamento: 'FIADO',
      clienteNome: 'Seu João',
      operador: 'Atendente',
    });
    expect(r.ok).toBe(true);
    const venda = (r as any).data;

    let contas = listFinanceiro({ tipo: 'RECEBER', status: 'ABERTA' });
    expect(contas).toHaveLength(1);
    expect(contas[0].saleId).toBe(venda.id);

    cancelarVenda({
      saleId: venda.id,
      idempotencyKey: 'cancel-2',
      motivo: 'erro',
      operador: 'op',
    });

    contas = listFinanceiro({ tipo: 'RECEBER' });
    expect(contas[0].status).toBe('CANCELADA');
    expect(getResumoFinanceiro().aReceberCentavos).toBe(0);
  });

  it('quitar em dinheiro cria 1 movimento de caixa (não duplica)', () => {
    const conta = salvarFinanceiro({
      tipo: 'PAGAR',
      descricao: 'Mercadoria',
      valorCentavos: 5000,
      vencimento: hojeMais(1),
      idempotencyKey: 'conta-caixa-1',
    });
    const id = (conta as any).data.id;

    const primeira = quitarFinanceiro({
      id,
      idempotencyKey: 'quitar-caixa-1',
      valorCentavos: 5000,
      formaPagamento: 'DINHEIRO',
      operador: 'Dono',
    });
    expect(primeira.ok).toBe(true);

    const segunda = quitarFinanceiro({
      id,
      idempotencyKey: 'quitar-caixa-1',
      valorCentavos: 5000,
      formaPagamento: 'DINHEIRO',
      operador: 'Dono',
    });
    expect(segunda.ok).toBe(true);

    const db = getDb();
    const movimentos = db
      .prepare("SELECT COUNT(*) AS c FROM cash_movements WHERE motivo LIKE 'Quitação:%'")
      .get() as { c: number };
    expect(movimentos.c).toBe(1);
  });

  it('quitar não altera a venda vinculada', () => {
    const produtoId = criarProdutoUN('Chá', 10, 1200);
    const r = confirmarVenda({
      idempotencyKey: 'venda-5',
      itens: [itemUN(produtoId, 'Chá', 1, 1200)],
      formaPagamento: 'FIADO',
      clienteNome: 'Dona Ana',
      operador: 'Atendente',
    });
    const venda = (r as any).data;

    const contas = listFinanceiro({ tipo: 'RECEBER', status: 'ABERTA' });
    const conta = contas[0];

    const quitacao = quitarFinanceiro({
      id: conta.id,
      idempotencyKey: 'quitar-venda-1',
      valorCentavos: conta.valorCentavos,
      formaPagamento: 'PIX',
      operador: 'Dono',
    });
    expect(quitacao.ok).toBe(true);

    const vendas = listSales();
    const mesma = vendas.find((v) => v.id === venda.id);
    expect(mesma?.status).toBe('CONFIRMADA');
  });
});
