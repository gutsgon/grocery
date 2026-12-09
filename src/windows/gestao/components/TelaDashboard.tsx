/**
 * Dashboard Financeiro (Spec 05 §2).
 *
 * 4 cards grandes no topo (valor >= 28px, rótulo >= 14px) + 3 blocos:
 * próximas movimentações (7 dias), contas a pagar e contas a receber.
 *
 * Definição (normativa): saldo previsto = (a receber − a pagar) + caixa atual.
 * A sub-legenda do card mostra o caixa atual ("inclui caixa").
 */

import React from 'react';
import {
  TrendingUp,
  ArrowDownCircle,
  ArrowUpCircle,
  Wallet,
  Plus,
  CalendarClock,
} from 'lucide-react';
import type { Expense } from '../../../types';
import type { ResumoFinanceiro } from '../../../ipc-contract';
import { formatBRL } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';
import { TabelaContas, rotuloVencimento, dataBR } from './TabelaContas';

export interface TelaDashboardProps {
  resumo?: ResumoFinanceiro;
  proximas: Expense[];
  aPagar: Expense[];
  aReceber: Expense[];
  aoNovaConta: () => void;
  aoQuitar: (conta: Expense) => void;
  aoCancelar: (conta: Expense) => void;
  aoVerFinanceiro: () => void;
}

function Card({
  rotulo,
  valor,
  subtexto,
  icone,
  tom,
  testid,
}: {
  rotulo: string;
  valor: string;
  subtexto: string;
  icone: React.ReactNode;
  tom: string;
  testid: string;
}) {
  return (
    <div
      data-testid={testid}
      className="flex min-w-0 flex-col gap-1 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <p className="flex items-center gap-2 text-[15px] font-semibold uppercase tracking-wide text-slate-500">
        <span className={`grid h-8 w-8 place-items-center rounded-lg ${tom}`} aria-hidden="true">
          {icone}
        </span>
        {rotulo}
      </p>
      <p className="text-[30px] font-bold leading-tight tabular-nums text-slate-900">{valor}</p>
      <p className="text-[15px] text-slate-500">{subtexto}</p>
    </div>
  );
}

export const TelaDashboard: React.FC<TelaDashboardProps> = ({
  resumo,
  proximas,
  aPagar,
  aReceber,
  aoNovaConta,
  aoQuitar,
  aoCancelar,
  aoVerFinanceiro,
}) => {
  const vendas = resumo?.vendasHojeCentavos ?? 0;
  const receber = resumo?.aReceberCentavos ?? 0;
  const pagar = resumo?.aPagarCentavos ?? 0;
  const saldo = resumo?.saldoPrevistoCentavos ?? 0;
  const caixa = resumo?.caixaAtualCentavos ?? 0;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight text-slate-900">Dashboard</h1>
          <p className="text-[17px] text-slate-600">
            A situação do dinheiro do empório em 5 segundos.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Botao onClick={aoVerFinanceiro} data-testid="dashboard-ver-financeiro">
            <Wallet className="h-5 w-5" aria-hidden="true" />
            Ver contas
          </Botao>
          <Botao variante="primario" onClick={aoNovaConta} data-testid="dashboard-nova-conta">
            <Plus className="h-5 w-5" aria-hidden="true" />
            Nova conta
          </Botao>
        </div>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card
          testid="card-vendas-hoje"
          rotulo="Vendas (hoje)"
          valor={formatBRL(vendas)}
          subtexto="Vendas confirmadas de hoje"
          tom="bg-emerald-100 text-emerald-800"
          icone={<TrendingUp className="h-4 w-4" />}
        />
        <Card
          testid="card-a-receber"
          rotulo="A Receber"
          valor={formatBRL(receber)}
          subtexto="Contas abertas a receber"
          tom="bg-sky-100 text-sky-800"
          icone={<ArrowDownCircle className="h-4 w-4" />}
        />
        <Card
          testid="card-a-pagar"
          rotulo="A Pagar"
          valor={formatBRL(pagar)}
          subtexto="Contas abertas a pagar"
          tom="bg-terracotta-100 text-terracotta-800"
          icone={<ArrowUpCircle className="h-4 w-4" />}
        />
        <Card
          testid="card-saldo-previsto"
          rotulo="Saldo Previsto"
          valor={formatBRL(saldo)}
          subtexto={`Inclui caixa: ${formatBRL(caixa)}`}
          tom="bg-amber-100 text-amber-900"
          icone={<Wallet className="h-4 w-4" />}
        />
      </div>

      <section
        data-testid="bloco-proximas"
        className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <header className="mb-4 flex items-start gap-3">
          <span
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-slate-900 text-white"
            aria-hidden="true"
          >
            <CalendarClock className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-[20px] font-bold leading-tight text-slate-900">
              Próximas movimentações
            </h2>
            <p className="text-[16px] leading-snug text-slate-600">Próximos 7 dias.</p>
          </div>
          <span className="ml-auto rounded-xl bg-slate-100 px-3 py-1 text-[17px] font-bold tabular-nums text-slate-800">
            {proximas.length}
          </span>
        </header>

        {proximas.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 px-4 py-6 text-center text-[17px] text-slate-500">
            Nenhuma movimentação nos próximos 7 dias.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {proximas.map((conta) => (
              <li
                key={conta.id}
                data-testid="item-proxima"
                className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-200 px-4 py-2"
              >
                <span className="text-[17px] font-semibold text-slate-900">{conta.descricao}</span>
                <span className="text-[16px] text-slate-500">
                  {conta.tipo === 'PAGAR' ? 'a pagar' : 'a receber'} · {dataBR(conta.vencimento)} (
                  {rotuloVencimento(conta.vencimento)})
                </span>
                <span className="ml-auto text-[18px] font-bold tabular-nums text-slate-900">
                  {formatBRL(conta.valorCentavos)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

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
