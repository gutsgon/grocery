/**
 * Serviço de Caixa (turno de caixa/gaveta) — Spec 02/03.
 * Todas as escritas em transação.
 */

import Database from 'better-sqlite3';
import { getDb, withTransaction } from '../db/db';
import type { CashSession } from '../../types';
import { Result, ok, fail } from '../../lib/result';

const now = () => new Date().toISOString();

type DbRow = Record<string, unknown>;

function mapSession(row: DbRow): CashSession {
  return {
    id: String(row.id),
    operador: String(row.operador),
    abertoEm: String(row.aberto_em),
    fechadoEm: row.fechado_em ? String(row.fechado_em) : undefined,
    aberturaCentavos: Number(row.abertura_centavos),
    fechamentoCentavos:
      row.fechamento_centavos !== null && row.fechamento_centavos !== undefined
        ? Number(row.fechamento_centavos)
        : undefined,
    esperadoCentavos:
      row.esperado_centavos !== null && row.esperado_centavos !== undefined
        ? Number(row.esperado_centavos)
        : undefined,
    diferencaCentavos:
      row.diferenca_centavos !== null && row.diferenca_centavos !== undefined
        ? Number(row.diferenca_centavos)
        : undefined,
    status: row.status as CashSession['status'],
    observacao: row.observacao ? String(row.observacao) : undefined,
  };
}

export interface AbrirCaixaInput {
  operador: string;
  aberturaCentavos: number;
}

export function abrirCaixa(input: AbrirCaixaInput): Result<CashSession> {
  const db = getDb();

  if (!input.operador?.trim()) {
    return fail('VALIDACAO', 'Operador é obrigatório');
  }
  if (!Number.isInteger(input.aberturaCentavos) || input.aberturaCentavos < 0) {
    return fail('VALIDACAO', 'Valor de abertura deve ser um inteiro >= 0 (centavos)');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      // Não permite duas sessões abertas simultaneamente
      const aberta = d
        .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
        .get() as { id: string } | undefined;
      if (aberta) {
        return fail('CONFLITO', 'Já existe uma sessão de caixa aberta');
      }

      const id = crypto.randomUUID();

      d.prepare(
        `INSERT INTO cash_sessions (id, operador, aberto_em, abertura_centavos, status, criado_em)
         VALUES (?, ?, ?, ?, 'ABERTO', ?)`
      ).run(id, input.operador.trim(), ts, input.aberturaCentavos, ts);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Open Cash Session', 'CashSession', ?, ?, ?)`
      ).run(input.operador.trim(), id, JSON.stringify({ abertura: input.aberturaCentavos }), ts);

      return ok(mapSession(d.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(id) as DbRow));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao abrir caixa');
  }
}

export interface FecharCaixaInput {
  fechamentoCentavos: number;
  diferencaCentavos: number;
  observacao?: string;
  operador: string;
}

