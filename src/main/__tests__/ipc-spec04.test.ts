/**
 * Testes dos handlers IPC da Spec 04 (alertas, outbox e WhatsApp).
 *
 * Verifica o contrato exato que o renderer vai consumir:
 * `Result<T>` com `{ ok: true, data }` ou `{ ok: false, error }`.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-ipc04-'));

const openExternal = vi.fn(async (_url: string) => undefined);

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
    shell: { openExternal: (url: string) => openExternal(url) },
  } as any;
});

import { ipcMain } from 'electron';
import { openDb, closeDb } from '../db/db';
import { initDb } from '../db/init';
import { saveProduct as saveProductReal } from '../services/products';
import { registerIpcHandlers, IPC_CHANNELS } from '../ipc';
import { pararWorkerOutbox } from '../workers/outbox-worker';

type Handler = (event: unknown, payload: unknown) => Promise<unknown>;

const handlers = new Map<string, Handler>();

let contadorDb = 0;


// Fixtures mant?m os campos obrigat?rios do cadastro sem repetir valores em cada cen?rio.
let sequenciaCodigoBarrasTeste = 0;
function saveProduct(input: Parameters<typeof saveProductReal>[0], ator: string) {
  return saveProductReal({
    ...input,
    codigoBarras: input.codigoBarras ?? `TEST-${++sequenciaCodigoBarrasTeste}`,
  }, ator);
}

beforeEach(() => {
  closeDb();
  contadorDb += 1;
  openDb(path.join(tmpUserData, `ipc04-${contadorDb}.sqlite`));
  initDb();

  handlers.clear();
  const ipcMainMock = ipcMain as unknown as {
    handle: (canal: string, fn: Handler) => void;
  };
  ipcMainMock.handle = (canal: string, fn: Handler) => {
    handlers.set(canal, fn);
  };

  registerIpcHandlers();
  pararWorkerOutbox(); // o worker não roda durante os testes
  openExternal.mockClear();
});

afterEach(() => {
  pararWorkerOutbox();
  closeDb();
});

async function chamar(canal: string, payload?: unknown): Promise<any> {
  const handler = handlers.get(canal);
  if (!handler) throw new Error(`Canal não registrado: ${canal}`);
  return handler(null, payload);
}

function criarProdutoBaixo(nome: string): string {
  const r = saveProduct(
    {
      nome,
      tipoVenda: 'UN',
      precoVendaCentavos: 1000,
      custoCentavos: 500,
      estoqueAtual: 1,
      estoqueMinimo: 5,
      ativo: true,
    },
    'teste'
  );
  expect(r.ok).toBe(true);
  return (r as any).data.id;
}

/* ── Canais registrados ────────────────────────────────────────── */

describe('Canais IPC da Spec 04', () => {
  it('todos os canais novos estão registrados', () => {
    for (const canal of [
      'gestao:alertas:listar',
      'gestao:alertas:gerar',
      'gestao:alertas:resolver',
      'gestao:outbox:listar',
      'gestao:outbox:abrirWhatsapp',
      'gestao:whatsapp:status',
      'gestao:whatsapp:salvar',
    ]) {
      expect(IPC_CHANNELS).toContain(canal);
      expect(handlers.has(canal)).toBe(true);
    }
  });
});

/* ── Alertas ───────────────────────────────────────────────────── */

describe('gestao:alertas:*', () => {
  it('listar devolve AlertaListado[]', async () => {
    const produto = criarProdutoBaixo('Produto IPC');

    const r = await chamar('gestao:alertas:listar');
    expect(r.ok).toBe(true);

    const alerta = r.data.find((a: any) => a.produtoId === produto);
    expect(alerta).toBeDefined();
    expect(alerta.tipo).toBe('ESTOQUE_BAIXO');
    expect(alerta.produtoNome).toBe('Produto IPC');
    expect(alerta.quantidade).toBe(1);
    expect(alerta.quantidadeMinima).toBe(5);
    expect(alerta.dedupeKey).toMatch(/^ESTOQUE:.+:\d{4}-\d{2}-\d{2}$/);
    expect(alerta.resolvido).toBe(false);
  });

  it('gerar devolve ResumoAlertasGerados', async () => {
    criarProdutoBaixo('Produto para gerar');

    const r = await chamar('gestao:alertas:gerar');
    expect(r.ok).toBe(true);
    expect(typeof r.data.estoqueBaixo).toBe('number');
    expect(typeof r.data.validadeProxima).toBe('number');
    expect(typeof r.data.enfileirados).toBe('number');
  });

  it('resolver valida o payload e resolve o alerta', async () => {
    const produto = criarProdutoBaixo('Produto para resolver');
    const lista = await chamar('gestao:alertas:listar');
    const alerta = lista.data.find((a: any) => a.produtoId === produto);

    // Payload inválido → VALIDACAO.
    const invalido = await chamar('gestao:alertas:resolver', { dedupeKey: alerta.dedupeKey });
    expect(invalido.ok).toBe(false);
    expect(invalido.error.code).toBe('VALIDACAO');

    const ok = await chamar('gestao:alertas:resolver', {
      dedupeKey: alerta.dedupeKey,
      ato: 'DISPENSAR',
      ator: 'dono',
    });
    expect(ok.ok).toBe(true);
    expect(ok.data).toBeUndefined();

    const depois = await chamar('gestao:alertas:listar');
    const resolvido = depois.data.find((a: any) => a.produtoId === produto);
    expect(resolvido.resolvido).toBe(true);
  });
});

