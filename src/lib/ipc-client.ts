/**
 * Cliente IPC tipado do renderer (Spec 03).
 *
 * - Toda chamada vai por `window.electronAPI.invoke` (contextBridge).
 * - O main responde sempre com `Result<T>`; o renderer nunca vê exceção crua.
 * - Tipos vêm do contrato congelado (`src/ipc-contract.ts`).
 */

import {
  IPC_PDV,
  IPC_GESTAO,
  type IPCHandlers,
  type IPCChannel,
  type PDVConfirmarVendaReq,
  type PDVAlterarVendaReq,
  type PDVCancelarVendaReq,
  type PDVEstornarItensReq,
  type PDVAbrirCaixaReq,
  type PDVFecharCaixaReq,
  type PDVMobileBridgeStatus,
  type PDVMobileScanPreview,
  type GestaoResolverAlertaReq,
  type GestaoAbrirWhatsappReq,
  type GestaoWhatsappSalvarReq,
  type SalvarConfigReq,
  type SalvarProdutoReq,
  type StatusOutbox,
} from '../ipc-contract';
import type { Result } from './result';
import { fail } from './result';

interface ElectronAPI {
  invoke<T = unknown>(channel: string, payload?: unknown): Promise<T>;
  on(channel: string, listener: (event: unknown, payload: unknown) => void): () => void;
  /** Abre a janela Gestão; `rota` opcional (ex.: "alertas"). */
  openGestao(rota?: string): Promise<{ opened: boolean }>;
  printReceipt(options?: Record<string, unknown>): Promise<{ success: boolean; failureReason?: string }>;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}

export function temElectron(): boolean {
  return typeof window !== 'undefined' && typeof window.electronAPI !== 'undefined';
}

type Req<C extends IPCChannel> = Parameters<IPCHandlers[C]>[0];
type Res<C extends IPCChannel> = Awaited<ReturnType<IPCHandlers[C]>>;

/**
 * Chamada genérica. O único `as` fica aqui, na fronteira: o main garante
 * `Result<T>` para todo canal registrado.
 */
export async function call<C extends IPCChannel>(
  channel: C,
  payload?: Req<C>
): Promise<Res<C>> {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) {
    return fail('INTERNO', 'Aplicativo desktop não está disponível') as Res<C>;
  }
  try {
    const resposta = await api.invoke(channel, payload);
    if (
      resposta &&
      typeof resposta === 'object' &&
      'ok' in (resposta as Record<string, unknown>)
    ) {
      return resposta as Res<C>;
    }
    return fail('INTERNO', 'Resposta inesperada do servidor') as Res<C>;
  } catch (error: unknown) {
    const mensagem = error instanceof Error ? error.message : 'Falha na comunicação';
    return fail('INTERNO', mensagem) as Res<C>;
  }
}

/* ── PDV ──────────────────────────────────────────────────────── */

export const ipcPdv = {
  buscarProduto: (req: { q: string; limite?: number }) =>
    call(IPC_PDV.buscarProduto, req),
  produtosAtivos: () => call(IPC_PDV.produtosAtivos),
  confirmarVenda: (req: PDVConfirmarVendaReq) => call(IPC_PDV.confirmarVenda, req),
  alterarVenda: (req: PDVAlterarVendaReq) => call(IPC_PDV.alterarVenda, req),
  cancelarVenda: (req: PDVCancelarVendaReq) => call(IPC_PDV.cancelarVenda, req),
  estornarItens: (req: PDVEstornarItensReq) => call(IPC_PDV.estornarItens, req),
  ultimasVendas: (req?: { limite?: number }) => call(IPC_PDV.ultimasVendas, req),
  buscarVenda: (req: { id?: string; numero?: string }) => call(IPC_PDV.buscarVenda, req),
  alertasResumo: () => call(IPC_PDV.alertasResumo),
  sessaoAtual: () => call(IPC_PDV.sessaoAtual),
  abrirCaixa: (req: PDVAbrirCaixaReq) => call(IPC_PDV.abrirCaixa, req),
  fecharCaixa: (req: PDVFecharCaixaReq) => call(IPC_PDV.fecharCaixa, req),
  movimentoCaixa: (req: { sessionId: string }) => call(IPC_PDV.movimentoCaixa, req),
  movimentoCaixaAdicionar: (req: {
    tipo: 'SANGRIA' | 'SUPRIMENTO';
    valorCentavos: number;
    motivo: string;
    operador: string;
  }) => call(IPC_PDV.movimentoCaixaAdicionar, req),
  resumoFinanceiro: () => call(IPC_PDV.resumoFinanceiro),
  proximasMovimentacoes: () => call(IPC_PDV.proximasMovimentacoes),
  sessoesCaixa: () => call(IPC_PDV.sessoesCaixa),
  /** Lotes do produto (PDV não escolhe lote, mas mostra validade próxima). */
  lotesProduto: (req: { productId: string }) => call(IPC_PDV.lotesProduto, req),
  mobileBridgeIniciar: () => call(IPC_PDV.mobileBridgeIniciar),
  mobileBridgeParar: () => call(IPC_PDV.mobileBridgeParar),
  mobileBridgeStatus: () => call(IPC_PDV.mobileBridgeStatus),
  mobileScanResolver: (req: { scanId: string }) => call(IPC_PDV.mobileScanResolver, req),
  mobileScanRecebida: (req: { scanId: string }) => call(IPC_PDV.mobileScanRecebida, req),
};

