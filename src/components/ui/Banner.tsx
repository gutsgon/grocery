/**
 * Banner de erro (Spec 03 — §2: "erros exibidos em banner legível").
 * Nunca `alert()` nativo: o erro aparece aqui, com título e detalhe.
 */

import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface BannerProps {
  titulo: string;
  mensagem: string;
  onFechar?: () => void;
  tom?: 'erro' | 'aviso' | 'info';
}

const TONS: Record<NonNullable<BannerProps['tom']>, string> = {
  erro: 'bg-red-50 border-red-300 text-red-900',
  aviso: 'bg-amber-50 border-amber-300 text-amber-900',
  info: 'bg-sky-50 border-sky-300 text-sky-900',
};

export const Banner: React.FC<BannerProps> = ({
  titulo,
  mensagem,
  onFechar,
  tom = 'erro',
}) => {
  return (
    <div
      role="alert"
      aria-live="assertive"
      data-testid="banner-erro"
      className={`flex items-start gap-3 rounded-xl border-2 px-4 py-3 ${TONS[tom]}`}
    >
      <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[20px] font-bold leading-tight">{titulo}</p>
        <p className="text-[18px] leading-snug break-words">{mensagem}</p>
      </div>
      {onFechar && (
        <button
          type="button"
          onClick={onFechar}
          aria-label="Fechar aviso"
          className="shrink-0 grid h-11 w-11 place-items-center rounded-lg hover:bg-white/60 focus:outline-none focus-visible:ring-4 focus-visible:ring-red-300"
        >
          <X className="h-6 w-6" aria-hidden="true" />
        </button>
      )}
    </div>
  );
};
