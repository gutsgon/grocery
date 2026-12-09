/**
 * Painel do carrinho do PDV (Spec 03 — §2).
 *
 * Linhas com nome, quantidade (g/un), preço, total e remover.
 * Rodapé: subtotal, desconto (em R$), TOTAL gigante, forma de pagamento,
 * valor recebido/troco e botão de confirmação (F2).
 */

import React from 'react';
import { Minus, Plus, Trash2, Scale, Pencil } from 'lucide-react';
import type { ItemCarrinho } from '../carrinho';
import { formatBRL, formatGramas, parseBRL } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';

export type FormaPagamentoPDV = 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';

export interface PainelCarrinhoProps {
  carrinho: ItemCarrinho[];
  indiceSelecionado: number | null;
  aoSelecionar: (indice: number) => void;
  aoAlterarQuantidade: (indice: number, quantidade: number) => void;
  aoEditarGramas: (indice: number) => void;
  aoRemover: (indice: number) => void;
  formaPagamento: FormaPagamentoPDV;
  aoMudarFormaPagamento: (forma: FormaPagamentoPDV) => void;
  descontoCentavos: number;
  aoMudarDesconto: (centavos: number) => void;
  recebidoCentavos: number;
  aoMudarRecebido: (centavos: number) => void;
  subtotalCentavos: number;
  totalCentavos: number;
  trocoCentavos: number;
  clienteNome: string;
  aoMudarClienteNome: (valor: string) => void;
  clienteTelefone: string;
  aoMudarClienteTelefone: (valor: string) => void;
  aoConfirmar: () => void;
  aoAbrirCaixa: () => void;
  enviando: boolean;
  caixaAberto: boolean;
  modoEdicao: boolean;
  numeroVendaEmEdicao?: string;
  totalVendaOriginal?: number;
  aoCancelarEdicao: () => void;
}

const FORMAS: Array<{ valor: FormaPagamentoPDV; rotulo: string }> = [
  { valor: 'DINHEIRO', rotulo: 'Dinheiro' },
  { valor: 'PIX', rotulo: 'PIX' },
  { valor: 'CARTAO', rotulo: 'Cartão' },
  { valor: 'FIADO', rotulo: 'Fiado' },
];