/* ── Gestão (usados pelo PDV quando necessário) ───────────────── */

export const ipcGestao = {
  produtosListar: () => call(IPC_GESTAO.produtosListar),
  produtosSalvar: (req: { product: SalvarProdutoReq; ator: string }) =>
    call(IPC_GESTAO.produtosSalvar, req),
  produtosDesativar: (req: { id: string; ator: string }) =>
    call(IPC_GESTAO.produtosDesativar, req),
  produtosDetalhe: (req: { id: string }) => call(IPC_GESTAO.produtosDetalhe, req),
  configLer: () => call(IPC_GESTAO.configLer),
  configSalvar: (req: SalvarConfigReq) => call(IPC_GESTAO.configSalvar, req),
  alertasListar: () => call(IPC_GESTAO.alertasListar),
  alertasGerar: () => call(IPC_GESTAO.alertasGerar),
  /** Dispensa o alerta do dia ou ajusta o estoque (Spec 04 §3). */
  alertasResolver: (req: GestaoResolverAlertaReq) => call(IPC_GESTAO.alertasResolver, req),
  outboxListar: (req?: { status?: StatusOutbox; limite?: number }) =>
    call(IPC_GESTAO.outboxListar, req),
  outboxReenviar: (req: { id: number }) => call(IPC_GESTAO.outboxReenviar, req),
  /** Abre o link wa.me da mensagem (envio manual). */
  outboxAbrirWhatsapp: (req: GestaoAbrirWhatsappReq) =>
    call(IPC_GESTAO.outboxAbrirWhatsapp, req),
  /** Confirmação manual do envio (provider MANUAL). */
  outboxMarcarEnviado: (req: { id: number }) => call(IPC_GESTAO.outboxMarcarEnviado, req),
  whatsappStatus: () => call(IPC_GESTAO.whatsappStatus),
  whatsappSalvar: (req: GestaoWhatsappSalvarReq) => call(IPC_GESTAO.whatsappSalvar, req),
};

/* ── Utilidades de janela ─────────────────────────────────────── */

/**
 * Abre (ou foca) a janela Gestão.
 *
 * `rota` é opcional: `alertas`, `financeiro`, `produtos`… O main envia o
 * evento `event:navegar` para a janela já aberta.
 */
export async function abrirJanelaGestao(rota?: string): Promise<boolean> {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) return false;
  try {
    const resposta = await api.openGestao(rota);
    return resposta?.opened === true;
  } catch {
    return false;
  }
}

export async function imprimirCupom(): Promise<boolean> {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) return false;
  try {
    const resposta = await api.printReceipt({ silent: false, printBackground: true });
    return resposta?.success === true;
  } catch {
    return false;
  }
}

/** Assina o evento `event:data-changed` (outra janela alterou dados). */
export function ouvirDataChanged(
  aoMudar: (entities: string[]) => void
): () => void {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) return () => undefined;
  return api.on('event:data-changed', (_event, payload) => {
    const entities =
      payload && typeof payload === 'object' && 'entities' in payload
        ? (payload as { entities?: unknown }).entities
        : undefined;
    if (Array.isArray(entities)) {
      aoMudar(entities.filter((e): e is string => typeof e === 'string'));
    }
  });
}

/**
 * Assina o evento `event:navegar` — outra janela pede para abrir uma tela
 * da Gestão (ex.: o badge de alertas do PDV).
 */
export function ouvirNavegar(aoNavegar: (rota: string) => void): () => void {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) return () => undefined;
  return api.on('event:navegar', (_event, payload) => {
    const rota =
      payload && typeof payload === 'object' && 'rota' in payload
        ? (payload as { rota?: unknown }).rota
        : undefined;
    if (typeof rota === 'string' && rota.length > 0) aoNavegar(rota);
  });
}

/** Recebe uma leitura validada pelo processo principal do Electron. */
export function ouvirLeituraMobile(aoReceber: (leitura: PDVMobileScanPreview) => void): () => void {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  if (!api) return () => undefined;
  return api.on('event:mobile-scan', (_event, payload) => {
    if (!payload || typeof payload !== 'object') return;
    const value = payload as Partial<PDVMobileScanPreview>;
    if (
      typeof value.scanId === 'string' &&
      (value.mode === 'UNIT' || value.mode === 'WEIGHT') &&
      typeof value.plu === 'string' &&
      (value.mode === 'UNIT'
        ? value.weightGrams === undefined
        : Number.isSafeInteger(value.weightGrams) && Number(value.weightGrams) > 0) &&
      value.product &&
      typeof value.product.id === 'string' &&
      typeof value.product.nome === 'string' &&
      (value.mode === 'UNIT' ? value.product.tipoVenda === 'UN' : value.product.tipoVenda === 'G')
    ) {
      aoReceber(value as PDVMobileScanPreview);
    }
  });
}
