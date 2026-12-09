/**
 * Alterar venda (F4) — Spec 03 — §2.
 *
 * Busca por número ou lista das últimas vendas; ao escolher, os itens vão
 * para o carrinho em modo "edição" (o diff de total aparece no carrinho).
 */

import React, { useState } from 'react';
import { Search, Printer } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import type { Sale } from '../../../types';
import { formatBRL, formatDateTimeBR } from '../../../lib/format';

export interface ModalAlterarProps {
  aberto: boolean;
  vendas: Sale[];
  carregando: boolean;
  onFechar: () => void;
  aoBuscarPorNumero: (numero: string) => void;
  aoEscolherVenda: (venda: Sale) => void;
  aoReimprimir: (venda: Sale) => void;
}

export const ModalAlterar: React.FC<ModalAlterarProps> = ({
  aberto,
  vendas,
  carregando,
  onFechar,
  aoBuscarPorNumero,
  aoEscolherVenda,
  aoReimprimir,
}) => {
  const [numero, setNumero] = useState('');

  return (
    <Modal
      aberto={aberto}
      titulo="Alterar venda"
      descricao="Busque pelo número (ex.: V-20261208-0001) ou escolha uma venda recente."
      onFechar={onFechar}
      largura="md"
      rodape={
        <Botao variante="secundario" tamanho="lg" onClick={onFechar}>
          Fechar
        </Botao>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          aoBuscarPorNumero(numero.trim());
        }}
        className="flex gap-2"
      >
        <label htmlFor="pdv-alterar-numero" className="sr-only">
          Número da venda
        </label>
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
          <input
            id="pdv-alterar-numero"
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            placeholder="Número da venda"
            autoComplete="off"
            className="min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white pl-10 pr-3 text-[20px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
          />
        </div>
        <Botao type="submit" variante="primario" tamanho="lg" data-testid="buscar-venda-alterar">
          Buscar
        </Botao>
      </form>

      <h3 className="mt-5 text-[18px] font-bold uppercase tracking-wide text-slate-600">
        Últimas vendas
      </h3>

      {carregando && <p className="mt-2 text-[18px] text-slate-500">Carregando…</p>}

      {!carregando && vendas.length === 0 && (
        <p className="mt-2 text-[18px] text-slate-500">Nenhuma venda recente.</p>
      )}

      <ul className="mt-2 divide-y divide-slate-200">
        {vendas.map((venda) => (
          <li key={venda.id} className="flex min-h-[64px] items-center gap-2 px-2 py-2">
            <button
              type="button"
              onClick={() => aoEscolherVenda(venda)}
              data-testid="venda-recente"
              data-numero={venda.numero}
              className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg py-2 text-left hover:bg-slate-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            >
              <span className="min-w-0">
                <span className="block text-[20px] font-bold tabular-nums text-slate-900">
                  {venda.numero}
                </span>
                <span className="block text-[16px] text-slate-500">
                  {formatDateTimeBR(venda.criadoEm)} · {venda.status === 'CONFIRMADA' ? 'confirmada' : venda.status === 'CANCELADA' ? 'cancelada' : 'estorno parcial'}
                </span>
              </span>
              <span className="shrink-0 text-[20px] font-bold tabular-nums text-slate-900">
                {formatBRL(venda.totalCentavos)}
              </span>
            </button>
            <Botao
              variante="secundario"
              onClick={() => aoReimprimir(venda)}
              data-testid="venda-recente-imprimir"
              aria-label={`Imprimir comprovante da venda ${venda.numero}`}
            >
              <Printer className="h-5 w-5" aria-hidden="true" />
              Comprovante
            </Botao>
          </li>
        ))}
      </ul>
    </Modal>
  );
};
