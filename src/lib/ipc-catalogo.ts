/**
 * Cliente IPC do Catálogo de produtos (Spec 05 §3).
 *
 * Islado em arquivo próprio (como o do financeiro) porque a tela de
 * catálogo/lotes/estoque usa só estes canais.
 */

import {
  IPC_GESTAO,
  type GestaoCategoria,
  type GestaoMarca,
  type GestaoEntradaEstoqueReq,
  type GestaoEntradaEstoqueMultiplaReq,
  type GestaoSaidaEstoqueReq,
  type GestaoEditarSaidaEstoqueReq,
  type GestaoLoteListado,
  type GestaoLoteReq,
  type GestaoProdutosFiltro,
  type SalvarProdutoReq,
} from '../ipc-contract';
import type { Product } from '../types';
import { call } from './ipc-client';

export const ipcCatalogo = {
  /** Lista todos os produtos (sem filtro). */
  listar: () => call(IPC_GESTAO.produtosListar),
  /** Lista com filtros (pesquisa, categoria, situação, estoque baixo). */
  buscar: (filtro?: GestaoProdutosFiltro) => call(IPC_GESTAO.produtosBuscar, filtro),
  /** Categorias ativas (para o filtro do catálogo). */
  categorias: () => call(IPC_GESTAO.categoriasListar),
  /** Cria uma categoria personalizada. */
  criarCategoria: (nome: string) => call(IPC_GESTAO.categoriasCriar, { nome }),
  marcas: () => call(IPC_GESTAO.marcasListar),
  criarMarca: (nome: string) => call(IPC_GESTAO.marcasCriar, { nome }),
  /** Cria ou atualiza um produto. */
  salvar: (req: { product: SalvarProdutoReq; ator: string }) =>
    call(IPC_GESTAO.produtosSalvar, req),
  /** Desativa um produto (destrutivo — confirmar em modal). */
  desativar: (req: { id: string; ator: string }) => call(IPC_GESTAO.produtosDesativar, req),
  /** Todos os lotes (com o nome do produto); `vencendoDias` filtra a validade. */
  lotes: (req?: { vencendoDias?: number }) => call(IPC_GESTAO.lotesListarTodos, req),
  /** Entrada de estoque idempotente (cria/atualiza lote quando necessário). */
  entradaEstoque: (req: GestaoEntradaEstoqueReq) => call(IPC_GESTAO.estoqueEntrada, req),
  entradaEstoqueMultipla: (req: GestaoEntradaEstoqueMultiplaReq) => call(IPC_GESTAO.estoqueEntradaMultipla, req),
  saidaEstoque: (req: GestaoSaidaEstoqueReq) => call(IPC_GESTAO.estoqueSaida, req),
  editarSaidaEstoque: (req: GestaoEditarSaidaEstoqueReq) => call(IPC_GESTAO.estoqueEditarSaida, req),
  historicoEstoque: (req?: { productId?: string; tipo?: 'ENTRADA' | 'VENDA' | 'ESTORNO' | 'AJUSTE' | 'PERDA'; limite?: number }) => call(IPC_GESTAO.estoqueHistorico, req),
  /** Cria um lote novo (com entrada de estoque). */
  criarLote: (req: GestaoLoteReq) => call(IPC_GESTAO.lotesCriar, req),
  /** Relatório mínimo de vendas (7 ou 30 dias). */
  relatorioVendas: (req?: { dias?: number }) => call(IPC_GESTAO.relatoriosVendas, req),
};

export type { GestaoCategoria, GestaoMarca, GestaoLoteListado, Product };
export type { GestaoEntradaEstoqueReq, GestaoEntradaEstoqueMultiplaReq, GestaoLoteReq };
