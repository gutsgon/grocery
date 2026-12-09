/**
 * Serviço Financeiro (Spec 05) — contas a pagar e a receber.
 * Transações atômicas, idempotência via `finance_entries.idempotency_key`
 * (UNIQUE) e `idempotency_keys` para a quitação.
 */

import Database from 'better-sqlite3';
import { getDb, withTransaction } from '../db/db';
import type { Expense } from '../../types';
import { Result, ok, fail } from '../../lib/result';
import { hojeLocalISO } from '../../lib/data-local';
import { ESCOPO_FINANCEIRO_QUITAR, chaveRegistrada, registrarChave } from './idempotencia';

const now = () => new Date().toISOString();

type DbRow = Record<string, unknown>;

function mapEntry(row: DbRow): Expense {
  return {
    id: String(row.id),
    tipo: row.tipo as Expense['tipo'],
    descricao: String(row.descricao),
    categoria: row.categoria ? String(row.categoria) : undefined,
    contraparte: row.contraparte ? String(row.contraparte) : undefined,
    valorCentavos: Number(row.valor_centavos),
    vencimento: String(row.vencimento),
    status: row.status as Expense['status'],
    quitadoEm: row.quitado_em ? String(row.quitado_em) : undefined,
    saleId: row.sale_id ? String(row.sale_id) : undefined,
    idempotencyKey: String(row.idempotency_key),
    criadoEm: String(row.criado_em),
    atualizadoEm: String(row.atualizado_em),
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

  const rows = db.prepare(sql).all(params) as DbRow[];
  return rows.map(mapEntry);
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

  if (!input.descricao?.trim()) {
    return fail('VALIDACAO', 'Descrição é obrigatória');
  }
  if (!Number.isInteger(input.valorCentavos) || input.valorCentavos <= 0) {
    return fail('VALIDACAO', 'Valor deve ser um inteiro maior que zero (centavos)');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.vencimento)) {
    return fail('VALIDACAO', 'Vencimento deve estar no formato YYYY-MM-DD');
  }
  if (input.tipo !== 'PAGAR' && input.tipo !== 'RECEBER') {
    return fail('VALIDACAO', 'Tipo inválido (PAGAR ou RECEBER)');
  }
  if (!input.idempotencyKey?.trim()) {
    return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      // Replay
      const existente = d
        .prepare('SELECT * FROM finance_entries WHERE idempotency_key = ?')
        .get(input.idempotencyKey) as DbRow | undefined;
      if (existente) {
        return ok(mapEntry(existente));
      }

      const id = crypto.randomUUID();
      d.prepare(
        `INSERT INTO finance_entries (id, tipo, descricao, categoria, contraparte,
          valor_centavos, vencimento, status, sale_id, idempotency_key, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ABERTA', ?, ?, ?, ?)`
      ).run(
        id,
        input.tipo,
        input.descricao.trim(),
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
      ).run('Sistema', id, JSON.stringify({ tipo: input.tipo, valor: input.valorCentavos }), ts);

      return ok(mapEntry(d.prepare('SELECT * FROM finance_entries WHERE id = ?').get(id) as DbRow));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao salvar conta');
  }
}

export interface QuitarFinanceiroInput {
  id: string;
  idempotencyKey: string;
  valorCentavos: number;
  formaPagamento?: 'DINHEIRO' | 'PIX' | 'CARTAO';
  operador: string;
}

