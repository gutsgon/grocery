/**
 * Testes do provider de WhatsApp (Spec 04 — §4 e §5).
 *
 * Foco: a Cloud API da Meta responde 200/429/500 e o **token nunca** aparece
 * em log, erro ou qualquer saída exposta ao renderer.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-wa-'));

vi.mock('electron', () => {
  return {
    app: {
      getPath: () => tmpUserData,
      requestSingleInstanceLock: () => true,
      on: vi.fn(),
      removeListener: vi.fn(),
      whenReady: () => Promise.resolve(),
      quit: vi.fn(),
    },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { handle: vi.fn(), on: vi.fn() },
    dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
    net: { isOnline: () => true },
    shell: { openExternal: vi.fn() },
  } as any;
});

import { CloudApiProvider } from '../cloud-api';
import { ManualProvider } from '../manual';
import { construirLinkWhatsApp, somenteDigitos } from '../link';

const TOKEN = 'TOKEN_SECRETO_NAO_EXPOR_XYZ';
const PHONE_NUMBER_ID = '1234567890';

const mensagem = { telefone: '+5511999999999', texto: 'Empório: Lote LT-1 vence em 2 dia(s).' };

let spies: Array<{ mock: { mockRestore: () => void } }> = [];

beforeEach(() => {
  spies = [
    { mock: vi.spyOn(console, 'log').mockImplementation(() => undefined) },
    { mock: vi.spyOn(console, 'warn').mockImplementation(() => undefined) },
    { mock: vi.spyOn(console, 'error').mockImplementation(() => undefined) },
  ];
});

afterEach(() => {
  for (const s of spies) s.mock.mockRestore();
  spies = [];
});

function providerCom(
  resposta: { ok: boolean; status: number },
  registrar?: (url: string, init?: { headers?: Record<string, string>; body?: string }) => void
): CloudApiProvider {
  return new CloudApiProvider({
    obterCredenciais: () => ({ token: TOKEN, phoneNumberId: PHONE_NUMBER_ID }),
    fetchImpl: async (url, init) => {
      registrar?.(url, init as { headers?: Record<string, string>; body?: string });
      return resposta;
    },
  });
}

/* ── Link manual ───────────────────────────────────────────────── */

describe('Link do WhatsApp (wa.me)', () => {
  it('monta o link com o número apenas em dígitos e a mensagem codificada', () => {
    const link = construirLinkWhatsApp('+55 (11) 99999-9999', 'Olá & tudo');
    expect(link).toBe('https://wa.me/5511999999999?text=Ol%C3%A1%20%26%20tudo');
  });

  it('remove formatação do telefone', () => {
    expect(somenteDigitos('+55 11 99999-9999')).toBe('5511999999999');
  });
});

/* ── Provider manual ───────────────────────────────────────────── */

describe('Provider manual', () => {
  it('não envia sozinho (proibido fingir ENVIADO)', async () => {
    const provider = new ManualProvider();
    expect(provider.modo).toBe('MANUAL');
    await expect(provider.enviar(mensagem)).rejects.toThrow(/Envio manual/i);
  });

  it('gera o link de envio manual', () => {
    const provider = new ManualProvider();
    const link = provider.construirLink(mensagem);
    expect(link.startsWith('https://wa.me/5511999999999?text=')).toBe(true);
  });
});

/* ── Cloud API ─────────────────────────────────────────────────── */

describe('Cloud API (Meta)', () => {
  it('HTTP 200: envia sem erro', async () => {
    let chamada: { url?: string; headers?: Record<string, string>; body?: string } = {};
    const provider = providerCom({ ok: true, status: 200 }, (url, init) => {
      chamada = { url, headers: init?.headers, body: init?.body };
    });

    await expect(provider.enviar(mensagem)).resolves.toBeUndefined();

    expect(chamada.url).toContain(PHONE_NUMBER_ID);
    expect(chamada.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(chamada.body).toContain('"messaging_product":"whatsapp"');
    expect(chamada.body).toContain('5511999999999');
  });

  it('HTTP 429: erro sanitizado (só código HTTP + motivo genérico)', async () => {
    const provider = providerCom({ ok: false, status: 429 });

    const erro = await provider.enviar(mensagem).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(Error);
    expect((erro as Error).message).toContain('HTTP 429');
    expect((erro as Error).message).not.toContain(TOKEN);
    expect((erro as Error).stack).toBeDefined();
  });

  it('HTTP 500: erro sanitizado', async () => {
    const provider = providerCom({ ok: false, status: 500 });

    const erro = await provider.enviar(mensagem).catch((e: unknown) => e);
    expect((erro as Error).message).toContain('HTTP 500');
    expect((erro as Error).message).not.toContain(TOKEN);
  });

  it('token nunca aparece em log (console) nem no erro exposto', async () => {
    const provider = providerCom({ ok: false, status: 401 });

    const erro = await provider.enviar(mensagem).catch((e: unknown) => e);
    const mensagemErro = (erro as Error).message;
    expect(mensagemErro).not.toContain(TOKEN);
    expect(mensagemErro).not.toContain('SECRETO');

    for (const s of spies) {
      const mock = s.mock as unknown as { mock: { calls: unknown[][] } };
      for (const call of mock.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(TOKEN);
      }
    }
  });

  it('sem credenciais configuradas não envia', async () => {
    const provider = new CloudApiProvider({
      obterCredenciais: () => ({ token: undefined, phoneNumberId: undefined }),
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });

    await expect(provider.enviar(mensagem)).rejects.toThrow(/não configurada/i);
  });

  it('falha de rede vira erro genérico (sem detalhes da rede)', async () => {
    const provider = new CloudApiProvider({
      obterCredenciais: () => ({ token: TOKEN, phoneNumberId: PHONE_NUMBER_ID }),
      fetchImpl: async () => {
        throw new TypeError(`fetch failed ${TOKEN}`);
      },
    });

    const erro = await provider.enviar(mensagem).catch((e: unknown) => e);
    expect((erro as Error).message).toBe('Falha de rede ao enviar a mensagem');
    expect((erro as Error).message).not.toContain(TOKEN);
  });
});
