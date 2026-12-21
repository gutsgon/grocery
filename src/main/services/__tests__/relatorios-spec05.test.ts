/**
 * Testes dos Relatórios mínimos (Spec 05 §5 — "Relatórios mínimos (v1)").
 *
 * Foco:
 * 1. Vendas por dia: soma apenas CONFIRMADA, devolve exatamente `dias` linhas
 *    (zeros nos dias sem venda) e respeita o dia LOCAL da loja (fuso -03).
 * 2. Top 10 produtos: ordenação por total (DEC) com desempate por nome (ASC),
 *    limite de 10 e itens substituídos (venda alterada) fora da conta.
 * 3. Formas de pagamento: sempre as 4 formas, na ordem fixa, com zeros.
 * 4. `ESTORNO_PARCIAL` não entra em nenhum dos três relatórios.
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

import { openDb, closeDb, getDb } from '../../db/db';
import { initDb } from '../../db/init';
import { saveProduct as saveProductReal, createBatch } from '../products';
import {
  confirmarVenda,
  alterarVenda,
  cancelarVenda,
  estornarItens,
  listSaleItems,
} from '../sales';
import { abrirCaixa } from '../cash';
import { listarRelatorioVendas } from '../relatorios';
import { hojeLocalISO } from '../../../lib/data-local';
import type { Result } from '../../../lib/result';
import type { CartItem } from '../../../types';

const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-rel-'));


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
  openDb(path.join(testTmpDir, `rel-${Date.now()}-${Math.random()}.sqlite`));
  initDb();
  // Toda venda em dinheiro/caixa exige sessão aberta.
  const caixa = abrirCaixa({ operador: 'Atendente', aberturaCentavos: 10000 });
  expect(caixa.ok).toBe(true);
});

afterEach(() => {
  closeDb();
});

/** Desembrulha um `Result` de sucesso (falha = erro do teste). */
function dados<T>(resultado: Result<T>): T {
  if (!resultado.ok) {
    throw new Error(`Operação falhou: ${resultado.error.code} — ${resultado.error.message}`);
  }
  return resultado.data;
}

function criarProdutoUN(nome: string, estoque: number, precoCentavos: number): string {
  const produto = dados(
    saveProduct(
      {
        nome,
        tipoVenda: 'UN',
        precoVendaCentavos: precoCentavos,
        custoCentavos: 500,
        estoqueAtual: estoque,
        ativo: true,
      },
      'op'
    )
  );
  return produto.id;
}

function criarProdutoG(nome: string, estoqueGramas: number, precoKgCentavos: number): string {
  const produto = dados(
    saveProduct(
      {
        nome,
        tipoVenda: 'G',
        plu: '123456',
        precoVendaCentavos: precoKgCentavos,
        custoCentavos: 500,
        estoqueAtual: 0,
        ativo: true,
      },
      'op'
    )
  );
  if (estoqueGramas > 0) {
    const lote = createBatch({ productId: produto.id, codigoLote: 'SEM-VALIDADE', quantidade: estoqueGramas }, 'op');
    if (!lote.ok) throw new Error(`Falha ao criar lote: ${lote.error.message}`);
  }
  return produto.id;
}

/** Item de carrinho completo (o servidor recalcula o total de qualquer forma). */
function itemUN(produtoId: string, nome: string, quantidade: number, precoCentavos: number) {
  return {
    productId: produtoId,
    productName: nome,
    tipoVenda: 'UN' as const,
    quantidade,
    precoCentavos,
    custoCentavos: 500,
    totalCentavos: quantidade * precoCentavos,
  };
}

function itemG(produtoId: string, nome: string, gramas: number, precoKgCentavos: number) {
  return {
    productId: produtoId,
    productName: nome,
    tipoVenda: 'G' as const,
    quantidade: gramas,
    precoCentavos: precoKgCentavos,
    custoCentavos: 500,
    totalCentavos: Math.round((gramas * precoKgCentavos) / 1000),
  };
}

/**
 * Dia local (YYYY-MM-DD) de `quantidadeDias` atrás de hoje.
 * Usa as partes locais da data (nada de UTC) para respeitar o fuso da loja.
 */
