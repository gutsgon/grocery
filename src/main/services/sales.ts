/**
 * Serviço de Vendas (Spec 02 + base da Spec 03).
 *
 * Regras inegociáveis:
 * - Toda venda em transação atômica (BEGIN IMMEDIATE).
 * - Idempotência obrigatória (`sales.idempotency_key` para criação;
 *   tabela `idempotency_keys` para alterar/cancelar/estornar).
 * - O servidor recalcula totais; nunca confia no total enviado pelo renderer.
 * - Ledger `stock_movements` é a fonte da verdade e é ASSINADO
 *   (+ entrada, - saída). `products.estoque_atual` é materializado na mesma
 *   transação.
 * - Baixa de estoque por lote FEFO (validade ASC, nulos por último, depois
 *   `recebido_em` ASC). Lotes vencidos NUNCA são vendidos.
 * - Granel (G) debitado em gramas inteiras; UN debitado em unidades.
 * - Estorno/cancelamento devolvem o estoque exatamente aos lotes consumidos
 *   (via `sale_item_batches`).
 */

import Database from 'better-sqlite3';
import { getDb, withTransaction } from '../db/db';
import type { Sale, SaleItem, CartItem } from '../../types';
import { Result, ok, fail } from '../../lib/result';
import { hojeLocalCompacto, hojeLocalCompactoBR, hojeLocalISO } from '../../lib/data-local';
import {
  ESCOPO_VENDA_ALTERAR,
  ESCOPO_VENDA_CANCELAR,
  ESCOPO_VENDA_ESTORNAR,
  chaveRegistrada,
  registrarChave,
} from './idempotencia';

const now = () => new Date().toISOString();

type DbRow = Record<string, unknown>;

function mapSaleRow(row: DbRow): Sale {
  return {
    id: String(row.id),
    numero: String(row.numero),
    status: row.status as Sale['status'],
    subtotalCentavos: Number(row.subtotal_centavos),
    descontoCentavos: Number(row.desconto_centavos),
    totalCentavos: Number(row.total_centavos),
    formaPagamento: row.forma_pagamento as Sale['formaPagamento'],
    recebidoCentavos: Number(row.recebido_centavos),
    trocoCentavos: Number(row.troco_centavos),
    clienteNome: row.cliente_nome ? String(row.cliente_nome) : undefined,
    clienteTelefone: row.cliente_telefone ? String(row.cliente_telefone) : undefined,
    operador: String(row.operador),
    caixaSessaoId: row.caixa_sessao_id ? String(row.caixa_sessao_id) : undefined,
    idempotencyKey: String(row.idempotency_key),
    criadoEm: String(row.criado_em),
    atualizadoEm: String(row.atualizado_em),
    canceladoEm: row.cancelado_em ? String(row.cancelado_em) : undefined,
    motivoCancelamento: row.motivo_cancelamento ? String(row.motivo_cancelamento) : undefined,
    replayed: false,
  };
}

function mapSaleItemRow(row: DbRow): SaleItem {
  return {
    id: String(row.id),
    saleId: String(row.sale_id),
    productId: String(row.product_id),
    productName: String(row.descricao),
    tipoVenda: row.tipo_venda as SaleItem['tipoVenda'],
    quantidade: Number(row.quantidade),
    precoCentavos: Number(row.preco_centavos),
    custoCentavos: Number(row.custo_centavos),
    totalCentavos: Number(row.total_centavos),
    quantidadeEstornada: Number(row.quantidade_estornada),
  };
}

/**
 * Gera número sequencial de venda por dia: V-YYYYMMDD-0001.
 * Chamado dentro de transação — o contador nunca retrocede (venda cancelada
 * não libera número).
 */
function gerarNumeroVenda(d: Database.Database): string {
  const hoje = hojeLocalCompacto();
  const nomeCounter = `venda_diaria_${hoje}`;

  const row = d.prepare('SELECT valor FROM counters WHERE nome = ?').get(nomeCounter) as DbRow | undefined;
  const proximo = row ? Number(row.valor) + 1 : 1;

  if (row) {
    d.prepare('UPDATE counters SET valor = ? WHERE nome = ?').run(proximo, nomeCounter);
  } else {
    d.prepare('INSERT INTO counters (nome, valor) VALUES (?, ?)').run(nomeCounter, proximo);
  }

  return `V-${hojeLocalCompactoBR()}-${String(proximo).padStart(4, '0')}`;
}

/* ── FEFO ─────────────────────────────────────────────────────── */

interface BaixaLote {
  batchId: string;
  codigoLote: string;
  validade: string | null;
  quantidade: number;
}

type ResultadoBaixa =
  | { ok: true; semLote: boolean; baixas: BaixaLote[] }
  | { ok: false; code: 'ESTOQUE_INSUFICIENTE' | 'LOTE_VENCIDO' | 'LOTE_INCONSISTENTE'; message: string; details?: unknown };

/**
 * Consome estoque por lote FEFO.
 *
 * - Produto SEM lotes (UN): baixa direta no estoque materializado.
 * - Produto COM lotes: obrigatório baixar por lote.
 *   - Lotes vencidos são ignorados (nunca vendidos).
 *   - Se o saldo válido não cobre a quantidade e existe saldo em lote
 *     vencido → `LOTE_VENCIDO` (o estoque existe, mas está impróprio).
 *   - Divergência entre o estoque materializado e a soma dos lotes →
 *     `LOTE_INCONSISTENTE` (nunca corrigida silenciosamente).
 */
