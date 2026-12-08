/**
 * Serviço de Vendas (Spec 02 + Spec 03).
 * Regras inegociáveis:
 * - Toda venda em transação atômica (BEGIN IMMEDIATE).
 * - Idempotência obrigatória via idempotency_key UNIQUE.
 * - Servidor recalcula totais; nunca confia no total enviado pelo renderer.
 * - Baixa de estoque por lote FEFO (validade ASC, vencidos bloqueados).
 * - Granel (G) debitado em gramas inteiras; UN debitado em unidades.
 */

import Database from 'better-sqlite3';
import { getDb, withTransaction } from '../db/db';
import type { Sale, SaleItem, CartItem } from '../../types';
import { Result, ok, fail } from '../../lib/result';

const now = () => new Date().toISOString();

type DbRow = Record<string, unknown>;

function mapSaleRow(row: any): Sale {
  return {
    id: row.id,
    numero: row.numero,
    status: row.status,
    subtotalCentavos: row.subtotal_centavos,
    descontoCentavos: row.desconto_centavos,
    totalCentavos: row.total_centavos,
    formaPagamento: row.forma_pagamento,
    recebidoCentavos: row.recebido_centavos,
    trocoCentavos: row.troco_centavos,
    clienteNome: row.cliente_nome || undefined,
    clienteTelefone: row.cliente_telefone || undefined,
    operador: row.operador,
    caixaSessaoId: row.caixa_sessao_id || undefined,
    idempotencyKey: row.idempotency_key,
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
    canceladoEm: row.cancelado_em || undefined,
    motivoCancelamento: row.motivo_cancelamento || undefined,
  };
}

function mapSaleItemRow(row: any): SaleItem {
  return {
    id: row.id,
    saleId: row.sale_id,
    productId: row.product_id,
    productName: row.descricao,
    tipoVenda: row.tipo_venda,
    quantidade: row.quantidade,
    precoCentavos: row.preco_centavos,
    custoCentavos: row.custo_centavos,
    totalCentavos: row.total_centavos,
    quantidadeEstornada: row.quantidade_estornada,
  };
}

/**
 * Gera número sequencial de venda por dia: V-YYYYMMDD-0001.
 * Chamado dentro de transação.
 */
function gerarNumeroVenda(db: Database.Database): string {
  const hoje = new Date().toISOString().split('T')[0].replace(/-/g, ''); // YYYYMMDD
  const nomeCounter = `venda_diaria_${hoje}`;

  const row = db.prepare('SELECT valor FROM counters WHERE nome = ?').get(nomeCounter) as DbRow | undefined;
  let proximo: number;
  if (!row) {
    db.prepare('INSERT INTO counters (nome, valor) VALUES (?, 1)').run(nomeCounter);
    proximo = 1;
  } else {
    proximo = Number(row.valor) + 1;
    db.prepare('UPDATE counters SET valor = ? WHERE nome = ?').run(proximo, nomeCounter);
  }

  return `V-${hoje}-${String(proximo).padStart(4, '0')}`;
}

/**
 * Consome estoque por lote FEFO (validade ASC, recebido_em ASC).
 * Lotes vencidos (validade < hoje) são ignorados para venda.
 * Retorna a lista de baixas por lote ou lança erro de estoque insuficiente.
 */
interface BaixaLote {
  batchId: string;
  quantidade: number;
}

