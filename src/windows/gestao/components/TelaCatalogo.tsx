/**
 * Tela de Catálogo (Spec 05 §3 — sidebar "Catálogo").
 *
 * Pesquisa por nome/código de barras + filtros (categoria, situação,
 * estoque baixo) e o CRUD de produtos (novo/editar/desativar).
 *
 * UX normativo: fonte >= 16px, alvos >= 44px, cabeçalho fixo, scroll
 * horizontal só dentro do contêiner, ações com TEXTO, erro em banner.
 */

import React from 'react';
import {
  Search,
  Plus,
  Package,
  Pencil,
  Ban,
  Filter,
  X,
  AlertTriangle,
} from 'lucide-react';
import type { GestaoCategoria } from '../../../ipc-contract';
import type { Product } from '../../../types';
import { formatBRL, formatGramas } from '../../../lib/format';
import { Botao } from '../../../components/ui/Botao';
import { Banner } from '../../../components/ui/Banner';

export interface TelaCatalogoProps {
  produtos: Product[];
  categorias: GestaoCategoria[];
  busca: string;
  categoriaId: string;
  /** `true` = só ativos, `false` = só inativos, `''` = todos. */
  filtroAtivo: '' | 'true' | 'false';
  filtroEstoqueBaixo: boolean;
  ocupado: boolean;
  erro?: string;
  aoMudarBusca: (valor: string) => void;
  aoMudarCategoria: (valor: string) => void;
  aoMudarAtivo: (valor: '' | 'true' | 'false') => void;
  aoMudarEstoqueBaixo: (valor: boolean) => void;
  aoLimparFiltros: () => void;
  aoNovoProduto: () => void;
  aoEditarProduto: (produto: Product) => void;
  aoDesativarProduto: (produto: Product) => void;
}

function textoQuantidade(produto: Product): string {
  return produto.tipoVenda === 'G'
    ? formatGramas(produto.estoqueAtual)
    : `${produto.estoqueAtual} un`;
}