function baixarEstoqueFefo(
  d: Database.Database,
  productId: string,
  quantidade: number,
  tipoVenda: 'UN' | 'G'
): ResultadoBaixa {
  const produto = d
    .prepare('SELECT id, nome, estoque_atual, tipo_venda FROM products WHERE id = ?')
    .get(productId) as DbRow | undefined;

  if (!produto) {
    return { ok: false, code: 'ESTOQUE_INSUFICIENTE', message: 'Produto não encontrado', details: { disponivel: 0 } };
  }

  const estoqueMaterializado = Number(produto.estoque_atual);

  const somatorioLotes = d
    .prepare(
      'SELECT COALESCE(SUM(quantidade_atual), 0) AS total, COUNT(*) AS c FROM product_batches WHERE product_id = ?'
    )
    .get(productId) as { total: number; c: number };

  const temLotes = Number(somatorioLotes.c) > 0;
  const totalLotes = Number(somatorioLotes.total);

  if (!temLotes) {
    // Produto SEM lotes (estoque inicial/UN): baixa direta no materializado.
    const unidade = tipoVenda === 'G' ? 'g' : 'un';
    if (estoqueMaterializado < quantidade) {
      return {
        ok: false,
        code: 'ESTOQUE_INSUFICIENTE',
        message: `Estoque insuficiente. Disponível: ${estoqueMaterializado} ${unidade}`,
        details: { disponivel: estoqueMaterializado, unidade },
      };
    }
    return { ok: true, semLote: true, baixas: [] };
  }

  // Produto com lotes: o materializado DEVE bater com a soma dos lotes.
  if (totalLotes !== estoqueMaterializado) {
    return {
      ok: false,
      code: 'LOTE_INCONSISTENTE',
      message: 'Estoque do produto diverge da soma dos lotes — verifique o inventário',
      details: { materializado: estoqueMaterializado, lotes: totalLotes },
    };
  }

  const hoje = hojeLocalISO();
  const lotes = d
    .prepare(
      `SELECT id, codigo_lote, quantidade_atual, validade
       FROM product_batches
       WHERE product_id = ? AND quantidade_atual > 0
       ORDER BY (validade IS NULL), validade ASC, recebido_em ASC`
    )
    .all(productId) as Array<{ id: string; codigo_lote: string; quantidade_atual: number; validade: string | null }>;

  const validos = lotes.filter((l) => l.validade === null || l.validade >= hoje);
  const vencidos = lotes.filter((l) => l.validade !== null && l.validade < hoje);

  const saldoValido = validos.reduce((s, l) => s + Number(l.quantidade_atual), 0);
  const saldoVencido = vencidos.reduce((s, l) => s + Number(l.quantidade_atual), 0);

  if (saldoValido < quantidade) {
    if (saldoVencido > 0) {
      return {
        ok: false,
        code: 'LOTE_VENCIDO',
        message: `Estoque disponível está em lote vencido (${saldoVencido} ${
          tipoVenda === 'G' ? 'g' : 'un'
        }). Válido restante: ${saldoValido}.`,
        details: {
          disponivel: saldoValido,
          vencidos: vencidos.map((l) => ({
            lote: l.codigo_lote,
            validade: l.validade,
            quantidade: Number(l.quantidade_atual),
          })),
        },
      };
    }
    return {
      ok: false,
      code: 'ESTOQUE_INSUFICIENTE',
      message: `Estoque insuficiente. Disponível: ${saldoValido} ${tipoVenda === 'G' ? 'g' : 'un'}`,
      details: { disponivel: saldoValido, unidade: tipoVenda === 'G' ? 'g' : 'un' },
    };
  }

  // Consumo FEFO
  const baixas: BaixaLote[] = [];
  let restante = quantidade;
  for (const lote of validos) {
    if (restante <= 0) break;
    const consumido = Math.min(restante, Number(lote.quantidade_atual));
    if (consumido <= 0) continue;
    baixas.push({
      batchId: lote.id,
      codigoLote: lote.codigo_lote,
      validade: lote.validade,
      quantidade: consumido,
    });
    restante -= consumido;
  }

  if (restante > 0) {
    return {
      ok: false,
      code: 'ESTOQUE_INSUFICIENTE',
      message: `Estoque insuficiente. Disponível: ${quantidade - restante} ${
        tipoVenda === 'G' ? 'g' : 'un'
      }`,
      details: { disponivel: quantidade - restante, unidade: tipoVenda === 'G' ? 'g' : 'un' },
    };
  }

  return { ok: true, semLote: false, baixas };
}

/**
 * Devolve estoque de um item de venda aos lotes de origem (LIFO dentro das
 * alocações do item). Para itens sem lote, credita no estoque materializado.
 * Gera movimentos `ESTORNO` (+ quantidade) e registros em `sale_returns`.
 */
