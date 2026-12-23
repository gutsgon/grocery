import { describe, expect, it } from 'vitest';
import {
  LabelReadError,
  parsePluFromScaleBarcode,
  parsePrintedWeightGrams,
} from './label-parser';

describe('parser de código de barras da balança', () => {
  it('extrai o PLU de seis dígitos preservando os zeros à esquerda', () => {
    expect(parsePluFromScaleBarcode('2066200005601')).toBe('066200');
  });

  it('aceita EAN-13 válido com PLU nos seis primeiros dígitos, mesmo sem prefixo 2', () => {
    expect(parsePluFromScaleBarcode('7898543407508')).toBe('789854');
  });

  it('aceita espaços externos sem alterar o identificador', () => {
    expect(parsePluFromScaleBarcode(' 2066200005601 ')).toBe('066200');
  });

  it('extrai PLU dos seis primeiros dígitos no layout de 12 dígitos', () => {
    expect(parsePluFromScaleBarcode('061900004688')).toBe('061900');
  });

  it('aceita EAN-13 válido sem prefixo 2 preservando zeros à esquerda do PLU', () => {
    expect(parsePluFromScaleBarcode('0619000046880')).toBe('061900');
  });

  it('preserva zeros à esquerda no PLU do layout de 12 dígitos', () => {
    expect(parsePluFromScaleBarcode('000123004688')).toBe('000123');
  });

  it.each([
    '1066200005601',
    '2066200005602',
    '20662000056011',
    'ABC6200005601',
    '06190000468',
  ])('recusa código fora do formato reconhecido: %s', (codigo) => {
    expect(() => parsePluFromScaleBarcode(codigo)).toThrow(LabelReadError);
  });
});

describe('parser de peso impresso por OCR', () => {
  it.each([
    ['PESO 0,112 kg', 112],
    ['PESO: 0.112kg', 112],
    ['PESO: 0,036kg', 36],
    ['Peso líquido\n112 g', 112],
    ['1,5 kg', 1500],
    ['2 kg', 2000],
    ['PESO 250 g', 250],
  ])('converte somente o peso com unidade explícita: %s', (texto, esperado) => {
    expect(parsePrintedWeightGrams(texto)).toBe(esperado);
  });

  it('não usa preço/kg nem total para inferir peso', () => {
    expect(() => parsePrintedWeightGrams('PREÇO/KG R$ 49,99\nTOTAL R$ 5,60')).toThrow(LabelReadError);
  });

  it('ignora linha monetária e identifica peso em linha separada', () => {
    expect(parsePrintedWeightGrams('PREÇO/KG R$ 49,99\nPESO 0,112 kg\nTOTAL R$ 5,60')).toBe(112);
  });

  it('prioriza o campo PESO mesmo quando preço aparece na mesma linha', () => {
    expect(parsePrintedWeightGrams('PESO 0,112 kg | PREÇO/KG R$ 49,99')).toBe(112);
  });

  it('recusa leitura sem unidade', () => {
    expect(() => parsePrintedWeightGrams('0,112')).toThrow(LabelReadError);
  });

  it('recusa leituras com mais de um peso possível', () => {
    expect(() => parsePrintedWeightGrams('PESO 0,112 kg\nPESO 112 g')).toThrow(LabelReadError);
  });

  it('recusa peso zero', () => {
    expect(() => parsePrintedWeightGrams('0,000 kg')).toThrow(LabelReadError);
  });

  it('usa as cinco etiquetas da foto multi-etiqueta como casos de regressão independentes', () => {
    const labels = [
      { plu: '005500', barcode: '005500015439', text: 'FARINHA DE BERINJELA\\nPESO: 0,516kg', grams: 516 },
      { plu: '005400', barcode: '005400003031', text: 'GRANOLA\\nPESO: 0,066kg', grams: 66 },
      { plu: '061900', barcode: '061900004688', text: 'SUCUPIRA\\nPESO: 0,036kg', grams: 36 },
      { plu: '007500', barcode: '007500000804', text: 'CHIPS DE MACAXEIRA\\nPESO: 0,008kg', grams: 8 },
      { plu: '008500', barcode: '008500042542', text: 'REQUEIJAO\\nPESO: 1,418kg', grams: 1418 },
    ];

    for (const label of labels) {
      expect(parsePluFromScaleBarcode(label.barcode)).toBe(label.plu);
      expect(parsePrintedWeightGrams(label.text)).toBe(label.grams);
    }
  });
});
