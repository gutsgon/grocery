/**
 * Serviço de Relatórios mínimos (Spec 05 §5 — "Relatórios mínimos (v1)").
 *
 * Escopo do v1 (sem GST/imposto, sem moeda diferente de BRL):
 * 1. Vendas por dia (janela de 7 ou 30 dias, dia LOCAL da loja);
 * 2. Top 10 produtos mais vendidos;
 * 3. Vendas por forma de pagamento.
 *
 * Regras inegociáveis:
 * - Valores monetários sempre em CENTAVOS (inteiros). Gramas/unidades inteiras.
 * - O dia da venda é o dia LOCAL da loja: `date(criado_em, 'localtime')`
 *   (mesmo padrão já adotado em `finance.ts` na Spec 05).
 * - Somente vendas com `status = 'CONFIRMADA'` entram nas agregações.
 *   `CANCELADA` e `ESTORNO_PARCIAL` ficam de fora — inclusive os itens de uma
 *   venda `ESTORNO_PARCIAL` não inflam o ranking de produtos.
 * - Itens marcados como `substituido = 1` (venda alterada) NÃO contam no
 *   ranking de produtos — assim o mesmo produto não é contado duas vezes.
 * - `porDia` devolve SEMPRE exatamente `dias` linhas (dias sem venda com
 *   zeros), para o gráfico de barras não ter "buracos".
 * - SQL sempre parametrizado; apenas leitura (sem transação).
 */

import type Database from 'better-sqlite3';
import { getDb } from '../db/db';
import { diasAte, hojeLocalISO } from '../../lib/data-local';

export interface RelatorioVendaPorDia {
  /** Data local (YYYY-MM-DD). */
  data: string;
  /** Soma dos totais das vendas CONFIRMADA do dia (centavos). */
  totalCentavos: number;
  /** Quantidade de vendas CONFIRMADA no dia. */
  quantidade: number;
}

export interface RelatorioTopProduto {
  productId: string;
  nome: string;
  /** Quantidade vendida (unidades ou gramas). */
  quantidade: number;
  /** Total vendido em centavos. */
  totalCentavos: number;
}

export interface RelatorioVendaPorForma {
  forma: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  totalCentavos: number;
  quantidade: number;
}

export interface RelatorioVendas {
  /** Janela em dias (7 ou 30). */
  dias: number;
  porDia: RelatorioVendaPorDia[];
  topProdutos: RelatorioTopProduto[];
  porFormaPagamento: RelatorioVendaPorForma[];
}

/** Janela usada quando o número de dias informado não é válido. */
const DIAS_PADRAO = 7;

/** Formas de pagamento — ordem fixa de exibição no relatório. */
const FORMAS_PAGAMENTO: Array<'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO'> = [
  'DINHEIRO',
  'PIX',
  'CARTAO',
  'FIADO',
];

/** Máximo de produtos no ranking de mais vendidos. */
const LIMITE_TOP_PRODUTOS = 10;

/**
 * Normaliza a janela informada.
 *
 * A UI usa 7 ou 30 dias. Qualquer outro valor inteiro positivo é aceito
 * (a janela é simplesmente maior). Se `dias` NÃO for um inteiro positivo
 * (zero, negativo, fracionário, `NaN`), assume-se a janela padrão de 7 dias.
 */
function normalizarDias(dias: number): number {
  if (!Number.isInteger(dias) || dias < 1) return DIAS_PADRAO;
  return dias;
}

/**
 * Datas locais (YYYY-MM-DD) da janela, da mais antiga até hoje.
 *
 * A primeira data é `hoje - (dias - 1)` e a última é hoje. O cálculo usa
 * meio-dia local para não ser afetado por horário de verão (DST).
 */
function datasDaJanela(hoje: string, dias: number): string[] {
  const [ano, mes, dia] = hoje.split('-').map(Number);
  const datas: string[] = [];
  for (let deslocamento = dias - 1; deslocamento >= 0; deslocamento -= 1) {
    const data = new Date(ano, mes - 1, dia - deslocamento, 12, 0, 0, 0);
    const mesLocal = String(data.getMonth() + 1).padStart(2, '0');
    const diaLocal = String(data.getDate()).padStart(2, '0');
    datas.push(`${data.getFullYear()}-${mesLocal}-${diaLocal}`);
  }
  return datas;
}

/**
 * Índice da data dentro da janela (0 = primeiro dia, `tamanho - 1` = hoje).
 *
 * `diasAte` (lib/data-local) mede a distância em dias entre a data e a
 * referência, então a posição na janela é `tamanho - 1 + deslocamento`.
 * Retorna -1 quando a data está fora da janela.
 */
function indiceDoDiaNaJanela(data: string, hoje: string, tamanho: number): number {
  const deslocamento = diasAte(data, hoje); // negativo = dia anterior
  if (!Number.isFinite(deslocamento)) return -1;
  const indice = tamanho - 1 + deslocamento;
  if (indice < 0 || indice >= tamanho) return -1;
  return indice;
}