/* ── Outbox ────────────────────────────────────────────────────── */

describe('gestao:outbox:*', () => {
  it('listar inclui linkWhatsapp quando o provider é MANUAL', async () => {
    await chamar('gestao:whatsapp:salvar', {
      telefone: '+5511999999999',
      ativo: true,
    });
    criarProdutoBaixo('Produto fila');
    await chamar('gestao:alertas:gerar');

    const r = await chamar('gestao:outbox:listar');
    expect(r.ok).toBe(true);
    expect(r.data.length).toBeGreaterThan(0);

    const item = r.data[0];
    expect(item.status).toBe('PENDENTE');
    expect(item.linkWhatsapp).toBeDefined();
    expect(item.linkWhatsapp.startsWith('https://wa.me/')).toBe(true);
  });

  it('abrirWhatsapp abre o link do item pendente', async () => {
    await chamar('gestao:whatsapp:salvar', { telefone: '+5511999999999', ativo: true });
    criarProdutoBaixo('Produto abrir');
    await chamar('gestao:alertas:gerar');

    const lista = await chamar('gestao:outbox:listar');
    const item = lista.data[0];

    const r = await chamar('gestao:outbox:abrirWhatsapp', { id: item.id });
    expect(r.ok).toBe(true);
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(String(openExternal.mock.calls[0][0]).startsWith('https://wa.me/')).toBe(true);
  });

  it('abrirWhatsapp não abre item inexistente', async () => {
    const r = await chamar('gestao:outbox:abrirWhatsapp', { id: 999999 });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('NAO_ENCONTRADO');
    expect(openExternal).not.toHaveBeenCalled();
  });
});

/* ── WhatsApp ──────────────────────────────────────────────────── */

describe('gestao:whatsapp:*', () => {
  it('status devolve GestaoWhatsappStatus sem o token', async () => {
    const r = await chamar('gestao:whatsapp:status');
    expect(r.ok).toBe(true);
    expect(r.data.provider).toBe('MANUAL');
    expect(r.data.tokenConfigurado).toBe(false);
    expect(r.data.ativo).toBe(false);
    expect(typeof r.data.online).toBe('boolean');
    expect(r.data.pendentes).toBe(0);
    expect(r.data.falhas).toBe(0);
    // Nenhum campo com o token (só `tokenConfigurado`).
    expect((r.data as Record<string, unknown>).token).toBeUndefined();
    expect(JSON.stringify(r.data)).not.toContain('"token"');
  });

  it('salvar grava telefone/ativo/token e nunca devolve o token', async () => {
    const token = 'TOKEN_SECRETO_IPC';

    const r = await chamar('gestao:whatsapp:salvar', {
      telefone: '+5511999999999',
      ativo: true,
      token,
      phoneNumberId: '123456',
    });

    expect(r.ok).toBe(true);
    expect(r.data.tokenConfigurado).toBe(true);
    expect(r.data.provider).toBe('CLOUD_API');
    expect(r.data.telefone).toBe('+5511999999999');
    expect(r.data.phoneNumberId).toBe('123456');
    expect(JSON.stringify(r.data)).not.toContain(token);

    // O token fica no banco, mas não volta por IPC.
    const status = await chamar('gestao:whatsapp:status');
    expect(JSON.stringify(status.data)).not.toContain(token);
    expect(status.data.tokenConfigurado).toBe(true);
  });

  it('salvar com token em branco mantém o token atual', async () => {
    await chamar('gestao:whatsapp:salvar', {
      telefone: '+5511999999999',
      ativo: true,
      token: 'TOKEN_SECRETO_IPC',
      phoneNumberId: '123456',
    });

    const r = await chamar('gestao:whatsapp:salvar', {
      telefone: '+5511999999999',
      ativo: false,
      token: '',
    });

    expect(r.ok).toBe(true);
    expect(r.data.tokenConfigurado).toBe(true);
    expect(r.data.ativo).toBe(false);
  });

  it('telefone inválido é recusado com VALIDACAO', async () => {
    const r = await chamar('gestao:whatsapp:salvar', {
      telefone: '11 99999 9999',
      ativo: true,
    });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('VALIDACAO');
  });

  it('salvar a configuracao geral preserva o telefone do WhatsApp', async () => {
    await chamar('gestao:whatsapp:salvar', {
      telefone: '+5511999999999',
      ativo: true,
    });

    const config = await chamar('gestao:config:salvar', {
      nomeLoja: 'Empório Natural',
      whatsappAtivo: true,
    });
    expect(config.ok).toBe(true);
    expect(config.data.whatsappNumero).toBe('+5511999999999');

    const status = await chamar('gestao:whatsapp:status');
    expect(status.data.telefone).toBe('+5511999999999');
  });

  it('ativo é obrigatório', async () => {
    const r = await chamar('gestao:whatsapp:salvar', { telefone: '+5511999999999' });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('VALIDACAO');
  });
});
