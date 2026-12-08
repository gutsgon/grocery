/**
 * Testes das regras puras do carrinho do PDV (Spec 03).
 */

import { describe, it, expect } from 'vitest';
import {
  adicionarItem,
  assinaturaCarrinho,
  carrinhoComPrecosAtuais,
  carrinhoDeItens,
  definirQuantidade,
  itemDeProduto,
  novaChaveIdempotencia,
  paraItemVenda,
  removerItem,
  subtotalCarrinho,
  totalComDesconto,
  totalItem,
} from '../carrinho';
import type { Product, SaleItem } from '../../../types';

function produtoUN(overrides: Partial<Product> = {}): Product {
  return {
    id: 'p1',
    nome: 'Chá Verde 50g',
    tipoVenda: 'UN',
    precoVendaCentavos: 1200,
    custoCentavos: 600,
    estoqueAtual: 30,
    ativo: true,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function produtoG(overrides: Partial<Product> = {}): Product {
  return {
    id: 'p2',
    nome: 'Canela em Pó',
    tipoVenda: 'G',
    precoVendaCentavos: 4500,
    custoCentavos: 2200,
    estoqueAtual: 1000,
    ativo: true,
    criadoEm: '2026-01-01T00:00:00.000Z',
    atualizadoEm: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Carrinho do PDV', () => {
  it('UN soma na linha existente', () => {
    let carrinho = adicionarItem([], produtoUN());
    carrinho = adicionarItem(carrinho, produtoUN());
    expect(carrinho.length).toBe(1);
    expect(carrinho[0].quantidade).toBe(2);
    expect(carrinho[0].totalCentavos).toBe(2400);
  });

  it('G cria uma linha por adicionar (gramas vêm do modal)', () => {
    const carrinho = adicionarItem([], produtoG(), 250);
    expect(carrinho.length).toBe(1);
    expect(carrinho[0].quantidade).toBe(250);
    expect(carrinho[0].totalCentavos).toBe(1125); // round(250 × 4500 / 1000)
  });

  it('G ignora quantidade inválida', () => {
    expect(adicionarItem([], produtoG(), 0).length).toBe(0);
    expect(adicionarItem([], produtoG(), -5).length).toBe(0);
    expect(adicionarItem([], produtoG(), 12.5).length).toBe(0);
  });

  it('define quantidade e remove ao zerar', () => {
    const carrinho = adicionarItem([], produtoG(), 250);
    const nova = definirQuantidade(carrinho, 0, 500);
    expect(nova[0].quantidade).toBe(500);
    expect(nova[0].totalCentavos).toBe(2250);
    expect(definirQuantidade(nova, 0, 0).length).toBe(0);
  });

  it('remove item pelo índice', () => {
    const carrinho = adicionarItem([], produtoUN());
    expect(removerItem(carrinho, 0).length).toBe(0);
    expect(removerItem(carrinho, 5).length).toBe(1);
  });

  it('total de granel arredonda no centavo (regra do servidor)', () => {
    expect(totalItem('G', 250, 3990)).toBe(998); // R$ 39,90/kg
    expect(totalItem('G', 1, 4500)).toBe(5); // 4,5 → 5
    expect(totalItem('UN', 3, 250)).toBe(750);
  });

  it('subtotal e total com desconto', () => {
    const carrinho = adicionarItem(adicionarItem([], produtoG(), 250), produtoUN(), 2);
    expect(subtotalCarrinho(carrinho)).toBe(3525); // 1125 + 2400
    expect(totalComDesconto(carrinho, 500)).toBe(3025);
    expect(totalComDesconto(carrinho, 99999)).toBe(0); // nunca negativo
  });

  it('converte a linha em item mínimo para o IPC (sem preço no renderer)', () => {
    const item = itemDeProduto(produtoG(), 250);
    const payload = paraItemVenda(item);
    expect(payload).toEqual({ productId: 'p2', quantidade: 250, tipoVenda: 'G' });
    expect(Object.keys(payload)).not.toContain('totalCentavos');
    expect(Object.keys(payload)).not.toContain('precoCentavos');
  });

  it('recalcula a venda em edição com o preço atual do catálogo', () => {
    const itens: SaleItem[] = [
      {
        id: 'i1',
        saleId: 'v1',
        productId: 'p1',
        productName: 'Chá Verde 50g',
        tipoVenda: 'UN',
        quantidade: 2,
        precoCentavos: 1000,
        custoCentavos: 500,
        totalCentavos: 2000,
        quantidadeEstornada: 0,
      },
    ];
    const carrinho = carrinhoComPrecosAtuais(itens, [produtoUN({ precoVendaCentavos: 1200 })]);
    expect(carrinho[0].precoCentavos).toBe(1200);
    expect(carrinho[0].totalCentavos).toBe(2400);
  });

  it('carrega itens de venda em modo edição', () => {
    const itens: SaleItem[] = [
      {
        id: 'i1',
        saleId: 'v1',
        productId: 'p1',
        productName: 'Chá Verde 50g',
        tipoVenda: 'UN',
        quantidade: 3,
        precoCentavos: 1200,
        custoCentavos: 600,
        totalCentavos: 3600,
        quantidadeEstornada: 0,
      },
    ];
    const carrinho = carrinhoDeItens(itens);
    expect(carrinho.length).toBe(1);
    expect(carrinho[0].saleItemId).toBe('i1');
    expect(carrinho[0].quantidade).toBe(3);
  });

  it('assinatura do carrinho muda quando a quantidade muda', () => {
    const a = adicionarItem([], produtoUN());
    const b = definirQuantidade(a, 0, 5);
    expect(assinaturaCarrinho(a)).not.toBe(assinaturaCarrinho(b));
    expect(assinaturaCarrinho(a)).toBe(assinaturaCarrinho(adicionarItem([], produtoUN())));
  });

  it('gera chaves de idempotência únicas', () => {
    const a = novaChaveIdempotencia();
    const b = novaChaveIdempotencia();
    expect(a).not.toBe(b);
    expect(a.startsWith('venda-')).toBe(true);
  });
});