export function quitarFinanceiro(input: QuitarFinanceiroInput): Result<Expense> {
  const db = getDb();

  if (!input.id) return fail('VALIDACAO', 'Conta é obrigatória');
  if (!input.idempotencyKey?.trim()) return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  if (!input.operador?.trim()) return fail('VALIDACAO', 'Operador é obrigatório');

  try {
    return withTransaction(db, (d) => {
      const ts = now();
      const escopoChave = `${ESCOPO_FINANCEIRO_QUITAR}:${input.id}`;

      // Replay: mesma chave → devolve o estado atual sem repetir efeitos
      if (chaveRegistrada(d, escopoChave, input.idempotencyKey)) {
        const atual = d.prepare('SELECT * FROM finance_entries WHERE id = ?').get(input.id) as DbRow | undefined;
        if (!atual) return fail('NAO_ENCONTRADO', 'Conta não encontrada');
        return ok(mapEntry(atual));
      }

      const entry = d.prepare('SELECT * FROM finance_entries WHERE id = ?').get(input.id) as DbRow | undefined;
      if (!entry) return fail('NAO_ENCONTRADO', 'Conta não encontrada');
      if (entry.status === 'QUITADA') {
        return fail('CONFLITO', 'Conta já quitada');
      }
      if (entry.status === 'CANCELADA') {
        return fail('CONFLITO', 'Conta cancelada não pode ser quitada');
      }

      const valorPagar = input.valorCentavos > 0 ? input.valorCentavos : Number(entry.valor_centavos);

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
            crypto.randomUUID(),
            sessao.id,
            valorPagar,
            null,
            `Quitação: ${String(entry.descricao)}`,
            ts
          );
        }
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Pay Finance Entry', 'FinanceEntry', ?, ?, ?)`
      ).run(input.operador.trim(), input.id, JSON.stringify({ valor: valorPagar }), ts);

      registrarChave(d, escopoChave, input.idempotencyKey, input.id, ts);

      return ok(mapEntry(d.prepare('SELECT * FROM finance_entries WHERE id = ?').get(input.id) as DbRow));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao quitar conta');
  }
}

export function cancelarFinanceiro(id: string, motivo: string, ator: string): Result<void> {
  const db = getDb();

  if (!id) return fail('VALIDACAO', 'Conta é obrigatória');
  if (!motivo?.trim()) return fail('VALIDACAO', 'Motivo é obrigatório');
  if (!ator?.trim()) return fail('VALIDACAO', 'Responsável é obrigatório');

  try {
    return withTransaction(db, (d) => {
      const entry = d.prepare('SELECT * FROM finance_entries WHERE id = ?').get(id) as DbRow | undefined;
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
      ).run(ator.trim(), id, JSON.stringify({ motivo: motivo.trim() }), ts);

      return ok(undefined);
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao cancelar conta');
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
  const hoje = hojeLocalISO();

  const vendasHoje = db
    .prepare(
      `SELECT COALESCE(SUM(total_centavos), 0) AS total
       FROM sales
       WHERE status = 'CONFIRMADA' AND date(criado_em, 'localtime') = ?`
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
    .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
    .get() as { id: string } | undefined;

  let caixaAtual = 0;
  if (sessao) {
    caixaAtual = calcularEsperadoCaixa(db, sessao.id);
  }

  return {
    vendasHojeCentavos,
    aReceberCentavos,
    aPagarCentavos,
    saldoPrevistoCentavos: aReceberCentavos - aPagarCentavos + caixaAtual,
    caixaAtualCentavos: caixaAtual,
  };
}

/** Saldo em caixa da sessão aberta (abertura + entradas - saídas). */
export function calcularEsperadoCaixa(db: Database.Database, sessionId: string): number {
  const sessao = db
    .prepare('SELECT abertura_centavos FROM cash_sessions WHERE id = ?')
    .get(sessionId) as { abertura_centavos: number } | undefined;
  const abertura = Number(sessao?.abertura_centavos ?? 0);

  const resumo = db
    .prepare(
      `SELECT
         SUM(CASE WHEN tipo IN ('VENDA','SUPRIMENTO') THEN valor_centavos ELSE 0 END) AS entradas,
         SUM(CASE WHEN tipo IN ('SANGRIA','ESTORNO') THEN valor_centavos ELSE 0 END) AS saidas
       FROM cash_movements WHERE session_id = ?`
    )
    .get(sessionId) as { entradas: number | null; saidas: number | null };

  return abertura + Number(resumo.entradas || 0) - Number(resumo.saidas || 0);
}

/** Data local (YYYY-MM-DD) de hoje + N dias — usada nos vencimentos. */
function localMaisDias(dias: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + dias);
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mes}-${dia}`;
}

export function listProximasMovimentacoes(dias = 7): Expense[] {
  const db = getDb();
  const hoje = hojeLocalISO();
  const limite = localMaisDias(dias);

  const rows = db
    .prepare(
      `SELECT * FROM finance_entries
       WHERE status = 'ABERTA' AND vencimento BETWEEN ? AND ?
       ORDER BY vencimento ASC`
    )
    .all(hoje, limite) as DbRow[];
  return rows.map(mapEntry);
}
