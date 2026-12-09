/**
 * Tabela de contas (Spec 05 §2/§3).
 *
 * Regras de UX:
 * - cabeçalho fixo e scroll horizontal só dentro do contêiner;
 * - linha clicável com altura >= 44px e ações com TEXTO (nunca só ícone);
 * - atraso = cor + ícone + texto (nunca só cor);
 * - vazio = estado explicativo, não tabela quebrada.
 */

import React from 'react';
import { AlertTriangle, Check, Ban, Receipt } from 'lucide-react';
import type { Expense } from '../../../types';
import { formatBRL } from '../../../lib/format';
import { diasAte, hojeLocalISO } from '../../../lib/data-local';

export interface TabelaContasProps {
  titulo: string;
  descricao: string;
  contas: Expense[];
  /** Texto quando não há contas. */
  vazio: string;
  /** Ação "Quitar" (só para contas abertas). */
  aoQuitar: (conta: Expense) => void;
  /** Ação "Cancelar" (destrutiva — confirma em modal). */
  aoCancelar?: (conta: Expense) => void;
  /** Oculta a coluna de tipo (usado nas tabelas por tipo). */
  mostrarTipo?: boolean;
}

/** Rótulo do vencimento em português: "hoje", "amanhã", "3 dias atrás"… */
export function rotuloVencimento(vencimento: string): string {
  const dias = diasAte(vencimento, hojeLocalISO());
  if (dias === 0) return 'hoje';
  if (dias === 1) return 'amanhã';
  if (dias === -1) return 'ontem';
  if (dias < 0) return `${Math.abs(dias)} dias atrás`;
  return `em ${dias} dias`;
}

export function dataBR(iso: string): string {
  const partes = iso.split('-');
  if (partes.length !== 3) return iso;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

export function contaAtrasada(conta: Expense): boolean {
  return conta.status === 'ABERTA' && diasAte(conta.vencimento, hojeLocalISO()) < 0;
}

const STATUS_TEXTO: Record<Expense['status'], string> = {
  ABERTA: 'Em aberto',
  QUITADA: 'Quitada',
  CANCELADA: 'Cancelada',
};

export const TabelaContas: React.FC<TabelaContasProps> = ({
  titulo,
  descricao,
  contas,
  vazio,
  aoQuitar,
  aoCancelar,
  mostrarTipo = false,
}) => {
  return (
    <section
      data-testid="bloco-contas"
      className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white shadow-sm"
    >
      <header className="flex items-start gap-3 border-b border-slate-200 px-5 py-4">
        <span
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-slate-900 text-white"
          aria-hidden="true"
        >
          <Receipt className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-[20px] font-bold leading-tight text-slate-900">{titulo}</h2>
          <p className="text-[16px] leading-snug text-slate-600">{descricao}</p>
        </div>
        <span className="ml-auto rounded-xl bg-slate-100 px-3 py-1 text-[17px] font-bold tabular-nums text-slate-800">
          {contas.length}
        </span>
      </header>

      {contas.length === 0 ? (
        <p className="px-5 py-8 text-center text-[17px] text-slate-500">{vazio}</p>
      ) : (
        <div className="min-w-0 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-slate-50">
              <tr className="text-[15px] uppercase tracking-wide text-slate-600">
                <th scope="col" className="px-5 py-3 font-semibold">Descrição</th>
                {mostrarTipo && (
                  <th scope="col" className="px-5 py-3 font-semibold">Tipo</th>
                )}
                <th scope="col" className="px-5 py-3 font-semibold">Contraparte</th>
                <th scope="col" className="px-5 py-3 font-semibold">Vencimento</th>
                <th scope="col" className="px-5 py-3 text-right font-semibold">Valor</th>
                <th scope="col" className="px-5 py-3 font-semibold">Status</th>
                <th scope="col" className="px-5 py-3 font-semibold">Ações</th>
              </tr>
            </thead>
            <tbody>
              {contas.map((conta) => {
                const atrasada = contaAtrasada(conta);
                return (
                  <tr
                    key={conta.id}
                    data-testid="linha-conta"
                    data-conta={conta.id}
                    className={`border-t border-slate-100 align-middle ${
                      atrasada ? 'bg-red-50' : ''
                    }`}
                  >
                    <td className="px-5 py-3">
                      <span className="block min-h-[44px] py-2 text-[17px] font-semibold text-slate-900">
                        {conta.descricao}
                      </span>
                      {conta.categoria && (
                        <span className="text-[15px] text-slate-500">{conta.categoria}</span>
                      )}
                    </td>
                    {mostrarTipo && (
                      <td className="px-5 py-3 text-[17px] text-slate-700">
                        {conta.tipo === 'PAGAR' ? 'A pagar' : 'A receber'}
                      </td>
                    )}
                    <td className="px-5 py-3 text-[17px] text-slate-700">
                      {conta.contraparte || '—'}
                    </td>
                    <td className="px-5 py-3">
                      <span className="text-[17px] text-slate-800">{dataBR(conta.vencimento)}</span>
                      {atrasada && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-lg bg-red-600 px-2 py-0.5 text-[15px] font-bold text-white">
                          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                          Atrasada ({rotuloVencimento(conta.vencimento)})
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right text-[18px] font-bold tabular-nums text-slate-900">
                      {formatBRL(conta.valorCentavos)}
                    </td>
                    <td className="px-5 py-3">
                      <span className="text-[16px] font-semibold text-slate-700">
                        {STATUS_TEXTO[conta.status]}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap gap-2">
                        {conta.status === 'ABERTA' && (
                          <button
                            type="button"
                            onClick={() => aoQuitar(conta)}
                            data-testid="acao-quitar"
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border-2 border-emerald-700 bg-white px-3 text-[16px] font-semibold text-emerald-800 hover:bg-emerald-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
                          >
                            <Check className="h-4 w-4" aria-hidden="true" />
                            Quitar
                          </button>
                        )}
                        {conta.status === 'ABERTA' && aoCancelar && (
                          <button
                            type="button"
                            onClick={() => aoCancelar(conta)}
                            data-testid="acao-cancelar"
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border-2 border-red-300 bg-white px-3 text-[16px] font-semibold text-red-700 hover:bg-red-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-red-300"
                          >
                            <Ban className="h-4 w-4" aria-hidden="true" />
                            Cancelar
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
