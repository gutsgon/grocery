/**
 * Toasts do PDV (Spec 03 — "toast 'Venda V-... confirmada'").
 * Região `aria-live="polite"`: o leitor de tela anuncia sem interromper.
 */

import React from 'react';
import { CheckCircle2, Info, X } from 'lucide-react';

export type TipoToast = 'sucesso' | 'info';

export interface ToastItem {
  id: number;
  texto: string;
  tipo: TipoToast;
}

export interface ToastAreaProps {
  toasts: ToastItem[];
  onFechar: (id: number) => void;
}

const ESTILOS: Record<TipoToast, string> = {
  sucesso: 'bg-emerald-700 text-white border-emerald-800',
  info: 'bg-slate-800 text-white border-slate-900',
};

export const ToastArea: React.FC<ToastAreaProps> = ({ toasts, onFechar }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      data-testid="toast-area"
      className="pointer-events-none fixed bottom-6 left-1/2 z-[60] flex w-full max-w-2xl -translate-x-1/2 flex-col items-center gap-2 px-4"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          data-testid="toast"
          className={`pointer-events-auto flex w-full items-center gap-3 rounded-xl border-2 px-4 py-3 shadow-xl ${ESTILOS[toast.tipo]}`}
        >
          {toast.tipo === 'sucesso' ? (
            <CheckCircle2 className="h-6 w-6 shrink-0" aria-hidden="true" />
          ) : (
            <Info className="h-6 w-6 shrink-0" aria-hidden="true" />
          )}
          <p className="flex-1 text-[20px] font-semibold leading-snug">{toast.texto}</p>
          <button
            type="button"
            onClick={() => onFechar(toast.id)}
            aria-label="Fechar aviso"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-white/20 focus:outline-none focus-visible:ring-4 focus-visible:ring-white/60"
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
};
