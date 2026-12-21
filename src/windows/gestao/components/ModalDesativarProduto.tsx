/**
 * Confirmação destrutiva de desativação de produto (Spec 05 §3).
 *
 * Modal com texto explícito do efeito — nunca `confirm()` nativo.
 * O produto não é apagado: ele fica no histórico das vendas e deixa de
 * aparecer no PDV.
 */

import React from 'react';
import { Ban } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import type { Product } from '../../../types';

export interface ModalDesativarProdutoProps {
  aberto: boolean;
  produto?: Product;
  ocupado: boolean;
  erroServidor?: string;
  aoFechar: () => void;
  aoConfirmar: () => void;
}

export const ModalDesativarProduto: React.FC<ModalDesativarProdutoProps> = ({
  aberto,
  produto,
  ocupado,
  erroServidor,
  aoFechar,
  aoConfirmar,
}) => {
  if (!produto) return null;

  return (
    <Modal
      aberto={aberto}
      titulo="Excluir do catálogo"
      descricao="Esta ação pode ser desfeita depois."
      onFechar={aoFechar}
      largura="sm"
      rodape={
        <>
          <Botao onClick={aoFechar} disabled={ocupado}>
            Voltar
          </Botao>
          <Botao
            variante="perigo"
            onClick={aoConfirmar}
            disabled={ocupado}
            data-testid="confirmar-desativar-produto"
          >
            <Ban className="h-5 w-5" aria-hidden="true" />
            Excluir do catálogo
          </Botao>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {erroServidor && (
          <p
            role="alert"
            data-testid="erro-desativar-produto"
            className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-[17px] font-semibold text-red-900"
          >
            {erroServidor}
          </p>
        )}

        <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-[17px] leading-snug text-slate-800">
          O produto <strong>{produto.nome}</strong> será desativado e deixará de aparecer no
          PDV e na busca. As vendas já feitas continuam no histórico e podem ser consultadas.
          Depois é possível reativá-lo em “Editar produto”.
        </p>
      </div>
    </Modal>
  );
};
