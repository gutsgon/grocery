/**
 * Regras puras do carrinho do PDV (Spec 03).
 *
 * Sem React e sem IPC: funções testáveis isoladamente.
 * Importante: o renderer calcula para feedback imediato, mas quem vale é o
 * servidor (que recalcula tudo a partir do preço cadastrado).
 */

import type { Product, SaleItem, TipoVenda } from '../../types';
import type { PDVItemVenda } from '../../ipc-contract';
import { precoGramasParaCentavos } from '../../lib/units';

export interface ItemCarrinho {
  productId: string;
  productName: string;
  codigoBarras?: string;
  tipoVenda: TipoVenda;
  /** UN: unidades inteiras · G: gramas inteiras */
  quantidade: number;
  /** UN: preço por unidade · G: preço por kg */
  precoCentavos: number;
  custoCentavos: number;
  /** Total da linha em centavos (recalculado pelo servidor na venda). */
  totalCentavos: number;
  /** Item originado de uma venda em edição (estorno/cancelamento na alteração). */
  saleItemId?: string;
  /** Quantidade já estornada na venda original (0 em venda nova). */
  quantidadeEstornada?: number;
}

/** Total da linha: G → round(g × preço_kg / 1000); UN → qtd × preço. */
export function totalItem(
  tipoVenda: TipoVenda,
  quantidade: number,
  precoCentavos: number
): number {
  if (tipoVenda === 'G') {
    return precoGramasParaCentavos(quantidade, precoCentavos);
  }
  return quantidade * precoCentavos;
}

export function itemDeProduto(produto: Product, quantidade: number): ItemCarrinho {
  return {
    productId: produto.id,
    productName: produto.nome,
    codigoBarras: produto.codigoBarras,
    tipoVenda: produto.tipoVenda,
    quantidade,
    precoCentavos: produto.precoVendaCentavos,
    custoCentavos: produto.custoCentavos,
    totalCentavos: totalItem(produto.tipoVenda, quantidade, produto.precoVendaCentavos),
  };
}

/**
 * Adiciona um produto ao carrinho.
 * - UN: soma 1 unidade na linha existente (ou cria a linha).
 * - G: exige quantity > 0 (a UI abre o teclado de gramas antes de chamar).
 */
export function adicionarItem(
  carrinho: ItemCarrinho[],
  produto: Product,
  quantidade = 1
): ItemCarrinho[] {
  if (produto.tipoVenda === 'G') {
    if (!Number.isInteger(quantidade) || quantidade <= 0) return carrinho;
    return [...carrinho, itemDeProduto(produto, quantidade)];
  }

  const existente = carrinho.findIndex(
    (item) => item.productId === produto.id && item.tipoVenda === 'UN'
  );

  if (existente < 0) {
    return [...carrinho, itemDeProduto(produto, Math.max(1, quantidade))];
  }

  const nova = [...carrinho];
  const item = nova[existente];
  const novaQuantidade = item.quantidade + Math.max(1, quantidade);
  nova[existente] = {
    ...item,
    quantidade: novaQuantidade,
    totalCentavos: totalItem(item.tipoVenda, novaQuantidade, item.precoCentavos),
  };
  return nova;
}

/** Define a quantidade de uma linha (0 remove a linha). */
export function definirQuantidade(
  carrinho: ItemCarrinho[],
  indice: number,
  quantidade: number
): ItemCarrinho[] {
  const item = carrinho[indice];
  if (!item) return carrinho;

  if (!Number.isFinite(quantidade) || quantidade <= 0) {
    return carrinho.filter((_, i) => i !== indice);
  }

  const inteira = Math.round(quantidade);
  const copia = [...carrinho];
  copia[indice] = {
    ...item,
    quantidade: inteira,
    totalCentavos: totalItem(item.tipoVenda, inteira, item.precoCentavos),
  };
  return copia;
}

export function removerItem(carrinho: ItemCarrinho[], indice: number): ItemCarrinho[] {
  return carrinho.filter((_, i) => i !== indice);
}

export function subtotalCarrinho(carrinho: ItemCarrinho[]): number {
  return carrinho.reduce((soma, item) => soma + item.totalCentavos, 0);
}

export function totalComDesconto(carrinho: ItemCarrinho[], descontoCentavos: number): number {
  const desconto = Math.max(0, Math.trunc(descontoCentavos || 0));
  return Math.max(0, subtotalCarrinho(carrinho) - desconto);
}

/**
 * Converte a linha do carrinho no item enviado ao servidor.
 *
 * O renderer envia **apenas** `{productId, quantidade, tipoVenda}` (Spec 03
 * §3): preço, custo e total são recalculados pelo servidor. Assim, um estado
 * velho do renderer não consegue influenciar no valor cobrado.
 */
export function paraItemVenda(item: ItemCarrinho): PDVItemVenda {
  return {
    productId: item.productId,
    quantidade: item.quantidade,
    tipoVenda: item.tipoVenda,
  };
}

/**
 * Recalcula as linhas de uma venda com o preço ATUAL do catálogo.
 *
 * Usado ao carregar uma venda para edição: o servidor cobra pelo preço de
 * hoje, então a tela precisa mostrar o mesmo valor (evita divergência e
 * confusão no "De R$ X para R$ Y").
 */
export function carrinhoComPrecosAtuais(
  itens: SaleItem[],
  produtos: Product[]
): ItemCarrinho[] {
  return carrinhoDeItens(itens).map((item) => {
    const produto = produtos.find((p) => p.id === item.productId);
    if (!produto) return item;
    return {
      ...item,
      tipoVenda: produto.tipoVenda,
      precoCentavos: produto.precoVendaCentavos,
      custoCentavos: produto.custoCentavos,
      totalCentavos: totalItem(
        produto.tipoVenda,
        item.quantidade,
        produto.precoVendaCentavos
      ),
    };
  });
}

/** Carrega os itens de uma venda no carrinho (modo alteração). */
export function carrinhoDeItens(itens: SaleItem[]): ItemCarrinho[] {
  return itens.map((item) => ({
    productId: item.productId,
    productName: item.productName,
    tipoVenda: item.tipoVenda,
    quantidade: item.quantidade,
    precoCentavos: item.precoCentavos,
    custoCentavos: item.custoCentavos,
    totalCentavos: item.totalCentavos,
    saleItemId: item.id,
    quantidadeEstornada: item.quantidadeEstornada,
  }));
}

/** Chave de idempotência da venda (reutilizada em reenvios da mesma tentativa). */
export function novaChaveIdempotencia(prefixo = 'venda'): string {
  const aleatorio =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  return `${prefixo}-${aleatorio}`;
}

/** Assinatura estável do carrinho (usada para regenerar a chave de idempotência). */
export function assinaturaCarrinho(carrinho: ItemCarrinho[]): string {
  return carrinho
    .map((item) => `${item.productId}:${item.tipoVenda}:${item.quantidade}`)
    .join('|');
}
