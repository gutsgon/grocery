/**
 * Tela de Lotes & Validade (Spec 05 §3 — sidebar "Lotes & Validade").
 *
 * Lista todos os lotes com o nome do produto, a quantidade atual e a validade,
 * com filtro por "vence em N dias" (mesma janela usada pelos alertas).
 */

import React from 'react';
import { ShieldAlert, CalendarClock, Package } from 'lucide-react';
import type { GestaoLoteListado } from '../../../ipc-contract';
import { formatGramas, formatDateBR, formatDateTimeBR } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

export interface TelaLotesProps {
  lotes: GestaoLoteListado[];
  /** Janela do filtro de vencimento em dias (undefined = todos). */
  vencendoDias?: number;
  ocupado: boolean;
  erro?: string;
  aoMudarVencimento: (dias: number | undefined) => void;
}

function diasAteValidade(validade: string): number {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const alvo = new Date(`${validade}T00:00:00`);
  return Math.round((alvo.getTime() - hoje.getTime()) / 86_400_000);
}

function rotuloValidade(validade: string): { texto: string; vencido: boolean } {
  const dias = diasAteValidade(validade);
  if (dias < 0) return { texto: `Vencido há ${Math.abs(dias)} dia(s)`, vencido: true };
  if (dias === 0) return { texto: 'Vence hoje', vencido: true };
  if (dias === 1) return { texto: 'Vence amanhã', vencido: false };
  return { texto: `Vence em ${dias} dia(s)`, vencido: false };
}

export const TelaLotes: React.FC<TelaLotesProps> = ({
  lotes,
  vencendoDias,
  ocupado,
  erro,
  aoMudarVencimento,
}) => {
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight text-slate-900">Lotes & Validade</h1>
          <p className="text-[17px] text-slate-600">
            Acompanhe a validade e a quantidade de cada lote do empório.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 text-[16px] font-semibold text-slate-600">
            <CalendarClock className="h-5 w-5" aria-hidden="true" />
            Vencimento:
          </span>
          <Botao
            onClick={() => aoMudarVencimento(undefined)}
            data-testid="lotes-filtro-todos"
            aria-pressed={vencendoDias === undefined}
            className={vencendoDias === undefined ? 'ring-4 ring-emerald-300' : undefined}
          >
            Todos
          </Botao>
          {[3, 7, 15, 30].map((dias) => (
            <Botao
              key={dias}
              onClick={() => aoMudarVencimento(dias)}
              data-testid={`lotes-filtro-${dias}`}
              aria-pressed={vencendoDias === dias}
              className={vencendoDias === dias ? 'ring-4 ring-emerald-300' : undefined}
            >
              {dias} dias
            </Botao>
          ))}
        </div>
      </header>

      {erro && (
        <Banner
          titulo="Não foi possível carregar os lotes"
          mensagem={erro}
          tom="erro"
          onFechar={() => undefined}
        />
      )}

      <section
        data-testid="lotes-lista"
        className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        <header className="flex items-start gap-3 border-b border-slate-200 px-5 py-4">
          <span
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-slate-900 text-white"
            aria-hidden="true"
          >
            <ShieldAlert className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[20px] font-bold leading-tight text-slate-900">Lotes</h2>
            <p className="text-[16px] leading-snug text-slate-600">
              {lotes.length} lote(s) no filtro atual.
            </p>
          </div>
        </header>

        {lotes.length === 0 ? (
          <p
            data-testid="lotes-vazio"
            className="px-5 py-8 text-center text-[17px] text-slate-500"
          >
            Nenhum lote nesse filtro.
          </p>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="text-[15px] uppercase tracking-wide text-slate-600">
                  <th scope="col" className="px-5 py-3 font-semibold">Produto</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Lote</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Recebido em</th>
                  <th scope="col" className="px-5 py-3 text-right font-semibold">Quantidade</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Validade</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Situação</th>
                </tr>
              </thead>
              <tbody>
                {lotes.map((lote) => {
                  const validade = lote.validade
                    ? rotuloValidade(lote.validade)
                    : { texto: 'Sem validade', vencido: false };
                  return (
                    <tr
                      key={lote.id}
                      data-testid="linha-lote"
                      data-lote={lote.codigoLote}
                      className="border-t border-slate-100 align-middle"
                    >
                      <td className="px-5 py-3">
                        <span className="flex min-h-[44px] items-center gap-2 py-2 text-[17px] font-semibold text-slate-900">
                          <Package className="h-4 w-4 text-slate-400" aria-hidden="true" />
                          {lote.produtoNome}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-[17px] tabular-nums text-slate-700">
                        {lote.codigoLote || '—'}
                      </td>
                      <td className="px-5 py-3 text-[15px] tabular-nums text-slate-600">
                        {formatDateTimeBR(lote.criadoEm)}
                      </td>
                      <td className="px-5 py-3 text-right text-[18px] font-bold tabular-nums text-slate-900">
                        {lote.tipoVenda === 'G' ? formatGramas(lote.quantidadeAtual) : `${lote.quantidadeAtual} un`}
                      </td>
                      <td className="px-5 py-3 text-[17px] tabular-nums text-slate-700">
                        {lote.validade ? formatDateBR(`${lote.validade}T12:00:00`) : '—'}
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`inline-flex rounded-lg px-2 py-1 text-[16px] font-semibold ${
                            validade.vencido
                              ? 'bg-red-100 text-red-900'
                              : 'bg-emerald-100 text-emerald-900'
                          }`}
                        >
                          {validade.texto}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
