/**
 * Testes da Spec 04 — alertas de validade/estoque + fila WhatsApp offline-first.
 *
 * Banco SQLite real em arquivo temporário por teste.
 * O "hoje" da loja é mockado (`src/lib/data-local`) para testar dedupe diário
 * e fronteiras de validade de forma determinística.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-spec04-'));

/** "Hoje" da loja (mockado). */
const estado = vi.hoisted(() => ({ hoje: '2026-01-01' }));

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

vi.mock('../../../lib/data-local', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../lib/data-local')>();
  return { ...actual, hojeLocalISO: () => estado.hoje };
});

import { openDb, closeDb, getDb } from '../../db/db';
import { initDb } from '../../db/init';
import { saveProduct as saveProductReal, createBatch, getProductById } from '../products';
import { confirmarVenda } from '../sales';
import { saveConfigWhatsApp } from '../config';
import {
  gerarAlertas,
  listarAlertas,
  getAlertaResumo,
  resolverAlerta,
  listOutbox,
  obterOutboxPorId,
} from '../alertas';
import { processarOutboxAgora, limparCacheOnline } from '../../workers/outbox-worker';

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
  estado.hoje = '2026-01-01';
  limparCacheOnline();
  openDb(path.join(tmpUserData, `spec04-${contadorDb}.sqlite`));
  initDb();
});

afterEach(() => {
  closeDb();
});

/* ── Helpers ───────────────────────────────────────────────────── */

function criarProduto(
  nome: string,
  opts: { estoque?: number; minimo?: number; alertaDias?: number; tipo?: 'UN' | 'G' } = {}
): string {
  const r = saveProduct(
    {
      nome,
      tipoVenda: opts.tipo ?? 'UN',
      plu: opts.tipo === 'G' ? '123456' : undefined,
      precoVendaCentavos: 1000,
      custoCentavos: 500,
      estoqueAtual: opts.tipo === 'G' ? 0 : opts.estoque ?? 10,
      estoqueMinimo: opts.minimo,
      alertaValidadeDias: opts.alertaDias,
      ativo: true,
    },
    'teste'
  );
  expect(r.ok).toBe(true);
  const id = (r as any).data.id as string;
  if (opts.tipo === 'G' && (opts.estoque ?? 10) > 0) {
    const lote = createBatch({ productId: id, codigoLote: 'SEM-VALIDADE', quantidade: opts.estoque ?? 10 }, 'teste');
    expect(lote.ok).toBe(true);
  }
  return id;
}

function criarLote(
  produtoId: string,
  codigo: string,
  quantidade: number,
  validade?: string
): string {
  const r = createBatch(
    { productId: produtoId, codigoLote: codigo, quantidade, validade },
    'teste'
  );
  expect(r.ok).toBe(true);
  return (r as any).data.id;
}

