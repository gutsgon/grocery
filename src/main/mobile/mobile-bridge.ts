import { randomBytes, randomInt } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { getActiveProductByPlu, getProductsByBarcode } from '../services/products';
import { parsePluFromScaleBarcode, parsePrintedWeightGrams } from './label-parser';

const PAIRING_TTL_MS = 5 * 60 * 1000;
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000;
const BODY_LIMIT_BYTES = 4096;
const RATE_WINDOW_MS = 60 * 1000;
const MAX_PAIR_ATTEMPTS = 5;
const MAX_SCANS_PER_WINDOW = 30;
const PENDING_SCAN_TTL_MS = 3 * 60 * 1000;

export interface MobileBridgeStatus {
  running: boolean;
  port?: number;
  addresses: string[];
  pairingQrPayloads: Array<{ address: string; payload: string }>;
  pairingCode?: string;
  pairingExpiresAt?: string;
  paired: boolean;
  connected: boolean;
  lastHeartbeatAt?: string;
  tokenExpiresAt?: string;
}

export interface MobileScanPreview {
  scanId: string;
  plu: string;
  mode: 'WEIGHT' | 'UNIT';
  weightGrams?: number;
  product: {
    id: string;
    nome: string;
    plu: string;
    precoVendaCentavos: number;
    estoqueAtual: number;
    tipoVenda: 'G' | 'UN';
  };
}

class MobileBridgeEvents extends EventEmitter {}
export const mobileBridgeEvents = new MobileBridgeEvents();

let server: Server | undefined;
let port: number | undefined;
let pairingCode: string | undefined;
let pairingExpiresAt = 0;
let accessToken: string | undefined;
let tokenExpiresAt = 0;
let lastHeartbeatAt = 0;
let pendingScanReceived = false;
let pairAttempts = new Map<string, number[]>();
let scanAttempts = new Map<string, number[]>();
let seenScans = new Map<string, number>();
let pendingScanId: string | undefined;
let pendingScanExpiresAt = 0;

function privateIpv4(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  return octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168);
}

function localAddresses(): string[] {
  const addresses = new Set<string>();
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.internal || entry.family !== 'IPv4') continue;
      if (privateIpv4(entry.address)) addresses.add(entry.address);
    }
  }
  return [...addresses].sort();
}

function remoteIpv4(request: IncomingMessage): string | undefined {
  const raw = request.socket.remoteAddress ?? '';
  const address = raw.startsWith('::ffff:') ? raw.slice(7) : raw;
  return privateIpv4(address) || address === '127.0.0.1' ? address : undefined;
}

function limited(map: Map<string, number[]>, key: string, maximum: number): boolean {
  const now = Date.now();
  const recent = (map.get(key) ?? []).filter((timestamp) => now - timestamp < RATE_WINDOW_MS);
  if (recent.length >= maximum) {
    map.set(key, recent);
    return true;
  }
  recent.push(now);
  map.set(key, recent);
  return false;
}

function hasOnlyKeys(body: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(body).every((key) => allowed.includes(key));
}

function sendJson(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(payload);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > BODY_LIMIT_BYTES) throw new Error('PAYLOAD_TOO_LARGE');
    chunks.push(buffer);
  }
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('INVALID_PAYLOAD');
  }
  return parsed as Record<string, unknown>;
}

function resetState(): void {
  server = undefined;
  port = undefined;
  pairingCode = undefined;
  pairingExpiresAt = 0;
  accessToken = undefined;
  tokenExpiresAt = 0;
  lastHeartbeatAt = 0;
  pendingScanReceived = false;
  pairAttempts = new Map();
  scanAttempts = new Map();
  seenScans = new Map();
  pendingScanId = undefined;
  pendingScanExpiresAt = 0;
}

function status(): MobileBridgeStatus {
  return {
    running: Boolean(server?.listening),
    port,
    addresses: localAddresses(),
    pairingQrPayloads: pairingCode && Date.now() <= pairingExpiresAt && port
      ? localAddresses().map((address) => ({
          address,
          payload: JSON.stringify({ version: 1, url: `http://${address}:${port}`, code: pairingCode }),
        }))
      : [],
    pairingCode: pairingCode && Date.now() <= pairingExpiresAt ? pairingCode : undefined,
    pairingExpiresAt: pairingCode && Date.now() <= pairingExpiresAt ? new Date(pairingExpiresAt).toISOString() : undefined,
    paired: Boolean(accessToken && tokenExpiresAt > Date.now()),
    connected: Boolean(accessToken && tokenExpiresAt > Date.now() && lastHeartbeatAt > 0 && Date.now() - lastHeartbeatAt <= 12_000),
    lastHeartbeatAt: lastHeartbeatAt > 0 ? new Date(lastHeartbeatAt).toISOString() : undefined,
    tokenExpiresAt: accessToken ? new Date(tokenExpiresAt).toISOString() : undefined,
  };
}

export function getMobileBridgeStatus(): MobileBridgeStatus {
  return status();
}

