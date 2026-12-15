/**
 * Cancelar / Estornar venda (F9) — Spec 03 — §2.
 *
 * Lista os itens com a quantidade ainda estornável, permite devolver tudo ou
 * parte, exige motivo e mostra o valor devolvido antes de confirmar.
 */

import React, { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { Modal } from '../../../components/ui/Modal';
import { Botao } from '../../../components/ui/Botao';
import type { Sale, SaleItem } from '../../../types';
import { formatBRL, formatDateTimeBR, formatGramas } from '../../../lib/format';

export interface ItemEstornoSelecionado {
  saleItemId: string;
  quantidade: number;
}

export interface ModalEstornoProps {
  aberto: boolean;
  venda?: Sale;
  vendasRecentes: Sale[];
  itens: SaleItem[];
  carregando: boolean;
  onFechar: () => void;
  aoBuscarPorNumero: (numero: string) => void;
  aoSelecionarVenda: (venda: Sale) => void;
  aoCancelarVenda: (venda: Sale, motivo: string, devolverEstoque: boolean) => void;
  aoEstornarItens: (venda: Sale, selecoes: ItemEstornoSelecionado[], motivo: string, devolverEstoque: boolean) => void;
  aoAbrirCaixa: () => void;
  caixaAberto: boolean;
}

const MOTIVOS = [
  'Cliente desistiu',
  'Produto errado',
  'Quantidade errada',
  'Devolução',
  'Outro',
];

export const ModalEstorno: React.FC<ModalEstornoProps> = ({
  aberto,
  venda,
  vendasRecentes,
  itens,
  carregando,
  onFechar,
  aoBuscarPorNumero,
  aoSelecionarVenda,
  aoCancelarVenda,
  aoEstornarItens,
  aoAbrirCaixa,
  caixaAberto,
}) => {
  const [numero, setNumero] = useState('');
  const [motivo, setMotivo] = useState(MOTIVOS[0]);
  const [observacao, setObservacao] = useState('');
  const [selecoes, setSelecoes] = useState<Record<string, number>>({});
  const [devolverEstoque, setDevolverEstoque] = useState(true);

  useEffect(() => {
    if (!aberto) {
      setNumero('');
      setMotivo(MOTIVOS[0]);
      setObservacao('');
      setSelecoes({});
      setDevolverEstoque(true);
    }
  }, [aberto]);

  useEffect(() => {
    if (venda) {
      const inicial: Record<string, number> = {};
      for (const item of itens) {
        inicial[item.id] = 0;
      }
      setSelecoes(inicial);
    }
  }, [venda, itens]);

  const restantePorItem = (item: SaleItem) => item.quantidade - item.quantidadeEstornada;

  const selecoesAtivas = Object.entries(selecoes)
    .filter(([, quantidade]) => quantidade > 0)
    .map(([saleItemId, quantidade]) => ({ saleItemId, quantidade }));

  /** Item com quantidade digitada acima do que ainda pode ser estornado. */
  const excedente = itens.find((item) => {
    const quantidade = selecoes[item.id] ?? 0;
    return quantidade > restantePorItem(item);
  });

  const valorDevolvido = itens.reduce((soma, item) => {
    const quantidade = selecoes[item.id] ?? 0;
    if (quantidade <= 0) return soma;
    const proporcao = quantidade / item.quantidade;
    return soma + Math.round(item.totalCentavos * proporcao);
  }, 0);

  const motivoFinal = observacao.trim() ? `${motivo}: ${observacao.trim()}` : motivo;
  const podeCancelar = Boolean(venda) && venda?.status !== 'CANCELADA';
  const podeEstornar = selecoesAtivas.length > 0;
  const totalEmEstorno = selecoesAtivas.reduce(
    (soma, selecao) => soma + selecao.quantidade,
    0
  );

  return (
    <Modal
      aberto={aberto}
      titulo="Cancelar ou estornar"
      descricao="Busque a venda do dia, escolha o que devolver e informe o motivo."
      onFechar={onFechar}
      largura="lg"
      rodape={
        <>
          <Botao variante="secundario" tamanho="lg" onClick={onFechar}>
            Fechar
          </Botao>
          <Botao
            variante="perigo"
            tamanho="lg"
            disabled={!podeEstornar || Boolean(excedente)}
            data-testid="estornar-itens"
            onClick={() => venda && aoEstornarItens(venda, selecoesAtivas, motivoFinal, devolverEstoque)}
          >
            Estornar itens
          </Botao>
          <Botao
            variante="perigo"
            tamanho="lg"
            disabled={!podeCancelar}
            data-testid="cancelar-venda"
            onClick={() => venda && aoCancelarVenda(venda, motivoFinal, devolverEstoque)}
          >
            Cancelar venda inteira
          </Botao>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          aoBuscarPorNumero(numero.trim());
        }}
        className="flex gap-2"
      >
        <label htmlFor="pdv-estorno-numero" className="sr-only">
          Número da venda
        </label>
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
          <input
            id="pdv-estorno-numero"
            value={numero}
            onChange={(e) => setNumero(e.target.value)}
            placeholder="Número da venda (ex.: V-09122026-0001)"
            autoComplete="off"
            className="min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white pl-10 pr-3 text-[20px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
          />
        </div>
        <Botao type="submit" variante="primario" tamanho="lg" data-testid="buscar-venda-estorno">
          Buscar
        </Botao>
      </form>

      {carregando && <p className="mt-4 text-[18px] text-slate-500">Carregando…</p>}

      <section className="mt-5" aria-label="Vendas recentes">
        <h3 className="text-[18px] font-bold text-slate-800">Últimas vendas — selecione pelo horário</h3>
        {vendasRecentes.length === 0 ? (
          <p className="mt-2 text-[16px] text-slate-500">Nenhuma venda recente encontrada.</p>
        ) : (
          <ul className="mt-2 max-h-56 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200">
            {vendasRecentes.map((recente) => (
              <li key={recente.id}>
                <button
                  type="button"
                  onClick={() => aoSelecionarVenda(recente)}
                  data-testid="estorno-venda-recente"
                  className={`flex min-h-[60px] w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-emerald-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 ${venda?.id === recente.id ? 'bg-emerald-50' : 'bg-white'}`}
                >
                  <span className="min-w-0">
                    <span className="block text-[18px] font-bold tabular-nums text-slate-900">{formatDateTimeBR(recente.criadoEm)} · {recente.numero}</span>
                    <span className="block text-[14px] text-slate-500">{recente.status === 'CONFIRMADA' ? 'Confirmada' : recente.status === 'CANCELADA' ? 'Cancelada' : 'Estorno parcial'}</span>
                  </span>
                  <span className="shrink-0 text-[18px] font-bold tabular-nums text-slate-900">{formatBRL(recente.totalCentavos)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {venda && (
        <div className="mt-5 rounded-xl border-2 border-slate-200 bg-slate-50 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p
              className="text-[24px] font-black tabular-nums text-slate-900"
              data-testid="venda-estorno-numero"
            >
              {venda.numero}
            </p>
            <p className="text-[22px] font-bold tabular-nums text-slate-900">
              {formatBRL(venda.totalCentavos)}
            </p>
          </div>
          <p className="text-[16px] text-slate-600">
            {formatDateTimeBR(venda.criadoEm)} · {venda.operador} ·{' '}
            {venda.status === 'CONFIRMADA'
              ? 'confirmada'
              : venda.status === 'CANCELADA'
                ? 'cancelada'
                : 'estorno parcial'}
          </p>

          {!caixaAberto && venda.formaPagamento === 'DINHEIRO' && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-amber-400 bg-amber-50 px-3 py-2">
              <p className="text-[18px] font-semibold text-amber-900">
                Esta venda é em dinheiro: abra o caixa para registrar o estorno.
              </p>
              <Botao variante="primario" onClick={aoAbrirCaixa}>
                Abrir caixa
              </Botao>
            </div>
          )}

          <ul className="mt-4 divide-y divide-slate-200">
            {itens.map((item) => {
              const restante = restantePorItem(item);
              const selecionado = selecoes[item.id] ?? 0;
              const maximo = Math.max(0, restante);
              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="text-[20px] font-semibold text-slate-900">{item.productName}</p>
                    <p className="text-[16px] tabular-nums text-slate-600">
                      {item.tipoVenda === 'G'
                        ? `${formatGramas(item.quantidade)}`
                        : `${item.quantidade} un`}{' '}
                      · estornável:{' '}
                      {item.tipoVenda === 'G'
                        ? formatGramas(maximo)
                        : `${maximo} un`}{' '}
                      · {formatBRL(item.totalCentavos)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="sr-only" htmlFor={`estorno-${item.id}`}>
                      Quantidade a estornar de {item.productName}
                    </label>
                    <input
                      id={`estorno-${item.id}`}
                      type="number"
                      min={0}
                      max={maximo}
                      value={selecionado}
                      disabled={maximo === 0}
                      data-testid="estorno-quantidade"
                      onChange={(e) => {
                        const valor = Math.max(0, Number(e.target.value) || 0);
                        setSelecoes((atual) => ({ ...atual, [item.id]: valor }));
                      }}
                      className="min-h-[44px] w-24 rounded-lg border-2 border-slate-300 bg-white px-2 text-center text-[20px] tabular-nums focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 disabled:bg-slate-100"
                    />
                    <Botao
                      onClick={() =>
                        setSelecoes((atual) => ({ ...atual, [item.id]: maximo }))
                      }
                      disabled={maximo === 0}
                      aria-label={`Estornar tudo de ${item.productName}`}
                    >
                      Tudo
                    </Botao>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {venda && (
        <fieldset className="mt-4 rounded-xl border-2 border-slate-200 bg-white p-4">
          <legend className="px-2 text-[18px] font-bold text-slate-800">Destino dos produtos</legend>
          <label className="flex cursor-pointer items-start gap-3 py-2 text-[18px]">
            <input type="radio" name="destino-estoque" checked={devolverEstoque} onChange={() => setDevolverEstoque(true)} className="mt-1 h-5 w-5" />
            <span><strong>Devolver ao estoque</strong><span className="block text-[15px] text-slate-600">Repõe as quantidades nos lotes de origem.</span></span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 py-2 text-[18px]">
            <input type="radio" name="destino-estoque" checked={!devolverEstoque} onChange={() => setDevolverEstoque(false)} className="mt-1 h-5 w-5" />
            <span><strong>Não devolver ao estoque</strong><span className="block text-[15px] text-slate-600">Os produtos permanecem baixados (por exemplo, já foram levados pelo cliente).</span></span>
          </label>
          <p className="mt-2 text-[14px] text-slate-500">Essa escolha afeta o estoque, não o registro financeiro do estorno.</p>
        </fieldset>
      )}

      <div className="mt-5 grid gap-3 md:grid-cols-2">
        <label className="block">
          <span className="block text-[18px] font-semibold text-slate-700">Motivo *</span>
          <select
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            className="mt-1 min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-[20px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
          >
            {MOTIVOS.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="block text-[18px] font-semibold text-slate-700">Observação</span>
          <input
            type="text"
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
            placeholder="Detalhe (opcional)"
            className="mt-1 min-h-[48px] w-full rounded-xl border-2 border-slate-300 bg-white px-3 text-[20px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200"
          />
        </label>
      </div>

      <div className="mt-4 rounded-xl border-2 border-slate-200 bg-white p-4">
        <p className="text-[18px] text-slate-700">
          Valor a devolver:{' '}
          <strong className="tabular-nums text-[22px] text-slate-900">
            {formatBRL(valorDevolvido)}
          </strong>
        </p>
        <p className="text-[16px] text-slate-600">
          {totalEmEstorno > 0
            ? devolverEstoque
              ? `${totalEmEstorno} unidade(s) voltarão ao estoque (FEFO reversível).`
              : `${totalEmEstorno} unidade(s) permanecerão baixadas do estoque.`
            : 'Selecione a quantidade a devolver.'}
        </p>

        {excedente && (
          <p
            role="alert"
            data-testid="estorno-erro"
            className="mt-3 rounded-lg border-2 border-red-300 bg-red-50 px-3 py-2 text-[18px] font-semibold text-red-900"
          >
            Máximo estornável de {excedente.productName}:{' '}
            {excedente.tipoVenda === 'G'
              ? formatGramas(restantePorItem(excedente))
              : `${restantePorItem(excedente)} un`}
            .
          </p>
        )}
      </div>
    </Modal>
  );
};