function baixarEstoqueFefo(
  db: Database.Database,
  productId: string,
  quantidade: number,
  tipoVenda: 'UN' | 'G'
): { baixas: BaixaLote[]; estoqueInsuficiente: boolean; disponivel: number } {
  // Verifica estoque materializado primeiro (rápido)
  const produto = db
    .prepare('SELECT estoque_atual, tipo_venda FROM products WHERE id = ?')
    .get(productId) as { estoque_atual: number; tipo_venda: string };
  if (!produto) {
    return { baixas: [], estoqueInsuficiente: true, disponivel: 0 };
  }
  if (Number(produto.estoque_atual) < quantidade) {
    return { baixas: [], estoqueInsuficiente: true, disponivel: Number(produto.estoque_atual) };
  }

  // Busca lotes disponíveis (quantidade_atual > 0), ordenados por validade ASC
  const lotes = db
    .prepare(
      `SELECT id, quantidade_atual, validade FROM product_batches
       WHERE product_id = ? AND quantidade_atual > 0
         AND (validade IS NULL OR validade >= date('now'))
       ORDER BY (validade IS NULL), validade ASC, recebido_em ASC`
    )
    .all(productId) as Array<{ id: string; quantidade_atual: number; validade?: string }>;

  let restante = quantidade;
  const baixas: BaixaLote[] = [];

  for (const lote of lotes) {
    if (restante <= 0) break;
    const consumir = Math.min(restante, Number(lote.quantidade_atual));
    baixas.push({ batchId: lote.id, quantidade: consumir });
    restante -= consumir;
  }

  if (restante > 0) {
    // Não há lotes suficientes (mesmo que estoque materializado diga o contrário)
    const disponivelLotes = lotes.reduce((s, l) => s + Number(l.quantidade_atual), 0);
    return { baixas: [], estoqueInsuficiente: true, disponivel: disponivelLotes };
  }

  // Aplica as baixas nos lotes
  for (const baixa of baixas) {
    db.prepare(
      `UPDATE product_batches
       SET quantidade_atual = quantidade_atual - ?
       WHERE id = ?`
    ).run(baixa.quantidade, baixa.batchId);
  }

  return { baixas, estoqueInsuficiente: false, disponivel: quantidade };
}

function devolverEstoqueLote(db: Database.Database, batchId: string, quantidade: number): void {
  db.prepare(
    `UPDATE product_batches
     SET quantidade_atual = quantidade_atual + ?
     WHERE id = ?`
  ).run(quantidade, batchId);
}

/**
 * Confirma uma venda. Idempotente: mesma idempotency_key retorna a venda existente.
 */
export interface ConfirmarVendaInput {
  idempotencyKey: string;
  itens: CartItem[];
  formaPagamento: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  recebidoCentavos?: number;
  clienteNome?: string;
  clienteTelefone?: string;
  descontoCentavos?: number;
  operador: string;
  caixaSessaoId?: string;
}

