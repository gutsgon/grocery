/**
 * Busca de produtos do PDV (Spec 03 — §2, fluxo 1).
 *
 * - Campo único com autofocus permanente (USB wedge).
 * - Enter: busca exata por código de barras; senão busca por nome.
 * - Até 8 sugestões navegáveis pelo teclado (↑ ↓ Enter Esc).
 */

import React, { useEffect, useRef } from 'react';
import { Search, X } from 'lucide-react';
import type { Product } from '../../../types';

export interface BarraBuscaProps {
  valor: string;
  aoMudar: (valor: string) => void;
  aoEnviar: (termo: string) => void;
  sugestoes: Product[];
  /** Termo para o qual as sugestões foram carregadas (permite saber se estão velhas). */
  termoSugestoes?: string;
  aoEscolherSugestao: (produto: Product) => void;
  aoFocarBusca: () => void;
  mensagem?: string;
  /** Ref externo para o campo (o pai refocusa após confirmar/fechar cupom). */
  refInputExterno?: React.RefObject<HTMLInputElement | null>;
}

export const BarraBusca: React.FC<BarraBuscaProps> = ({
  valor,
  aoMudar,
  aoEnviar,
  sugestoes,
  termoSugestoes,
  aoEscolherSugestao,
  aoFocarBusca,
  mensagem,
  refInputExterno,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [indiceAtivo, setIndiceAtivo] = React.useState(0);

  const definirRef = React.useCallback(
    (elemento: HTMLInputElement | null) => {
      inputRef.current = elemento;
      if (refInputExterno) refInputExterno.current = elemento;
    },
    [refInputExterno]
  );

  useEffect(() => {
    setIndiceAtivo(0);
  }, [sugestoes]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function aoTeclar(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setIndiceAtivo((i) => Math.min(i + 1, Math.max(0, sugestoes.length - 1)));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setIndiceAtivo((i) => Math.max(0, i - 1));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      // Só usa a sugestão em memória se ela for do termo atual (pode estar
      // velha se o operador digitou mais rápido que a busca).
      const sugestoesAtuais = termoSugestoes === valor.trim();
      if (sugestoesAtuais && sugestoes.length > 0 && indiceAtivo < sugestoes.length) {
        aoEscolherSugestao(sugestoes[indiceAtivo]);
        return;
      }
      aoEnviar(valor);
      return;
    }
    if (event.key === 'Escape' && sugestoes.length > 0) {
      event.preventDefault();
      setIndiceAtivo(0);
    }
  }

  return (
    <div className="relative">
      <label htmlFor="pdv-busca" className="sr-only">
        Buscar produto por nome ou código de barras
      </label>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-4 top-1/2 h-6 w-6 -translate-y-1/2 text-slate-500"
          aria-hidden="true"
        />
        <input
          id="pdv-busca"
          ref={definirRef}
          value={valor}
          onChange={(e) => aoMudar(e.target.value)}
          onKeyDown={aoTeclar}
          onFocus={aoFocarBusca}
          autoComplete="off"
          spellCheck={false}
          placeholder="Bipe ou digite o produto…"
          aria-describedby={mensagem ? 'pdv-busca-dica' : undefined}
          aria-expanded={sugestoes.length > 0}
          aria-controls="pdv-sugestoes"
          role="combobox"
          aria-autocomplete="list"
          className="min-h-[56px] w-full rounded-xl border-2 border-slate-300 bg-white pl-12 pr-12 text-[22px] font-medium text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
        />
        {valor && (
          <button
            type="button"
            onClick={() => {
              aoMudar('');
              inputRef.current?.focus();
            }}
            aria-label="Limpar busca"
            className="absolute right-2 top-1/2 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
          >
            <X className="h-6 w-6" aria-hidden="true" />
          </button>
        )}
      </div>

      {mensagem && (
        <p id="pdv-busca-dica" className="mt-2 text-[18px] text-slate-600">
          {mensagem}
        </p>
      )}

      {sugestoes.length > 0 && (
        <ul
          id="pdv-sugestoes"
          role="listbox"
          aria-label="Sugestões de produtos"
          className="absolute z-30 mt-2 w-full overflow-hidden rounded-xl border-2 border-slate-200 bg-white shadow-xl"
        >
          {sugestoes.map((produto, indice) => (
            <li key={produto.id} role="option" aria-selected={indice === indiceAtivo}>
              <button
                type="button"
                onMouseEnter={() => setIndiceAtivo(indice)}
                onClick={() => aoEscolherSugestao(produto)}
                className={`flex w-full items-center justify-between gap-4 px-4 py-3 text-left text-[20px] focus:outline-none ${
                  indice === indiceAtivo ? 'bg-emerald-600 text-white' : 'text-slate-900'
                }`}
              >
                <span className="truncate font-semibold">{produto.nome}</span>
                <span className={indice === indiceAtivo ? 'text-white' : 'text-slate-500'}>
                  {produto.tipoVenda === 'G' ? 'Granel' : 'Unidade'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
