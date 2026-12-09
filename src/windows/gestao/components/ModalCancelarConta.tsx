/**
 * Confirmação destrutiva de cancelamento de conta (Spec 05 §3).
 *
 * Modal com texto explícito do efeito — nunca `confirm()` nativo.
 */

import React from 'react';
import { Ban } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import { formatBRL } from '../../../lib/format';
import type { Expense } from '../../../types';

export interface ModalCancelarContaProps {
  aberto: boolean;
  conta?: Expense;
  ocupado: boolean;
  erroServidor?: string;
  aoFechar: () => void;
  aoConfirmar: (dados: { motivo: string }) => void;
}

export const ModalCancelarConta: React.FC<ModalCancelarContaProps> = ({
  aberto,
  conta,
  ocupado,
  erroServidor,
  aoFechar,
  aoConfirmar,
}) => {
  const [motivo, setMotivo] = React.useState('');
  const [erroLocal, setErroLocal] = React.useState('');

  React.useEffect(() => {
    if (!aberto) return;
    setMotivo('');
    setErroLocal('');
  }, [aberto]);

  if (!conta) return null;

  function confirmar() {
    if (!motivo.trim()) {
      setErroLocal('Escreva o motivo do cancelamento.');
      return;
    }
    setErroLocal('');
    aoConfirmar({ motivo: motivo.trim() });
  }

  return (
    <Modal
      aberto={aberto}
      titulo="Cancelar conta"
      descricao="Esta ação não pode ser desfeita."
      onFechar={aoFechar}
      largura="sm"
      rodape={
        <>
          <Botao onClick={aoFechar} disabled={ocupado}>
            Voltar
          </Botao>
          <Botao variante="perigo" onClick={confirmar} disabled={ocupado} data-testid="confirmar-cancelamento">
            <Ban className="h-5 w-5" aria-hidden="true" />
            Cancelar conta
          </Botao>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {erroServidor && (
          <p
            role="alert"
            data-testid="erro-cancelamento"
            className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-[17px] font-semibold text-red-900"
          >
            {erroServidor}
          </p>
        )}

        <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[17px] leading-snug text-slate-800">
          A conta <strong>{conta.descricao}</strong> de{' '}
          <strong className="tabular-nums">{formatBRL(conta.valorCentavos)}</strong> será cancelada
          e deixará de contar no “A pagar” ou “A receber”. O histórico fica guardado.
        </p>

        <label className="flex flex-col gap-1">
          <span className="text-[17px] font-semibold text-slate-800">Motivo</span>
          <textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            rows={3}
            placeholder="Ex.: Cobrança duplicada"
            data-testid="cancelamento-motivo"
            aria-invalid={Boolean(erroLocal)}
            className="rounded-xl border-2 border-slate-300 px-4 py-3 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
          />
          {erroLocal && (
            <span className="text-[16px] font-semibold text-red-700">{erroLocal}</span>
          )}
        </label>
      </div>
    </Modal>
  );
};