export function confirmarVenda(input: ConfirmarVendaInput): Result<Sale> {
  const db = getDb();

  if (!input.itens || input.itens.length === 0) {
    return fail('VALIDACAO', 'Venda deve conter pelo menos 1 item');
  }
  if (input.itens.length > 500) {
    return fail('VALIDACAO', 'Quantidade máxima de itens excedida (500)');
  }
  if (!input.operador) {
    return fail('VALIDACAO', 'Operador é obrigatório');
  }

  // Idempotência: verifica se já existe venda com esta chave
  const existente = db
    .prepare('SELECT id FROM sales WHERE idempotency_key = ?')
    .get(input.idempotencyKey);
  if (existente) {
    const venda = getSaleById((existente as { id: string }).id);
    if (venda) return ok({ ...venda, __replayed: true } as any);
    return fail('CONFLITO', 'Chave de idempotência existe mas venda não encontrada');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();
      const numero = gerarNumeroVenda(d);

      // Valida produtos e recalcula totais no servidor
      let subtotal = 0;
      const itensValidados: Array<{
        productId: string;
        productName: string;
        tipoVenda: 'UN' | 'G';
        quantidade: number;
        precoCentavos: number;
        custoCentavos: number;
        totalCentavos: number;
      }> = [];

      for (const item of input.itens) {
        const produto = d
          .prepare('SELECT id, nome, tipo_venda, preco_venda_centavos, custo_centavos FROM products WHERE id = ? AND ativo = 1')
          .get(item.productId) as DbRow;
        if (!produto) {
          return fail('NAO_ENCONTRADO', `Produto ${item.productId} não encontrado ou inativo`);
        }

        const tipoVenda = (produto.tipo_venda as string) as 'UN' | 'G';
        const quantidade = item.quantidade;
        if (!Number.isInteger(quantidade) || quantidade <= 0) {
          return fail('VALIDACAO', `Quantidade inválida para ${item.productName}`);
        }

        // Preço: usa o do produto no banco (snapshot), não o enviado pelo renderer
        const precoCentavos = Number(produto.preco_venda_centavos);
        const custoCentavos = Number(produto.custo_centavos);
        const totalCentavos = tipoVenda === 'G'
          ? Math.round((quantidade * precoCentavos) / 1000)
          : quantidade * precoCentavos;

        subtotal += totalCentavos;

        itensValidados.push({
          productId: item.productId,
          productName: item.productName || String(produto.nome),
          tipoVenda,
          quantidade,
          precoCentavos,
          custoCentavos,
          totalCentavos,
        });
      }

      const desconto = Math.max(0, input.descontoCentavos ?? 0);
      if (desconto > subtotal) {
        return fail('VALIDACAO', 'Desconto maior que o subtotal');
      }

      const total = Math.max(0, subtotal - desconto);
      const recebido = Math.max(0, input.recebidoCentavos ?? total);
      const troco = Math.max(0, recebido - total);

      // Baixa de estoque por item (FEFO)
      const baixasPorItem: Array<{ itemIndex: number; baixas: BaixaLote[] }> = [];
      for (let i = 0; i < itensValidados.length; i++) {
        const item = itensValidados[i];
        const resultado = baixarEstoqueFefo(d, item.productId, item.quantidade, item.tipoVenda);
        if (resultado.estoqueInsuficiente) {
          return fail(
            'ESTOQUE_INSUFICIENTE',
            `Estoque insuficiente para ${item.productName}. Disponível: ${resultado.disponivel} ${item.tipoVenda === 'G' ? 'g' : 'un'}.`
          );
        }
        baixasPorItem.push({ itemIndex: i, baixas: resultado.baixas });
      }

      // Insere venda
      const saleId = `sale-${Date.now()}`;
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
        input.clienteNome ?? null,
        input.clienteTelefone ?? null,
        input.operador,
        input.caixaSessaoId ?? null,
        input.idempotencyKey,
        ts,
        ts
      );

      // Insere itens e movimentos de saída
      const insItem = d.prepare(
        `INSERT INTO sale_items (id, sale_id, product_id, batch_id, descricao, tipo_venda,
          quantidade, preco_centavos, custo_centavos, total_centavos, quantidade_estornada)
         VALUES (?, ?, ?, null, ?, ?, ?, ?, ?, ?, 0)`
      );
      const insMov = d.prepare(
        `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id, sale_item_id, motivo, criado_em)
         VALUES (?, ?, 'VENDA', ?, ?, ?, ?, ?)`
      );

      for (let i = 0; i < itensValidados.length; i++) {
        const item = itensValidados[i];
        const itemId = `si-${Date.now()}-${i}`;

        insItem.run(
          itemId,
          saleId,
          item.productId,
          item.productName,
          item.tipoVenda,
          item.quantidade,
          item.precoCentavos,
          item.custoCentavos,
          item.totalCentavos
        );

        // Registra movimentos de saída por lote (FEFO)
        const baixas = baixasPorItem[i].baixas;
        for (const baixa of baixas) {
          d.prepare(
            `UPDATE product_batches
             SET quantidade_atual = quantidade_atual - ?
             WHERE id = ?`
          ).run(baixa.quantidade, baixa.batchId);

          insMov.run(
            item.productId,
            baixa.batchId,
            baixa.quantidade,
            saleId,
            itemId,
            'Venda (FEFO)',
            ts
          );
        }

        // Se produto UN sem lote, movimento genérico
        if (item.tipoVenda === 'UN' && baixas.length === 0) {
          insMov.run(item.productId, null, item.quantidade, saleId, itemId, 'Venda', ts);
        }
      }

      // Atualiza estoque materializado dos produtos
      for (const item of itensValidados) {
        d.prepare(
          'UPDATE products SET estoque_atual = estoque_atual - ?, atualizado_em = ? WHERE id = ?'
        ).run(item.quantidade, ts, item.productId);
      }

      // Financeiro: se FIADO, cria conta a receber
      if (input.formaPagamento === 'FIADO' && total > 0) {
        d.prepare(
          `INSERT INTO finance_entries (id, tipo, descricao, categoria, contraparte,
            valor_centavos, vencimento, status, sale_id, idempotency_key, criado_em, atualizado_em)
           VALUES (?, 'RECEBER', ?, 'Venda Fiado', ?, ?, date('now', '+7 days'), 'ABERTA', ?, ?, ?, ?)`
        ).run(
          `fin-${Date.now()}`,
          `Venda ${numero} - ${input.clienteNome || 'Cliente'}`,
          input.clienteTelefone ?? null,
          total,
          input.clienteTelefone ?? 'Cliente',
          saleId,
          `venda:${saleId}`,
          ts,
          ts
        );
      }

      // Caixa: movimento de venda (apenas se dinheiro e sessão aberta)
      if (input.formaPagamento === 'DINHEIRO' && input.caixaSessaoId) {
        const sessao = d
          .prepare('SELECT status FROM cash_sessions WHERE id = ?')
          .get(input.caixaSessaoId);
        if (sessao && (sessao as { status: string }).status === 'ABERTO') {
          d.prepare(
            `INSERT INTO cash_movements (id, session_id, tipo, valor_centavos, sale_id, motivo, criado_em)
             VALUES (?, ?, 'VENDA', ?, ?, ?, ?)`
          ).run(
            `cm-${Date.now()}`,
            input.caixaSessaoId,
            total,
            saleId,
            'Venda em dinheiro',
            ts
          );
        }
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Confirm Sale', 'Sale', ?, ?, ?)`
      ).run(input.operador, saleId, JSON.stringify({ numero, total }), ts);

      const venda = mapSaleRow(
        d.prepare('SELECT * FROM sales WHERE id = ?').get(saleId)
      );
      return ok(venda);
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao confirmar venda');
  }
}

