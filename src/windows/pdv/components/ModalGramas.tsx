/**
 * Entrada de gramas do PDV (Spec 03 — §2, fluxo 2).
 *
 * - Teclado numérico grande na tela (sem calculadora do operador).
 * - Atalhos: +100 g · −100 g · +500 g.
 * - Aceita "250" (gramas) ou "0,250" (kg, vírgula pt-BR) → sempre gramas inteiras.
 * - O subtotal aparece imediatamente: round(g × preço_kg / 1000).
 */

import React, { useEffect, useState } from 'react';
import { Minus, Plus, Scale } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import { formatBRL, formatGramas } from '../../../lib/format';
import { parseGramas, precoGramasParaCentavos } from '../../../lib/units';

export interface ModalGramasProps {
  aberto: boolean;
  nomeProduto: string;
  precoKgCentavos: number;
  valorInicial?: number;
  onConfirmar: (gramas: number) => void;
  onCancelar: () => void;
}

const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', ','];

export const ModalGramas: React.FC<ModalGramasProps> = ({
  aberto,
  nomeProduto,
  precoKgCentavos,
  valorInicial = 0,
  onConfirmar,
  onCancelar,
}) => {
  const [texto, setTexto] = useState(valorInicial > 0 ? String(valorInicial) : '');

  useEffect(() => {
    if (aberto) {
      setTexto(valorInicial > 0 ? String(valorInicial) : '');
    }
  }, [aberto, valorInicial]);

  const gramas = parseGramas(texto);
  const valido = gramas !== null && gramas > 0;
  const totalCentavos = valido ? precoGramasParaCentavos(gramas, precoKgCentavos) : 0;

  function definirTextoLimitado(valor: string) {
    setTexto(valor.slice(0, 10));
  }

  function ajustar(delta: number) {
    const base = gramas ?? 0;
    const novo = Math.max(0, base + delta);
    definirTextoLimitado(String(novo));
  }

  function confirmar() {
    if (!valido || gramas === null) return;
    onConfirmar(gramas);
  }

  return (
    <Modal
      aberto={aberto}
      titulo="Quanto vai levar?"
      descricao={`${nomeProduto} — ${formatBRL(precoKgCentavos)} por kg`}
      onFechar={onCancelar}
      largura="md"
      rodape={
        <>
          <Botao variante="secundario" tamanho="lg" onClick={onCancelar}>
            Cancelar
          </Botao>
          <Botao
            variante="primario"
            tamanho="lg"
            disabled={!valido}
            onClick={confirmar}
            data-foco-inicial
            data-testid="confirmar-gramas"
          >
            Adicionar {valido ? formatGramas(gramas) : ''}
          </Botao>
        </>
      }
    >
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <label htmlFor="pdv-gramas" className="block text-[18px] font-semibold text-slate-700">
            Peso em gramas (ou kg: 0,250)
          </label>
          <div className="mt-2 flex items-center gap-3">
            <input
              id="pdv-gramas"
              value={texto}
              onChange={(e) => definirTextoLimitado(e.target.value)}
              inputMode="decimal"
              maxLength={10}
              autoComplete="off"
              placeholder="0"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  confirmar();
                }
              }}
              className="min-h-[64px] w-full rounded-xl border-2 border-slate-300 bg-white px-4 text-[32px] font-bold tabular-nums text-slate-900 focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
            />
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <Botao onClick={() => ajustar(-100)} aria-label="Menos 100 gramas">
              <Minus className="h-5 w-5" aria-hidden="true" />100 g
            </Botao>
            <Botao onClick={() => ajustar(100)} aria-label="Mais 100 gramas">
              <Plus className="h-5 w-5" aria-hidden="true" />100 g
            </Botao>
            <Botao onClick={() => ajustar(500)} aria-label="Mais 500 gramas">
              <Plus className="h-5 w-5" aria-hidden="true" />500 g
            </Botao>
          </div>

          <p className="mt-4 text-[18px] text-slate-600">
            {valido ? (
              <>
                <Scale className="mr-1 inline h-5 w-5" aria-hidden="true" />
                <strong className="tabular-nums">{formatGramas(gramas)}</strong>
              </>
            ) : (
              'Digite o peso. Ex.: 250 (gramas) ou 0,250 (kg).'
            )}
          </p>
        </div>

        <div className="rounded-2xl border-2 border-slate-200 bg-slate-50 p-5">
          <p className="text-[18px] font-semibold uppercase tracking-wide text-slate-600">
            Total da linha
          </p>
          <p className="mt-2 text-[44px] font-black leading-none tabular-nums text-emerald-800">
            {formatBRL(totalCentavos)}
          </p>
          <p className="mt-3 text-[16px] text-slate-600">
            {formatBRL(precoKgCentavos)} por kg · arredondado no centavo
          </p>

          <div className="mt-5 grid grid-cols-3 gap-2">
            {TECLAS.map((tecla) => (
              <button
                key={tecla}
                type="button"
                onClick={() => setTexto((t) => {
                  const proximo = t === '0' ? tecla : `${t}${tecla}`;
                  return proximo.slice(0, 10);
                })}
                className="min-h-[56px] rounded-xl border-2 border-slate-300 bg-white text-[26px] font-bold text-slate-900 hover:bg-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
              >
                {tecla}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setTexto((t) => t.slice(0, -1))}
              aria-label="Apagar último dígito"
              className="min-h-[56px] rounded-xl border-2 border-slate-300 bg-white text-[20px] font-bold text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            >
              Apagar
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
