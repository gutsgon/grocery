/**
 * Helpers de unidades de venda: UN (unidade) e G (gramas).
 * Garante que granel seja sempre tratado em gramas inteiras.
 */

export type TipoVenda = 'UN' | 'G';

export function tipoVendaLabel(t: TipoVenda): string {
  return t === 'G' ? 'Gramas (g)' : 'Unidade (un)';
}

export function tipoVendaShort(t: TipoVenda): string {
  return t === 'G' ? 'g' : 'un';
}

/**
 * Converte "0,250" (kg) ou "250" (g) para gramas inteiras.
 */
export function parseGramas(input: string): number | null {
  const trimmed = input.trim().replace(/,/g, '.');
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  // Se o usuário digitou algo <= 10 assumimos kg (ex: "0,250"), senão gramas.
  // Para evitar ambiguidade, qualquer valor com vírgula/ponto é tratado como kg.
  const temDecimal = /[,.]/.test(input.trim());
  const gramas = temDecimal ? Math.round(value * 1000) : Math.round(value);
  if (!Number.isFinite(gramas) || gramas <= 0) {
    return null;
  }
  return gramas;
}

/**
 * Calcula o total em centavos para venda a granel: preço por kg * gramas / 1000.
 * Arredonda para o centavo mais próximo (banker's rounding via Math.round).
 */
export function precoGramasParaCentavos(gramas: number, precoKgCentavos: number): number {
  return Math.round((gramas * precoKgCentavos) / 1000);
}