/** Data local ISO `hoje + dias`. */
function dia(dias: number): string {
  const base = new Date(`${estado.hoje}T12:00:00`);
  base.setDate(base.getDate() + dias);
  const ano = base.getFullYear();
  const mes = String(base.getMonth() + 1).padStart(2, '0');
  const diaNum = String(base.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${diaNum}`;
}

interface ProviderStub {
  provider: {
    modo: 'AUTO';
    enviar(mensagem: { telefone: string; texto: string }): Promise<void>;
  };
  envios: Array<{ telefone: string; texto: string }>;
}

function providerStub(erro?: Error): ProviderStub {
  const envios: Array<{ telefone: string; texto: string }> = [];
  return {
    envios,
    provider: {
      modo: 'AUTO',
      async enviar(mensagem: { telefone: string; texto: string }) {
        envios.push(mensagem);
        if (erro) throw erro;
      },
    },
  };
}

/* ── 1. Vencimento (janela default e override) ─────────────────── */

describe('Spec 04 — regra de validade', () => {
  it('default 7 dias: vence em 7 dias alerta, em 8 dias não', () => {
    const dentro = criarProduto('Validade 7 dias');
    const fora = criarProduto('Validade 8 dias');
    criarLote(dentro, 'LT-D7', 100, dia(7));
    criarLote(fora, 'LT-D8', 100, dia(8));

    const resultado = gerarAlertas('+5511999999999', true);
    expect(resultado.validadeProxima).toBe(1);

    const alertas = listarAlertas();
    const doProduto = alertas.filter((a) => a.produtoId === dentro);
    expect(doProduto.length).toBe(1);
    expect(doProduto[0].tipo).toBe('VALIDADE_PROXIMA');
    expect(doProduto[0].dias).toBe(7);
    expect(doProduto[0].lote).toBe('LT-D7');
    expect(doProduto[0].validade).toBe(dia(7));
    expect(doProduto[0].quantidade).toBe(100);

    expect(alertas.filter((a) => a.produtoId === fora).length).toBe(0);
  });

  it('override do produto substitui o default (3 dias)', () => {
    // Normativa §2: a janela efetiva é o override do produto quando ele existe.
    // Com override 3, vencer em 5 dias NÃO alerta (5 > 3)...
    const largo = criarProduto('Override 3 - vence em 5', { alertaDias: 3 });
    // ...e vencer em 3 dias alerta.
    const dentro = criarProduto('Override 3 - vence em 3', { alertaDias: 3 });
    criarLote(largo, 'LT-OVER5', 100, dia(5));
    criarLote(dentro, 'LT-OVER3', 100, dia(3));

    const resultado = gerarAlertas('+5511999999999', true);
    expect(resultado.validadeProxima).toBe(1);

    const alertas = listarAlertas();
    expect(alertas.filter((a) => a.produtoId === largo).length).toBe(0);
    expect(alertas.filter((a) => a.produtoId === dentro).length).toBe(1);
  });

  it('override maior que o default amplia a janela', () => {
    const produto = criarProduto('Override 10', { alertaDias: 10 });
    criarLote(produto, 'LT-OVER10', 100, dia(9));

    gerarAlertas('+5511999999999', true);
    const alertas = listarAlertas().filter((a) => a.produtoId === produto);
    expect(alertas.length).toBe(1);
    expect(alertas[0].dias).toBe(9);
  });

  it('produto com janela 0 não gera alerta de validade', () => {
    const produto = criarProduto('Sem alerta', { alertaDias: 0 });
    criarLote(produto, 'LT-ZERO', 100, dia(1));

    gerarAlertas('+5511999999999', true);
    expect(listarAlertas().filter((a) => a.produtoId === produto).length).toBe(0);
  });
});

/* ── 2. Fronteiras ─────────────────────────────────────────────── */

describe('Spec 04 — fronteiras de validade', () => {
  it('hoje (D-0) alerta como "vence em", vencido alerta como VENCIDA', () => {
    const hoje = criarProduto('Vence hoje');
    const vencido = criarProduto('Vencido');
    criarLote(hoje, 'LT-HOJE', 100, dia(0));
    criarLote(vencido, 'LT-VENCIDO', 100, dia(-1));

    gerarAlertas('+5511999999999', true);

    const alertas = listarAlertas();
    const deHoje = alertas.find((a) => a.produtoId === hoje);
    expect(deHoje?.tipo).toBe('VALIDADE_PROXIMA');
    expect(deHoje?.dias).toBe(0);

    const doVencido = alertas.find((a) => a.produtoId === vencido);
    expect(doVencido?.tipo).toBe('VALIDADE_VENCIDA');
    expect(doVencido?.dias).toBe(-1);

    // Vencido NÃO gera "vence em" (nada enfileirado para ele).
    const mensagens = listOutbox().map((o) => o.mensagem);
    expect(mensagens.some((m) => m.includes('LT-VENCIDO'))).toBe(false);
    expect(mensagens.some((m) => m.includes('LT-HOJE'))).toBe(true);
  });

  it('quantidade_atual = 0 não alerta', () => {
    const produto = criarProduto('Sem saldo');
    const loteId = criarLote(produto, 'LT-ZEROQTD', 100, dia(2));
    getDb().prepare('UPDATE product_batches SET quantidade_atual = 0 WHERE id = ?').run(loteId);

    gerarAlertas('+5511999999999', true);
    expect(listarAlertas().filter((a) => a.produtoId === produto).length).toBe(0);
  });

  it('validade NULL não alerta', () => {
    const produto = criarProduto('Sem validade');
    criarLote(produto, 'LT-SEMVALIDADE', 100, undefined);

    gerarAlertas('+5511999999999', true);
    expect(listarAlertas().filter((a) => a.produtoId === produto).length).toBe(0);
  });
});

/* ── Estoque baixo ─────────────────────────────────────────────── */

describe('Spec 04 — estoque baixo', () => {
  it('usa o mínimo do produto e o padrão global', () => {
    const comMinimo = criarProduto('Com mínimo', { estoque: 2, minimo: 5 });
    const semMinimo = criarProduto('Sem mínimo', { estoque: 3 });

    const resultado = gerarAlertas('+5511999999999', true);
    expect(resultado.estoqueBaixo).toBe(2);

    const alertas = listarAlertas();
    const a1 = alertas.find((a) => a.produtoId === comMinimo);
    expect(a1?.tipo).toBe('ESTOQUE_BAIXO');
    expect(a1?.quantidadeMinima).toBe(5);
    expect(a1?.quantidade).toBe(2);
    expect(a1?.tipoVenda).toBe('UN');

    const a2 = alertas.find((a) => a.produtoId === semMinimo);
    expect(a2?.quantidadeMinima).toBe(5); // settings.estoque_baixo_padrao
  });

  it('whatsapp_ativo = 0 não enfileira, mas o alerta interno continua', () => {
    criarProduto('Baixo sem WhatsApp', { estoque: 1, minimo: 5 });
    saveConfigWhatsApp({ telefone: '+5511999999999', ativo: false });

    const resultado = gerarAlertas();
    expect(resultado.estoqueBaixo).toBe(1);
    expect(resultado.enfileirados).toBe(0);
    expect(listOutbox().length).toBe(0);
    expect(listarAlertas().filter((a) => a.tipo === 'ESTOQUE_BAIXO').length).toBe(1);
  });
});

/* ── 3. Dedupe diário ──────────────────────────────────────────── */

describe('Spec 04 — dedupe diário', () => {
  it('gera 1 item por dia e um novo no dia seguinte', () => {
    const produto = criarProduto('Dedupe', { estoque: 1, minimo: 5 });
    saveConfigWhatsApp({ telefone: '+5511999999999', ativo: true });

    gerarAlertas();
    gerarAlertas();

    let pendentes = listOutbox({ status: 'PENDENTE' });
    expect(pendentes.length).toBe(1);
    expect(pendentes[0].dedupeKey).toBe(`ESTOQUE:${produto}:${estado.hoje}`);

    // Dia seguinte: novo item (chave com a nova data).
    const proximoDia = dia(1);
    estado.hoje = proximoDia;
    gerarAlertas();

    pendentes = listOutbox({ status: 'PENDENTE' });
    expect(pendentes.length).toBe(2);
    expect(pendentes.map((p) => p.dedupeKey)).toContain(`ESTOQUE:${produto}:${proximoDia}`);
  });

  it('dedupe de validade por (produto, lote, dia)', () => {
    const produto = criarProduto('Dedupe validade');
    const loteId = criarLote(produto, 'LT-DEDUPE', 100, dia(3));
    saveConfigWhatsApp({ telefone: '+5511999999999', ativo: true });

    gerarAlertas();
    gerarAlertas();

    const pendentes = listOutbox({ status: 'PENDENTE' });
    expect(pendentes.length).toBe(1);
    expect(pendentes[0].dedupeKey).toBe(`VALIDADE:${produto}:${loteId}:${estado.hoje}`);
  });
});

/* ── Resolução de alertas ──────────────────────────────────────── */

describe('Spec 04 — resolução de alertas', () => {
  it('DISPENSAR marca o alerta como resolvido (idempotente)', () => {
    const produto = criarProduto('Dispensar', { estoque: 1, minimo: 5 });
    gerarAlertas();

    const alerta = listarAlertas().find((a) => a.produtoId === produto)!;
    expect(alerta.resolvido).toBe(false);

    const r1 = resolverAlerta({ dedupeKey: alerta.dedupeKey, ato: 'DISPENSAR', ator: 'dono' });
    expect(r1.ok).toBe(true);

    const depois = listarAlertas().find((a) => a.produtoId === produto)!;
    expect(depois.resolvido).toBe(true);

    // Idempotente: repetir não muda nada.
    const r2 = resolverAlerta({ dedupeKey: alerta.dedupeKey, ato: 'DISPENSAR', ator: 'dono' });
    expect(r2.ok).toBe(true);
    const resolucoes = getDb()
      .prepare('SELECT COUNT(*) AS c FROM alert_resolutions WHERE dedupe_key = ?')
      .get(alerta.dedupeKey) as { c: number };
    expect(resolucoes.c).toBe(1);
  });

  it('resolve alerta de VALIDADE (chave com lote) — regressão', () => {
    const produto = criarProduto('Validade');
    const loteId = criarLote(produto, 'LT-RESOLVE', 100, dia(3));
    gerarAlertas();

    const alerta = listarAlertas().find(
      (a) => a.tipo === 'VALIDADE_PROXIMA' && a.produtoId === produto
    );
    expect(alerta).toBeDefined();
    expect(alerta!.dedupeKey).toBe(`VALIDADE:${produto}:${loteId}:${estado.hoje}`);

    const r = resolverAlerta({ dedupeKey: alerta!.dedupeKey, ato: 'DISPENSAR', ator: 'dono' });
    expect(r.ok).toBe(true);

    const depois = listarAlertas().find(
      (a) => a.tipo === 'VALIDADE_PROXIMA' && a.produtoId === produto
    );
    expect(depois?.resolvido).toBe(true);
  });

  it('AJUSTAR_ESTOQUE registra a resolução e dá entrada de estoque', () => {
    const produto = criarProduto('Ajustar', { estoque: 1, minimo: 5 });
    gerarAlertas();
    const alerta = listarAlertas().find((a) => a.produtoId === produto)!;

    const r = resolverAlerta({
      dedupeKey: alerta.dedupeKey,
      ato: 'AJUSTAR_ESTOQUE',
      quantidade: 10,
      ator: 'dono',
    });
    expect(r.ok).toBe(true);

    expect(getProductById(produto)!.estoqueAtual).toBe(11);
    // Com o estoque ajustado o alerta deixa de existir, mas a resolução fica
    // registrada (o dono já tratou o alerta de hoje).
    expect(listarAlertas().find((a) => a.produtoId === produto)).toBeUndefined();
    const resolucao = getDb()
      .prepare('SELECT COUNT(*) AS c FROM alert_resolutions WHERE dedupe_key = ?')
      .get(alerta.dedupeKey) as { c: number };
    expect(resolucao.c).toBe(1);

    // Idempotente: não entra estoque de novo.
    const r2 = resolverAlerta({
      dedupeKey: alerta.dedupeKey,
      ato: 'AJUSTAR_ESTOQUE',
      quantidade: 10,
      ator: 'dono',
    });
    expect(r2.ok).toBe(true);
    expect(getProductById(produto)!.estoqueAtual).toBe(11);
  });

  it('produto granel (G) ajusta em gramas', () => {
    const produto = criarProduto('Granel', { tipo: 'G', estoque: 100, minimo: 200 });
    gerarAlertas();
    const alerta = listarAlertas().find((a) => a.produtoId === produto)!;

    const r = resolverAlerta({
      dedupeKey: alerta.dedupeKey,
      ato: 'AJUSTAR_ESTOQUE',
      quantidade: 500,
      ator: 'dono',
    });
    expect(r.ok).toBe(true);
    expect(getProductById(produto)!.estoqueAtual).toBe(600);
  });

  it('ajuste de alerta cria lote SEM-VALIDADE quando produto G ainda não tem lote', () => {
    const produto = criarProduto('Granel sem lote', { tipo: 'G', estoque: 0, minimo: 200 });
    gerarAlertas();
    const alerta = listarAlertas().find((a) => a.produtoId === produto)!;

    const r = resolverAlerta({
      dedupeKey: alerta.dedupeKey,
      ato: 'AJUSTAR_ESTOQUE',
      quantidade: 500,
      ator: 'dono',
    });

    expect(r.ok).toBe(true);
    expect(getProductById(produto)!.estoqueAtual).toBe(500);
    const lote = getDb()
      .prepare('SELECT codigo_lote, quantidade_atual FROM product_batches WHERE product_id = ?')
      .get(produto) as { codigo_lote: string; quantidade_atual: number };
    expect(lote).toEqual({ codigo_lote: 'SEM-VALIDADE', quantidade_atual: 500 });
  });

  it('rejeita chave inválida e ajuste sem quantidade', () => {
    const r1 = resolverAlerta({ dedupeKey: 'xyz', ato: 'DISPENSAR', ator: 'dono' });
    expect(r1.ok).toBe(false);

    const r2 = resolverAlerta({
      dedupeKey: `ESTOQUE:${criarProduto('X')}:${estado.hoje}`,
      ato: 'AJUSTAR_ESTOQUE',
      ator: 'dono',
    });
    expect(r2.ok).toBe(false);
  });
});

/* ── 4/5/6. Worker: offline, backoff e claim concorrente ───────── */

describe('Spec 04 — worker da fila WhatsApp', () => {
  function enfileirarEstoque(): number {
    criarProduto('Fila', { estoque: 1, minimo: 5 });
    saveConfigWhatsApp({ telefone: '+5511999999999', ativo: true });
    gerarAlertas();
    return listOutbox({ status: 'PENDENTE' })[0].id;
  }

  it('offline: nada se perde, o item continua PENDENTE', async () => {
    const id = enfileirarEstoque();

    const resultado = await processarOutboxAgora({ online: false });
    expect(resultado.processados).toBe(0);
    expect(obterOutboxPorId(id)!.status).toBe('PENDENTE');
  });

  it('falha do provider: item volta para PENDENTE (backoff) e depois religa envia', async () => {
    const id = enfileirarEstoque();

    const falho = providerStub(new Error('falha de rede simulada'));
    const primeira = await processarOutboxAgora({ provider: falho.provider, online: true });
    expect(primeira.falhas).toBe(1);
    expect(primeira.enviados).toBe(0);

    const item = obterOutboxPorId(id)!;
    expect(['PENDENTE', 'FALHA']).toContain(item.status);
    expect(item.tentativas).toBe(1);
    expect(item.ultimoErro).toContain('falha de rede simulada');

    // "Religa" a rede: zera o backoff e usa um provider que funciona.
    getDb().prepare('UPDATE whatsapp_outbox SET proxima_tentativa_em = NULL').run();
    const bom = providerStub();
    const segunda = await processarOutboxAgora({ provider: bom.provider, online: true });

    expect(segunda.enviados).toBe(1);
    expect(bom.envios.length).toBe(1);
    expect(bom.envios[0].telefone).toBe('+5511999999999');
    expect(obterOutboxPorId(id)!.status).toBe('ENVIADO');
  });

  it('backoff: 30 s, 2 min, 10 min, 1 h e FALHA após 5 tentativas', async () => {
    const id = enfileirarEstoque();
    const falho = providerStub(new Error('sempre falha'));

    const esperados = [30, 120, 600, 3600];
    for (let tentativa = 1; tentativa <= 5; tentativa += 1) {
      await processarOutboxAgora({ provider: falho.provider, online: true });

      const item = obterOutboxPorId(id)!;
      expect(item.tentativas).toBe(tentativa);

      if (tentativa <= 4) {
        // Ainda há tentativas: volta para PENDENTE com a próxima janela.
        expect(item.status).toBe('PENDENTE');
        expect(item.proximaTentativaEm).toBeDefined();
        const atrasoSegundos =
          (new Date(item.proximaTentativaEm!).getTime() - Date.now()) / 1000;
        expect(atrasoSegundos).toBeGreaterThan(esperados[tentativa - 1] - 15);
        expect(atrasoSegundos).toBeLessThan(esperados[tentativa - 1] + 15);
      } else {
        // 5ª tentativa: FALHA, sem nova tentativa automática.
        expect(item.status).toBe('FALHA');
        expect(item.proximaTentativaEm).toBeUndefined();
      }

      // Simula o passar do tempo (o backoff expira).
      getDb().prepare('UPDATE whatsapp_outbox SET proxima_tentativa_em = NULL').run();
    }

    // Não há nova tentativa automática (FALHA não é reivindicado).
    const extra = await processarOutboxAgora({ provider: falho.provider, online: true });
    expect(extra.processados).toBe(0);
    expect(obterOutboxPorId(id)!.tentativas).toBe(5);
  });

  it('claim concorrente: dois workers enviam o item uma única vez', async () => {
    enfileirarEstoque();
    const stub = providerStub();

    const [r1, r2] = await Promise.all([
      processarOutboxAgora({ provider: stub.provider, online: true }),
      processarOutboxAgora({ provider: stub.provider, online: true }),
    ]);

    expect(stub.envios.length).toBe(1);
    expect(r1.enviados + r2.enviados).toBe(1);
    expect(listOutbox({ status: 'ENVIADO' }).length).toBe(1);
  });

  it('provider manual não consome a fila (item permanece PENDENTE)', async () => {
    const id = enfileirarEstoque();
    const { ManualProvider } = await import('../../whatsapp/manual');

    const resultado = await processarOutboxAgora({
      provider: new ManualProvider(),
      online: true,
    });

    expect(resultado.processados).toBe(0);
    expect(obterOutboxPorId(id)!.status).toBe('PENDENTE');
  });

  it('erro com token nunca é exposto em ultimo_erro', async () => {
    const id = enfileirarEstoque();
    const segredo = 'TOKEN_SECRETO_ABC123';
    const falho = providerStub(new Error(`HTTP 401 token=${segredo}`));

    await processarOutboxAgora({ provider: falho.provider, online: true });

    const item = obterOutboxPorId(id)!;
    expect(item.ultimoErro).toBeDefined();
    expect(item.ultimoErro).not.toContain(segredo);
  });
});

/* ── 8. Regressão: venda não é bloqueada pelo worker ───────────── */

describe('Spec 04 — regressão: venda não depende do WhatsApp', () => {
  it('venda é confirmada mesmo com o worker de WhatsApp falhando', async () => {
    const produto = criarProduto('Venda', { estoque: 10, minimo: 5 });

    const falho = providerStub(new Error('worker quebrado'));
    const resultado = await processarOutboxAgora({ provider: falho.provider, online: true });
    expect(resultado.falhas).toBe(0); // não havia nada na fila

    const venda = confirmarVenda({
      idempotencyKey: 'spec04-venda-1',
      itens: [
        {
          productId: produto,
          productName: 'Venda',
          quantidade: 2,
          tipoVenda: 'UN',
          precoCentavos: 1000,
          custoCentavos: 500,
          totalCentavos: 2000,
        },
      ],
      formaPagamento: 'DINHEIRO',
      recebidoCentavos: 2000,
      operador: 'caixa',
    });

    expect(venda.ok).toBe(true);
    expect(getProductById(produto)!.estoqueAtual).toBe(8);
  });

  it('worker com item na fila e provider falhando não impede a venda', async () => {
    const produto = criarProduto('Venda 2', { estoque: 10, minimo: 5 });
    saveConfigWhatsApp({ telefone: '+5511999999999', ativo: true });
    gerarAlertas(); // enfileira o alerta de estoque baixo

    const falho = providerStub(new Error('sem rede'));
    await processarOutboxAgora({ provider: falho.provider, online: true });

    const venda = confirmarVenda({
      idempotencyKey: 'spec04-venda-2',
      itens: [
        {
          productId: produto,
          productName: 'Venda 2',
          quantidade: 1,
          tipoVenda: 'UN',
          precoCentavos: 1000,
          custoCentavos: 500,
          totalCentavos: 1000,
        },
      ],
      formaPagamento: 'PIX',
      operador: 'caixa',
    });

    expect(venda.ok).toBe(true);
  });
});

/* ── Resumo e mensagens ────────────────────────────────────────── */

describe('Spec 04 — resumo e payload das mensagens', () => {
  it('resumo conta estoque baixo e validade', () => {
    criarProduto('Resumo baixo', { estoque: 1, minimo: 5 });
    const produto = criarProduto('Resumo validade');
    criarLote(produto, 'LT-RESUMO', 100, dia(2));

    const resumo = getAlertaResumo();
    expect(resumo.estoqueBaixo).toBe(1);
    expect(resumo.validadeProxima).toBe(1);
    expect(resumo.total).toBe(2);
  });

  it('mensagem de validade no formato da spec', () => {
    const produto = criarProduto('Chá Verde');
    criarLote(produto, 'LT-2026-01', 100, dia(3));
    saveConfigWhatsApp({ telefone: '+5511999999999', ativo: true });

    gerarAlertas();

    const item = listOutbox({ status: 'PENDENTE' })[0];
    const data = dia(3).split('-');
    expect(item.mensagem).toBe(
      `Empório: Lote LT-2026-01 de Chá Verde vence em 3 dia(s) (${data[2]}/${data[1]}). Restam 100 un.`
    );
  });

  it('mensagem de estoque baixo no formato da spec (granel em gramas)', () => {
    const produto = criarProduto('Canela', { tipo: 'G', estoque: 250, minimo: 500 });
    saveConfigWhatsApp({ telefone: '+5511999999999', ativo: true });

    gerarAlertas();

    const item = listOutbox({ status: 'PENDENTE' })[0];
    expect(item.mensagem).toBe('Estoque baixo: Canela — 250 g (mín. 500 g).');
    const alerta = listarAlertas().find((a) => a.produtoId === produto);
    expect(alerta?.tipoVenda).toBe('G');
    expect(alerta?.quantidade).toBe(250);
    expect(alerta?.quantidadeMinima).toBe(500);
  });
});
