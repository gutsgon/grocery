/**
 * Testes das mensagens amigáveis de erro do PDV (Spec 03 — §2).
 */

import { describe, it, expect } from 'vitest';
import { mensagemErro, tituloErro, textoAvisoAlertas } from '../erros';
import type { ErrorInfo } from '../result';

function erro(codigo: ErrorInfo['code'], message = '', details?: unknown): ErrorInfo {
  return { code: codigo, message, details };
}

describe('Mensagens de erro do PDV', () => {
  it('estoque insuficiente mostra a disponibilidade', () => {
    const mensagem = mensagemErro(
      erro('ESTOQUE_INSUFICIENTE', 'Estoque insuficiente', {
        disponivel: 320,
        unidade: 'g',
      })
    );
    expect(mensagem).toContain('320 g');
    expect(tituloErro(erro('ESTOQUE_INSUFICIENTE'))).toBe('Estoque insuficiente');
  });

  it('lote vencido lista os lotes e datas', () => {
    const mensagem = mensagemErro(
      erro('LOTE_VENCIDO', 'Lote vencido', {
        vencidos: [{ lote: 'LT-01', validade: '2026-09-12', quantidade: 500 }],
      })
    );
    expect(mensagem).toContain('LT-01');
    expect(mensagem).toContain('12/09/2026');
  });

  it('caixa fechado orienta abrir o caixa', () => {
    expect(mensagemErro(erro('CAIXA_FECHADO'))).toContain('caixa');
    expect(tituloErro(erro('CAIXA_FECHADO'))).toBe('Caixa fechado');
  });

  it('erros técnicos não vazam detalhes internos', () => {
    const mensagem = mensagemErro(
      erro('DB', 'SQLITE_CONSTRAINT: FOREIGN KEY failed')
    );
    expect(mensagem).not.toContain('SQLITE');
    expect(mensagem).toContain('Não foi possível');
  });

  it('erros de validação preservam a mensagem original', () => {
    expect(mensagemErro(erro('VALIDACAO', 'Nome do cliente é obrigatório'))).toBe(
      'Nome do cliente é obrigatório'
    );
  });
});

describe('Aviso não intrusivo de alertas (Spec 04 §3)', () => {
  it('não mostra nada quando não há alertas', () => {
    expect(textoAvisoAlertas({ estoqueBaixo: 0, validadeProxima: 0, total: 0 })).toBeNull();
  });

  it('menciona lotes vencendo e estoque baixo', () => {
    const texto = textoAvisoAlertas({
      estoqueBaixo: 2,
      validadeProxima: 3,
      total: 5,
    });
    expect(texto).toContain('3 lote(s) vencem');
    expect(texto).toContain('2 produto(s) com estoque baixo');
    expect(texto).toContain('Alertas');
  });

  it('menciona só o que existe', () => {
    const texto = textoAvisoAlertas({ estoqueBaixo: 0, validadeProxima: 1, total: 1 });
    expect(texto).toContain('1 lote(s)');
    expect(texto).not.toContain('estoque baixo');
  });
});