export async function startMobileBridge(): Promise<MobileBridgeStatus> {
  if (server?.listening) return status();

  pairingCode = String(randomInt(100000, 1000000));
  pairingExpiresAt = Date.now() + PAIRING_TTL_MS;
  accessToken = undefined;
  tokenExpiresAt = 0;
  pairAttempts.clear();
  scanAttempts.clear();
  seenScans.clear();

  const instance = createServer(async (request, response) => {
    const remoteAddress = remoteIpv4(request);
    if (!remoteAddress) {
      sendJson(response, 403, { ok: false, error: 'LAN_ONLY' });
      return;
    }

    if (request.method === 'GET' && request.url === '/health') {
      sendJson(response, 200, { ok: true, service: 'emporio-mobile-bridge', protocol: 1 });
      return;
    }

    if (request.method === 'GET' && request.url?.startsWith('/scan-status?')) {
      const authorization = request.headers.authorization ?? '';
      if (!accessToken || Date.now() > tokenExpiresAt || authorization !== `Bearer ${accessToken}`) {
        sendJson(response, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
      const scanId = new URL(request.url, 'http://127.0.0.1').searchParams.get('id') ?? '';
      const expired = pendingScanId === scanId && Date.now() > pendingScanExpiresAt;
      if (expired) {
        pendingScanId = undefined;
        pendingScanExpiresAt = 0;
      }
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(scanId) || !seenScans.has(scanId)) {
        sendJson(response, 404, { ok: false, error: 'SCAN_NOT_FOUND' });
        return;
      }
      sendJson(response, 200, { ok: true, pending: pendingScanId === scanId, receivedByPdv: pendingScanId === scanId && pendingScanReceived, expired });
      return;
    }

    if (request.method !== 'POST' || (request.url !== '/pair' && request.url !== '/scan' && request.url !== '/heartbeat')) {
      sendJson(response, 404, { ok: false, error: 'NOT_FOUND' });
      return;
    }

    let body: Record<string, unknown>;
    try {
      body = await readJson(request);
    } catch (error) {
      const tooLarge = error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE';
      sendJson(response, tooLarge ? 413 : 400, { ok: false, error: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON' });
      return;
    }

    if (request.url === '/pair') {
      if (!hasOnlyKeys(body, ['code', 'deviceName'])) {
        sendJson(response, 400, { ok: false, error: 'INVALID_PAIRING_PAYLOAD' });
        return;
      }
      if (limited(pairAttempts, remoteAddress, MAX_PAIR_ATTEMPTS) || limited(pairAttempts, '__global__', 10)) {
        sendJson(response, 429, { ok: false, error: 'RATE_LIMITED' });
        return;
      }
      if (!pairingCode || Date.now() > pairingExpiresAt || accessToken) {
        sendJson(response, 410, { ok: false, error: 'PAIRING_UNAVAILABLE' });
        return;
      }
      if (typeof body.code !== 'string' || body.code !== pairingCode) {
        sendJson(response, 401, { ok: false, error: 'INVALID_PAIRING_CODE' });
        return;
      }
      const deviceName = typeof body.deviceName === 'string' ? body.deviceName.trim().slice(0, 80) : '';
      if (!deviceName) {
        sendJson(response, 400, { ok: false, error: 'DEVICE_NAME_REQUIRED' });
        return;
      }

      accessToken = randomBytes(32).toString('hex');
      tokenExpiresAt = Date.now() + TOKEN_TTL_MS;
      lastHeartbeatAt = 0;
      pendingScanReceived = false;
      pairingCode = undefined;
      pairingExpiresAt = 0;
      sendJson(response, 200, {
        ok: true,
        token: accessToken,
        expiresAt: new Date(tokenExpiresAt).toISOString(),
        protocol: 1,
      });
      return;
    }

    const authorization = request.headers.authorization ?? '';
    if (!accessToken || Date.now() > tokenExpiresAt || authorization !== `Bearer ${accessToken}`) {
      sendJson(response, 401, { ok: false, error: 'UNAUTHORIZED' });
      return;
    }
    if (request.url === '/heartbeat') {
      const pingId = body.pingId;
      if (!hasOnlyKeys(body, ['pingId']) || typeof pingId !== 'string' || !/^[0-9a-f-]{36}$/i.test(pingId)) {
        sendJson(response, 400, { ok: false, error: 'INVALID_HEARTBEAT' });
        return;
      }
      lastHeartbeatAt = Date.now();
      sendJson(response, 200, { ok: true, pong: pingId, serverTime: new Date(lastHeartbeatAt).toISOString() });
      return;
    }

    if (limited(scanAttempts, remoteAddress, MAX_SCANS_PER_WINDOW)) {
      sendJson(response, 429, { ok: false, error: 'RATE_LIMITED' });
      return;
    }

    if (!hasOnlyKeys(body, ['scanId', 'barcode', 'ocrText', 'weightGrams', 'mode'])) {
      sendJson(response, 400, { ok: false, error: 'INVALID_SCAN' });
      return;
    }
    const scanId = body.scanId;
    const barcode = body.barcode;
    const ocrText = body.ocrText;
    const mode = body.mode;
    if (
      typeof scanId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(scanId) ||
      typeof barcode !== 'string' || barcode.length > 64 ||
      typeof ocrText !== 'string' || ocrText.length > 1500 ||
      (mode !== 'WEIGHT' && mode !== 'UNIT') ||
      (body.weightGrams !== undefined && (typeof body.weightGrams !== 'number' || !Number.isSafeInteger(body.weightGrams) || body.weightGrams < 1 || body.weightGrams > 1000000)) ||
      (mode === 'UNIT' && body.weightGrams !== undefined) ||
      (mode === 'WEIGHT' && body.weightGrams === undefined && !ocrText.trim())
    ) {
      sendJson(response, 400, { ok: false, error: 'INVALID_SCAN' });
      return;
    }

    const now = Date.now();
    for (const [id, timestamp] of seenScans) {
      if (now - timestamp > TOKEN_TTL_MS) seenScans.delete(id);
    }
    if (pendingScanId && now > pendingScanExpiresAt) {
      pendingScanId = undefined;
      pendingScanExpiresAt = 0;
    }
    if (seenScans.has(scanId)) {
      sendJson(response, 409, { ok: false, error: 'DUPLICATE_SCAN' });
      return;
    }
    if (pendingScanId) {
      sendJson(response, 409, { ok: false, error: 'SCAN_AWAITING_CONFIRMATION' });
      return;
    }

    let plu: string | undefined;
    let weightGrams: number | undefined;
    let product: ReturnType<typeof getActiveProductByPlu>;
    try {
      if (mode === 'WEIGHT') {
        plu = parsePluFromScaleBarcode(barcode);
        weightGrams = body.weightGrams === undefined ? parsePrintedWeightGrams(ocrText) : body.weightGrams as number;
        product = getActiveProductByPlu(plu);
      } else {
        const matches = getProductsByBarcode(barcode).filter((item) => item.ativo && item.tipoVenda === 'UN');
        if (matches.length !== 1) {
          sendJson(response, matches.length > 1 ? 409 : 404, {
            ok: false,
            error: matches.length > 1 ? 'BARCODE_AMBIGUOUS' : 'PRODUCT_NOT_FOUND',
          });
          return;
        }
        product = matches[0];
      }
    } catch (error) {
      sendJson(response, 422, {
        ok: false,
        error: 'LABEL_NOT_RECOGNIZED',
        message: error instanceof Error ? error.message : 'Etiqueta n?o reconhecida.',
      });
      return;
    }

    if (!product || !product.ativo || (mode === 'WEIGHT' && (product.tipoVenda !== 'G' || !product.plu)) ||
        (mode === 'UNIT' && product.tipoVenda !== 'UN')) {
      sendJson(response, 404, { ok: false, error: mode === 'WEIGHT' ? 'PLU_NOT_FOUND' : 'PRODUCT_NOT_FOUND' });
      return;
    }

    seenScans.set(scanId, now);
    pendingScanId = scanId;
    pendingScanReceived = false;
    pendingScanExpiresAt = now + PENDING_SCAN_TTL_MS;
    const preview: MobileScanPreview = {
      scanId,
      mode,
      plu: product.plu ?? '',
      weightGrams,
      product: {
        id: product.id,
        nome: product.nome,
        plu: product.plu ?? '',
        precoVendaCentavos: product.precoVendaCentavos,
        estoqueAtual: product.estoqueAtual,
        tipoVenda: product.tipoVenda,
      },
    };
    mobileBridgeEvents.emit('scan', preview);
    sendJson(response, 202, { ok: true, scanId, accepted: true });
  });

  server = instance;
  await new Promise<void>((resolve, reject) => {
    instance.once('error', reject);
    instance.listen(0, '0.0.0.0', () => {
      instance.removeListener('error', reject);
      const address = instance.address();
      if (!address || typeof address === 'string') {
        reject(new Error('Não foi possível iniciar o serviço local.'));
        return;
      }
      port = address.port;
      resolve();
    });
  }).catch((error: unknown) => {
    resetState();
    throw error;
  });

  return status();
}

export function acknowledgeMobileScanReceived(scanId: string): boolean {
  if (!pendingScanId || pendingScanId !== scanId || Date.now() > pendingScanExpiresAt) return false;
  pendingScanReceived = true;
  return true;
}

export function resolveMobileScan(scanId: string): boolean {
  if (!pendingScanId || pendingScanId !== scanId) return false;
  if (Date.now() > pendingScanExpiresAt) {
    pendingScanId = undefined;
    pendingScanExpiresAt = 0;
    return false;
  }
  pendingScanId = undefined;
  pendingScanReceived = false;
  pendingScanExpiresAt = 0;
  return true;
}

export async function stopMobileBridge(): Promise<MobileBridgeStatus> {
  const current = server;
  if (current?.listening) {
    await new Promise<void>((resolve) => current.close(() => resolve()));
  }
  resetState();
  return status();
}
