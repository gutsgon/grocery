/**
 * Botões do Empório (Spec 03 — UX normativo).
 * Alvos ≥ 44×44px, foco visível, fonte ≥ 18px, sem `alert()` nativo.
 */

import React from 'react';

export type VarianteBotao = 'primario' | 'secundario' | 'perigo' | 'fantasma';

export interface BotaoProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: VarianteBotao;
  tamanho?: 'md' | 'lg' | 'xl';
  larguraTotal?: boolean;
}

const VARIANTES: Record<VarianteBotao, string> = {
  primario:
    'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:border-slate-300 disabled:text-slate-500',
  secundario:
    'bg-white text-slate-800 border-slate-300 hover:bg-slate-100 disabled:text-slate-400',
  perigo:
    'bg-red-700 text-white border-red-700 hover:bg-red-800 disabled:bg-slate-300 disabled:border-slate-300',
  fantasma:
    'bg-transparent text-slate-700 border-transparent hover:bg-slate-100 disabled:text-slate-400',
};

const TAMANHOS: Record<NonNullable<BotaoProps['tamanho']>, string> = {
  md: 'min-h-[44px] px-4 py-2 text-[18px]',
  lg: 'min-h-[52px] px-5 py-3 text-[20px]',
  xl: 'min-h-[60px] px-6 py-4 text-[22px]',
};

export const Botao: React.FC<BotaoProps> = ({
  variante = 'secundario',
  tamanho = 'md',
  larguraTotal = false,
  className = '',
  type = 'button',
  ...resto
}) => {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 rounded-xl border font-semibold transition focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 disabled:cursor-not-allowed ${
        VARIANTES[variante]
      } ${TAMANHOS[tamanho]} ${larguraTotal ? 'w-full' : ''} ${className}`}
      {...resto}
    />
  );
};
