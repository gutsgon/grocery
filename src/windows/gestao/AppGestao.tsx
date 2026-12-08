/**
 * Empório — Janela Gestão.
 * Catálogo, Lotes & Validade, Entrada de Estoque, Alertas, Financeiro e Configurações.
 */

import React from 'react';
import { Layout, Package, ShieldAlert, Truck, BarChart3, Settings } from 'lucide-react';

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: Layout },
  { id: 'produtos', label: 'Catálogo', icon: Package },
  { id: 'lotes', label: 'Lotes & Validade', icon: ShieldAlert },
  { id: 'estoque', label: 'Entrada de Estoque', icon: Truck },
  { id: 'alertas', label: 'Alertas', icon: ShieldAlert },
  { id: 'financeiro', label: 'Financeiro', icon: BarChart3 },
  { id: 'config', label: 'Configurações', icon: Settings },
] as const;

interface AppGestaoProps {}

export const AppGestao: React.FC<AppGestaoProps> = () => {
  const [active, setActive] = React.useState<typeof NAV[number]['id']>('dashboard');

  return (
    <div className="h-screen w-screen overflow-hidden bg-slate-50 text-slate-900 font-sans antialiased flex">
      {/* Sidebar */}
      <aside className="w-64 h-full bg-white border-r border-slate-200 shrink-0 flex flex-col">
        <div className="p-6 border-b border-slate-200">
          <h2 className="text-lg font-bold tracking-tight">Empório</h2>
          <p className="text-xs text-slate-500 mt-1">Gestão</p>
        </div>

        <nav className="flex-1 overflow-y-auto p-4 space-y-1">
          {NAV.map((item) => {
            const Icon = item.icon;
            const isActive = active === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActive(item.id)}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition ${
                  isActive
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700/50'
                }`}
              >
                <Icon className={`w-5 h-5 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 text-xs text-slate-500">
          Empório • v1.0 • PT-BR / R$
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-8">
        {/* Conteúdo por aba - a ser preenchido nas Specs 04 e 05 */}
        <div className="text-center mt-32">
          <div className="w-16 h-16 rounded-full bg-slate-200 flex items-center justify-center mx-auto mb-4">
            <Layout className="w-8 h-8 text-slate-400" />
          </div>
          <h2 className="text-xl font-semibold text-slate-800">Gestão do Empório</h2>
          <p className="text-slate-500 text-sm mt-2">
            Selecione uma opção no menu à esquerda.<br />
            Catálogo, lotes, validade, estoque, financeiro e configurações.
          </p>
        </div>
      </main>
    </div>
  );
};