/**
 * Altera uma venda confirmada. Só permitido se status = 'CONFIRMADA' e sem estorno parcial.
 * Transação única: estorna itens antigos e insere novos.
 */
export interface AlterarVendaInput {
  saleId: string;
  idempotencyKey: string;
  itens: CartItem[];
  formaPagamento: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  recebidoCentavos?: number;
  descontoCentavos?: number;
  operador: string;
}

export function alterarVenda(input: AlterarVendaInput): Result<Sale> {
  const db = getDb();

  try {
    return withTransaction(db, (d) => {
      const vendaExistente = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId);
      if (!vendaExistente) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
      if ((vendaExistente as { status: string }).status !== 'CONFIRMADA') {
        return fail('VENDA_NAO_ALTERAVEL', 'Somente vendas confirmadas podem ser alteradas');
      }

      const ts = now();

      // Estorna todos os itens antigos (devolve estoque)
      const itensAntigos = d
        .prepare('SELECT * FROM sale_items WHERE sale_id = ?')
        .all(input.saleId) as Array<{
          id: string;
          product_id: string;
          quantidade: number;
          quantidade_estornada: number;
          tipo_venda: string;
        }>;

      for (const itemAntigo of itensAntigos) {
        const restante = Number(itemAntigo.quantidade) - Number(itemAntigo.quantidade_estornada);
        if (restante > 0) {
          // Devolve ao produto (materializado)
          d.prepare(
            'UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?'
          ).run(restante, ts, itemAntigo.product_id);

          // Se há lotes vinculados, devolve ao lote mais recente (reversão simplificada)
          const lotes = d
            .prepare(
              `SELECT id, quantidade_atual FROM product_batches
               WHERE product_id = ? AND quantidade_atual >= 0
               ORDER BY recebido_em DESC LIMIT 1`
            )
            .all(itemAntigo.product_id) as Array<{ id: string; quantidade_atual: number }>;
          if (lotes.length > 0) {
            d.prepare(
              `UPDATE product_batches SET quantidade_atual = quantidade_atual + ? WHERE id = ?`
            ).run(restante, lotes[0].id);
          }

          d.prepare(
            `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id, sale_item_id, motivo, criado_em)
             VALUES (?, ?, 'ESTORNO', ?, ?, ?, 'Alteração de venda', ?)`
          ).run(
            itemAntigo.product_id,
            lotes.length > 0 ? lotes[0].id : null,
            restante,
            input.saleId,
            itemAntigo.id,
            ts
          );
        }

        // Marca item antigo como estornado (não deleta, mantém histórico)
        d.prepare(
          'UPDATE sale_items SET quantidade_estornada = quantidade WHERE id = ?'
        ).run(itemAntigo.id);
      }

      // Recalcula novos itens (mesma lógica de confirmarVenda, mas sem verificar idempotency)
      let subtotal = 0;
      const novosItens: Array<{
        productId: string;
        productName: string;
        tipoVenda: 'UN' | 'G';
        quantidade: number;
        precoCentavos: number;
        custoCentavos: number;
        totalCentavos: number;
      }> = [];

      for (const item of input.itens) {
        const produto = d
          .prepare('SELECT id, nome, tipo_venda, preco_venda_centavos, custo_centavos FROM products WHERE id = ? AND ativo = 1')
          .get(item.productId) as DbRow;
        if (!produto) {
          return fail('NAO_ENCONTRADO', `Produto ${item.productId} não encontrado ou inativo`);
        }
        const tipoVenda = (produto.tipo_venda as string) as 'UN' | 'G';
        const quantidade = item.quantidade;
        if (!Number.isInteger(quantidade) || quantidade <= 0) {
          return fail('VALIDACAO', `Quantidade inválida para ${item.productName}`);
        }
        const precoCentavos = Number(produto.preco_venda_centavos);
        const custoCentavos = Number(produto.custo_centavos);
        const totalCentavos = tipoVenda === 'G'
          ? Math.round((quantidade * precoCentavos) / 1000)
          : quantidade * precoCentavos;
        subtotal += totalCentavos;
        novosItens.push({
          productId: item.productId,
          productName: item.productName || String(produto.nome),
          tipoVenda,
          quantidade,
          precoCentavos,
          custoCentavos,
          totalCentavos,
        });
      }

      const desconto = Math.max(0, input.descontoCentavos ?? 0);
      if (desconto > subtotal) {
        return fail('VALIDACAO', 'Desconto maior que o subtotal');
      }
      const total = Math.max(0, subtotal - desconto);
      const recebido = Math.max(0, input.recebidoCentavos ?? total);
      const troco = Math.max(0, recebido - total);

      // Baixa estoque dos novos itens (FEFO)
      for (const item of novosItens) {
        const resultado = baixarEstoqueFefo(d, item.productId, item.quantidade, item.tipoVenda);
        if (resultado.estoqueInsuficiente) {
          return fail(
            'ESTOQUE_INSUFICIENTE',
            `Estoque insuficiente para ${item.productName}. Disponível: ${resultado.disponivel} ${item.tipoVenda === 'G' ? 'g' : 'un'}.`
          );
        }
      }

      // Atualiza venda
      d.prepare(
        `UPDATE sales SET
          status = 'CONFIRMADA', subtotal_centavos = ?, desconto_centavos = ?,
          total_centavos = ?, forma_pagamento = ?, recebido_centavos = ?,
          troco_centavos = ?, atualizado_em = ?
         WHERE id = ?`
      ).run(
        subtotal,
        desconto,
        total,
        input.formaPagamento,
        recebido,
        troco,
        ts,
        input.saleId
      );

      // Insere novos itens + movimentos de saída
      const insItem = d.prepare(
        `INSERT INTO sale_items (id, sale_id, product_id, descricao, tipo_venda,
          quantidade, preco_centavos, custo_centavos, total_centavos, quantidade_estornada)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      );
      const insMov = d.prepare(
        `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id, sale_item_id, motivo, criado_em)
         VALUES (?, ?, 'VENDA', ?, ?, ?, 'Alteração de venda', ?)`
      );

      for (let i = 0; i < novosItens.length; i++) {
        const item = novosItens[i];
        const itemId = `si-${Date.now()}-${i}`;
        insItem.run(
          itemId,
          input.saleId,
          item.productId,
          item.productName,
          item.tipoVenda,
          item.quantidade,
          item.precoCentavos,
          item.custoCentavos,
          item.totalCentavos
        );

        // Baixa nos lotes (FEFO) — registrar movimentos
        const lotes = d
          .prepare(
            `SELECT id, quantidade_atual FROM product_batches
             WHERE product_id = ? AND quantidade_atual > 0
               AND (validade IS NULL OR validade >= date('now'))
             ORDER BY (validade IS NULL), validade ASC, recebido_em ASC`
          )
          .all(item.productId) as Array<{ id: string; quantidade_atual: number }>;

        let restante = item.quantidade;
        for (const lote of lotes) {
          if (restante <= 0) break;
          const consumir = Math.min(restante, Number(lote.quantidade_atual));
          d.prepare(
            `UPDATE product_batches SET quantidade_atual = quantidade_atual - ? WHERE id = ?`
          ).run(consumir, lote.id);
          insMov.run(
            item.productId,
            lote.id,
            consumir,
            input.saleId,
            itemId,
            'Venda (FEFO)',
            ts
          );
          restante -= consumir;
        }
        if (item.tipoVenda === 'UN' && restante === item.quantidade) {
          insMov.run(item.productId, null, item.quantidade, input.saleId, itemId, 'Venda', ts);
        }

        // Atualiza estoque materializado
        d.prepare(
          'UPDATE products SET estoque_atual = estoque_atual - ?, atualizado_em = ? WHERE id = ?'
        ).run(item.quantidade, ts, item.productId);
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Alter Sale', 'Sale', ?, ?, ?)`
      ).run(input.operador, input.saleId, JSON.stringify({ total }), ts);

      return ok(mapSaleRow(d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId)));
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao alterar venda');
  }
}

