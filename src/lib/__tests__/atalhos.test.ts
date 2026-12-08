/**
 * Testes dos atalhos de teclado do PDV (Spec 03 — §4).
 *
 * @vitest-environment jsdom
 */

import { describe, it, expect } from 'vitest';
import {
  atalhoDoEvento,
  deveExecutar,
  elementoEhCampoDeTexto,
  type AtalhosOpcoes,
} from '../atalhos';

function evento(init: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: '',
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...init,
  } as KeyboardEvent;
}

describe('Atalhos do PDV', () => {
  it('mapeia as teclas normativas', () => {
    expect(atalhoDoEvento(evento({ key: 'F2' }))).toBe('confirmar');
    expect(atalhoDoEvento(evento({ key: 'F3' }))).toBe('focarBusca');
    expect(atalhoDoEvento(evento({ key: 'F4' }))).toBe('alterar');
    expect(atalhoDoEvento(evento({ key: 'F9' }))).toBe('estornar');
    expect(atalhoDoEvento(evento({ key: 'Escape' }))).toBe('fecharModal');
    expect(atalhoDoEvento(evento({ key: '+' }))).toBe('aumentarLinha');
    expect(atalhoDoEvento(evento({ key: '-' }))).toBe('diminuirLinha');
    expect(atalhoDoEvento(evento({ key: 'g', ctrlKey: true }))).toBe('abrirGestao');
    expect(atalhoDoEvento(evento({ key: 'a' }))).toBeNull();
  });

  it('com modal aberto, só Esc fecha', () => {
    const opcoes: AtalhosOpcoes = { modalAberto: true };
    expect(deveExecutar('fecharModal', opcoes)).toBe(true);
    expect(deveExecutar('confirmar', opcoes)).toBe(false);
    expect(deveExecutar('abrirGestao', opcoes)).toBe(false);
  });

  it('em campo de texto, apenas +/− ficam de fora', () => {
    const opcoes: AtalhosOpcoes = { modalAberto: false, emCampoDeTexto: true };
    expect(deveExecutar('focarBusca', opcoes)).toBe(true);
    expect(deveExecutar('confirmar', opcoes)).toBe(true);
    expect(deveExecutar('alterar', opcoes)).toBe(true);
    expect(deveExecutar('estornar', opcoes)).toBe(true);
    expect(deveExecutar('abrirGestao', opcoes)).toBe(true);
    expect(deveExecutar('aumentarLinha', opcoes)).toBe(false);
    expect(deveExecutar('diminuirLinha', opcoes)).toBe(false);
  });

  it('sem modal e fora de campo, todos os atalhos valem', () => {
    const opcoes: AtalhosOpcoes = { modalAberto: false };
    expect(deveExecutar('confirmar', opcoes)).toBe(true);
    expect(deveExecutar('estornar', opcoes)).toBe(true);
  });

  it('reconhece campos de texto pelo elemento focado', () => {
    const input = document.createElement('input');
    const radio = document.createElement('input');
    radio.type = 'radio';
    const botao = document.createElement('button');
    const div = document.createElement('div');
    expect(elementoEhCampoDeTexto(input)).toBe(true);
    expect(elementoEhCampoDeTexto(radio)).toBe(false);
    expect(elementoEhCampoDeTexto(botao)).toBe(false);
    expect(elementoEhCampoDeTexto(div)).toBe(false);
    expect(elementoEhCampoDeTexto(null)).toBe(false);
  });
});
