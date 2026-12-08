/**
 * Empório — Janela Caixa (PDV).
 * Abre direto na venda rápida. Sem navegação administrativa.
 * Fonte grande, alto contraste, poucos cliques.
 */

import React from 'react';
import { ShoppingBag, AlertTriangle, Clock, Layout } from 'lucide-react';
import { formatDateTimeBR } from '../../lib/format';

interface AppPDVProps {}

export const AppPDV: React.FC<AppPDVProps> = () => {
  return (
    <div className="h-screen w-screen overflow-hidden bg-slate-50 text-slate-900 font-sans antialiased flex flex-col">
      {/* Barra superior */}
      <header className="h-16 border-b border-slate-200 bg-white flex items-center justify-between px-6 shrink-0 shadow-sm">
        <div className="flex items-center gap-3">
          <ShoppingBag className="w-7 h-7 text-emerald-700" />
          <div>
            <h1 className="text-lg font-bold tracking-tight">Empório</h1>
            <p className="text-xs text-slate-500">PDV — Venda Rápida</p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="hidden md:flex items-center gap-3 text-xs text-slate-500">
            <Clock className="w-4 h-4" />
            <span id="clock">{formatDateTimeBR(new Date())}</span>
          </div>

          {/* Badge de alertas */}
          <button
            className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 transition"
            title="Ver alertas de estoque e validade"
          >
            <AlertTriangle className="w-4 h-4" />
            <span className="font-semibold text-xs">Alertas</span>
            <span className="px-1.5 py-0.5 rounded text-xs bg-amber-200 text-amber-900 font-bold">0</span>
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-hidden relative">
        {/* Área de venda - a ser preenchida na Spec 03 */}
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center">
            <div className="w-16 h-16 rounded-full bg-slate-200 flex items-center justify-center mx-auto mb-4">
              <Layout className="w-8 h-8 text-slate-400" />
            </div>
            <h2 className="text-xl font-semibold text-slate-800">PDV do Empório</h2>
            <p className="text-slate-500 text-sm mt-2">
              Módulo de venda rápida em construção.<br />
                          Escolha produtos, informe gramas/unidade e confirme.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
};
