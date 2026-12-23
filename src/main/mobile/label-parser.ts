/**
 * Parsers determinísticos para etiquetas da balança.
 * Não usa preço, subtotal ou dígitos monetários para inferir gramatura.
 * PLU é string: zeros à esquerda fazem parte do identificador.
 */
export class LabelReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LabelReadError';
  }
}

function validarEan13(codigo: string): boolean {
  if (!/^\d{13}$/.test(codigo)) return false;
  const soma = [...codigo.slice(0, 12)].reduce((total, digito, indice) => {
    return total + Number(digito) * (indice % 2 === 0 ? 1 : 3);
  }, 0);
  return (10 - (soma % 10)) % 10 === Number(codigo[12]);
}

/**
 * Layouts observados nas etiquetas:
 * - UPC-A/12 dígitos: PLU nos 6 primeiros; payload monetário nos 6 últimos.
 * - EAN-13/13 dígitos: PLU nos seis primeiros dígitos (inclui etiquetas
 *   de fornecedor cujo prefixo não é "2", desde que o dígito verificador seja válido).
 * O payload monetário é preservado apenas como parte do código bruto e nunca
 * participa do cálculo de peso ou do preço de venda.
 */
export function parsePluFromScaleBarcode(rawValue: string): string {
  const codigo = rawValue.trim();
  if (/^\d{12}$/.test(codigo)) {
    return codigo.slice(0, 6);
  }
  if (validarEan13(codigo)) {
    return codigo[0] === '2' ? codigo.slice(1, 7) : codigo.slice(0, 6);
  }
  throw new LabelReadError('Código de barras fora dos formatos de etiqueta reconhecidos.');
}

function parseWeightCandidate(value: string, unit: string): number | undefined {
  if (unit.toLowerCase() === 'g') {
    if (!/^\d+$/.test(value)) return undefined;
    const grams = Number(value);
    return Number.isSafeInteger(grams) && grams > 0 ? grams : undefined;
  }

  const normalized = value.replace(',', '.');
  const [whole, fraction = ''] = normalized.split('.');
  if (!/^\d+$/.test(whole) || (fraction !== '' && !/^\d{1,3}$/.test(fraction))) return undefined;
  const grams = Number(whole) * 1000 + Number((fraction + '000').slice(0, 3));
  return Number.isSafeInteger(grams) && grams > 0 ? grams : undefined;
}

/** Reconhece apenas quantidades com unidade explícita; leituras ambíguas são recusadas. */
export function parsePrintedWeightGrams(ocrText: string): number {
  if (typeof ocrText !== 'string' || !ocrText.trim()) {
    throw new LabelReadError('Nenhum texto foi reconhecido na etiqueta.');
  }

  const lines = ocrText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const candidates: number[] = [];
  const excludedLine = /(?:R\$|PRE[ÇC]O|TOTAL|VALOR|UNIT[ÁA]RIO|\/\s*KG)/i;
  const weightPattern = /(?<![\d/])(\d{1,6}(?:[.,]\d{1,3})?)\s*(kg|g)\b/gi;

  for (const line of lines) {
    const pesoLabel = line.match(/\bPESO\b/i);
    if (!pesoLabel && excludedLine.test(line)) continue;
    const searchableLine = pesoLabel
      ? line.slice((pesoLabel.index ?? 0) + pesoLabel[0].length)
      : line;
    weightPattern.lastIndex = 0;
    for (const match of searchableLine.matchAll(weightPattern)) {
      const grams = parseWeightCandidate(match[1], match[2]);
      if (grams !== undefined) candidates.push(grams);
    }
  }

  if (candidates.length === 0) {
    throw new LabelReadError('Peso não identificado com unidade explícita (g ou kg). Faça uma nova captura.');
  }
  if (candidates.length !== 1) {
    throw new LabelReadError('A etiqueta contém mais de um peso possível. Faça uma nova captura.');
  }
  return candidates[0];
}
