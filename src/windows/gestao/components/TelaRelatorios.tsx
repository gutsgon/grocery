/**
 * Tela de Relatórios (Spec 05 §5 — "Relatórios mínimos (v1)").
 *
 * - Vendas por dia (7 ou 30 dias).
 * - Top 10 produtos.
 * - Vendas por forma de pagamento.
 *
 * Sem gráfico complexo: barras CSS simples. O valor em texto SEMPRE aparece
 * ao lado da barra — a barra é decorativa (`aria-hidden`) e quem usa leitor
 * de tela ouve o mesmo número.
 */

import React from 'react';
import { BarChart3, TrendingUp, Package, CreditCard } from 'lucide-react';
import type { RelatorioVendas } from '../../../ipc-contract';
import { formatBRL } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

export interface TelaRelatoriosProps {
  relatorio?: RelatorioVendas;
  dias: number;
  ocupado: boolean;
  erro?: string;
  aoMudarDias: (dias: number) => void;
}

const ROTULO_FORMA: Record<'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO', string> = {
  DINHEIRO: 'Dinheiro',
  PIX: 'Pix',
  CARTAO: 'Cartão',
  FIADO: 'Fiado',
};

/** "2026-12-09" → "09/12" (dia/mês, curto para o eixo). */
function dataCurta(iso: string): string {
  const partes = iso.split('-');
  if (partes.length !== 3) return iso;
  return `${partes[2]}/${partes[1]}`;
}

