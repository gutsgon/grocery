/**
 * Cupom da venda (Spec 03 — §2: "Após confirmar: abre CupomModal").
 *
 * Cabeçalho da loja, data/hora pt-BR, itens (g/kg × R$/kg), total, forma de
 * pagamento, troco e rodapé. Impressão opcional (o Electron cuida do dialog).
 */

import React from 'react';
import { Printer } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import type { Sale, SaleItem, ShopSettings } from '../../../types';
import { formatBRL, formatDateTimeBR, formatGramas } from '../../../lib/format';

export interface ModalCupomProps {
  aberto: boolean;
  venda?: Sale;
  itens: SaleItem[];
  config?: ShopSettings;
  onFechar: () => void;
  aoImprimir: () => void;
}

export const ModalCupom: React.FC<ModalCupomProps> = ({
  aberto,
  venda,
  itens,
  config,
  onFechar,
  aoImprimir,
}) => {
  const [larguraPapel, setLarguraPapel] = React.useState<'58' | '80'>('80');

  if (!venda) return null;

  return (
    <Modal
      aberto={aberto}
      titulo="Venda confirmada"
      descricao={`${venda.numero} — ${formatDateTimeBR(venda.criadoEm)}`}
      onFechar={onFechar}
      largura="sm"
      rodape={
        <>
          <Botao variante="secundario" tamanho="lg" onClick={aoImprimir}>
            <Printer className="h-5 w-5" aria-hidden="true" /> Imprimir
          </Botao>
          <Botao variante="primario" tamanho="lg" onClick={onFechar} data-foco-inicial>
            Fechar (Esc)
          </Botao>
        </>
      }
    >
      <div className="no-print mb-3 flex flex-wrap items-center gap-2 text-[15px]">
        <span className="font-semibold text-slate-700">Largura da bobina:</span>
        <button
          type="button"
          onClick={() => setLarguraPapel('58')}
          aria-pressed={larguraPapel === '58'}
          data-testid="cupom-papel-58"
          className={`min-h-[40px] rounded-lg border-2 px-3 font-semibold ${larguraPapel === '58' ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 bg-white text-slate-800'}`}
        >58 mm</button>
        <button
          type="button"
          onClick={() => setLarguraPapel('80')}
          aria-pressed={larguraPapel === '80'}
          data-testid="cupom-papel-80"
          className={`min-h-[40px] rounded-lg border-2 px-3 font-semibold ${larguraPapel === '80' ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 bg-white text-slate-800'}`}
        >80 mm</button>
        <span className="text-slate-500">Selecione a largura compatível com a impressora térmica do Windows.</span>
      </div>
      <div className={`printable-area print-paper-${larguraPapel} rounded-xl border-2 border-slate-200 bg-white p-5`} data-testid="cupom">
        <header className="text-center">
          <p className="text-[24px] font-black uppercase tracking-wide text-slate-900">
            {config?.nomeLoja ?? 'Empório Nature'}
          </p>
          {config?.endereco && <p className="text-[16px] text-slate-600">{config.endereco}</p>}
          {config?.cnpj && <p className="text-[16px] text-slate-600">CNPJ {config.cnpj}</p>}
          <p className="mt-1 text-[16px] text-slate-600">{formatDateTimeBR(venda.criadoEm)}</p>
        </header>

        <ul className="mt-4 divide-y divide-slate-200 border-y-2 border-slate-200">
          {itens.map((item) => (
            <li key={item.id} className="py-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[20px] font-semibold text-slate-900">
                  {item.productName}
                </span>
                <span className="text-[20px] font-bold tabular-nums text-slate-900">
                  {formatBRL(item.totalCentavos)}
                </span>
              </div>
              <p className="text-[16px] tabular-nums text-slate-600">
                {item.tipoVenda === 'G'
                  ? `${formatGramas(item.quantidade)} × ${formatBRL(item.precoCentavos)}/kg`
                  : `${item.quantidade} un × ${formatBRL(item.precoCentavos)}/un`}
              </p>
            </li>
          ))}
        </ul>

        <dl className="mt-4 space-y-1 text-[20px]">
          <div className="flex items-center justify-between">
            <dt className="text-slate-600">Subtotal</dt>
            <dd className="tabular-nums">{formatBRL(venda.subtotalCentavos)}</dd>
          </div>
          {venda.descontoCentavos > 0 && (
            <div className="flex items-center justify-between text-amber-800">
              <dt>Desconto</dt>
              <dd className="tabular-nums">-{formatBRL(venda.descontoCentavos)}</dd>
            </div>
          )}
          <div className="flex items-baseline justify-between border-t-2 border-slate-300 pt-2">
            <dt className="text-[22px] font-bold uppercase text-slate-700">Total</dt>
            <dd className="text-[32px] font-black tabular-nums text-slate-900">
              {formatBRL(venda.totalCentavos)}
            </dd>
          </div>
          <div className="flex items-center justify-between text-slate-700">
            <dt>Pagamento</dt>
            <dd>
              {venda.formaPagamento === 'DINHEIRO'
                ? 'Dinheiro'
                : venda.formaPagamento === 'PIX'
                  ? 'PIX'
                  : venda.formaPagamento === 'CARTAO'
                    ? 'Cartão'
                    : 'Fiado'}
            </dd>
          </div>
          <div className="flex items-center justify-between text-slate-700">
            <dt>Recebido</dt>
            <dd className="tabular-nums">{formatBRL(venda.recebidoCentavos)}</dd>
          </div>
          {venda.formaPagamento === 'DINHEIRO' && (
            <div className="flex items-center justify-between text-slate-700">
              <dt>Troco</dt>
              <dd className="tabular-nums">{formatBRL(venda.trocoCentavos)}</dd>
            </div>
          )}
          {venda.formaPagamento === 'FIADO' && (
            <div className="flex items-center justify-between text-amber-800">
              <dt>Saldo em aberto</dt>
              <dd className="tabular-nums">{formatBRL(venda.totalCentavos - venda.recebidoCentavos)}</dd>
            </div>
          )}
          {venda.clienteNome && (
            <div className="flex items-center justify-between text-slate-700">
              <dt>Cliente</dt>
              <dd>{venda.clienteNome}</dd>
            </div>
          )}
        </dl>

        <p className="mt-5 text-center text-[16px] text-slate-600">
          Obrigado pela preferência! Volte sempre.
        </p>
      </div>
    </Modal>
  );
};
