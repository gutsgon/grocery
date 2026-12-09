/**
 * Modal acessível (Spec 03 — UX normativo).
 *
 * - `role="dialog"` + `aria-modal` + rótulo (`aria-labelledby`).
 * - Foco preso dentro do modal enquanto ele estiver aberto.
 * - Botão de fechar visível (alvo ≥ 44px) — sem `alert()`/`confirm()` nativos.
 */

import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export interface ModalProps {
  aberto: boolean;
  titulo: string;
  descricao?: string;
  onFechar: () => void;
  children: React.ReactNode;
  rodape?: React.ReactNode;
  largura?: 'sm' | 'md' | 'lg' | 'xl';
}

const LARGURAS: Record<NonNullable<ModalProps['largura']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-2xl',
  lg: 'max-w-4xl',
  xl: 'max-w-6xl',
};

export const Modal: React.FC<ModalProps> = ({
  aberto,
  titulo,
  descricao,
  onFechar,
  children,
  rodape,
  largura = 'md',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tituloId = React.useId();
  const descricaoId = React.useId();

  // O `onFechar` muda de identidade a cada render do pai; guardamos a versão
  // mais recente numa ref para que o listener de teclado nunca fique velho.
  const onFecharRef = useRef(onFechar);
  onFecharRef.current = onFechar;

  React.useEffect(() => {
    if (!aberto) return;
    const anterior = document.activeElement as HTMLElement | null;
    // `data-foco-inicial` tem PRIORIDADE sobre o primeiro focável: quem
    // abre o modal decide onde o foco começa (ex.: o primeiro campo do
    // formulário, e não o botão "Cancelar" do rodapé).
    const focoInicial =
      containerRef.current?.querySelector<HTMLElement>('[data-foco-inicial]') ??
      containerRef.current?.querySelector<HTMLElement>(
        'button, input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
    focoInicial?.focus();

    function aoTeclar(event: KeyboardEvent) {
      // `Esc` fecha o modal (Spec 05 §3). Só o modal aberto responde — os
      // atalhos do app (F2/F4/F9) continuam bloqueados enquanto ele existe.
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onFecharRef.current();
        return;
      }
      if (event.key !== 'Tab' || !containerRef.current) return;
      const focaveis = Array.from(
        containerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.offsetParent !== null);
      if (focaveis.length === 0) return;
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      if (event.shiftKey && document.activeElement === primeiro) {
        event.preventDefault();
        ultimo.focus();
      } else if (!event.shiftKey && document.activeElement === ultimo) {
        event.preventDefault();
        primeiro.focus();
      }
    }

    document.addEventListener('keydown', aoTeclar, true);
    return () => {
      document.removeEventListener('keydown', aoTeclar, true);
      anterior?.focus?.();
    };
  }, [aberto]);

  if (!aberto) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
      <div
        className="absolute inset-0 bg-slate-900/60"
        onClick={onFechar}
        aria-hidden="true"
      />
      <div
        ref={containerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={tituloId}
        aria-describedby={descricao ? descricaoId : undefined}
        className={`relative w-full ${LARGURAS[largura]} max-h-[88vh] overflow-hidden rounded-2xl bg-white shadow-2xl flex flex-col`}
      >
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id={tituloId} className="text-[24px] font-bold text-slate-900 leading-tight">
              {titulo}
            </h2>
            {descricao && (
              <p id={descricaoId} className="text-[18px] text-slate-600 mt-1">
                {descricao}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onFechar}
            aria-label="Fechar"
            className="shrink-0 grid h-11 w-11 place-items-center rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>

        {rodape && (
          <footer className="border-t border-slate-200 bg-slate-50 px-6 py-4 flex flex-wrap items-center justify-end gap-3">
            {rodape}
          </footer>
        )}
      </div>
    </div>
  );
};
