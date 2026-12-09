/**
 * Modal de quitação de conta (Spec 05 §2).
 *
 * - Valor: default = total da conta (v1: quitação total).
 * - Forma: Dinheiro / PIX / Cartão. Se for Dinheiro e houver caixa aberto,
 *   o servidor registra o movimento correspondente.
 * - Idempotência: a chave é gerada uma vez por abertura do modal — clicar
 *   duas vezes (ou apertar Enter duas vezes) não duplica a quitação.
 */

import React from 'react';
import { Check, CreditCard } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import { formatBRL } from '../../../lib/format';
import type { Expense } from '../../../types';

export type FormaQuitacao = 'DINHEIRO' | 'PIX' | 'CARTAO';

export interface ModalQuitarContaProps {
  aberto: boolean;
  conta?: Expense;
  ocupado: boolean;
  erroServidor?: string;
  aoFechar: () => void;
  aoSalvar: (dados: { forma: FormaQuitacao; chave: string }) => void;
}

/** Chave de idempotência da tentativa de quitação (uma por conta). */
export function chaveQuitacao(contaId: string): string {
  return `quitar:${contaId}:${Date.now()}:${Math.floor(Math.random() * 100000)}`;
}

export const ModalQuitarConta: React.FC<ModalQuitarContaProps> = ({
  aberto,
  conta,
  ocupado,
  erroServidor,
  aoFechar,
  aoSalvar,
}) => {
  const [forma, setForma] = React.useState<FormaQuitacao>('DINHEIRO');
  const [chave, setChave] = React.useState('');

  React.useEffect(() => {
    if (!aberto || !conta) return;
    setForma('DINHEIRO');
    setChave(chaveQuitacao(conta.id));
  }, [aberto, conta]);

  if (!conta) return null;

  return (
    <Modal
      aberto={aberto}
      titulo="Quitar conta"
      descricao={conta.descricao}
      onFechar={aoFechar}
      largura="sm"
      rodape={
        <>
          <Botao onClick={aoFechar} disabled={ocupado}>
            Cancelar
          </Botao>
          <Botao
            variante="primario"
            onClick={() => aoSalvar({ forma, chave })}
            disabled={ocupado}
            data-testid="confirmar-quitacao"
          >
            <Check className="h-5 w-5" aria-hidden="true" />
            Confirmar quitação
          </Botao>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {erroServidor && (
          <p
            role="alert"
            data-testid="erro-quitacao"
            className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-[17px] font-semibold text-red-900"
          >
            {erroServidor}
          </p>
        )}

        <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
          <p className="text-[16px] font-semibold text-slate-600">Valor a quitar</p>
          <p className="text-[28px] font-bold tabular-nums text-slate-900">
            {formatBRL(conta.valorCentavos)}
          </p>
        </div>

        <fieldset>
          <legend className="text-[17px] font-semibold text-slate-800">Forma de pagamento</legend>
          <div className="mt-2 flex flex-col gap-2">
            {(
              [
                { valor: 'DINHEIRO', label: 'Dinheiro' },
                { valor: 'PIX', label: 'PIX' },
                { valor: 'CARTAO', label: 'Cartão' },
              ] as const
            ).map((opcao) => (
              <label
                key={opcao.valor}
                className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border-2 px-4 text-[18px] font-semibold ${
                  forma === opcao.valor
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                    : 'border-slate-300 bg-white text-slate-700'
                }`}
              >
                <input
                  type="radio"
                  name="forma-quitacao"
                  value={opcao.valor}
                  checked={forma === opcao.valor}
                  onChange={() => setForma(opcao.valor)}
                  data-testid={`forma-${opcao.valor}`}
                  className="h-5 w-5"
                />
                {opcao.label}
              </label>
            ))}
          </div>
        </fieldset>

        <p className="flex items-start gap-2 text-[16px] text-slate-600">
          <CreditCard className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" aria-hidden="true" />
          Em dinheiro, o valor também entra no caixa do dia.
        </p>
      </div>
    </Modal>
  );
};
