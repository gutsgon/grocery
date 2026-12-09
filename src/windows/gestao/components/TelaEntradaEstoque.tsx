/**
 * Tela de Entrada de Estoque (Spec 05 §3 — sidebar "Entrada").
 *
 * Recebe mercadoria: escolhe o produto, a quantidade e (opcionalmente) o
 * lote com validade. Toda entrada passa pelo ledger `stock_movements`
 * (fonte da verdade) e é idempotente por chave.
 */

import React from 'react';
import { Truck, Plus, PackageCheck } from 'lucide-react';
import type { GestaoLoteListado } from '../../../ipc-contract';
import type { Product } from '../../../types';
import { formatGramas, formatDateBR, parseBRL } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

export interface TelaEntradaEstoqueProps {
  produtos: Product[];
  /** Todos os lotes do empório (sem filtro) — para escolher o lote da entrada. */
  lotes: GestaoLoteListado[];
  ocupado: boolean;
  erro?: string;
  aviso?: string;
  aoRegistrar: (dados: {
    productId: string;
    quantidade: number;
    /** Lote existente que recebe a mercadoria (produto com lotes). */
    loteId?: string;
    codigoLote: string;
    validade: string;
    custoCentavos: number;
    idempotencyKey: string;
  }) => Promise<boolean>;
}

/** Valor do option "novo lote" na escolha de lote. */
const LOTE_NOVO = '__novo__';

function textoQuantidade(produto: Product): string {
  return produto.tipoVenda === 'G'
    ? formatGramas(produto.estoqueAtual)
    : `${produto.estoqueAtual} un`;
}

