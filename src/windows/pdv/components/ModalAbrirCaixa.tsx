/**
 * Abertura de caixa (inline no PDV) — Spec 03 — §3.
 * Sem `prompt()`/`alert()` nativos: o valor é digitado no próprio diálogo.
 */

import React, { useState } from 'react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import { parseBRL } from '../../../lib/format';

export interface ModalAbrirCaixaProps {
  aberto: boolean;
  onFechar: () => void;
  aoAbrir: (operador: string, aberturaCentavos: number) => void;
}

export const ModalAbrirCaixa: React.FC<ModalAbrirCaixaProps> = ({
  aberto,
  onFechar,
  aoAbrir,
}) => {
  const [operador, setOperador] = useState('');
  const [valor, setValor] = useState('0,00');

  function confirmar() {
    const centavos = parseBRL(valor);
    if (!operador.trim()) return;
    aoAbrir(operador.trim(), centavos === null ? 0 : Math.max(0, centavos));
  }

  return (
    <Modal
      aberto={aberto}
      titulo="Abrir caixa"
      descricao="Informe quem está no caixa e quanto há na gaveta."
      onFechar={onFechar}
      largura="sm"
      rodape={
        <>
          <Botao variante="secundario" tamanho="lg" onClick={onFechar}>
            Cancelar
          </Botao>
          <Botao
            variante="primario"
            tamanho="lg"
            disabled={!operador.trim()}
            data-testid="confirmar-abrir-caixa"
            onClick={confirmar}
          >
            Abrir caixa
          </Botao>
        </>
      }
    >
      <label className="block">
        <span className="block text-[18px] font-semibold text-slate-700">Operador *</span>
        <input
          type="text"
          value={operador}
          onChange={(e) => setOperador(e.target.value)}
          placeholder="Seu nome"
          data-testid="caixa-operador"
          data-foco-inicial
          className="mt-1 min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-[20px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
        />
      </label>

      <label className="mt-4 block">
        <span className="block text-[18px] font-semibold text-slate-700">Valor inicial (R$)</span>
        <input
          type="text"
          inputMode="decimal"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          className="mt-1 min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-[20px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
        />
      </label>
    </Modal>
  );
};
