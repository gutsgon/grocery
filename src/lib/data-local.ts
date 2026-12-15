/**
 * Datas locais do Empório.
 *
 * O banco grava instantes em ISO-8601 UTC (`new Date().toISOString()`), mas as
 * regras de negócio do dia (numeração de venda, validade, dedupe diário,
 * vencimentos) usam o **dia local** da loja. Sem essa separação, uma venda
 * feita às 21h em São Paulo (UTC-3) cairia no dia seguinte da numeração.
 */

/** Data local no formato YYYY-MM-DD (usada em contadores, dedupe e vencimentos). */
export function hojeLocalISO(): string {
  const d = new Date();
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const dia = String(d.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

/** Data local compacta YYYYMMDD (usada na numeração de venda). */
export function hojeLocalCompacto(): string {
  return hojeLocalISO().replace(/-/g, '');
}

/** Data local compacta no padrão brasileiro DDMMAAAA para códigos visíveis. */
export function hojeLocalCompactoBR(): string {
  const [ano, mes, dia] = hojeLocalISO().split('-');
  return `${dia}${mes}${ano}`;
}

/**
 * Diferença em dias inteiros entre hoje (local) e uma data YYYY-MM-DD.
 * Negativo = a data já passou.
 */
export function diasAte(dateISO: string, referenciaLocalISO = hojeLocalISO()): number {
  const alvo = Date.parse(`${dateISO}T00:00:00`);
  const base = Date.parse(`${referenciaLocalISO}T00:00:00`);
  if (Number.isNaN(alvo) || Number.isNaN(base)) return Number.POSITIVE_INFINITY;
  return Math.round((alvo - base) / (1000 * 60 * 60 * 24));
}

/** Valida uma data no formato YYYY-MM-DD (sem validar calendário). */
export function ehDataISO(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}
