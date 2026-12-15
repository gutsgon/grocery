/**
 * Registro genérico de chaves de idempotência (migration v2).
 *
 * Operações que já possuem coluna `idempotency_key` própria
 * (`sales`, `finance_entries`, `sale_returns`) continuam usando a coluna.
 * Para as demais (entrada de estoque, alteração/cancelamento/estorno de
 * venda, quitação financeira) usamos esta tabela como registro canônico.
 *
 * Regra: as funções abaixo só podem ser chamadas **dentro** de uma
 * transação (recebem o handle transacional `d`).
 */

import type Database from 'better-sqlite3';

export const ESCOPO_ESTOQUE_ENTRADA = 'estoque:entrada';
export const ESCOPO_ESTOQUE_SAIDA = 'estoque:saida';
export const ESCOPO_VENDA_ALTERAR = 'venda:alterar';
export const ESCOPO_VENDA_CANCELAR = 'venda:cancelar';
export const ESCOPO_VENDA_ESTORNAR = 'venda:estornar';
export const ESCOPO_FINANCEIRO_QUITAR = 'financeiro:quitar';

export interface ChaveRegistrada {
  escopo: string;
  chave: string;
  entidadeId?: string;
  criadoEm: string;
}

/**
 * Verifica se a chave já foi processada dentro do escopo informado.
 * Deve ser chamada dentro de uma transação.
 */
export function chaveRegistrada(
  d: Database.Database,
  escopo: string,
  chave: string
): ChaveRegistrada | undefined {
  const row = d
    .prepare(
      'SELECT escopo, chave, entidade_id, criado_em FROM idempotency_keys WHERE escopo = ? AND chave = ?'
    )
    .get(escopo, chave) as
    | { escopo: string; chave: string; entidade_id: string | null; criado_em: string }
    | undefined;

  if (!row) return undefined;
  return {
    escopo: row.escopo,
    chave: row.chave,
    entidadeId: row.entidade_id ?? undefined,
    criadoEm: row.criado_em,
  };
}

/**
 * Registra a chave como processada. Deve ser chamada dentro da mesma
 * transação que realizou os efeitos colaterais — se a transação falhar,
 * a chave também é desfeita (rollback).
 */
export function registrarChave(
  d: Database.Database,
  escopo: string,
  chave: string,
  entidadeId?: string,
  criadoEm = new Date().toISOString()
): void {
  d.prepare(
    'INSERT INTO idempotency_keys (escopo, chave, entidade_id, criado_em) VALUES (?, ?, ?, ?)'
  ).run(escopo, chave, entidadeId ?? null, criadoEm);
}