export const TelaCatalogo: React.FC<TelaCatalogoProps> = ({
  produtos,
  categorias,
  busca,
  categoriaId,
  filtroAtivo,
  filtroEstoqueBaixo,
  ocupado,
  erro,
  aoMudarBusca,
  aoMudarCategoria,
  aoMudarAtivo,
  aoMudarEstoqueBaixo,
  aoLimparFiltros,
  aoNovoProduto,
  aoEditarProduto,
  aoDesativarProduto,
}) => {
  const temFiltro =
    busca.trim() !== '' || categoriaId !== '' || filtroAtivo !== '' || filtroEstoqueBaixo;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold leading-tight text-slate-900">Catálogo</h1>
          <p className="text-[17px] text-slate-600">
            Os produtos do empório, com preço, estoque e alertas.
          </p>
        </div>
        <Botao
          variante="primario"
          onClick={aoNovoProduto}
          disabled={ocupado}
          data-testid="catalogo-novo-produto"
        >
          <Plus className="h-5 w-5" aria-hidden="true" />
          Novo produto
        </Botao>
      </header>

      {erro && (
        <Banner
          titulo="Não foi possível concluir"
          mensagem={erro}
          tom="erro"
          onFechar={() => undefined}
        />
      )}

      {/* Pesquisa + filtros */}
      <section
        data-testid="catalogo-filtros"
        className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
      >
        <label className="flex flex-col gap-1">
          <span className="text-[17px] font-semibold text-slate-800">Pesquisar</span>
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={busca}
              onChange={(e) => aoMudarBusca(e.target.value)}
              placeholder="Nome ou código de barras"
              data-testid="catalogo-busca"
              className="min-h-[48px] w-full rounded-xl border-2 border-slate-300 pl-12 pr-4 text-[18px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            />
          </div>
        </label>

        <div className="flex flex-wrap items-end gap-3">
          <span className="inline-flex items-center gap-2 pb-3 text-[16px] font-semibold text-slate-600">
            <Filter className="h-5 w-5" aria-hidden="true" />
            Filtros:
          </span>

          <label className="flex flex-col gap-1">
            <span className="text-[15px] font-semibold text-slate-700">Categoria</span>
            <select
              value={categoriaId}
              onChange={(e) => aoMudarCategoria(e.target.value)}
              data-testid="catalogo-filtro-categoria"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-4 text-[17px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            >
              <option value="">Todas</option>
              {categorias.map((categoria) => (
                <option key={categoria.id} value={categoria.id}>
                  {categoria.nome}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[15px] font-semibold text-slate-700">Situação</span>
            <select
              value={filtroAtivo}
              onChange={(e) => aoMudarAtivo(e.target.value as '' | 'true' | 'false')}
              data-testid="catalogo-filtro-ativo"
              className="min-h-[48px] rounded-xl border-2 border-slate-300 bg-white px-4 text-[17px] focus:border-emerald-600 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
            >
              <option value="">Todos</option>
              <option value="true">Ativos</option>
              <option value="false">Inativos</option>
            </select>
          </label>

          <label className="flex min-h-[48px] items-center gap-2 rounded-xl border-2 border-slate-200 px-4">
            <input
              type="checkbox"
              checked={filtroEstoqueBaixo}
              onChange={(e) => aoMudarEstoqueBaixo(e.target.checked)}
              data-testid="catalogo-filtro-estoque-baixo"
              className="h-6 w-6"
            />
            <span className="text-[17px] font-semibold text-slate-800">Estoque baixo</span>
          </label>

          {temFiltro && (
            <Botao onClick={aoLimparFiltros} data-testid="catalogo-limpar-filtros">
              <X className="h-5 w-5" aria-hidden="true" />
              Limpar filtros
            </Botao>
          )}
        </div>
      </section>

      {/* Lista */}
      <section
        data-testid="catalogo-lista"
        className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white shadow-sm"
      >
        <header className="flex items-start gap-3 border-b border-slate-200 px-5 py-4">
          <span
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-slate-900 text-white"
            aria-hidden="true"
          >
            <Package className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-[20px] font-bold leading-tight text-slate-900">Produtos</h2>
            <p className="text-[16px] leading-snug text-slate-600">
              {produtos.length} produto(s) no filtro atual.
            </p>
          </div>
        </header>

        {produtos.length === 0 ? (
          <p
            data-testid="catalogo-vazio"
            className="px-5 py-8 text-center text-[17px] text-slate-500"
          >
            {temFiltro
              ? 'Nenhum produto com esses filtros. Clique em “Limpar filtros”.'
              : 'Nenhum produto cadastrado. Clique em “Novo produto”.'}
          </p>
        ) : (
          <div className="min-w-0 overflow-x-auto">
            <table className="w-full min-w-[860px] border-collapse text-left">
              <thead className="sticky top-0 z-10 bg-slate-50">
                <tr className="text-[15px] uppercase tracking-wide text-slate-600">
                  <th scope="col" className="px-5 py-3 font-semibold">Nome</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Código de barras</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Categoria</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Venda</th>
                  <th scope="col" className="px-5 py-3 text-right font-semibold">Preço</th>
                  <th scope="col" className="px-5 py-3 text-right font-semibold">Estoque</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Situação</th>
                  <th scope="col" className="sticky right-0 bg-slate-50 px-5 py-3 font-semibold shadow-[-8px_0_12px_-12px_rgba(15,23,42,0.7)]">Ações</th>
                </tr>
              </thead>
              <tbody>
                {produtos.map((produto) => {
                  const baixo =
                    produto.estoqueAtual <= (produto.estoqueMinimo ?? Number.MAX_SAFE_INTEGER);
                  return (
                    <tr
                      key={produto.id}
                      data-testid="linha-produto"
                      data-produto={produto.nome}
                      className="border-t border-slate-100 align-middle"
                    >
                      <td className="px-5 py-3">
                        <span className="block min-h-[44px] py-2 text-[17px] font-semibold text-slate-900">
                          {produto.nome}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-[17px] tabular-nums text-slate-700">
                        {produto.codigoBarras || '—'}
                      </td>
                      <td className="px-5 py-3 text-[17px] text-slate-700">
                        {produto.categoriaNome || '—'}
                      </td>
                      <td className="px-5 py-3 text-[17px] text-slate-700">
                        {produto.tipoVenda === 'G' ? 'Granel (G)' : 'Unidade (UN)'}
                      </td>
                      <td className="px-5 py-3 text-right text-[18px] font-bold tabular-nums text-slate-900">
                        {formatBRL(produto.precoVendaCentavos)}
                        {produto.tipoVenda === 'G' && (
                          <span className="block text-[15px] font-normal text-slate-500">por kg</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <span className="text-[18px] font-bold tabular-nums text-slate-900">
                          {textoQuantidade(produto)}
                        </span>
                        {baixo && (
                          <span className="mt-1 inline-flex items-center gap-1 rounded-lg bg-amber-200 px-2 py-0.5 text-[15px] font-bold text-amber-900">
                            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                            Estoque baixo
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`inline-flex rounded-lg px-2 py-1 text-[16px] font-semibold ${
                            produto.ativo
                              ? 'bg-emerald-100 text-emerald-900'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {produto.ativo ? 'Ativo' : 'Inativo'}
                        </span>
                      </td>
                      <td className="sticky right-0 bg-white px-5 py-3 shadow-[-8px_0_12px_-12px_rgba(15,23,42,0.7)]">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => aoEditarProduto(produto)}
                            data-testid="acao-editar-produto"
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border-2 border-emerald-700 bg-white px-3 text-[16px] font-semibold text-emerald-800 hover:bg-emerald-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300"
                          >
                            <Pencil className="h-4 w-4" aria-hidden="true" />
                            Editar
                          </button>
                          {produto.ativo && (
                            <button
                              type="button"
                              onClick={() => aoDesativarProduto(produto)}
                              data-testid="acao-desativar-produto"
                              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border-2 border-red-300 bg-white px-3 text-[16px] font-semibold text-red-700 hover:bg-red-50 focus:outline-none focus-visible:ring-4 focus-visible:ring-red-300"
                            >
                              <Ban className="h-4 w-4" aria-hidden="true" />
                              Excluir do catálogo
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