/** "2026-12-09" → "09/12/2026". */
function dataLonga(iso: string): string {
  const partes = iso.split('-');
  if (partes.length !== 3) return iso;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

export const TelaRelatorios: React.FC<TelaRelatoriosProps> = ({
  relatorio,
  dias,
  ocupado,
  erro,
  aoMudarDias,
}) => {
  const porDia = relatorio?.porDia ?? [];
  const topProdutos = relatorio?.topProdutos ?? [];
  const porForma = relatorio?.porFormaPagamento ?? [];

  const maxDia = porDia.reduce((maior, dia) => Math.max(maior, dia.totalCentavos), 0);
  const maxProduto = topProdutos.reduce((maior, p) => Math.max(maior, p.totalCentavos), 0);
  const maxForma = porForma.reduce((maior, f) => Math.max(maior, f.totalCentavos), 0);

  const totalGeral = porDia.reduce((soma, dia) => soma + dia.totalCentavos, 0);
  const totalVendas = porDia.reduce((soma, dia) => soma + dia.quantidade, 0);

  function percentual(valor: number, maximo: number): string {
    if (maximo <= 0) return '0%';
    return `${Math.round((valor / maximo) * 100)}%`;
  }

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight text-slate-900">Relatórios</h1>
          <p className="text-[17px] text-slate-600">
            Como as vendas estão indo no período escolhido.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 text-[16px] font-semibold text-slate-600">
            <BarChart3 className="h-5 w-5" aria-hidden="true" />
            Período:
          </span>
          <Botao
            onClick={() => aoMudarDias(7)}
            disabled={ocupado}
            data-testid="relatorios-periodo-7"
            aria-pressed={dias === 7}
            className={dias === 7 ? 'ring-4 ring-emerald-300' : undefined}
          >
            7 dias
          </Botao>
          <Botao
            onClick={() => aoMudarDias(30)}
            disabled={ocupado}
            data-testid="relatorios-periodo-30"
            aria-pressed={dias === 30}
            className={dias === 30 ? 'ring-4 ring-emerald-300' : undefined}
          >
            30 dias
          </Botao>
        </div>
      </header>

      {erro && (
        <Banner
          titulo="Não foi possível carregar os relatórios"
          mensagem={erro}
          tom="erro"
          onFechar={() => undefined}
        />
      )}

      {/* Resumo do período */}
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-[16px] font-semibold text-slate-600">Vendas no período</p>
          <p
            data-testid="relatorios-total"
            className="mt-1 text-[32px] font-bold leading-none tabular-nums text-slate-900"
          >
            {formatBRL(totalGeral)}
          </p>
          <p className="mt-2 text-[16px] text-slate-600">
            {totalVendas} venda(s) confirmada(s) em {dias} dia(s).
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="text-[16px] font-semibold text-slate-600">Ticket médio</p>
          <p
            data-testid="relatorios-ticket-medio"
            className="mt-1 text-[32px] font-bold leading-none tabular-nums text-slate-900"
          >
            {formatBRL(totalVendas > 0 ? Math.round(totalGeral / totalVendas) : 0)}
          </p>
          <p className="mt-2 text-[16px] text-slate-600">
            Considera somente vendas confirmadas.
          </p>
        </div>
      </section>

      {/* Vendas por dia */}
      <section
        data-testid="relatorios-vendas-por-dia"
        className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2 className="flex items-center gap-2 text-[22px] font-bold leading-tight text-slate-900">
          <TrendingUp className="h-6 w-6 text-emerald-700" aria-hidden="true" />
          Vendas por dia
        </h2>

        {porDia.length === 0 ? (
          <p className="mt-3 text-[17px] text-slate-500">Sem vendas no período.</p>
        ) : (
          <ul className="mt-4 flex flex-col gap-2" data-testid="relatorios-lista-dias">
            {porDia.map((dia) => (
              <li
                key={dia.data}
                data-testid="relatorio-dia"
                data-data={dia.data}
                className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1"
              >
                <span className="w-[92px] shrink-0 text-[16px] tabular-nums text-slate-600">
                  {dataCurta(dia.data)}
                </span>
                <span className="min-w-[120px] flex-1">
                  <span
                    aria-hidden="true"
                    className="block h-3 rounded-full bg-slate-200"
                  >
                    <span
                      className="block h-3 rounded-full bg-emerald-700"
                      style={{
                        width: percentual(dia.totalCentavos, maxDia),
                        minWidth: dia.totalCentavos > 0 ? '4px' : '0',
                      }}
                    />
                  </span>
                </span>
                <span
                  data-testid="relatorio-dia-valor"
                  className="w-[140px] text-right text-[18px] font-bold tabular-nums text-slate-900"
                >
                  {formatBRL(dia.totalCentavos)}
                </span>
                <span className="w-[110px] text-right text-[16px] tabular-nums text-slate-500">
                  {dia.quantidade} venda(s)
                </span>
                <span className="sr-only">{dataLonga(dia.data)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Top 10 produtos */}
      <section
        data-testid="relatorios-top-produtos"
        className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2 className="flex items-center gap-2 text-[22px] font-bold leading-tight text-slate-900">
          <Package className="h-6 w-6 text-emerald-700" aria-hidden="true" />
          Top 10 produtos
        </h2>

        {topProdutos.length === 0 ? (
          <p className="mt-3 text-[17px] text-slate-500">Nenhum produto vendido no período.</p>
        ) : (
          <ol className="mt-4 flex flex-col gap-2" data-testid="relatorios-lista-top">
            {topProdutos.map((produto, indice) => (
              <li
                key={produto.productId}
                data-testid="relatorio-top-produto"
                data-produto={produto.nome}
                className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1"
              >
                <span className="w-[36px] shrink-0 text-[17px] font-bold tabular-nums text-slate-500">
                  {indice + 1}º
                </span>
                <span className="min-w-[140px] flex-1 text-[17px] font-semibold text-slate-900">
                  {produto.nome}
                </span>
                <span className="min-w-[120px] flex-1">
                  <span aria-hidden="true" className="block h-3 rounded-full bg-slate-200">
                    <span
                      className="block h-3 rounded-full bg-emerald-700"
                      style={{
                        width: percentual(produto.totalCentavos, maxProduto),
                        minWidth: produto.totalCentavos > 0 ? '4px' : '0',
                      }}
                    />
                  </span>
                </span>
                <span
                  className="w-[140px] text-right text-[18px] font-bold tabular-nums text-slate-900"
                >
                  {formatBRL(produto.totalCentavos)}
                </span>
                <span className="w-[110px] text-right text-[16px] tabular-nums text-slate-500">
                  {produto.quantidade} un
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Formas de pagamento */}
      <section
        data-testid="relatorios-formas-pagamento"
        className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <h2 className="flex items-center gap-2 text-[22px] font-bold leading-tight text-slate-900">
          <CreditCard className="h-6 w-6 text-emerald-700" aria-hidden="true" />
          Vendas por forma de pagamento
        </h2>

        <ul className="mt-4 flex flex-col gap-2" data-testid="relatorios-lista-formas">
          {porForma.map((forma) => (
            <li
              key={forma.forma}
              data-testid="relatorio-forma"
              data-forma={forma.forma}
              className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1"
            >
              <span className="w-[120px] shrink-0 text-[17px] font-semibold text-slate-900">
                {ROTULO_FORMA[forma.forma]}
              </span>
              <span className="min-w-[120px] flex-1">
                <span aria-hidden="true" className="block h-3 rounded-full bg-slate-200">
                  <span
                    className="block h-3 rounded-full bg-emerald-700"
                    style={{
                      width: percentual(forma.totalCentavos, maxForma),
                      minWidth: forma.totalCentavos > 0 ? '4px' : '0',
                    }}
                  />
                </span>
              </span>
              <span className="w-[140px] text-right text-[18px] font-bold tabular-nums text-slate-900">
                {formatBRL(forma.totalCentavos)}
              </span>
              <span className="w-[110px] text-right text-[16px] tabular-nums text-slate-500">
                {forma.quantidade} venda(s)
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