function devolverEstoqueItem(
  d: Database.Database,
  item: {
    id: string;
    saleId: string;
    product_id: string;
    quantidade: number;
    quantidade_estornada: number;
    total_centavos: number;
    tipo_venda: string;
  },
  quantidadeDevolvida: number,
  motivo: string,
  idempotencyKeyBase: string,
  ts: string
): { valorCentavos: number } {
  const alocacoes = d
    .prepare(
      `SELECT sib.batch_id, sib.quantidade, b.codigo_lote
       FROM sale_item_batches sib
       LEFT JOIN product_batches b ON b.id = sib.batch_id
       WHERE sib.sale_item_id = ?
       ORDER BY sib.id DESC`
    )
    .all(item.id) as Array<{ batch_id: string | null; quantidade: number; codigo_lote: string | null }>;

  const jaDevolvido = d
    .prepare(
      `SELECT batch_id, COALESCE(SUM(quantidade), 0) AS total
       FROM sale_returns WHERE sale_item_id = ? GROUP BY batch_id`
    )
    .all(item.id) as Array<{ batch_id: string | null; total: number }>;
  const devolvidoPorLote = new Map<string, number>();
  for (const r of jaDevolvido) {
    devolvidoPorLote.set(r.batch_id ?? '', Number(r.total));
  }

  let restante = quantidadeDevolvida;
  let valorCentavos = 0;

  const insMov = d.prepare(
    `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id, sale_item_id, motivo, criado_em)
     VALUES (?, ?, 'ESTORNO', ?, ?, ?, ?, ?)`
  );
  const insRet = d.prepare(
    `INSERT INTO sale_returns (id, sale_id, sale_item_id, batch_id, quantidade, valor_centavos, motivo, idempotency_key, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  if (alocacoes.length === 0) {
    // Item vendido sem lote (UN): devolve direto ao materializado.
    d.prepare(
      'UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?'
    ).run(quantidadeDevolvida, ts, item.product_id);

    const proporcao = quantidadeDevolvida / item.quantidade;
    valorCentavos = Math.round(item.total_centavos * proporcao);

    insMov.run(item.product_id, null, quantidadeDevolvida, item.saleId, item.id, motivo, ts);
    insRet.run(
      crypto.randomUUID(),
      item.saleId,
      item.id,
      null,
      quantidadeDevolvida,
      valorCentavos,
      motivo,
      `${idempotencyKeyBase}:${item.id}:sem-lote`,
      ts
    );
    return { valorCentavos };
  }

  for (const aloc of alocacoes) {
    if (restante <= 0) break;
    const chaveLote = aloc.batch_id ?? '';
    const disponivel =
      Number(aloc.quantidade) - (devolvidoPorLote.get(chaveLote) ?? 0);
    if (disponivel <= 0) continue;
    const devolvido = Math.min(restante, disponivel);
    devolvidoPorLote.set(chaveLote, (devolvidoPorLote.get(chaveLote) ?? 0) + devolvido);
    restante -= devolvido;

    if (aloc.batch_id) {
      d.prepare(
        'UPDATE product_batches SET quantidade_atual = quantidade_atual + ? WHERE id = ?'
      ).run(devolvido, aloc.batch_id);
    }

    d.prepare(
      'UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?'
    ).run(devolvido, ts, item.product_id);

    const proporcao = devolvido / item.quantidade;
    const valorLote = Math.round(item.total_centavos * proporcao);

    insMov.run(item.product_id, aloc.batch_id, devolvido, item.saleId, item.id, motivo, ts);
    insRet.run(
      crypto.randomUUID(),
      item.saleId,
      item.id,
      aloc.batch_id,
      devolvido,
      valorLote,
      motivo,
      `${idempotencyKeyBase}:${item.id}:${aloc.batch_id}`,
      ts
    );
    valorCentavos += valorLote;
  }

  if (restante > 0) {
    throw new Error(`Divergência ao devolver estoque do item ${item.id}: ${restante} sem lote de origem`);
  }

  return { valorCentavos };
}

/* ── Confirmação ──────────────────────────────────────────────── */

export interface ConfirmarVendaInput {
  idempotencyKey: string;
  itens: CartItem[];
  formaPagamento: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  recebidoCentavos?: number;
  clienteNome?: string;
  clienteTelefone?: string;
  descontoCentavos?: number;
  /**
   * Total exibido na tela do PDV. Divergência > 1 centavo → `VALIDACAO`
   * (preço mudou entre a leitura do catálogo e a confirmação — Spec 03 §3).
   */
  totalEsperadoCentavos?: number;
  operador: string;
  caixaSessaoId?: string;
}

interface ItemValidado {
  productId: string;
  productName: string;
  tipoVenda: 'UN' | 'G';
  quantidade: number;
  precoCentavos: number;
  custoCentavos: number;
  totalCentavos: number;
}

/**
 * Calcula o total da linha no servidor.
 * G: `round(gramas * preco_kg_centavos / 1000)`. UN: `quantidade * preco`.
 */
function calcularTotal(tipoVenda: 'UN' | 'G', quantidade: number, precoCentavos: number): number {
  return tipoVenda === 'G' ? Math.round((quantidade * precoCentavos) / 1000) : quantidade * precoCentavos;
}

/**
 * Compara o total recalculado pelo servidor com o total que o operador viu
 * na tela. Tolerância de 1 centavo (arredondamento de granel).
 *
 * Retorna `undefined` quando está consistente (ou quando o renderer não
 * informa o total esperado).
 */
function divergenciaTotal(
  totalCalculado: number,
  totalEsperado: number | undefined
): Result<never> | undefined {
  if (totalEsperado === undefined || totalEsperado === null) return undefined;
  if (!Number.isFinite(totalEsperado)) return undefined;
  if (Math.abs(totalCalculado - totalEsperado) <= 1) return undefined;
  return fail(
    'VALIDACAO',
    'O preço mudou desde a tela. Atualize o carrinho e confirme de novo.'
  );
}

export function confirmarVenda(input: ConfirmarVendaInput): Result<Sale> {
  const db = getDb();

  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return fail('VALIDACAO', 'Venda deve conter pelo menos 1 item');
  }
  if (input.itens.length > 500) {
    return fail('VALIDACAO', 'Quantidade máxima de itens excedida (500)');
  }
  if (!input.operador || !input.operador.trim()) {
    return fail('VALIDACAO', 'Operador é obrigatório');
  }
  if (!input.idempotencyKey || !input.idempotencyKey.trim()) {
    return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  }
  if (!['DINHEIRO', 'PIX', 'CARTAO', 'FIADO'].includes(input.formaPagamento)) {
    return fail('VALIDACAO', 'Forma de pagamento inválida');
  }
  if (input.formaPagamento === 'FIADO' && !input.clienteNome?.trim()) {
    return fail('VALIDACAO', 'Nome do cliente é obrigatório para venda fiada');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      // Replay: mesma chave → devolve a venda existente, sem efeitos colaterais.
      const existente = d
        .prepare('SELECT * FROM sales WHERE idempotency_key = ?')
        .get(input.idempotencyKey) as DbRow | undefined;
      if (existente) {
        return ok({ ...mapSaleRow(existente), replayed: true });
      }

      // Valida produtos e RECALCULA totais no servidor
      let subtotal = 0;
      const itensValidados: ItemValidado[] = [];

      for (const item of input.itens) {
        const produto = d
          .prepare(
            `SELECT id, nome, tipo_venda, preco_venda_centavos, custo_centavos, ativo
             FROM products WHERE id = ?`
          )
          .get(item.productId) as DbRow | undefined;

        if (!produto || Number(produto.ativo) !== 1) {
          return fail('NAO_ENCONTRADO', `Produto ${item.productId} não encontrado ou inativo`);
        }

        const tipoVenda = produto.tipo_venda === 'G' ? 'G' : 'UN';
        const quantidade = item.quantidade;
        if (!Number.isInteger(quantidade) || quantidade <= 0) {
          return fail('VALIDACAO', `Quantidade inválida para ${item.productName || produto.nome}`);
        }

        const precoCentavos = Number(produto.preco_venda_centavos);
        const custoCentavos = Number(produto.custo_centavos);
        const totalCentavos = calcularTotal(tipoVenda, quantidade, precoCentavos);

        subtotal += totalCentavos;
        itensValidados.push({
          productId: String(produto.id),
          productName: item.productName?.trim() || String(produto.nome),
          tipoVenda,
          quantidade,
          precoCentavos,
          custoCentavos,
          totalCentavos,
        });
      }

      const desconto = Math.max(0, Math.trunc(input.descontoCentavos ?? 0));
      if (desconto > subtotal) {
        return fail('VALIDACAO', 'Desconto maior que o subtotal');
      }

      const total = Math.max(0, subtotal - desconto);
      const divergencia = divergenciaTotal(total, input.totalEsperadoCentavos);
      if (divergencia) return divergencia;

      const recebido =
        input.formaPagamento === 'DINHEIRO'
          ? Math.trunc(input.recebidoCentavos ?? 0)
          : input.formaPagamento === 'FIADO'
            ? 0
            : total;

      if (input.formaPagamento === 'DINHEIRO' && recebido < total) {
        return fail('VALIDACAO', 'Valor recebido é menor que o total da venda');
      }
      const troco = Math.max(0, recebido - total);

      // Caixa: se houver sessão ABERTA, a venda em dinheiro entra no movimento
      // do caixa. Vender sem sessão aberta é permitido (o caixa é opcional:
      // a loja pode operar só com PIX/cartão).
      let sessaoId: string | null = null;
      if (input.formaPagamento === 'DINHEIRO') {
        const sessao = d
          .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
          .get() as { id: string } | undefined;
        sessaoId = sessao?.id ?? null;
      }

      // Baixa de estoque por item (FEFO) — valida tudo antes de escrever
      const baixasPorItem: Array<{ semLote: boolean; baixas: BaixaLote[] }> = [];
      for (const item of itensValidados) {
        const resultado = baixarEstoqueFefo(d, item.productId, item.quantidade, item.tipoVenda);
        if (!resultado.ok) {
          return fail(resultado.code, resultado.message, resultado.details);
        }
        baixasPorItem.push({ semLote: resultado.semLote, baixas: resultado.baixas });
      }

      // Insere venda
      const saleId = crypto.randomUUID();
      const numero = gerarNumeroVenda(d);

      d.prepare(
        `INSERT INTO sales (id, numero, status, subtotal_centavos, desconto_centavos,
          total_centavos, forma_pagamento, recebido_centavos, troco_centavos,
          cliente_nome, cliente_telefone, operador, caixa_sessao_id, idempotency_key,
          criado_em, atualizado_em)
         VALUES (?, ?, 'CONFIRMADA', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        saleId,
        numero,
        subtotal,
        desconto,
        total,
        input.formaPagamento,
        recebido,
        troco,
        input.clienteNome?.trim() || null,
        input.clienteTelefone?.trim() || null,
        input.operador.trim(),
        sessaoId,
        input.idempotencyKey,
        ts,
        ts
      );

      const insItem = d.prepare(
        `INSERT INTO sale_items (id, sale_id, product_id, batch_id, descricao, tipo_venda,
          quantidade, preco_centavos, custo_centavos, total_centavos, quantidade_estornada, substituido)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`
      );
      const insAloc = d.prepare(
        `INSERT INTO sale_item_batches (sale_item_id, batch_id, quantidade) VALUES (?, ?, ?)`
      );
      const insMov = d.prepare(
        `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id, sale_item_id, motivo, criado_em)
         VALUES (?, ?, 'VENDA', ?, ?, ?, ?, ?)`
      );

      for (let i = 0; i < itensValidados.length; i++) {
        const item = itensValidados[i];
        const itemId = crypto.randomUUID();
        const baixa = baixasPorItem[i];

        insItem.run(
          itemId,
          saleId,
          item.productId,
          baixa.baixas.length === 1 ? baixa.baixas[0].batchId : null,
          item.productName,
          item.tipoVenda,
          item.quantidade,
          item.precoCentavos,
          item.custoCentavos,
          item.totalCentavos
        );

        if (baixa.semLote) {
          insMov.run(item.productId, null, -item.quantidade, saleId, itemId, 'Venda', ts);
        } else {
          for (const b of baixa.baixas) {
            d.prepare('UPDATE product_batches SET quantidade_atual = quantidade_atual - ? WHERE id = ?').run(
              b.quantidade,
              b.batchId
            );
            insAloc.run(itemId, b.batchId, b.quantidade);
            insMov.run(item.productId, b.batchId, -b.quantidade, saleId, itemId, 'Venda (FEFO)', ts);
          }
        }

        d.prepare('UPDATE products SET estoque_atual = estoque_atual - ?, atualizado_em = ? WHERE id = ?').run(
          item.quantidade,
          ts,
          item.productId
        );
      }

      // Financeiro: FIADO gera conta a receber
      if (input.formaPagamento === 'FIADO' && total > 0) {
        d.prepare(
          `INSERT INTO finance_entries (id, tipo, descricao, categoria, contraparte,
            valor_centavos, vencimento, status, sale_id, idempotency_key, criado_em, atualizado_em)
           VALUES (?, 'RECEBER', ?, 'Venda fiada', ?, ?, date(?, '+7 days'), 'ABERTA', ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          `Venda ${numero}`,
          input.clienteNome?.trim() || null,
          total,
          hojeLocalISO(),
          saleId,
          `venda:${saleId}`,
          ts,
          ts
        );
      }

      // Caixa: movimento de venda em dinheiro
      if (input.formaPagamento === 'DINHEIRO' && sessaoId && total > 0) {
        d.prepare(
          `INSERT INTO cash_movements (id, session_id, tipo, valor_centavos, sale_id, motivo, criado_em)
           VALUES (?, ?, 'VENDA', ?, ?, 'Venda em dinheiro', ?)`
        ).run(crypto.randomUUID(), sessaoId, total, saleId, ts);
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Confirm Sale', 'Sale', ?, ?, ?)`
      ).run(input.operador.trim(), saleId, JSON.stringify({ numero, total }), ts);

      return ok(mapSaleRow(d.prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as DbRow));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao confirmar venda');
  }
}

/* ── Alteração ────────────────────────────────────────────────── */

export interface AlterarVendaInput {
  saleId: string;
  idempotencyKey: string;
  itens: CartItem[];
  formaPagamento: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  recebidoCentavos?: number;
  descontoCentavos?: number;
  clienteNome?: string;
  clienteTelefone?: string;
  /** Total exibido na tela (mesma semântica de `ConfirmarVendaInput`). */
  totalEsperadoCentavos?: number;
  operador: string;
}

const LIMITE_ALTERACAO_HORAS = 24;

export function alterarVenda(input: AlterarVendaInput): Result<Sale> {
  const db = getDb();

  if (!input.saleId) return fail('VALIDACAO', 'Venda é obrigatória');
  if (!input.idempotencyKey?.trim()) return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return fail('VALIDACAO', 'A venda alterada deve conter pelo menos 1 item');
  }
  if (input.itens.length > 500) {
    return fail('VALIDACAO', 'Quantidade máxima de itens excedida (500)');
  }
  if (!input.operador?.trim()) return fail('VALIDACAO', 'Operador é obrigatório');

  try {
    return withTransaction(db, (d) => {
      const ts = now();
      const escopoChave = `${ESCOPO_VENDA_ALTERAR}:${input.saleId}`;

      // Replay: devolve o estado final, sem repetir os efeitos
      if (chaveRegistrada(d, escopoChave, input.idempotencyKey)) {
        const atual = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow | undefined;
        if (!atual) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
        return ok({ ...mapSaleRow(atual), replayed: true });
      }

      const venda = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow | undefined;
      if (!venda) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
      if (venda.status !== 'CONFIRMADA') {
        return fail('VENDA_NAO_ALTERAVEL', 'Somente vendas confirmadas e sem estorno podem ser alteradas');
      }

      const limite = Date.parse(`${String(venda.criado_em)}Z`);
      if (Number.isFinite(limite) && Date.now() - limite > LIMITE_ALTERACAO_HORAS * 3600_000) {
        return fail('VENDA_NAO_ALTERAVEL', `Venda só pode ser alterada em até ${LIMITE_ALTERACAO_HORAS}h`);
      }

      // 1) Estorna integralmente os itens atuais (devolve lotes + estoque)
      const itensAntigos = d
        .prepare('SELECT * FROM sale_items WHERE sale_id = ? AND substituido = 0')
        .all(input.saleId) as DbRow[];

      for (const itemAntigo of itensAntigos) {
        const restante = Number(itemAntigo.quantidade) - Number(itemAntigo.quantidade_estornada);
        if (restante > 0) {
          devolverEstoqueItem(
            d,
            {
              id: String(itemAntigo.id),
              saleId: input.saleId,
              product_id: String(itemAntigo.product_id),
              quantidade: Number(itemAntigo.quantidade),
              quantidade_estornada: Number(itemAntigo.quantidade_estornada),
              total_centavos: Number(itemAntigo.total_centavos),
              tipo_venda: String(itemAntigo.tipo_venda),
            },
            restante,
            'ALTERACAO',
            `${input.idempotencyKey}:alt`,
            ts
          );
        }
        d.prepare(
          'UPDATE sale_items SET quantidade_estornada = quantidade, substituido = 1 WHERE id = ?'
        ).run(itemAntigo.id);
      }

      // 2) Recalcula os novos itens (preço sempre do servidor)
      let subtotal = 0;
      const novosItens: ItemValidado[] = [];
      for (const item of input.itens) {
        const produto = d
          .prepare(
            `SELECT id, nome, tipo_venda, preco_venda_centavos, custo_centavos, ativo
             FROM products WHERE id = ?`
          )
          .get(item.productId) as DbRow | undefined;
        if (!produto || Number(produto.ativo) !== 1) {
          return fail('NAO_ENCONTRADO', `Produto ${item.productId} não encontrado ou inativo`);
        }
        const tipoVenda = produto.tipo_venda === 'G' ? 'G' : 'UN';
        const quantidade = item.quantidade;
        if (!Number.isInteger(quantidade) || quantidade <= 0) {
          return fail('VALIDACAO', `Quantidade inválida para ${item.productName || produto.nome}`);
        }
        const precoCentavos = Number(produto.preco_venda_centavos);
        const custoCentavos = Number(produto.custo_centavos);
        const totalCentavos = calcularTotal(tipoVenda, quantidade, precoCentavos);
        subtotal += totalCentavos;
        novosItens.push({
          productId: String(produto.id),
          productName: item.productName?.trim() || String(produto.nome),
          tipoVenda,
          quantidade,
          precoCentavos,
          custoCentavos,
          totalCentavos,
        });
      }

      const desconto = Math.max(0, Math.trunc(input.descontoCentavos ?? 0));
      if (desconto > subtotal) {
        return fail('VALIDACAO', 'Desconto maior que o subtotal');
      }
      const total = Math.max(0, subtotal - desconto);
      const divergencia = divergenciaTotal(total, input.totalEsperadoCentavos);
      if (divergencia) return divergencia;

      const recebido =
        input.formaPagamento === 'DINHEIRO'
          ? Math.trunc(input.recebidoCentavos ?? 0)
          : input.formaPagamento === 'FIADO'
            ? 0
            : total;
      if (input.formaPagamento === 'DINHEIRO' && recebido < total) {
        return fail('VALIDACAO', 'Valor recebido é menor que o total da venda');
      }
      const troco = Math.max(0, recebido - total);

      // 3) Baixa do novo estoque (FEFO) — valida antes de escrever
      const baixasPorItem: Array<{ semLote: boolean; baixas: BaixaLote[] }> = [];
      for (const item of novosItens) {
        const resultado = baixarEstoqueFefo(d, item.productId, item.quantidade, item.tipoVenda);
        if (!resultado.ok) {
          return fail(resultado.code, resultado.message, resultado.details);
        }
        baixasPorItem.push({ semLote: resultado.semLote, baixas: resultado.baixas });
      }

      // 4) Atualiza a venda
      d.prepare(
        `UPDATE sales SET
          status = 'CONFIRMADA', subtotal_centavos = ?, desconto_centavos = ?,
          total_centavos = ?, forma_pagamento = ?, recebido_centavos = ?,
          troco_centavos = ?, atualizado_em = ?
         WHERE id = ?`
      ).run(subtotal, desconto, total, input.formaPagamento, recebido, troco, ts, input.saleId);

      // 5) Insere os novos itens + movimentos
      const insItem = d.prepare(
        `INSERT INTO sale_items (id, sale_id, product_id, batch_id, descricao, tipo_venda,
          quantidade, preco_centavos, custo_centavos, total_centavos, quantidade_estornada, substituido)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`
      );
      const insAloc = d.prepare(
        'INSERT INTO sale_item_batches (sale_item_id, batch_id, quantidade) VALUES (?, ?, ?)'
      );
      const insMov = d.prepare(
        `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id, sale_item_id, motivo, criado_em)
         VALUES (?, ?, 'VENDA', ?, ?, ?, 'Venda (alteração)', ?)`
      );

      for (let i = 0; i < novosItens.length; i++) {
        const item = novosItens[i];
        const itemId = crypto.randomUUID();
        const baixa = baixasPorItem[i];

        insItem.run(
          itemId,
          input.saleId,
          item.productId,
          baixa.baixas.length === 1 ? baixa.baixas[0].batchId : null,
          item.productName,
          item.tipoVenda,
          item.quantidade,
          item.precoCentavos,
          item.custoCentavos,
          item.totalCentavos
        );

        if (baixa.semLote) {
          insMov.run(item.productId, null, -item.quantidade, input.saleId, itemId, ts);
        } else {
          for (const b of baixa.baixas) {
            d.prepare('UPDATE product_batches SET quantidade_atual = quantidade_atual - ? WHERE id = ?').run(
              b.quantidade,
              b.batchId
            );
            insAloc.run(itemId, b.batchId, b.quantidade);
            insMov.run(item.productId, b.batchId, -b.quantidade, input.saleId, itemId, ts);
          }
        }

        d.prepare('UPDATE products SET estoque_atual = estoque_atual - ?, atualizado_em = ? WHERE id = ?').run(
          item.quantidade,
          ts,
          item.productId
        );
      }

      // 6) Ajusta caixa e financeiro se o valor mudou
      const totalAntigo = Number(venda.total_centavos);
      const formaAntiga = String(venda.forma_pagamento);

      if (formaAntiga === 'DINHEIRO' || input.formaPagamento === 'DINHEIRO') {
        const sessao = d
          .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
          .get() as { id: string } | undefined;
        if (sessao) {
          d.prepare(
            `UPDATE cash_movements SET valor_centavos = ? WHERE sale_id = ? AND tipo = 'VENDA'`
          ).run(total, input.saleId);
        }
      }

      if (formaAntiga === 'FIADO') {
        d.prepare(
          `UPDATE finance_entries SET status = 'CANCELADA', quitado_em = ?, atualizado_em = ?
           WHERE sale_id = ? AND status = 'ABERTA'`
        ).run(ts, ts, input.saleId);
      }
      if (input.formaPagamento === 'FIADO' && total > 0) {
        const numero = String(venda.numero);
        d.prepare(
          `INSERT INTO finance_entries (id, tipo, descricao, categoria, contraparte,
            valor_centavos, vencimento, status, sale_id, idempotency_key, criado_em, atualizado_em)
           VALUES (?, 'RECEBER', ?, 'Venda fiada', ?, ?, date(?, '+7 days'), 'ABERTA', ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          `Venda ${numero}`,
          input.clienteNome?.trim() || null,
          total,
          hojeLocalISO(),
          input.saleId,
          `venda:${input.saleId}:alt:${input.idempotencyKey}`,
          ts,
          ts
        );
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Alter Sale', 'Sale', ?, ?, ?)`
      ).run(
        input.operador.trim(),
        input.saleId,
        JSON.stringify({ totalAntigo, totalNovo: total }),
        ts
      );

      registrarChave(d, escopoChave, input.idempotencyKey, input.saleId, ts);

      return ok(mapSaleRow(d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao alterar venda');
  }
}

/* ── Cancelamento ─────────────────────────────────────────────── */

export interface CancelarVendaInput {
  saleId: string;
  idempotencyKey: string;
  motivo: string;
  devolverEstoque?: boolean;
  operador: string;
}

export function cancelarVenda(input: CancelarVendaInput): Result<Sale> {
  const db = getDb();

  if (!input.saleId) return fail('VALIDACAO', 'Venda é obrigatória');
  if (!input.idempotencyKey?.trim()) return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  if (!input.motivo?.trim()) return fail('VALIDACAO', 'Motivo do cancelamento é obrigatório');
  if (input.devolverEstoque !== undefined && typeof input.devolverEstoque !== 'boolean') return fail('VALIDACAO', 'Informe se os produtos devem voltar ao estoque');
  if (!input.operador?.trim()) return fail('VALIDACAO', 'Operador é obrigatório');

  try {
    return withTransaction(db, (d) => {
      const ts = now();
      const escopoChave = `${ESCOPO_VENDA_CANCELAR}:${input.saleId}`;

      if (chaveRegistrada(d, escopoChave, input.idempotencyKey)) {
        const atual = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow | undefined;
        if (!atual) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
        return ok({ ...mapSaleRow(atual), replayed: true });
      }

      const venda = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow | undefined;
      if (!venda) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
      if (venda.status === 'CANCELADA') {
        return fail('CONFLITO', 'Venda já cancelada');
      }

      const formaPagamento = String(venda.forma_pagamento);
      let sessaoId: string | null = null;
      if (formaPagamento === 'DINHEIRO') {
        const sessao = d
          .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
          .get() as { id: string } | undefined;
        if (!sessao) {
          return fail('CAIXA_FECHADO', 'Abra o caixa para estornar venda em dinheiro');
        }
        sessaoId = sessao.id;
      }

      const itens = d
        .prepare('SELECT * FROM sale_items WHERE sale_id = ? AND substituido = 0')
        .all(input.saleId) as DbRow[];

      let valorDevolvido = 0;
      for (const item of itens) {
        const restante = Number(item.quantidade) - Number(item.quantidade_estornada);
        if (restante <= 0) continue;

        // Valor proporcional devolvido (G: preço por kg → proporcional às gramas)
        const proporcao = restante / Number(item.quantidade);
        valorDevolvido += Math.round(Number(item.total_centavos) * proporcao);

        if (input.devolverEstoque !== false) {
          devolverEstoqueItem(
            d,
            {
              id: String(item.id),
              saleId: input.saleId,
              product_id: String(item.product_id),
              quantidade: Number(item.quantidade),
              quantidade_estornada: Number(item.quantidade_estornada),
              total_centavos: Number(item.total_centavos),
              tipo_venda: String(item.tipo_venda),
            },
            restante,
            input.motivo.trim(),
            `${input.idempotencyKey}:cancel`,
            ts
          );
        }

        d.prepare('UPDATE sale_items SET quantidade_estornada = quantidade WHERE id = ?').run(item.id);
      }

      // Financeiro: cancela conta a receber
      d.prepare(
        `UPDATE finance_entries SET status = 'CANCELADA', quitado_em = ?, atualizado_em = ?
         WHERE sale_id = ? AND status = 'ABERTA'`
      ).run(ts, ts, input.saleId);

      // Caixa: estorno do dinheiro na sessão atual
      if (formaPagamento === 'DINHEIRO' && sessaoId && valorDevolvido > 0) {
        d.prepare(
          `INSERT INTO cash_movements (id, session_id, tipo, valor_centavos, sale_id, motivo, criado_em)
           VALUES (?, ?, 'ESTORNO', ?, ?, 'Cancelamento de venda', ?)`
        ).run(crypto.randomUUID(), sessaoId, valorDevolvido, input.saleId, ts);
      }

      d.prepare(
        `UPDATE sales SET status = 'CANCELADA', cancelado_em = ?, motivo_cancelamento = ?, atualizado_em = ?
         WHERE id = ?`
      ).run(ts, input.motivo.trim(), ts, input.saleId);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Cancel Sale', 'Sale', ?, ?, ?)`
      ).run(input.operador.trim(), input.saleId, JSON.stringify({ motivo: input.motivo, valorDevolvido, devolverEstoque: input.devolverEstoque !== false }), ts);

      registrarChave(d, escopoChave, input.idempotencyKey, input.saleId, ts);

      return ok(mapSaleRow(d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao cancelar venda');
  }
}

/* ── Estorno parcial ──────────────────────────────────────────── */

export interface EstornarItensInput {
  saleId: string;
  idempotencyKey: string;
  itens: Array<{ saleItemId: string; quantidade: number }>;
  motivo: string;
  devolverEstoque?: boolean;
  operador: string;
}

export function estornarItens(input: EstornarItensInput): Result<Sale> {
  const db = getDb();

  if (!input.saleId) return fail('VALIDACAO', 'Venda é obrigatória');
  if (!input.idempotencyKey?.trim()) return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  if (!input.motivo?.trim()) return fail('VALIDACAO', 'Motivo do estorno é obrigatório');
  if (input.devolverEstoque !== undefined && typeof input.devolverEstoque !== 'boolean') return fail('VALIDACAO', 'Informe se os produtos devem voltar ao estoque');
  if (!input.operador?.trim()) return fail('VALIDACAO', 'Operador é obrigatório');
  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return fail('VALIDACAO', 'Selecione ao menos 1 item para estornar');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();
      const escopoChave = `${ESCOPO_VENDA_ESTORNAR}:${input.saleId}`;

      if (chaveRegistrada(d, escopoChave, input.idempotencyKey)) {
        const atual = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow | undefined;
        if (!atual) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
        return ok({ ...mapSaleRow(atual), replayed: true });
      }

      const venda = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow | undefined;
      if (!venda) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
      const status = String(venda.status);
      if (status === 'CANCELADA') {
        return fail('CONFLITO', 'Venda já cancelada não pode ter estorno parcial');
      }

      const formaPagamento = String(venda.forma_pagamento);
      let sessaoId: string | null = null;
      if (formaPagamento === 'DINHEIRO') {
        const sessao = d
          .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
          .get() as { id: string } | undefined;
        if (!sessao) {
          return fail('CAIXA_FECHADO', 'Abra o caixa para estornar venda em dinheiro');
        }
        sessaoId = sessao.id;
      }

      let valorDevolvido = 0;

      for (const estorno of input.itens) {
        if (!Number.isInteger(estorno.quantidade) || estorno.quantidade <= 0) {
          return fail('VALIDACAO', 'Quantidade de estorno deve ser um inteiro maior que zero');
        }

        const item = d
          .prepare('SELECT * FROM sale_items WHERE id = ? AND sale_id = ? AND substituido = 0')
          .get(estorno.saleItemId, input.saleId) as DbRow | undefined;
        if (!item) {
          return fail('NAO_ENCONTRADO', 'Item de venda não encontrado');
        }

        const quantidade = Number(item.quantidade);
        const jaEstornado = Number(item.quantidade_estornada);
        const remanescente = quantidade - jaEstornado;

        if (estorno.quantidade > remanescente) {
          return fail(
            'ESTORNO_EXCEDE_QUANTIDADE',
            `Estorno excede a quantidade restante do item (máximo ${remanescente})`
          );
        }

        // Valor proporcional devolvido
        const proporcao = estorno.quantidade / quantidade;
        valorDevolvido += Math.round(Number(item.total_centavos) * proporcao);

        if (input.devolverEstoque !== false) {
          devolverEstoqueItem(
            d,
            {
              id: String(item.id),
              saleId: input.saleId,
              product_id: String(item.product_id),
              quantidade,
              quantidade_estornada: jaEstornado,
              total_centavos: Number(item.total_centavos),
              tipo_venda: String(item.tipo_venda),
            },
            estorno.quantidade,
            input.motivo.trim(),
            `${input.idempotencyKey}:est`,
            ts
          );
        }

        d.prepare(
          'UPDATE sale_items SET quantidade_estornada = quantidade_estornada + ? WHERE id = ?'
        ).run(estorno.quantidade, estorno.saleItemId);
      }

      // Status: tudo estornado → CANCELADA; senão ESTORNO_PARCIAL
      const todosItens = d
        .prepare('SELECT quantidade, quantidade_estornada FROM sale_items WHERE sale_id = ? AND substituido = 0')
        .all(input.saleId) as Array<{ quantidade: number; quantidade_estornada: number }>;
      const tudoEstornado = todosItens.every((i) => Number(i.quantidade_estornada) >= Number(i.quantidade));
      const novoStatus = tudoEstornado ? 'CANCELADA' : 'ESTORNO_PARCIAL';

      d.prepare('UPDATE sales SET status = ?, atualizado_em = ? WHERE id = ?').run(novoStatus, ts, input.saleId);

      // Caixa: estorno do dinheiro na sessão atual
      if (formaPagamento === 'DINHEIRO' && sessaoId && valorDevolvido > 0) {
        d.prepare(
          `INSERT INTO cash_movements (id, session_id, tipo, valor_centavos, sale_id, motivo, criado_em)
           VALUES (?, ?, 'ESTORNO', ?, ?, 'Estorno de venda', ?)`
        ).run(crypto.randomUUID(), sessaoId, valorDevolvido, input.saleId, ts);
      }

      // Financeiro: cancela a conta a receber quando tudo foi estornado
      if (novoStatus === 'CANCELADA') {
        d.prepare(
          `UPDATE finance_entries SET status = 'CANCELADA', quitado_em = ?, atualizado_em = ?
           WHERE sale_id = ? AND status = 'ABERTA'`
        ).run(ts, ts, input.saleId);
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Partial Return', 'Sale', ?, ?, ?)`
      ).run(input.operador.trim(), input.saleId, JSON.stringify({ valorDevolvido, devolverEstoque: input.devolverEstoque !== false }), ts);

      registrarChave(d, escopoChave, input.idempotencyKey, input.saleId, ts);

      return ok(mapSaleRow(d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId) as DbRow));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao estornar itens');
  }
}

/* ── Consultas ────────────────────────────────────────────────── */

export function getSaleById(id: string): Sale | undefined {
  const db = getDb();
  const row = db.prepare('SELECT * FROM sales WHERE id = ?').get(id) as DbRow | undefined;
  if (!row) return undefined;
  return mapSaleRow(row);
}

export function getSaleByNumero(numero: string): Sale | undefined {
  const db = getDb();
  const row = db.prepare('SELECT * FROM sales WHERE numero = ?').get(numero) as DbRow | undefined;
  if (!row) return undefined;
  return mapSaleRow(row);
}

export function listSales(limite = 50): Sale[] {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM sales ORDER BY criado_em DESC, numero DESC LIMIT ?').all(limite) as DbRow[];
  return rows.map(mapSaleRow);
}

export function listSaleItems(saleId: string): SaleItem[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM sale_items WHERE sale_id = ? AND substituido = 0 ORDER BY rowid ASC')
    .all(saleId) as DbRow[];
  return rows.map(mapSaleItemRow);
}

/** Itens de uma venda incluindo os substituídos por alteração (histórico). */
export function listSaleItemsHistorico(saleId: string): SaleItem[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY rowid ASC')
    .all(saleId) as DbRow[];
  return rows.map(mapSaleItemRow);
}
