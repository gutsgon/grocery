/**
 * Grade de produtos do PDV (Spec 03 — §2: "grade de produtos (cards grandes)").
 *
 * Cada card mostra nome, preço (por kg ou por unidade), disponibilidade e a
 * validade do lote mais próximo (o PDV **não** escolhe lote — é FEFO no core).
 */

import React from 'react';
import { Package, PackageX, Scale } from 'lucide-react';
import { formatBRL, formatGramas } from '../../../lib/format';
import type { Product } from '../../../types';

export interface GradeProdutosProps {
  produtos: Product[];
  /** productId → validade do lote mais próximo (YYYY-MM-DD) */
  validadeLote: Record<string, string>;
  aoEscolher: (produto: Product) => void;
}

function dataBr(iso: string): string {
  const partes = iso.split('-');
  if (partes.length !== 3) return iso;
  return `${partes[2]}/${partes[1]}`;
}

export const GradeProdutos: React.FC<GradeProdutosProps> = ({
  produtos,
  validadeLote,
  aoEscolher,
}) => {
  if (produtos.length === 0) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <PackageX className="mx-auto h-14 w-14 text-slate-400" aria-hidden="true" />
          <p className="mt-4 text-[20px] font-semibold text-slate-700">
            Nenhum produto para mostrar.
          </p>
          <p className="mt-1 text-[18px] text-slate-500">
            Busque pelo nome ou bip o código de barras.
          </p>
        </div>
      </div>
    );
  }

  return (
    <ul className="grid grid-cols-2 gap-4 xl:grid-cols-3 2xl:grid-cols-4">
      {produtos.map((produto) => {
        const semEstoque = produto.estoqueAtual <= 0;
        const validade = validadeLote[produto.id];
        const granel = produto.tipoVenda === 'G';

        return (
          <li key={produto.id}>
            <button
              type="button"
              disabled={semEstoque}
              onClick={() => aoEscolher(produto)}
              data-testid="produto-card"
              data-produto={produto.nome}
              aria-label={`${produto.nome}. ${
                granel ? `${formatBRL(produto.precoVendaCentavos)} por kg` : formatBRL(produto.precoVendaCentavos)
              }. Disponível: ${
                granel ? formatGramas(produto.estoqueAtual) : `${produto.estoqueAtual} unidades`
              }.${semEstoque ? ' Sem estoque.' : ''}`}
              className={`flex h-full min-h-[128px] w-full flex-col items-start gap-1 rounded-2xl border-2 p-4 text-left transition focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 ${
                semEstoque
                  ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
                  : 'border-slate-200 bg-white text-slate-900 hover:border-emerald-600 hover:bg-emerald-50'
              }`}
            >
              <div className="flex w-full items-start justify-between gap-2">
                <span className="text-[20px] font-bold leading-tight">{produto.nome}</span>
                {granel && (
                  <Scale className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
                )}
              </div>

              <span className="text-[22px] font-bold tabular-nums text-emerald-800">
                {formatBRL(produto.precoVendaCentavos)}
                <span className="text-[16px] font-semibold text-slate-500">
                  {granel ? ' /kg' : ' /un'}
                </span>
              </span>

              <span className="text-[16px] tabular-nums text-slate-600">
                disp. {granel ? formatGramas(produto.estoqueAtual) : `${produto.estoqueAtual} un`}
              </span>

              {validade && !semEstoque && (
                <span className="text-[15px] text-amber-800">
                  lote mais próximo vence {dataBr(validade)}
                </span>
              )}

              {semEstoque && (
                <span className="inline-flex items-center gap-1 text-[16px] font-semibold text-red-700">
                  <Package className="h-4 w-4" aria-hidden="true" /> sem estoque
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
};