export const TelaEntradaEstoque: React.FC<TelaEntradaEstoqueProps> = ({
  produtos,
  lotes,
  ocupado,
  erro,
  aviso,
  aoRegistrar,
}) => {
  const [productId, setProductId] = React.useState('');
  const [quantidade, setQuantidade] = React.useState('');
  const [loteEscolhido, setLoteEscolhido] = React.useState('');
  const [codigoLote, setCodigoLote] = React.useState('');
  const [validade, setValidade] = React.useState('');
  const [custo, setCusto] = React.useState('');
  const [erroLocal, setErroLocal] = React.useState('');
  const tentativaRef = React.useRef<{ assinatura: string; chave: string } | null>(null);

  const produto = produtos.find((p) => p.id === productId);
  const lotesDoProduto = lotes.filter((l) => l.productId === productId);
  /** Produto a peso ou com lotes cadastrados precisa endereçar a entrada a um lote. */
  const precisaLote = produto?.tipoVenda === 'G' || lotesDoProduto.length > 0;
  const usandoNovoLote = loteEscolhido === LOTE_NOVO;

  React.useEffect(() => {
    if (!produtos.length) return;
    if (!productId && produtos[0]) setProductId(produtos[0].id);
  }, [produtos, productId]);

  // Ao trocar de produto, a escolha de lote volta para o primeiro lote do
  // novo produto (ou "sem lote" quando o produto não usa lotes).
  React.useEffect(() => {
    if (lotesDoProduto.length > 0) {
      setLoteEscolhido((atual) =>
        atual && lotesDoProduto.some((l) => l.id === atual) ? atual : lotesDoProduto[0].id
      );
    } else {
      setLoteEscolhido(produto?.tipoVenda === 'G' ? LOTE_NOVO : '');
    }
    setCodigoLote('');
    setValidade('');
    // `lotesDoProduto` é derivado de `lotes`/`productId` — recarrega quando
    // o produto ou a lista de lotes muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, lotes]);

  async function registrar() {
    if (!productId) {
      setErroLocal('Escolha o produto que entrou.');
      return;
    }
    const qtd = Number(quantidade);
    if (!Number.isInteger(qtd) || qtd <= 0) {
      setErroLocal('Informe a quantidade que entrou (número inteiro maior que zero).');
      return;
    }
    if (precisaLote && !loteEscolhido) {
      setErroLocal('Este produto usa lotes — escolha em qual lote a mercadoria entrou.');
      return;
    }
    if (usandoNovoLote && !codigoLote.trim()) {
      setErroLocal('Informe o código do lote novo.');
      return;
    }
    if (produto?.tipoVenda === 'G' && usandoNovoLote && !validade && codigoLote.trim().toUpperCase() !== 'SEM-VALIDADE') {
      setErroLocal('Produto vendido por peso exige lote com validade ou código SEM-VALIDADE.');
      return;
    }
    if (validade && !/^\d{4}-\d{2}-\d{2}$/.test(validade)) {
      setErroLocal('Informe a validade no formato AAAA-MM-DD.');
      return;
    }
    setErroLocal('');
    const custoCentavos = custo.trim() ? parseBRL(custo) : 0;
    if (custoCentavos === null || custoCentavos < 0) {
      setErroLocal('Informe um custo válido em reais (ex.: 8,00).');
      return;
    }
    const loteId = usandoNovoLote ? undefined : loteEscolhido || undefined;
    const codigo = usandoNovoLote ? codigoLote.trim() : '';
    const dataValidade = usandoNovoLote ? validade : '';
    const custoLote = usandoNovoLote ? custoCentavos : 0;
    const assinatura = JSON.stringify({ productId, quantidade: qtd, loteId, codigo, dataValidade, custoLote });
    if (!tentativaRef.current || tentativaRef.current.assinatura !== assinatura) {
      tentativaRef.current = { assinatura, chave: crypto.randomUUID() };
    }
    const registrada = await aoRegistrar({
      productId,
      quantidade: qtd,
      loteId,
      codigoLote: codigo,
      validade: dataValidade,
      custoCentavos: custoLote,
      idempotencyKey: tentativaRef.current.chave,
    });
    if (registrada) {
      tentativaRef.current = null;
      setQuantidade('');
      setCusto('');
      setCodigoLote('');
      setValidade('');
      setErroLocal('');
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="text-[28px] font-bold leading-tight text-slate-900">Entrada de estoque</h1>
        <p className="text-[17px] text-slate-600">
          Registre mercadoria que chegou. O estoque entra pelo histórico de movimentações.
        </p>
      </header>

      {erro && (
        <Banner
          titulo="Não foi possível registrar a entrada"
          mensagem={erro}
          tom="erro"
          onFechar={() => undefined}
        />
      )}
      {aviso && (
        <Banner
          titulo="Entrada registrada"
          mensagem={aviso}
          tom="info"
          onFechar={() => undefined}
        />
      )}

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-[22px] font-bold leading-tight text-slate-900">
          <Truck className="h-6 w-6 text-emerald-700" aria-hidden="true" />
          Nova entrada
        </h2>

        <form
          id="form-entrada"
          className="mt-4 flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            registrar();
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-slate-800">Produto</span>
            <select
              value={productId}
              onChange={(e) => setProductId(e.target.value)}
              data-testid="entrada-produto"
              data-foco-inicial
              className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            >
              <option value="">Escolha um produto</option>
              {produtos.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome} (estoque: {textoQuantidade(p)})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-[17px] font-semibold text-slate-800">
                Quantidade {produto?.tipoVenda === 'G' ? '(gramas)' : '(unidades)'}
              </span>
              <input
                type="number"
                min={1}
                step={1}
                value={quantidade}
                onChange={(e) => setQuantidade(e.target.value)}
                placeholder="0"
                data-testid="entrada-quantidade"
                className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
              />
            </label>

            {usandoNovoLote && (
              <label className="flex flex-col gap-1">
                <span className="text-[17px] font-semibold text-slate-800">Custo unitário do lote (R$)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={custo}
                  onChange={(e) => setCusto(e.target.value)}
                  placeholder="0,00"
                  data-testid="entrada-custo"
                  className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
                />
                <span className="text-[15px] text-slate-500">Opcional. Registra o custo de aquisição deste lote.</span>
              </label>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-[17px] font-semibold text-slate-800">Lote</span>
              <select
                value={loteEscolhido}
                onChange={(e) => setLoteEscolhido(e.target.value)}
                data-testid="entrada-lote"
                className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
              >
                {!precisaLote && <option value="">Sem lote (entrada direta)</option>}
                {lotesDoProduto.map((lote) => (
                  <option key={lote.id} value={lote.id}>
                    {lote.codigoLote}
                    {lote.validade ? ` — validade ${formatDateBR(`${lote.validade}T12:00:00`)}` : ''}{' '}
                    ({formatGramas(lote.quantidadeAtual)})
                  </option>
                ))}
                <option value={LOTE_NOVO}>Novo lote (código e validade ou SEM-VALIDADE)</option>
              </select>
              <span className="text-[15px] text-slate-500">
                {precisaLote
                  ? 'Este produto exige controle por lote — escolha um lote existente ou cadastre um novo.'
                  : 'Você pode lançar diretamente no estoque ou criar o primeiro lote para controlar validade.'}
              </span>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[17px] font-semibold text-slate-800">Validade</span>
              <input
                type="date"
                value={validade}
                onChange={(e) => setValidade(e.target.value)}
                disabled={!usandoNovoLote}
                data-testid="entrada-validade"
                className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 disabled:bg-slate-100 disabled:text-slate-500"
              />
              <span className="text-[15px] text-slate-500">
                Com validade, o app avisa antes de o lote vencer.
              </span>
            </label>
          </div>

          {usandoNovoLote && (
            <label className="flex flex-col gap-1">
              <span className="text-[17px] font-semibold text-slate-800">Código do lote novo</span>
              <input
                type="text"
                value={codigoLote}
                onChange={(e) => setCodigoLote(e.target.value)}
                placeholder="Ex.: LT-2026-003"
                data-testid="entrada-codigo-lote"
                className="min-h-[48px] rounded-xl border-2 border-slate-300 px-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
              />
            </label>
          )}

          {erroLocal && (
            <p
              role="alert"
              data-testid="entrada-erro"
              className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-[17px] font-semibold text-red-900"
            >
              {erroLocal}
            </p>
          )}

          <div>
            <Botao
              variante="primario"
              tamanho="lg"
              type="submit"
              disabled={ocupado || !produto}
              data-testid="entrada-registrar"
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
              Registrar entrada
            </Botao>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-[22px] font-bold leading-tight text-slate-900">
          <PackageCheck className="h-6 w-6 text-emerald-700" aria-hidden="true" />
          Estoque atual
        </h2>
        <ul className="mt-4 flex flex-col gap-2">
          {produtos.map((p) => (
            <li
              key={p.id}
              data-testid="entrada-estoque-item"
              className="flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-slate-200 px-4 py-2"
            >
              <span className="text-[17px] font-semibold text-slate-900">{p.nome}</span>
              <span className="text-[16px] text-slate-500">{p.categoriaNome ?? 'Sem categoria'}</span>
              <span className="ml-auto text-[18px] font-bold tabular-nums text-slate-900">
                {textoQuantidade(p)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