export function fecharCaixa(input: FecharCaixaInput): Result<CashSession> {
  const db = getDb();

  if (!Number.isInteger(input.fechamentoCentavos) || input.fechamentoCentavos < 0) {
    return fail('VALIDACAO', 'Valor de fechamento deve ser um inteiro >= 0 (centavos)');
  }
  if (!Number.isInteger(input.diferencaCentavos)) {
    return fail('VALIDACAO', 'Diferença deve ser um inteiro (centavos)');
  }
  if (!input.operador?.trim()) {
    return fail('VALIDACAO', 'Operador é obrigatório');
  }

  try {
    return withTransaction(db, (d) => {
      const sessao = d
        .prepare("SELECT * FROM cash_sessions WHERE status = 'ABERTO'")
        .get() as DbRow | undefined;
      if (!sessao) return fail('CAIXA_FECHADO', 'Nenhuma sessão de caixa aberta');

      const ts = now();
      const esperado = calcularEsperadoCentavos(d, String(sessao.id));

      d.prepare(
        `UPDATE cash_sessions SET
          fechado_em = ?, fechamento_centavos = ?, esperado_centavos = ?,
          diferenca_centavos = ?, status = 'FECHADO', observacao = ?
         WHERE id = ?`
      ).run(
        ts,
        input.fechamentoCentavos,
        esperado,
        input.diferencaCentavos,
        input.observacao ?? null,
        sessao.id
      );

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Close Cash Session', 'CashSession', ?, ?, ?)`
      ).run(
        input.operador.trim(),
        sessao.id,
        JSON.stringify({
          fechamento: input.fechamentoCentavos,
          esperado,
          diferenca: input.diferencaCentavos,
        }),
        ts
      );

      return ok(mapSession(d.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(sessao.id) as DbRow));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao fechar caixa');
  }
}

export interface CaixaMovimentoInput {
  tipo: 'SANGRIA' | 'SUPRIMENTO';
  valorCentavos: number;
  motivo: string;
  operador: string;
}

export function adicionarMovimentoCaixa(input: CaixaMovimentoInput): Result<void> {
  const db = getDb();

  if (!Number.isInteger(input.valorCentavos) || input.valorCentavos <= 0) {
    return fail('VALIDACAO', 'Valor deve ser um inteiro maior que zero (centavos)');
  }
  if (!input.motivo?.trim()) {
    return fail('VALIDACAO', 'Motivo é obrigatório');
  }
  if (!input.operador?.trim()) {
    return fail('VALIDACAO', 'Operador é obrigatório');
  }
  if (input.tipo !== 'SANGRIA' && input.tipo !== 'SUPRIMENTO') {
    return fail('VALIDACAO', 'Tipo de movimento inválido');
  }

  try {
    return withTransaction(db, (d) => {
      const sessao = d
        .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
        .get() as { id: string } | undefined;
      if (!sessao) return fail('CAIXA_FECHADO', 'Nenhuma sessão de caixa aberta');

      const ts = now();

      d.prepare(
        `INSERT INTO cash_movements (id, session_id, tipo, valor_centavos, motivo, criado_em)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), sessao.id, input.tipo, input.valorCentavos, input.motivo.trim(), ts);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Cash Movement', 'CashMovement', null, ?, ?)`
      ).run(
        input.operador.trim(),
        JSON.stringify({ tipo: input.tipo, valor: input.valorCentavos }),
        ts
      );

      return ok(undefined);
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro no movimento de caixa');
  }
}

export function getSessaoAtual(): CashSession | undefined {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM cash_sessions WHERE status = 'ABERTO'")
    .get() as DbRow | undefined;
  if (!row) return undefined;
  return mapSession(row);
}

export function listSessoes(limite = 20): CashSession[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM cash_sessions ORDER BY aberto_em DESC LIMIT ?')
    .all(limite) as DbRow[];
  return rows.map(mapSession);
}

export interface MovimentoCaixaResumo {
  entradasCentavos: number;
  saidasCentavos: number;
  saldoCentavos: number;
}

/**
 * Esperado do caixa = abertura + entradas - saídas, calculado em SQL.
 */
export function calcularEsperadoCentavos(db: Database.Database, sessionId: string): number {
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

export function getMovimentoCaixa(sessionId: string): MovimentoCaixaResumo {
  const db = getDb();
  const resumo = db
    .prepare(
      `SELECT
         SUM(CASE WHEN tipo IN ('VENDA','SUPRIMENTO') THEN valor_centavos ELSE 0 END) AS entradas,
         SUM(CASE WHEN tipo IN ('SANGRIA','ESTORNO') THEN valor_centavos ELSE 0 END) AS saidas
       FROM cash_movements WHERE session_id = ?`
    )
    .get(sessionId) as { entradas: number | null; saidas: number | null };

  const entradas = Number(resumo.entradas || 0);
  const saidas = Number(resumo.saidas || 0);
  return { entradasCentavos: entradas, saidasCentavos: saidas, saldoCentavos: entradas - saidas };
}
