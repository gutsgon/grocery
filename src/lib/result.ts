/**
 * Resultado padronizado para camadas de domínio e IPC.
 * Evita try/catch espalhados e mensagens de erro inconsistentes.
 */

export type ErrorCode =
  | 'VALIDACAO'
  | 'NAO_ENCONTRADO'
  | 'ESTOQUE_INSUFICIENTE'
  | 'VENDA_NAO_ALTERAVEL'
  | 'ESTORNO_EXCEDE_QUANTIDADE'
  | 'CAIXA_FECHADO'
  | 'CONFLITO'
  | 'LOTE_VENCIDO'
  | 'LOTE_INCONSISTENTE'
  | 'DB'
  | 'INTERNO';

export interface ErrorInfo {
  code: ErrorCode;
  message: string;
  details?: unknown;
}

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: ErrorInfo };

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function fail<T>(code: ErrorCode, message: string, details?: unknown): Result<T> {
  return { ok: false, error: { code, message, details } };
}

export function isOk<T>(r: Result<T>): r is { ok: true; data: T } {
  return r.ok === true;
}

export function isFail<T>(r: Result<T>): r is { ok: false; error: ErrorInfo } {
  return r.ok === false;
}
