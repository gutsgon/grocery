import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-mobile-bridge-'));
  return { app: { getPath: () => dir } };
});

import { closeDb, openDb } from '../db/db';
import { initDb } from '../db/init';
import { createBatch, getActiveProductByPlu, saveProduct } from '../services/products';
import { confirmarVenda } from '../services/sales';
import {
  getMobileBridgeStatus,
  mobileBridgeEvents,
  resolveMobileScan,
  startMobileBridge,
  stopMobileBridge,
} from './mobile-bridge';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-mobile-bridge-db-'));
let baseUrl = '';

beforeEach(async () => {
  await stopMobileBridge();
  closeDb();
  openDb(path.join(tmpDir, `bridge-${Date.now()}-${Math.random()}.sqlite`));
  initDb();
  const saved = saveProduct({
    nome: 'Farinha da Felicidade',
    codigoBarras: 'EAN-066200',
    plu: '066200',
    tipoVenda: 'G',
    precoVendaCentavos: 4999,
    ativo: true,
  }, 'teste');
  expect(saved.ok).toBe(true);
  if (!saved.ok) throw new Error('Fixture de produto não foi criada.');
  const batch = createBatch({
    productId: saved.data.id,
    codigoLote: 'MOBILE-TEST',
    quantidade: 1000,
  }, 'teste');
  expect(batch.ok).toBe(true);
  const status = await startMobileBridge();
  expect(status.running).toBe(true);
  baseUrl = `http://127.0.0.1:${status.port}`;
});

afterEach(async () => {
  await stopMobileBridge();
  closeDb();
});

async function post(pathname: string, body: unknown, token?: string): Promise<Response> {
  return fetch(`${baseUrl}${pathname}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

describe('ponte LAN do leitor móvel', () => {
  it('exige pareamento e autenticação antes de aceitar leituras', async () => {
    const unauthorized = await post('/scan', {
      scanId: 'a2b1c0d0-0000-4000-8000-000000000001',
      barcode: '2066200005601',
      ocrText: 'PESO 0,112 kg',
    });
    expect(unauthorized.status).toBe(401);

    const status = getMobileBridgeStatus();
    const paired = await post('/pair', { code: status.pairingCode, deviceName: 'Android de teste' });
    expect(paired.status).toBe(200);
    const payload = await paired.json() as { token: string };
    expect(payload.token).toMatch(/^[a-f0-9]{64}$/);
  });

  it('valida etiqueta, resolve o produto e rejeita replay da mesma leitura', async () => {
    const status = getMobileBridgeStatus();
    const paired = await post('/pair', { code: status.pairingCode, deviceName: 'Android de teste' });
    const { token } = await paired.json() as { token: string };
    const scanId = 'a2b1c0d0-0000-4000-8000-000000000002';
    const onScan = vi.fn();
    mobileBridgeEvents.once('scan', onScan);

    const first = await post('/scan', {
      scanId,
      barcode: '2066200005601',
      ocrText: 'PREÇO/KG R$ 49,99\nPESO 0,112 kg\nTOTAL R$ 5,60',
    }, token);
    expect(first.status).toBe(202);
    expect(onScan).toHaveBeenCalledWith(expect.objectContaining({
      scanId,
      plu: '066200',
      weightGrams: 112,
      product: expect.objectContaining({ nome: 'Farinha da Felicidade' }),
    }));

    const preview = onScan.mock.calls[0][0] as {
      product: { id: string; nome: string };
      weightGrams: number;
    };
    const sale = confirmarVenda({
      idempotencyKey: `mobile-${scanId}`,
      itens: [{
        productId: preview.product.id,
        productName: preview.product.nome,
        tipoVenda: 'G',
        quantidade: preview.weightGrams,
        precoCentavos: 4999,
        custoCentavos: 0,
        totalCentavos: 560,
      }],
      formaPagamento: 'PIX',
      totalEsperadoCentavos: 560,
      operador: 'Teste mobile',
    });
    expect(sale.ok).toBe(true);
    expect(getActiveProductByPlu('066200')?.estoqueAtual).toBe(888);

    const anotherWhilePending = await post('/scan', {
      scanId: 'a2b1c0d0-0000-4000-8000-000000000099',
      barcode: '2066200005601',
      ocrText: 'PESO 112 g',
    }, token);
    expect(anotherWhilePending.status).toBe(409);
    const pendingStatus = await fetch(`${baseUrl}/scan-status?id=${scanId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect((await pendingStatus.json()).pending).toBe(true);
    expect(resolveMobileScan(scanId)).toBe(true);
    const resolvedStatus = await fetch(`${baseUrl}/scan-status?id=${scanId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const resolvedBody = await resolvedStatus.json();
    expect(resolvedBody.pending).toBe(false);
    expect(resolvedBody.expired).toBe(false);

    const replay = await post('/scan', {
      scanId,
      barcode: '2066200005601',
      ocrText: 'PESO 0,112 kg',
    }, token);
    expect(replay.status).toBe(409);
  });

  it('recusa peso não reconhecido e PLU sem produto cadastrado', async () => {
    const status = getMobileBridgeStatus();
    const paired = await post('/pair', { code: status.pairingCode, deviceName: 'Android de teste' });
    const { token } = await paired.json() as { token: string };

    const noWeight = await post('/scan', {
      scanId: 'a2b1c0d0-0000-4000-8000-000000000003',
      barcode: '2066200005601',
      ocrText: 'PREÇO/KG R$ 49,99\nTOTAL R$ 5,60',
    }, token);
    expect(noWeight.status).toBe(422);

    const unknownPlu = await post('/scan', {
      scanId: 'a2b1c0d0-0000-4000-8000-000000000004',
      barcode: '2999999000000',
      ocrText: 'PESO 112 g',
    }, token);
    expect(unknownPlu.status).toBe(404);
  });

  it('consome o código de pareamento uma única vez', async () => {
    const status = getMobileBridgeStatus();
    const first = await post('/pair', { code: status.pairingCode, deviceName: 'Celular 1' });
    expect(first.status).toBe(200);
    const second = await post('/pair', { code: status.pairingCode, deviceName: 'Celular 2' });
    expect(second.status).toBe(410);
  });

  it('limita tentativas de PIN e rejeita campos extras no pareamento', async () => {
    const status = getMobileBridgeStatus();
    const extra = await post('/pair', {
      code: status.pairingCode,
      deviceName: 'Android',
      unexpected: true,
    });
    expect(extra.status).toBe(400);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await post('/pair', { code: '000000', deviceName: 'Tentativa inválida' });
      expect(wrong.status).toBe(401);
    }
    const blocked = await post('/pair', { code: status.pairingCode, deviceName: 'Android' });
    expect(blocked.status).toBe(429);
  });
});
