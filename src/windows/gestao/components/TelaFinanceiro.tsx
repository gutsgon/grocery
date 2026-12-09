/**
 * Tela de Contas (Spec 05 §2/§3).
 *
 * Duas listas (a pagar / a receber) com filtro de status e ação de
 * lançamento. Tudo acessível por teclado, sem submenu profundo.
 */

import React from 'react';
import { Plus, Filter } from 'lucide-react';
import type { Expense } from '../../../types';
import { Botao } from '../../../components/ui/Botao';
import { TabelaContas } from './TabelaContas';

export type FiltroStatus = 'ABERTA' | 'QUITADA' | 'TODAS';

export interface TelaFinanceiroProps {
  aPagar: Expense[];
  aReceber: Expense[];
  filtro: FiltroStatus;
  aoMudarFiltro: (filtro: FiltroStatus) => void;
  aoNovaConta: () => void;
  aoQuitar: (conta: Expense) => void;
  aoCancelar: (conta: Expense) => void;
}

const FILTROS: Array<{ valor: FiltroStatus; label: string }> = [
  { valor: 'ABERTA', label: 'Em aberto' },
  { valor: 'QUITADA', label: 'Quitadas' },
  { valor: 'TODAS', label: 'Todas' },
];

export const TelaFinanceiro: React.FC<TelaFinanceiroProps> = ({
  aPagar,
  aReceber,
  filtro,
  aoMudarFiltro,
  aoNovaConta,
  aoQuitar,
  aoCancelar,
}) => {
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight text-slate-900">Financeiro</h1>
          <p className="text-[17px] text-slate-600">
            Contas a pagar e a receber do empório.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 text-[16px] font-semibold text-slate-600">
            <Filter className="h-5 w-5" aria-hidden="true" />
            <span className="sr-only sm:not-sr-only">Filtro:</span>
          </span>
          <div
            role="group"
            aria-label="Filtrar contas por status"
            className="flex gap-1 rounded-xl border-2 border-slate-200 bg-white p-1"
          >
            {FILTROS.map((opcao) => (
              <button
                key={opcao.valor}
                type="button"
                onClick={() => aoMudarFiltro(opcao.valor)}
                aria-pressed={filtro === opcao.valor}
                data-testid={`filtro-${opcao.valor}`}
                className={`min-h-[44px] rounded-lg px-3 text-[16px] font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 ${
                  filtro === opcao.valor
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {opcao.label}
              </button>
            ))}
          </div>
          <Botao variante="primario" onClick={aoNovaConta} data-testid="financeiro-nova-conta">
            <Plus className="h-5 w-5" aria-hidden="true" />
            Nova conta
          </Botao>
        </div>
      </header>

      <TabelaContas
        titulo="Contas a pagar"
        descricao="O que ainda precisa sair do caixa."
        contas={aPagar}
        vazio="Nenhuma conta a pagar — lance em “Nova conta”."
        aoQuitar={aoQuitar}
        aoCancelar={aoCancelar}
      />

      <TabelaContas
        titulo="Contas a receber"
        descricao="O que ainda precisa entrar no caixa."
        contas={aReceber}
        vazio="Nenhuma conta a receber — lance em “Nova conta”."
        aoQuitar={aoQuitar}
        aoCancelar={aoCancelar}
      />
    </div>
  );
};