/**
 * Cancela uma venda inteira. Devolve estoque remanescente aos lotes.
 * Financeiro: cancela contas a receber vinculadas.
 */
export interface CancelarVendaInput {
  saleId: string;
  idempotencyKey: string;
  motivo: string;
  operador: string;
}

export function cancelarVenda(input: CancelarVendaInput): Result<Sale> {
  const db = getDb();

  try {
    return withTransaction(db, (d) => {
      const venda = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId);
      if (!venda) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
      if ((venda as { status: string }).status === 'CANCELADA') {
        return fail('CONFLITO', 'Venda já cancelada');
      }

      const ts = now();
      const itens = d
        .prepare('SELECT * FROM sale_items WHERE sale_id = ?')
        .all(input.saleId) as Array<{
          id: string;
          product_id: string;
          quantidade: number;
          quantidade_estornada: number;
          tipo_venda: string;
        }>;

      // Devolve estoque remanescente
      for (const item of itens) {
        const restante = Number(item.quantidade) - Number(item.quantidade_estornada);
        if (restante > 0) {
          d.prepare(
            'UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?'
          ).run(restante, ts, item.product_id);

          const lotes = d
            .prepare(
              `SELECT id FROM product_batches WHERE product_id = ? ORDER BY recebido_em DESC LIMIT 1`
            )
            .all(item.product_id) as Array<{ id: string }>;
          if (lotes.length > 0) {
            d.prepare(
              `UPDATE product_batches SET quantidade_atual = quantidade_atual + ? WHERE id = ?`
            ).run(restante, lotes[0].id);
          }

          d.prepare(
            `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id, sale_item_id, motivo, criado_em)
             VALUES (?, ?, 'ESTORNO', ?, ?, ?, 'Cancelamento de venda', ?)`
          ).run(
            item.product_id,
            lotes.length > 0 ? lotes[0].id : null,
            restante,
            input.saleId,
            item.id,
            ts
          );
        }
      }

      // Cancela financeiro vinculado
      d.prepare(
        `UPDATE finance_entries SET status = 'CANCELADA', quitado_em = ?, atualizado_em = ?
         WHERE sale_id = ? AND status = 'ABERTA'`
      ).run(ts, ts, input.saleId);

      d.prepare(
        `UPDATE sales SET status = 'CANCELADA', cancelado_em = ?, motivo_cancelamento = ?, atualizado_em = ?
         WHERE id = ?`
      ).run(ts, input.motivo, ts, input.saleId);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Cancel Sale', 'Sale', ?, ?, ?)`
      ).run(input.operador, input.saleId, JSON.stringify({ motivo: input.motivo }), ts);

      return ok(mapSaleRow(d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId)));
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao cancelar venda');
  }
}

