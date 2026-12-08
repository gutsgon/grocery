/**
 * Formatação monetária e de datas em PT-BR / BRL.
 * Única fonte de verdade para exibição de valores financeiros.
 */

export const LOCALE = 'pt-BR';
export const CURRENCY = 'BRL';
export const CURRENCY_SYMBOL = 'R$';

const nf = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: CURRENCY,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const nfNoDecimals = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: CURRENCY,
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/**
 * Converte centavos (inteiro) em string formatada "R$ 1.234,56".
 */
export function formatBRL(cents: number): string {
  if (!Number.isFinite(cents)) {
    return 'R$ 0,00';
  }
  return nf.format(cents / 100);
}

/**
 * Converte centavos em string sem centavos, p/ rótulos compactos: "R$ 12".
 */
export function formatBRLCompact(cents: number): string {
  if (!Number.isFinite(cents)) {
    return 'R$ 0';
  }
  return nfNoDecimals.format(cents / 100);
}

/**
 * Converte "R$ 1.234,56" ou "1234,56" de volta a centavos (inteiro).
 * Retorna null se não for um número válido.
 */
export function parseBRL(input: string): number | null {
  const cleaned = input
    .replace(/[Rr]\$?\s*/g, '')
    .replace(/\./g, '')          // separador de milhar
    .replace(/,/g, '.');         // decimal pt-BR
  const value = Number(cleaned);
  if (!Number.isFinite(value)) {
    return null;
  }
  return Math.round(value * 100);
}

const df = new Intl.DateTimeFormat(LOCALE, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

export function formatDateBR(iso: string | Date): string {
  return new Intl.DateTimeFormat(LOCALE, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(iso));
}

export function formatDateTimeBR(iso: string | Date): string {
  return new Intl.DateTimeFormat(LOCALE, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(iso));
}

export function formatDateISO(date: Date): string {
  return date.toISOString().split('T')[0]; // YYYY-MM-DD local-na-UV (sem fuso)
}

/**
 * Converte um número de gramas em exibição legível: 1500 g -> "1,500 kg", 250 g -> "250 g".
 */
export function formatGramas(g: number): string {
  if (g >= 1000) {
    const kg = g / 1000;
    const fmt = new Intl.NumberFormat(LOCALE, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    return `${fmt.format(kg)} kg`;
  }
  return `${Math.round(g)} g`;
}