function diaLocalAnterior(quantidadeDias: number): string {
  const data = new Date();
  data.setHours(12, 0, 0, 0);
  data.setDate(data.getDate() - quantidadeDias);
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${data.getFullYear()}-${mes}-${dia}`;
}

/**
 * Converte (dia local + hora local) no instante UTC correspondente (ISO).
 *
 * Por que a conversão é explícita: `sales.criado_em` guarda o instante em UTC
 * (`new Date().toISOString()`), mas o relatório agrupa pelo dia LOCAL da loja
 * (`date(criado_em, 'localtime')`). Para simular uma venda de ontem, gravamos
 * o instante UTC que, no fuso da loja, cai no dia local desejado — construindo
 * a data a partir das partes locais (ano/mês/dia/hora), e não de 'YYYY-MM-DD'
 * puro (que o JavaScript interpretaria como UTC).
 */
function instanteUtcDeDiaLocal(diaLocal: string, horaLocal = 12): string {
  const [ano, mes, dia] = diaLocal.split('-').map(Number);
  return new Date(ano, mes - 1, dia, horaLocal, 0, 0, 0).toISOString();
}

/** Data local (YYYY-MM-DD) do instante informado, no fuso da loja. */
function diaLocalDeInstante(instanteUtc: string): string {
  const data = new Date(instanteUtc);
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${data.getFullYear()}-${mes}-${dia}`;
}

/**
 * Move a venda para outro dia local, reescrevendo `criado_em` (UTC).
 * O relatório lê a data via `date(criado_em, 'localtime')`, então o instante
 * gravado precisa corresponder ao dia local desejado no fuso da loja.
 */
function moverVendaParaDiaLocal(saleId: string, diaLocal: string, horaLocal = 12): void {
  getDb()
    .prepare('UPDATE sales SET criado_em = ? WHERE id = ?')
    .run(instanteUtcDeDiaLocal(diaLocal, horaLocal), saleId);
}