/**
 * Estorno parcial de itens de uma venda.
 * quantidade <= quantidade_remancente (quantidade - quantidade_estornada).
 */
export interface EstornarItensInput {
  saleId: string;
  idempotencyKey: string;
  itens: { saleItemId: string; quantidade: number }[];
  motivo: string;
  operador: string;
}

export function estornarItens(input: EstornarItensInput): Result<Sale> {
  const db = getDb();

  try {
    return withTransaction(db, (d) => {
      const venda = d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId);
      if (!venda) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
      const status = (venda as { status: string }).status;
      if (status === 'CANCELADA') {
        return fail('CONFLITO', 'Venda já cancelada não pode ter estorno parcial');
      }

      const ts = now();
      let valorTotalDevolvido = 0;

      for (const estorno of input.itens) {
        if (estorno.quantidade <= 0) {
          return fail('VALIDACAO', 'Quantidade de estorno deve ser maior que zero');
        }

        const item = d
          .prepare('SELECT * FROM sale_items WHERE id = ? AND sale_id = ?')
          .get(estorno.saleItemId, input.saleId) as DbRow;
        if (!item) {
          return fail('NAO_ENCONTRADO', 'Item de venda não encontrado');
        }

        const quantidade = Number(item.quantidade);
        const jaEstornado = Number(item.quantidade_estornada);
        const remanescente = quantidade - jaEstornado;

        if (estorno.quantidade > remanescente) {
          return fail(
            'ESTORNO_EXCEDE_QUANTIDADE',
            `Estorno excede quantidade restante do item (máximo ${remanescente})`
          );
        }

        // Atualiza quantidade_estornada no item
        d.prepare(
          'UPDATE sale_items SET quantidade_estornada = quantidade_estornada + ? WHERE id = ?'
        ).run(estorno.quantidade, estorno.saleItemId);

        // Devolve estoque ao produto
        d.prepare(
          'UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?'
        ).run(estorno.quantidade, ts, item.product_id);

        // Devolve ao lote (mais recente com saldo)
        const lotes = d
          .prepare(
            `SELECT id FROM product_batches WHERE product_id = ? ORDER BY recebido_em DESC LIMIT 1`
          )
          .all(item.product_id) as Array<{ id: string }>;
        if (lotes.length > 0) {
          d.prepare(
            `UPDATE product_batches SET quantidade_atual = quantidade_atual + ? WHERE id = ?`
          ).run(estorno.quantidade, lotes[0].id);
        }

        d.prepare(
          `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, sale_id, sale_item_id, motivo, criado_em)
           VALUES (?, ?, 'ESTORNO', ?, ?, ?, 'Estorno parcial', ?)`
        ).run(
          item.product_id,
          lotes.length > 0 ? lotes[0].id : null,
          estorno.quantidade,
          input.saleId,
          estorno.saleItemId,
          ts
        );

        // Valor devolvido (proporcional ao preço unitário)
        const precoUnitario = Number(item.preco_centavos);
        valorTotalDevolvido += estorno.quantidade * precoUnitario;

        // Registro de devolução
        d.prepare(
          `INSERT INTO sale_returns (id, sale_id, sale_item_id, quantidade, valor_centavos, motivo, idempotency_key, criado_em)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          `ret-${Date.now()}`,
          input.saleId,
          estorno.saleItemId,
          estorno.quantidade,
          estorno.quantidade * precoUnitario,
          input.motivo,
          `${input.idempotencyKey}-${estorno.saleItemId}`,
          ts
        );
      }

      // Atualiza status da venda
      const todosItens = d
        .prepare('SELECT quantidade, quantidade_estornada FROM sale_items WHERE sale_id = ?')
        .all(input.saleId) as Array<{ quantidade: number; quantidade_estornada: number }>;

      let novoStatus = status;
      const tudoEstornado = todosItens.every(
        (i) => i.quantidade_estornada >= i.quantidade
      );
      if (tudoEstornado) {
        novoStatus = 'CANCELADA';
      } else {
        novoStatus = 'ESTORNO_PARCIAL';
      }

      d.prepare(
        `UPDATE sales SET status = ?, atualizado_em = ?
         WHERE id = ?`
      ).run(novoStatus, ts, input.saleId);

      // Ajuste financeiro: se dinheiro e sessão, registra estorno no caixa
      if ((venda as { forma_pagamento: string }).forma_pagamento === 'DINHEIRO') {
        const sessao = d
          .prepare('SELECT id, status FROM cash_sessions WHERE status = ?')
          .get('ABERTO') as { id: string; status: string } | undefined;
        if (sessao) {
          d.prepare(
            `INSERT INTO cash_movements (id, session_id, tipo, valor_centavos, sale_id, motivo, criado_em)
             VALUES (?, ?, 'ESTORNO', ?, ?, ?, ?)`
          ).run(
            `cm-${Date.now()}`,
            sessao.id,
            valorTotalDevolvido,
            input.saleId,
            'Estorno parcial de venda',
            ts
          );
        }
      }

      // Cancela contas a receber proporcionais? Simplifica: cancela se tudo estornado
      if (novoStatus === 'CANCELADA') {
        d.prepare(
          `UPDATE finance_entries SET status = 'CANCELADA', quitado_em = ?, atualizado_em = ?
           WHERE sale_id = ? AND status = 'ABERTA'`
        ).run(ts, ts, input.saleId);
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Partial Return', 'Sale', ?, ?, ?)`
      ).run(input.operador, input.saleId, JSON.stringify({ valorDevolvido: valorTotalDevolvido }), ts);

      return ok(mapSaleRow(d.prepare('SELECT * FROM sales WHERE id = ?').get(input.saleId)));
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao estornar itens');
  }
}

/* ── Consultas ────────────────────────────────────────────────── */

export function getSaleById(id: string): Sale | undefined {
  const db = getDb();
  const row = db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
  if (!row) return undefined;
  return mapSaleRow(row);
}

export function getSaleByNumero(numero: string): Sale | undefined {
  const db = getDb();
  const row = db.prepare('SELECT * FROM sales WHERE numero = ?').get(numero);
  if (!row) return undefined;
  return mapSaleRow(row);
}

export function listSales(limite = 50): Sale[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM sales ORDER BY criado_em DESC LIMIT ?`
    )
    .all(limite);
  return rows.map(mapSaleRow);
}

export function listSaleItems(saleId: string): SaleItem[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM sale_items WHERE sale_id = ?')
    .all(saleId);
  return rows.map(mapSaleItemRow);
}
