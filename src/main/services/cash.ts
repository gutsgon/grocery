/**
 * Serviço de Caixa (turno de caixa/gaveta) — Spec 02/03.
 * Todas as escritas em transação.
 */

import Database from 'better-sqlite3';
import { getDb, withTransaction } from '../db/db';
import type { CashSession } from '../../types';
import { Result, ok, fail } from '../../lib/result';

const now = () => new Date().toISOString();

function mapSession(row: any): CashSession {
  return {
    id: row.id,
    operador: row.operador,
    abertoEm: row.aberto_em,
    fechadoEm: row.fechado_em || undefined,
    aberturaCentavos: row.abertura_centavos,
    fechamentoCentavos: row.fechamento_centavos || undefined,
    esperadoCentavos: row.esperado_centavos || undefined,
    diferencaCentavos: row.diferenca_centavos || undefined,
    status: row.status,
    observacao: row.observacao || undefined,
  };
}

export interface AbrirCaixaInput {
  operador: string;
  aberturaCentavos: number;
}

export function abrirCaixa(input: AbrirCaixaInput): Result<CashSession> {
  const db = getDb();

  if (input.aberturaCentavos < 0) {
    return fail('VALIDACAO', 'Valor de abertura não pode ser negativo');
  }

  // Não permite duas sessões abertas simultâneas
  const aberta = db
    .prepare("SELECT id FROM cash_sessions WHERE status = 'ABERTO'")
    .get() as { id: string } | undefined;
  if (aberta) {
    return fail('CONFLITO', 'Já existe uma sessão de caixa aberta');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();
      const id = `shift-${Date.now()}`;

      d.prepare(
        `INSERT INTO cash_sessions (id, operador, aberto_em, abertura_centavos, status, criado_em)
         VALUES (?, ?, ?, ?, 'ABERTO', ?)`
      ).run(id, input.operador, ts, input.aberturaCentavos, ts);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Open Cash Session', 'CashSession', ?, ?, ?)`
      ).run(input.operador, id, JSON.stringify({ abertura: input.aberturaCentavos }), ts);

      return ok(mapSession(d.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(id)));
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao abrir caixa');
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

  try {
    return withTransaction(db, (d) => {
      const sessao = d
        .prepare("SELECT * FROM cash_sessions WHERE status = 'ABERTO'")
        .get() as CashSession | undefined;
      if (!sessao) return fail('CAIXA_FECHADO', 'Nenhuma sessão de caixa aberta');

      const ts = now();
      const esperado = calcularEsperadoCentavos(d, sessao.id);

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
      ).run(input.operador, sessao.id, JSON.stringify({ fechamento: input.fechamentoCentavos, diferenca: input.diferencaCentavos }), ts);

      return ok(mapSession(d.prepare('SELECT * FROM cash_sessions WHERE id = ?').get(sessao.id)));
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro ao fechar caixa');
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

  if (input.valorCentavos <= 0) {
    return fail('VALIDACAO', 'Valor deve ser maior que zero');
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
      ).run(
        `cm-${Date.now()}`,
        sessao.id,
        input.tipo,
        input.valorCentavos,
        input.motivo,
        ts
      );

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Cash Movement', 'CashMovement', null, ?, ?)`
      ).run(input.operador, JSON.stringify({ tipo: input.tipo, valor: input.valorCentavos }), ts);

      return ok(undefined);
    });
  } catch (error: any) {
    return fail('DB', error?.message || 'Erro no movimento de caixa');
  }
}

export function getSessaoAtual(): CashSession | undefined {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM cash_sessions WHERE status = 'ABERTO'")
    .get() as CashSession | undefined;
  if (!row) return undefined;
  return mapSession(row);
}

export function listSessoes(limite = 20): CashSession[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM cash_sessions ORDER BY aberto_em DESC LIMIT ?')
    .all(limite);
  return rows.map(mapSession);
}

export interface MovimentoCaixaResumo {
  entradasCentavos: number;
  saidasCentavos: number;
  saldoCentavos: number;
}

export function calcularEsperadoCentavos(db: Database.Database, sessionId: string): number {
  const sessao = db
    .prepare('SELECT abertura_centavos FROM cash_sessions WHERE id = ?')
    .get(sessionId) as { abertura_centavos: number };
  const abertura = Number(sessao.abertura_centavos);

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

  return {
    entradasCentavos: Number(resumo.entradas || 0),
    saidasCentavos: Number(resumo.saidas || 0),
    saldoCentavos: Number(resumo.entradas || 0) - Number(resumo.saidas || 0),
  };
}