describe('Relatórios mínimos de vendas (Spec 05 §5)', () => {
  describe('Vendas por dia', () => {
    it('soma as vendas de hoje na última posição da janela', () => {
      const produtoId = criarProdutoUN('Chá', 10, 1200);
      const venda = dados(
        confirmarVenda({
          idempotencyKey: 'venda-hoje',
          itens: [itemUN(produtoId, 'Chá', 2, 1200)],
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );
      expect(venda.totalCentavos).toBe(2400);

      const relatorio = listarRelatorioVendas(7);
      expect(relatorio.dias).toBe(7);
      expect(relatorio.porDia).toHaveLength(7);

      const hoje = relatorio.porDia[relatorio.porDia.length - 1];
      expect(hoje.data).toBe(hojeLocalISO());
      expect(hoje.totalCentavos).toBe(2400);
      expect(hoje.quantidade).toBe(1);

      // Nenhum dia anterior tem venda.
      for (const dia of relatorio.porDia.slice(0, -1)) {
        expect(dia.totalCentavos).toBe(0);
        expect(dia.quantidade).toBe(0);
      }
    });

    it('devolve exatamente o número de linhas da janela (7 e 30 dias)', () => {
      const relatorio7 = listarRelatorioVendas(7);
      expect(relatorio7.porDia).toHaveLength(7);
      expect(relatorio7.dias).toBe(7);

      const relatorio30 = listarRelatorioVendas(30);
      expect(relatorio30.porDia).toHaveLength(30);
      expect(relatorio30.dias).toBe(30);

      // Datas em ordem crescente, terminando hoje (dia local).
      const datas = relatorio30.porDia.map((d) => d.data);
      expect(datas).toEqual([...datas].sort());
      expect(datas[datas.length - 1]).toBe(hojeLocalISO());
      expect(datas[0]).toBe(diaLocalAnterior(29));
      // Nenhuma data repetida.
      expect(new Set(datas).size).toBe(30);
    });

    it('não soma venda cancelada', () => {
      const produtoId = criarProdutoUN('Chá', 10, 1200);
      const venda = dados(
        confirmarVenda({
          idempotencyKey: 'venda-cancelada',
          itens: [itemUN(produtoId, 'Chá', 1, 1200)],
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );

      const cancelamento = dados(
        cancelarVenda({
          saleId: venda.id,
          idempotencyKey: 'cancel-1',
          motivo: 'teste',
          operador: 'op',
        })
      );
      expect(cancelamento.status).toBe('CANCELADA');

      const relatorio = listarRelatorioVendas(7);
      const hoje = relatorio.porDia[relatorio.porDia.length - 1];
      expect(hoje.totalCentavos).toBe(0);
      expect(hoje.quantidade).toBe(0);
      expect(relatorio.topProdutos).toHaveLength(0);
      expect(relatorio.porFormaPagamento.every((f) => f.totalCentavos === 0)).toBe(true);
    });

    it('não soma venda com estorno parcial (nem no ranking de produtos)', () => {
      const produtoId = criarProdutoUN('Chá', 10, 1200);
      const venda = dados(
        confirmarVenda({
          idempotencyKey: 'venda-estorno',
          itens: [itemUN(produtoId, 'Chá', 2, 1200)],
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );

      const itens = listSaleItems(venda.id);
      expect(itens).toHaveLength(1);

      const estorno = dados(
        estornarItens({
          saleId: venda.id,
          idempotencyKey: 'estorno-1',
          itens: [{ saleItemId: itens[0].id, quantidade: 1 }],
          motivo: 'devolução parcial',
          operador: 'Atendente',
        })
      );
      expect(estorno.status).toBe('ESTORNO_PARCIAL');

      const relatorio = listarRelatorioVendas(7);
      const hoje = relatorio.porDia[relatorio.porDia.length - 1];
      expect(hoje.totalCentavos).toBe(0);
      expect(hoje.quantidade).toBe(0);
      expect(relatorio.topProdutos).toHaveLength(0);
      const pix = relatorio.porFormaPagamento.find((f) => f.forma === 'PIX');
      expect(pix?.totalCentavos).toBe(0);
      expect(pix?.quantidade).toBe(0);
    });

    it('venda de dia anterior aparece no dia local correto (fuso da loja)', () => {
      const produtoId = criarProdutoUN('Chá', 10, 1200);
      const venda = dados(
        confirmarVenda({
          idempotencyKey: 'venda-ontem',
          itens: [itemUN(produtoId, 'Chá', 3, 1200)],
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );

      const ontem = diaLocalAnterior(1);
      // Fim da tarde de ontem (23:30 no fuso da loja, -03): o instante UTC
      // gravado JÁ CAI NO DIA UTC DE HOJE. Só o `date(criado_em,'localtime')`
      // (o mesmo padrão de `finance.ts`) devolve "ontem" — agrupar pela data
      // UTC puro colocaria a venda no dia errado.
      const instante = instanteUtcDeDiaLocal(ontem, 23);
      const dataUtcDoInstante = instante.slice(0, 10);
      const dataLocalDoInstante = diaLocalDeInstante(instante);
      expect(dataLocalDoInstante).toBe(ontem);
      // sanity do teste: com offset negativo (fuso da loja) o dia UTC difere
      if (new Date().getTimezoneOffset() > 0) {
        expect(dataUtcDoInstante).not.toBe(ontem);
      }

      moverVendaParaDiaLocal(venda.id, ontem, 23);

      const relatorio = listarRelatorioVendas(7);
      const linhaOntem = relatorio.porDia.find((d) => d.data === ontem);
      expect(linhaOntem).toBeDefined();
      expect(linhaOntem?.totalCentavos).toBe(3600);
      expect(linhaOntem?.quantidade).toBe(1);

      // Hoje não tem nada, e o topo também respeita a janela do dia local.
      const hoje = relatorio.porDia[relatorio.porDia.length - 1];
      expect(hoje.data).toBe(hojeLocalISO());
      expect(hoje.totalCentavos).toBe(0);
      expect(relatorio.topProdutos).toHaveLength(1);
      expect(relatorio.topProdutos[0].totalCentavos).toBe(3600);
    });
  });

  describe('Top 10 produtos', () => {
    it('ordena por total decrescente, desempata pelo nome e limita a 10', () => {
      // 12 produtos: dois deles empatados em 500 (desempate pelo nome) e
      // dois com os menores totais (ficam fora do top 10).
      const precos: Array<{ nome: string; preco: number }> = [
        { nome: 'Banana', preco: 500 },
        { nome: 'Abacaxi', preco: 500 },
        { nome: 'Caju', preco: 300 },
        { nome: 'P03', preco: 400 },
        { nome: 'P04', preco: 600 },
        { nome: 'P05', preco: 700 },
        { nome: 'P06', preco: 800 },
        { nome: 'P07', preco: 900 },
        { nome: 'P08', preco: 1000 },
        { nome: 'P09', preco: 1100 },
        { nome: 'P10', preco: 1200 },
        { nome: 'P11', preco: 200 },
      ];

      const itens: CartItem[] = precos.map((p) => {
        const id = criarProdutoUN(p.nome, 10, p.preco);
        return itemUN(id, p.nome, 1, p.preco);
      });

      dados(
        confirmarVenda({
          idempotencyKey: 'venda-top',
          itens,
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );

      const relatorio = listarRelatorioVendas(7);
      expect(relatorio.topProdutos).toHaveLength(10);

      const totais = relatorio.topProdutos.map((p) => p.totalCentavos);
      expect(totais).toEqual([...totais].sort((a, b) => b - a));
      expect(totais[0]).toBe(1200);
      expect(totais[totais.length - 1]).toBe(400);

      // Desempate por nome (ASC) entre os dois de 500.
      const empatados = relatorio.topProdutos.filter((p) => p.totalCentavos === 500);
      expect(empatados.map((p) => p.nome)).toEqual(['Abacaxi', 'Banana']);

      // Os dois menores ficaram de fora.
      expect(relatorio.topProdutos.some((p) => p.nome === 'Caju')).toBe(false);
      expect(relatorio.topProdutos.some((p) => p.nome === 'P11')).toBe(false);
    });

    it('não conta item substituído (venda alterada) duas vezes', () => {
      const produtoId = criarProdutoUN('Chá', 10, 1200);
      const venda = dados(
        confirmarVenda({
          idempotencyKey: 'venda-alterar',
          itens: [itemUN(produtoId, 'Chá', 2, 1200)],
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );

      // Alteração: os itens antigos viram `substituido = 1` e novos itens entram.
      dados(
        alterarVenda({
          saleId: venda.id,
          idempotencyKey: 'alterar-1',
          itens: [itemUN(produtoId, 'Chá', 3, 1200)],
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );

      const relatorio = listarRelatorioVendas(7);
      expect(relatorio.topProdutos).toHaveLength(1);
      expect(relatorio.topProdutos[0].productId).toBe(produtoId);
      expect(relatorio.topProdutos[0].quantidade).toBe(3);
      expect(relatorio.topProdutos[0].totalCentavos).toBe(3600);
    });

    it('soma gramas de produto a granel (quantidade inteira em gramas)', () => {
      const produtoId = criarProdutoG('Canela', 1000, 4000); // 4000 centavos/kg
      dados(
        confirmarVenda({
          idempotencyKey: 'venda-granel',
          itens: [itemG(produtoId, 'Canela', 500, 4000)],
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );

      const relatorio = listarRelatorioVendas(7);
      expect(relatorio.topProdutos).toHaveLength(1);
      expect(relatorio.topProdutos[0].quantidade).toBe(500);
      expect(relatorio.topProdutos[0].totalCentavos).toBe(2000);
    });

    it('devolve lista vazia quando não há vendas na janela', () => {
      const relatorio = listarRelatorioVendas(7);
      expect(relatorio.topProdutos).toEqual([]);
    });
  });

  describe('Formas de pagamento', () => {
    it('devolve sempre as 4 formas, com zeros quando não há venda', () => {
      const relatorio = listarRelatorioVendas(7);
      expect(relatorio.porFormaPagamento).toHaveLength(4);
      expect(relatorio.porFormaPagamento.map((f) => f.forma)).toEqual([
        'DINHEIRO',
        'PIX',
        'CARTAO',
        'FIADO',
      ]);
      for (const forma of relatorio.porFormaPagamento) {
        expect(forma.totalCentavos).toBe(0);
        expect(forma.quantidade).toBe(0);
      }
    });

    it('soma apenas vendas confirmadas, na janela de dias', () => {
      const produtoId = criarProdutoUN('Chá', 10, 1200);
      dados(
        confirmarVenda({
          idempotencyKey: 'venda-pix',
          itens: [itemUN(produtoId, 'Chá', 1, 1200)],
          formaPagamento: 'PIX',
          operador: 'Atendente',
        })
      );
      dados(
        confirmarVenda({
          idempotencyKey: 'venda-dinheiro',
          itens: [itemUN(produtoId, 'Chá', 2, 1200)],
          formaPagamento: 'DINHEIRO',
          recebidoCentavos: 2400,
          operador: 'Atendente',
        })
      );

      const relatorio = listarRelatorioVendas(7);
      expect(relatorio.porFormaPagamento.map((f) => f.forma)).toEqual([
        'DINHEIRO',
        'PIX',
        'CARTAO',
        'FIADO',
      ]);

      const dinheiro = relatorio.porFormaPagamento.find((f) => f.forma === 'DINHEIRO');
      expect(dinheiro?.totalCentavos).toBe(2400);
      expect(dinheiro?.quantidade).toBe(1);

      const pix = relatorio.porFormaPagamento.find((f) => f.forma === 'PIX');
      expect(pix?.totalCentavos).toBe(1200);
      expect(pix?.quantidade).toBe(1);

      const cartao = relatorio.porFormaPagamento.find((f) => f.forma === 'CARTAO');
      expect(cartao?.totalCentavos).toBe(0);
      expect(cartao?.quantidade).toBe(0);

      const fiado = relatorio.porFormaPagamento.find((f) => f.forma === 'FIADO');
      expect(fiado?.totalCentavos).toBe(0);
      expect(fiado?.quantidade).toBe(0);
    });
  });

  describe('Validação da janela', () => {
    it('usa 7 dias quando o período informado não é inteiro positivo', () => {
      for (const invalido of [0, -3, 1.5, Number.NaN]) {
        const relatorio = listarRelatorioVendas(invalido);
        expect(relatorio.dias).toBe(7);
        expect(relatorio.porDia).toHaveLength(7);
      }
    });

    it('aceita janelas inteiras diferentes de 7 e 30', () => {
      const relatorio = listarRelatorioVendas(15);
      expect(relatorio.dias).toBe(15);
      expect(relatorio.porDia).toHaveLength(15);
    });
  });
});
