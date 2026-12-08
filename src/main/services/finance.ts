/**
 * Serviço Financeiro (Spec 05) — contas a pagar e a receber.
 * Transações atômicas, idempotência via idempotency_key UNIQUE.
 */

import Database from 'better-sqlite3';
import { getDb, withTransaction } from '../db/db';
import type { Expense } from '../../types';
import { Result, ok, fail } from '../../lib/result';

const now = () => new Date().toISOString();

function mapEntry(row: any): Expense {
  return {
    id: row.id,
    tipo: row.tipo,
    descricao: row.descricao,
    categoria: row.categoria || undefined,
    contraparte: row.contraparte || undefined,
    valorCentavos: row.valor_centavos,
    vencimento: row.vencimento,
    status: row.status,
    quitadoEm: row.quitado_em || undefined,
    saleId: row.sale_id || undefined,
    idempotencyKey: row.idempotency_key,
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
  };
}

export interface FinanceiroFiltro {
  tipo?: 'PAGAR' | 'RECEBER';
  status?: 'ABERTA' | 'QUITADA' | 'CANCELADA';
}

export function listFinanceiro(filtro: FinanceiroFiltro = {}): Expense[] {
  const db = getDb();
  let sql = 'SELECT * FROM finance_entries WHERE 1=1';
  const params: unknown[] = [];

  if (filtro.tipo) {
    sql += ' AND tipo = ?';
    params.push(filtro.tipo);
  }
  if (filtro.status) {
    sql += ' AND status = ?';
    params.push(filtro.status);
  }
  sql += ' ORDER BY vencimento ASC, criado_em DESC';

  return db.prepare(sql).all(params) as Expense[];
}

export interface SalvarFinanceiroInput {
  tipo: 'PAGAR' | 'RECEBER';
  descricao: string;
  categoria?: string;
  contraparte?: string;
  valorCentavos: number;
  vencimento: string; // YYYY-MM-DD
  saleId?: string;
  idempotencyKey: string;
}

export function salvarFinanceiro(input: SalvarFinanceiroInput): Result<Expense> {
  const db = getDb();

  if (!input.descricao.trim()) {
    return fail('VALIDACAO', 'Descrição é obrigatória');
  }
  if (input.valorCentavos <= 0) {
    return fail('VALIDACAO', 'Valor deve ser maior que zero');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      // Idempotência
      const existente = d
        .prepare('SELECT id FROM finance_entries WHERE idempotency_key = ?')
        .get(input.idempotencyKey);
      if (existente) {
        const row = d
          .prepare('SELECT * FROM finance_entries WHERE id = ?')
          .get((existente as { id: string }).id);
        return ok(mapEntry(row));
      }

      const id = `fin-${Date.now()}`;
      d.prepare(
        `INSERT INTO finance_entries (id, tipo, descricao, categoria, contraparte,
          valor_centavos, vencimento, status, sale_id, idempotency_key, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ABERTA', ?, ?, ?, ?)`
      ).run(
        id,
        input.tipo,
        input.descricao,
        input.categoria ?? null,
        input.contraparte ?? null,
        input.valorCentavos,
        input.vencimento,
        input.saleId ?? null,
        input.idempotencyKey,
        ts,
        ts
      );

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Create Finance Entry', 'FinanceEntry', ?, ?, ?)`
      ).run('Sistema', id, JSON.stringify(input), ts);

      return ok(mapEntry(d.prepare('SELECT * FROM finance_entries WHERE id = ?').get(id)));
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao salvar conta');
  }
}

export interface QuitarFinanceiroInput {
  id: string;
  idempotencyKey: string;
  valorCentavos: number; // valor pago (pode ser parcial? v1: total)
  formaPagamento?: 'DINHEIRO' | 'PIX' | 'CARTAO';
  operador: string;
}

export function quitarFinanceiro(input: QuitarFinanceiroInput): Result<Expense> {
  const db = getDb();

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      const entry = d
        .prepare('SELECT * FROM finance_entries WHERE id = ?')
        .get(input.id) as Expense | undefined;
      if (!entry) return fail('NAO_ENCONTRADO', 'Conta não encontrada');
      if (entry.status === 'QUITADA') {
        return fail('CONFLITO', 'Conta já quitada');
      }
      if (entry.status === 'CANCELADA') {
        return fail('CONFLITO', 'Conta cancelada não pode ser quitada');
      }

      const valorPagar = input.valorCentavos <= 0 ? entry.valorCentavos : input.valorCentavos;

      // Idempotência da quitação (duplo clique não duplica)
      const jaQuitada = d
        .prepare(
          `SELECT id FROM cash_movements WHERE sale_id = ? AND tipo = 'VENDA' AND motivo LIKE ?`
        )
        .get(`fin:${entry.id}`, `%quitação%`);
      if (jaQuitada) {
        return ok(mapEntry(entry));
      }

      d.prepare(
        `UPDATE finance_entries SET status = 'QUITADA', quitado_em = ?, atualizado_em = ?
         WHERE id = ?`
      ).run(ts, ts, input.id);

      // Se dinheiro e sessão aberta, registra no caixa
      if (input.formaPagamento === 'DINHEIRO') {
        const sessao = d
          .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
          .get() as { id: string } | undefined;
        if (sessao) {
          d.prepare(
            `INSERT INTO cash_movements (id, session_id, tipo, valor_centavos, sale_id, motivo, criado_em)
             VALUES (?, ?, 'VENDA', ?, ?, ?, ?)`
          ).run(
            `cm-${Date.now()}`,
            sessao.id,
            valorPagar,
            `fin:${entry.id}`,
            `Quitação: ${entry.descricao}`,
            ts
          );
        }
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Pay Finance Entry', 'FinanceEntry', ?, ?, ?)`
      ).run(input.operador, entry.id, JSON.stringify({ valor: valorPagar }), ts);

      return ok(mapEntry(d.prepare('SELECT * FROM finance_entries WHERE id = ?').get(input.id)));
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao quitar conta');
  }
}

