/**
 * Validação de payload na fronteira IPC (Spec 02 — §8).
 *
 * Regras:
 * - Nenhum `as any` cego: todo payload vindo do renderer é `unknown` e
 *   passa por um parser explícito que LANÇA `PayloadInvalidoError`.
 * - Limites: strings gigantes são rejeitadas, números precisam ser finitos,
 *   arrays têm tamanho máximo (500 itens).
 * - Nada de segredo em log: as mensagens são genéricas e nunca ecoam o payload.
 */

/** Erro de validação de payload (vira `Result.ok = false` com code VALIDACAO). */
export class PayloadInvalidoError extends Error {
  readonly code = 'VALIDACAO' as const;

  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'PayloadInvalidoError';
  }
}

export const LIMITE_ITENS = 500;
export const LIMITE_TEXTO = 500;
export const LIMITE_TEXTO_LONGO = 2_000;

export type Objeto = Record<string, unknown>;

export function exigirObjeto(valor: unknown, campo = 'payload'): Objeto {
  if (typeof valor !== 'object' || valor === null || Array.isArray(valor)) {
    throw new PayloadInvalidoError(`${campo} inválido: esperado um objeto`);
  }
  return valor as Objeto;
}

function chavePresente(obj: Objeto, chave: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, chave) && obj[chave] !== undefined;
}

export function textoObrigatorio(
  obj: Objeto,
  chave: string,
  opts: { max?: number; min?: number } = {}
): string {
  const max = opts.max ?? LIMITE_TEXTO;
  const min = opts.min ?? 1;
  const valor = obj[chave];
  if (typeof valor !== 'string') {
    throw new PayloadInvalidoError(`${chave} é obrigatório (texto)`);
  }
  const trimmed = valor.trim();
  if (trimmed.length < min) {
    throw new PayloadInvalidoError(`${chave} não pode ficar vazio`);
  }
  if (trimmed.length > max) {
    throw new PayloadInvalidoError(`${chave} excede o limite de ${max} caracteres`);
  }
  return trimmed;
}

export function textoOpcional(
  obj: Objeto,
  chave: string,
  opts: { max?: number } = {}
): string | undefined {
  if (!chavePresente(obj, chave)) return undefined;
  const max = opts.max ?? LIMITE_TEXTO;
  const valor = obj[chave];
  if (valor === null) return undefined;
  if (typeof valor !== 'string') {
    throw new PayloadInvalidoError(`${chave} deve ser texto`);
  }
  const trimmed = valor.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > max) {
    throw new PayloadInvalidoError(`${chave} excede o limite de ${max} caracteres`);
  }
  return trimmed;
}

export function inteiroObrigatorio(
  obj: Objeto,
  chave: string,
  opts: { min?: number; max?: number } = {}
): number {
  const valor = obj[chave];
  if (typeof valor !== 'number' || !Number.isFinite(valor)) {
    throw new PayloadInvalidoError(`${chave} é obrigatório (número)`);
  }
  if (!Number.isInteger(valor)) {
    throw new PayloadInvalidoError(`${chave} deve ser um número inteiro`);
  }
  if (opts.min !== undefined && valor < opts.min) {
    throw new PayloadInvalidoError(`${chave} deve ser >= ${opts.min}`);
  }
  if (opts.max !== undefined && valor > opts.max) {
    throw new PayloadInvalidoError(`${chave} deve ser <= ${opts.max}`);
  }
  return valor;
}

export function inteiroOpcional(
  obj: Objeto,
  chave: string,
  opts: { min?: number; max?: number } = {}
): number | undefined {
  if (!chavePresente(obj, chave) || obj[chave] === null) return undefined;
  return inteiroObrigatorio(obj, chave, opts);
}

export function booleanoOpcional(obj: Objeto, chave: string): boolean | undefined {
  if (!chavePresente(obj, chave) || obj[chave] === null) return undefined;
  const valor = obj[chave];
  if (typeof valor !== 'boolean') {
    throw new PayloadInvalidoError(`${chave} deve ser verdadeiro/falso`);
  }
  return valor;
}

export function enumObrigatorio<T extends string>(
  obj: Objeto,
  chave: string,
  valores: readonly T[]
): T {
  const valor = obj[chave];
  if (typeof valor !== 'string' || !valores.includes(valor as T)) {
    throw new PayloadInvalidoError(`${chave} inválido: esperado ${valores.join(' | ')}`);
  }
  return valor as T;
}

export function enumOpcional<T extends string>(
  obj: Objeto,
  chave: string,
  valores: readonly T[]
): T | undefined {
  if (!chavePresente(obj, chave) || obj[chave] === null) return undefined;
  return enumObrigatorio(obj, chave, valores);
}

export function arrayObrigatorio<T>(
  obj: Objeto,
  chave: string,
  parseItem: (valor: unknown, indice: number) => T,
  max = LIMITE_ITENS
): T[] {
  const valor = obj[chave];
  if (!Array.isArray(valor)) {
    throw new PayloadInvalidoError(`${chave} é obrigatório (lista)`);
  }
  if (valor.length === 0) {
    throw new PayloadInvalidoError(`${chave} não pode ficar vazio`);
  }
  if (valor.length > max) {
    throw new PayloadInvalidoError(`${chave} excede o limite de ${max} itens`);
  }
  return valor.map((item, indice) => parseItem(item, indice));
}

/** Data ISO curta (YYYY-MM-DD) — usada em vencimento/validade. */
export function dataISO(valor: unknown, campo: string): string {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    throw new PayloadInvalidoError(`${campo} deve estar no formato YYYY-MM-DD`);
  }
  return valor;
}

export function dataISOOpcional(obj: Objeto, chave: string): string | undefined {
  if (!chavePresente(obj, chave) || obj[chave] === null) return undefined;
  return dataISO(obj[chave], chave);
}
