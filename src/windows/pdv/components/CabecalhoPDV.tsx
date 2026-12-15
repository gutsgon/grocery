/**
 * Barra superior do PDV (Spec 03 — §2).
 * Nome da loja, estado do caixa, badge de alertas, relógio e atalho para Gestão.
 */

import React from 'react';
import { ShoppingBag, AlertTriangle, Clock, Layout, Lock, Unlock, History, Ban } from 'lucide-react';
import type { AlertaResumo, CashSession } from '../../../types';
import { formatDateTimeBR } from '../../../lib/format';

export interface CabecalhoPDVProps {
  nomeLoja: string;
  sessao?: CashSession;
  alertas: AlertaResumo;
  relogio: string;
  aoAbrirGestao: () => void;
  aoAlternarCaixa: () => void;
  aoVerAlertas: () => void;
  aoVerHistorico: () => void;
  aoCancelarVenda: () => void;
}

export const CabecalhoPDV: React.FC<CabecalhoPDVProps> = ({
  nomeLoja,
  sessao,
  alertas,
  relogio,
  aoAbrirGestao,
  aoAlternarCaixa,
  aoVerAlertas,
  aoVerHistorico,
  aoCancelarVenda,
}) => {
  const caixaAberto = Boolean(sessao && sessao.status === 'ABERTO');
  const totalAlertas = alertas.total ?? 0;

  return (
    <header className="h-20 shrink-0 border-b border-slate-200 bg-white shadow-sm">
      <div className="flex h-full items-center justify-between gap-4 px-6">
        <div className="flex min-w-0 items-center gap-3">
          <ShoppingBag className="h-8 w-8 shrink-0 text-emerald-700" aria-hidden="true" />
          <div className="min-w-0">
            <h1 className="truncate text-[24px] font-bold leading-tight tracking-tight text-slate-900">
              {nomeLoja}
            </h1>
            <p className="text-[16px] leading-tight text-slate-500">Caixa — Venda Rápida</p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={aoAlternarCaixa}
            data-testid="alternar-caixa"
            aria-label={caixaAberto ? 'Caixa aberto. Clique para ver o caixa.' : 'Caixa fechado. Clique para abrir o caixa.'}
            className={`flex min-h-[44px] items-center gap-2 rounded-xl border-2 px-4 py-2 text-[18px] font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 ${
              caixaAberto
                ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                : 'border-amber-500 bg-amber-50 text-amber-900'
            }`}
          >
            {caixaAberto ? (
              <Unlock className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Lock className="h-5 w-5" aria-hidden="true" />
            )}
            <span>{caixaAberto ? 'Caixa aberto' : 'Caixa fechado'}</span>
          </button>

          <button
            type="button"
            onClick={aoVerAlertas}
            aria-label={`Alertas: ${totalAlertas} pendente(s). ${alertas.estoqueBaixo} de estoque baixo, ${alertas.validadeProxima} de validade.`}
            className="flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-amber-300 bg-amber-50 px-4 py-2 text-[18px] font-semibold text-amber-900 hover:bg-amber-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-amber-300"
          >
            <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            <span>Alertas</span>
            <span
              className={`rounded-lg px-2 py-0.5 text-[18px] font-bold ${
                totalAlertas > 0 ? 'bg-amber-600 text-white' : 'bg-amber-200 text-amber-900'
              }`}
            >
              {totalAlertas}
            </span>
          </button>

          <div className="hidden items-center gap-2 text-[18px] text-slate-600 lg:flex">
            <Clock className="h-5 w-5" aria-hidden="true" />
            <span className="tabular-nums">{relogio}</span>
          </div>

          <button type="button" onClick={aoVerHistorico} data-testid="pdv-historico" className="flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-3 py-2 text-[16px] font-semibold text-slate-800 hover:bg-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300">
            <History className="h-5 w-5" aria-hidden="true" /> Histórico (F4)
          </button>
          <button type="button" onClick={aoCancelarVenda} data-testid="pdv-cancelar-venda" className="flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-red-300 bg-red-50 px-3 py-2 text-[16px] font-semibold text-red-900 hover:bg-red-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-red-300">
            <Ban className="h-5 w-5" aria-hidden="true" /> Cancelar venda (F9)
          </button>
          <button
            type="button"
            onClick={aoAbrirGestao}
            className="flex min-h-[44px] items-center gap-2 rounded-xl border-2 border-slate-300 bg-white px-4 py-2 text-[18px] font-semibold text-slate-800 hover:bg-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
          >
            <Layout className="h-5 w-5" aria-hidden="true" />
            <span>Gestão</span>
            <kbd className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[14px] font-semibold text-slate-600">
              Ctrl+G
            </kbd>
          </button>
        </div>
      </div>
    </header>
  );
};

export function relogioAgora(): string {
  return formatDateTimeBR(new Date());
}