export const PainelCarrinho: React.FC<PainelCarrinhoProps> = ({
  carrinho,
  indiceSelecionado,
  aoSelecionar,
  aoAlterarQuantidade,
  aoEditarGramas,
  aoRemover,
  formaPagamento,
  aoMudarFormaPagamento,
  descontoCentavos,
  aoMudarDesconto,
  recebidoCentavos,
  aoMudarRecebido,
  subtotalCentavos,
  totalCentavos,
  trocoCentavos,
  clienteNome,
  aoMudarClienteNome,
  clienteTelefone,
  aoMudarClienteTelefone,
  aoConfirmar,
  aoAbrirCaixa,
  enviando,
  caixaAberto,
  modoEdicao,
  numeroVendaEmEdicao,
  totalVendaOriginal,
  aoCancelarEdicao,
}) => {
  const [descontoTexto, setDescontoTexto] = React.useState('');
  const [recebidoTexto, setRecebidoTexto] = React.useState('');
  const recebidoAnteriorRef = React.useRef(recebidoCentavos);

  React.useEffect(() => {
    setDescontoTexto(descontoCentavos > 0 ? (descontoCentavos / 100).toFixed(2).replace('.', ',') : '');
  }, [descontoCentavos]);

  React.useEffect(() => {
    // Sincroniza apenas mudanças externas (ex.: abrir venda em edição/reset).
    // Durante a digitação, a ref é atualizada junto com o valor para não
    // reformatar o texto nem deslocar o cursor a cada tecla.
    if (recebidoAnteriorRef.current !== recebidoCentavos) {
      recebidoAnteriorRef.current = recebidoCentavos;
      setRecebidoTexto(
        recebidoCentavos > 0 ? (recebidoCentavos / 100).toFixed(2).replace('.', ',') : ''
      );
    }
  }, [recebidoCentavos]);

  const semItens = carrinho.length === 0;

  return (
    <section
      aria-label="Carrinho"
      className="flex h-full min-h-0 w-full flex-col border-l-2 border-slate-200 bg-white"
    >
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
        <h2 className="text-[24px] font-bold text-slate-900">Carrinho</h2>
        {modoEdicao && (
          <span className="rounded-lg bg-sky-100 px-3 py-1 text-[16px] font-bold text-sky-900">
            Alterando {numeroVendaEmEdicao}
          </span>
        )}
      </header>

      {modoEdicao && typeof totalVendaOriginal === 'number' && (
        <div
          className="border-b border-slate-200 bg-sky-50 px-5 py-3 text-[18px] text-sky-900"
          data-testid="diff-total"
        >
          De <strong className="tabular-nums">{formatBRL(totalVendaOriginal)}</strong> para{' '}
          <strong className="tabular-nums">{formatBRL(totalCentavos)}</strong>
        </div>
      )}

      <ul className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {semItens && (
          <li className="px-3 py-10 text-center text-[18px] text-slate-500">
            Carrinho vazio. Bipe ou digite o produto.
          </li>
        )}

        {carrinho.map((item, indice) => {
          const selecionado = indice === indiceSelecionado;
          const granel = item.tipoVenda === 'G';
          const passo = granel ? 100 : 1;

          return (
            <li
              key={`${item.productId}-${indice}`}
              onClick={() => aoSelecionar(indice)}
              data-testid="item-carrinho"
              data-produto={item.productName}
              className={`mb-2 rounded-xl border-2 px-3 py-3 ${
                selecionado
                  ? 'border-emerald-600 bg-emerald-50'
                  : 'border-transparent bg-slate-50 hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="flex-1 text-[20px] font-semibold leading-tight text-slate-900">
                  {item.productName}
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    aoRemover(indice);
                  }}
                  aria-label={`Remover ${item.productName} do carrinho`}
                  data-testid="remover-item"
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-red-300"
                >
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              <div className="mt-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      aoAlterarQuantidade(indice, item.quantidade - passo);
                    }}
                    aria-label={`Diminuir ${item.productName}`}
                    className="grid h-11 w-11 place-items-center rounded-lg border-2 border-slate-300 bg-white text-slate-800 hover:bg-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
                  >
                    <Minus className="h-5 w-5" aria-hidden="true" />
                  </button>

                  {granel ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        aoEditarGramas(indice);
                      }}
                      aria-label={`Editar gramas de ${item.productName}`}
                      className="flex min-h-[44px] items-center gap-2 rounded-lg border-2 border-emerald-600 bg-white px-3 text-[20px] font-bold tabular-nums text-slate-900 hover:bg-emerald-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
                    >
                      <Scale className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                      {formatGramas(item.quantidade)}
                      <Pencil className="h-4 w-4 text-slate-500" aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="min-w-[64px] text-center text-[22px] font-bold tabular-nums text-slate-900">
                      {item.quantidade}
                      <span className="ml-1 text-[16px] font-semibold text-slate-500">un</span>
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      aoAlterarQuantidade(indice, item.quantidade + passo);
                    }}
                    aria-label={`Aumentar ${item.productName}`}
                    className="grid h-11 w-11 place-items-center rounded-lg border-2 border-slate-300 bg-white text-slate-800 hover:bg-slate-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
                  >
                    <Plus className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>

                <div className="text-right">
                  <p className="text-[16px] tabular-nums text-slate-500">
                    {granel
                      ? `${formatBRL(item.precoCentavos)}/kg`
                      : `${formatBRL(item.precoCentavos)}/un`}
                  </p>
                  <p className="text-[22px] font-bold tabular-nums text-slate-900">
                    {formatBRL(item.totalCentavos)}
                  </p>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <footer className="border-t-2 border-slate-200 bg-slate-50 px-5 py-4">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-[16px] font-semibold text-slate-600">Desconto (R$)</span>
            <input
              type="text"
              inputMode="decimal"
              value={descontoTexto}
              onChange={(e) => {
                setDescontoTexto(e.target.value);
                const centavos = parseBRL(e.target.value);
                aoMudarDesconto(centavos === null ? 0 : Math.max(0, centavos));
              }}
              placeholder="0,00"
              className="mt-1 min-h-[44px] w-full rounded-lg border-2 border-slate-300 bg-white px-3 text-[20px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
            />
          </label>

          {formaPagamento === 'DINHEIRO' && (
            <label className="block">
              <span className="block text-[16px] font-semibold text-slate-600">Recebido (R$)</span>
              <input
                type="text"
                inputMode="decimal"
                value={recebidoTexto}
                onChange={(e) => {
                  const texto = e.target.value;
                  setRecebidoTexto(texto);
                  const centavos = parseBRL(texto);
                  const novoValor = centavos === null ? 0 : Math.max(0, centavos);
                  recebidoAnteriorRef.current = novoValor;
                  aoMudarRecebido(novoValor);
                }}
                onBlur={() => {
                  const centavos = parseBRL(recebidoTexto);
                  if (centavos !== null && centavos >= 0) {
                    setRecebidoTexto((centavos / 100).toFixed(2).replace('.', ','));
                  }
                }}
                data-testid="pdv-recebido"
                aria-label="Valor recebido em reais"
                placeholder="15,00"
                className="mt-1 min-h-[44px] w-full rounded-lg border-2 border-slate-300 bg-white px-3 text-[20px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
              />
            </label>
          )}
        </div>

        <div className="mt-3">
          <span className="block text-[16px] font-semibold text-slate-600">Forma de pagamento</span>
          <div
            role="radiogroup"
            aria-label="Forma de pagamento"
            className="mt-1 grid grid-cols-4 gap-2"
          >
            {FORMAS.map((forma) => (
              <button
                key={forma.valor}
                type="button"
                role="radio"
                aria-checked={formaPagamento === forma.valor}
                onClick={() => aoMudarFormaPagamento(forma.valor)}
                className={`min-h-[44px] rounded-lg border-2 px-2 py-2 text-[18px] font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 ${
                  formaPagamento === forma.valor
                    ? 'border-emerald-700 bg-emerald-700 text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                }`}
              >
                {forma.rotulo}
              </button>
            ))}
          </div>
        </div>

        {formaPagamento === 'FIADO' && (
          <div className="mt-3 grid grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-[16px] font-semibold text-slate-600">Cliente *</span>
              <input
                type="text"
                value={clienteNome}
                onChange={(e) => aoMudarClienteNome(e.target.value)}
                placeholder="Nome do cliente"
                className="mt-1 min-h-[44px] w-full rounded-lg border-2 border-slate-300 bg-white px-3 text-[20px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
              />
            </label>
            <label className="block">
              <span className="block text-[16px] font-semibold text-slate-600">Telefone</span>
              <input
                type="text"
                inputMode="tel"
                value={clienteTelefone}
                onChange={(e) => aoMudarClienteTelefone(e.target.value)}
                placeholder="(11) 90000-0000"
                className="mt-1 min-h-[44px] w-full rounded-lg border-2 border-slate-300 bg-white px-3 text-[20px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
              />
            </label>
          </div>
        )}

        {formaPagamento === 'DINHEIRO' && !caixaAberto && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border-2 border-amber-400 bg-amber-50 px-3 py-2">
            <p className="text-[18px] font-semibold text-amber-900">
              Caixa fechado — venda em dinheiro precisa de caixa aberto.
            </p>
            <Botao variante="primario" onClick={aoAbrirCaixa}>
              Abrir caixa
            </Botao>
          </div>
        )}

        <dl className="mt-4 space-y-1 text-[20px]">
          <div className="flex items-center justify-between">
            <dt className="text-slate-600">Subtotal</dt>
            <dd className="font-semibold tabular-nums text-slate-900">
              {formatBRL(subtotalCentavos)}
            </dd>
          </div>
          {descontoCentavos > 0 && (
            <div className="flex items-center justify-between text-amber-800">
              <dt>Desconto</dt>
              <dd className="font-semibold tabular-nums">-{formatBRL(descontoCentavos)}</dd>
            </div>
          )}
          <div className="flex items-baseline justify-between border-t-2 border-slate-300 pt-2">
            <dt className="text-[24px] font-bold uppercase tracking-wide text-slate-700">
              Total
            </dt>
            <dd
              className="text-[40px] font-black leading-none tabular-nums text-emerald-800"
              data-testid="total-venda"
            >
              {formatBRL(totalCentavos)}
            </dd>
          </div>
          {formaPagamento === 'DINHEIRO' && recebidoCentavos > 0 && (
            <div className="flex items-center justify-between text-[20px] text-slate-700">
              <dt>Troco</dt>
              <dd className="font-bold tabular-nums text-slate-900">
                {formatBRL(trocoCentavos)}
              </dd>
            </div>
          )}
        </dl>

        <div className="mt-4 flex gap-3">
          {modoEdicao && (
            <Botao variante="secundario" tamanho="xl" onClick={aoCancelarEdicao}>
              Cancelar
            </Botao>
          )}
          <Botao
            variante="primario"
            tamanho="xl"
            larguraTotal
            disabled={semItens || enviando}
            onClick={aoConfirmar}
            data-testid="confirmar-venda"
            className="flex-1"
          >
            {enviando
              ? 'Salvando…'
              : modoEdicao
                ? 'Salvar alteração (F2)'
                : 'Confirmar venda (F2)'}
          </Botao>
        </div>
      </footer>
    </section>
  );
};