export function cancelarFinanceiro(id: string, motivo: string, ator: string): Result<void> {
  const db = getDb();

  try {
    return withTransaction(db, (d) => {
      const entry = d
        .prepare('SELECT * FROM finance_entries WHERE id = ?')
        .get(id) as Expense | undefined;
      if (!entry) return fail('NAO_ENCONTRADO', 'Conta não encontrada');
      if (entry.status !== 'ABERTA') {
        return fail('CONFLITO', 'Somente contas abertas podem ser canceladas');
      }

      const ts = now();
      d.prepare(
        `UPDATE finance_entries SET status = 'CANCELADA', atualizado_em = ?
         WHERE id = ?`
      ).run(ts, id);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Cancel Finance Entry', 'FinanceEntry', ?, ?, ?)`
      ).run(ator, id, JSON.stringify({ motivo }), ts);

      return ok(undefined);
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao cancelar conta');
  }
}

export interface ResumoFinanceiro {
  vendasHojeCentavos: number;
  aReceberCentavos: number;
  aPagarCentavos: number;
  saldoPrevistoCentavos: number;
  caixaAtualCentavos: number;
}

export function getResumoFinanceiro(): ResumoFinanceiro {
  const db = getDb();
  const hoje = new Date().toISOString().split('T')[0];

  const vendasHoje = db
    .prepare(
      `SELECT COALESCE(SUM(total_centavos), 0) AS total
       FROM sales
       WHERE status = 'CONFIRMADA' AND date(criado_em) = ?`
    )
    .get(hoje) as { total: number };
  const vendasHojeCentavos = Number(vendasHoje.total);

  const aReceber = db
    .prepare(
      `SELECT COALESCE(SUM(valor_centavos), 0) AS total
       FROM finance_entries
       WHERE tipo = 'RECEBER' AND status = 'ABERTA'`
    )
    .get() as { total: number };
  const aReceberCentavos = Number(aReceber.total);

  const aPagar = db
    .prepare(
      `SELECT COALESCE(SUM(valor_centavos), 0) AS total
       FROM finance_entries
       WHERE tipo = 'PAGAR' AND status = 'ABERTA'`
    )
    .get() as { total: number };
  const aPagarCentavos = Number(aPagar.total);

  const sessao = db
    .prepare("SELECT abertura_centavos FROM cash_sessions WHERE status = 'ABERTO'")
    .get() as { abertura_centavos: number } | undefined;
  const abertura = sessao ? Number(sessao.abertura_centavos) : 0;
  const resumoCaixa = db
    .prepare(
      `SELECT
         SUM(CASE WHEN tipo IN ('VENDA','SUPRIMENTO') THEN valor_centavos ELSE 0 END) AS entradas,
         SUM(CASE WHEN tipo IN ('SANGRIA','ESTORNO') THEN valor_centavos ELSE 0 END) AS saidas
       FROM cash_movements`
    )
    .get() as { entradas: number | null; saidas: number | null };
  const caixaAtual = abertura + Number(resumoCaixa.entradas || 0) - Number(resumoCaixa.saidas || 0);

  return {
    vendasHojeCentavos,
    aReceberCentavos,
    aPagarCentavos,
    saldoPrevistoCentavos: aReceberCentavos - aPagarCentavos + caixaAtual,
    caixaAtualCentavos: caixaAtual,
  };
}

export function listProximasMovimentacoes(dias = 7): Expense[] {
  const db = getDb();
  const hoje = new Date().toISOString().split('T')[0];
  const limite = new Date(Date.now() + dias * 24 * 60 * 60 * 1000)
    .toISOString()
    .split('T')[0];

  return db
    .prepare(
      `SELECT * FROM finance_entries
       WHERE status = 'ABERTA' AND vencimento BETWEEN ? AND ?
       ORDER BY vencimento ASC`
    )
    .all(hoje, limite) as Expense[];
}