/** Vendas por dia — somente CONFIRMADA, agrupadas no dia local da loja. */
function listarVendasPorDia(
  db: Database.Database,
  primeiroDia: string,
  hoje: string,
  datas: string[]
): RelatorioVendaPorDia[] {
  const linhas = db
    .prepare(
      `SELECT date(criado_em, 'localtime') AS dia,
              SUM(total_centavos) AS total,
              COUNT(*) AS quantidade
         FROM sales
        WHERE status = 'CONFIRMADA'
          AND date(criado_em, 'localtime') >= ?
          AND date(criado_em, 'localtime') <= ?
        GROUP BY dia`
    )
    .all(primeiroDia, hoje) as Array<{ dia: string; total: number; quantidade: number }>;

  // Inicializa todas as datas da janela com zeros (sem "buracos" no gráfico).
  const porDia: RelatorioVendaPorDia[] = datas.map((data) => ({
    data,
    totalCentavos: 0,
    quantidade: 0,
  }));

  for (const linha of linhas) {
    const indice = indiceDoDiaNaJanela(String(linha.dia), hoje, porDia.length);
    if (indice < 0) continue;
    porDia[indice].totalCentavos = Number(linha.total);
    porDia[indice].quantidade = Number(linha.quantidade);
  }

  return porDia;
}

/** Top 10 produtos — somente CONFIRMADA e somente itens não substituídos. */
function listarTopProdutos(
  db: Database.Database,
  primeiroDia: string,
  hoje: string
): RelatorioTopProduto[] {
  const linhas = db
    .prepare(
      `SELECT si.product_id AS productId,
              p.nome AS nome,
              SUM(si.quantidade) AS quantidade,
              SUM(si.total_centavos) AS totalCentavos
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id
         JOIN products p ON p.id = si.product_id
        WHERE s.status = 'CONFIRMADA'
          AND si.substituido = 0
          AND date(s.criado_em, 'localtime') >= ?
          AND date(s.criado_em, 'localtime') <= ?
        GROUP BY si.product_id, p.nome
        ORDER BY SUM(si.total_centavos) DESC, p.nome ASC
        LIMIT ?`
    )
    .all(primeiroDia, hoje, LIMITE_TOP_PRODUTOS) as Array<{
    productId: string;
    nome: string;
    quantidade: number;
    totalCentavos: number;
  }>;

  return linhas.map((linha) => ({
    productId: String(linha.productId),
    nome: String(linha.nome),
    quantidade: Number(linha.quantidade),
    totalCentavos: Number(linha.totalCentavos),
  }));
}

/**
 * Vendas por forma de pagamento — sempre as 4 formas, na ordem fixa,
 * com zeros quando não houver venda na janela.
 */
function listarVendasPorForma(
  db: Database.Database,
  primeiroDia: string,
  hoje: string
): RelatorioVendaPorForma[] {
  const linhas = db
    .prepare(
      `SELECT forma_pagamento AS forma,
              SUM(total_centavos) AS total,
              COUNT(*) AS quantidade
         FROM sales
        WHERE status = 'CONFIRMADA'
          AND date(criado_em, 'localtime') >= ?
          AND date(criado_em, 'localtime') <= ?
        GROUP BY forma_pagamento`
    )
    .all(primeiroDia, hoje) as Array<{ forma: string; total: number; quantidade: number }>;

  const porForma = new Map<string, { total: number; quantidade: number }>();
  for (const linha of linhas) {
    porForma.set(String(linha.forma), {
      total: Number(linha.total),
      quantidade: Number(linha.quantidade),
    });
  }

  return FORMAS_PAGAMENTO.map((forma) => {
    const valores = porForma.get(forma);
    return {
      forma,
      totalCentavos: valores ? valores.total : 0,
      quantidade: valores ? valores.quantidade : 0,
    };
  });
}

/**
 * Relatório mínimo de vendas (Spec 05 §5).
 *
 * @param dias Janela em dias. Deve ser um inteiro positivo (a UI usa 7 ou
 *             30). Se não for inteiro positivo, usa 7 dias.
 * @returns Vendas por dia (com zeros), top 10 produtos e formas de pagamento.
 */
export function listarRelatorioVendas(dias: number): RelatorioVendas {
  const janela = normalizarDias(dias);
  const db = getDb();
  const hoje = hojeLocalISO();
  const datas = datasDaJanela(hoje, janela);
  const primeiroDia = datas[0];

  return {
    dias: janela,
    porDia: listarVendasPorDia(db, primeiroDia, hoje, datas),
    topProdutos: listarTopProdutos(db, primeiroDia, hoje),
    porFormaPagamento: listarVendasPorForma(db, primeiroDia, hoje),
  };
}
