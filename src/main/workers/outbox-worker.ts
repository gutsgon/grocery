/**
 * Worker da fila WhatsApp — offline-first (Spec 04 — §4).
 *
 * Regras:
 * - Roda a cada 30 s, processa o backlog em FIFO e reage ao evento `online`.
 * - A conectividade é checada NO MAIN (`net.isOnline()` do Electron) com cache
 *   de 10 s — o renderer nunca decide o envio.
 * - Offline → não tenta enviar: os itens ficam `PENDENTE` (nada se perde).
 * - O claim é atômico (`claimProximoOutbox`), então dois workers nunca pegam
 *   o mesmo item.
 * - Backoff exponencial (30 s, 2 min, 10 min, 1 h) com limite de 5 tentativas;
 *   depois disso o item fica em `FALHA` para reenvio manual.
 * - Uma falha do worker NUNCA bloqueia uma venda: tudo aqui é isolado em
 *   try/catch e nada propaga erro para quem chamou.
 */

import { app, net } from 'electron';
import {
  claimProximoOutbox,
  gerarAlertas,
  marcarOutboxEnviado,
  registrarFalhaEnvio,
  sanitizarErroOutbox,
} from '../services/alertas';
import { escolherProvider } from '../whatsapp';
import type { WhatsAppProvider } from '../whatsapp/types';

/** Intervalo do worker (30 s). */
const INTERVALO_WORKER_MS = 30_000;

/** Reavaliação dos alertas (15 min — Spec 04 §2). */
const INTERVALO_ALERTAS_MS = 15 * 60_000;

/** Cache da checagem de conectividade (10 s). */
const CACHE_ONLINE_MS = 10_000;

/** Limite de itens processados por rodada (evita loop infinito). */
const MAXIMO_POR_RODADA = 50;

/** Resultado de uma rodada de processamento. */
export interface ResultadoProcessamentoOutbox {
  /** Itens reivindicados (ENVIANDO) nesta rodada. */
  processados: number;
  /** Itens enviados com sucesso. */
  enviados: number;
  /** Itens que falharam (voltam para PENDENTE com backoff ou vão para FALHA). */
  falhas: number;
}

/**
 * Emissor genérico de eventos do Electron.
 *
 * O evento `online` não faz parte das sobrecargas tipadas de `app` (o
 * Electron expõe `net.isOnline()`), então o worker se registra de forma
 * defensiva: se o evento existir, a fila é drenada na hora; se não existir,
 * o timer de 30 s continua garantindo o processamento.
 */
type EmissorDeEventos = {
  on?: (evento: string, ouvinte: () => void) => void;
  removeListener?: (evento: string, ouvinte: () => void) => void;
};

interface CacheOnline {
  valor: boolean;
  em: number;
}

let cacheOnline: CacheOnline | null = null;
let timerWorker: ReturnType<typeof setInterval> | null = null;
let timerAlertas: ReturnType<typeof setInterval> | null = null;
let ouvinteOnline: (() => void) | null = null;
let pararAtual: (() => void) | null = null;

/**
 * Há rede? (checagem no main, cache de 10 s).
 * Nunca lança: offline é um estado normal (a fila é offline-first).
 */
export function estaOnline(): boolean {
  const agora = Date.now();
  if (cacheOnline && agora - cacheOnline.em < CACHE_ONLINE_MS) {
    return cacheOnline.valor;
  }

  let valor = false;
  try {
    valor = net.isOnline();
  } catch {
    valor = false;
  }
  cacheOnline = { valor, em: agora };
  return valor;
}

/** Limpa o cache de conectividade (usado em testes). */
export function limparCacheOnline(): void {
  cacheOnline = null;
}

export interface ProcessarOutboxOpcoes {
  /** Provider a usar (padrão: escolhido pelas configurações). */
  provider?: WhatsAppProvider;
  /** Força o estado de rede (padrão: `estaOnline()`). */
  online?: boolean;
  /** Limite de itens por rodada. */
  maximo?: number;
}

/**
 * Processa a fila agora.
 *
 * - Offline → não faz nada (os itens permanecem `PENDENTE`).
 * - Provider `MANUAL` → não consome itens (envio é do dono, via link).
 * - Falha de envio → backoff; nunca lança.
 */
export async function processarOutboxAgora(
  opcoes: ProcessarOutboxOpcoes = {}
): Promise<ResultadoProcessamentoOutbox> {
  const resultado: ResultadoProcessamentoOutbox = { processados: 0, enviados: 0, falhas: 0 };

  try {
    const online = opcoes.online ?? estaOnline();
    if (!online) return resultado;

    const provider = opcoes.provider ?? escolherProvider();
    if (provider.modo === 'MANUAL') return resultado;

    const maximo = opcoes.maximo ?? MAXIMO_POR_RODADA;

    let item = claimProximoOutbox();
    while (item) {
      resultado.processados++;
      try {
        await provider.enviar({ telefone: item.telefone, texto: item.mensagem });
        marcarOutboxEnviado(item.id);
        resultado.enviados++;
      } catch (erro: unknown) {
        registrarFalhaEnvio(item.id, item.tentativas, erro);
        resultado.falhas++;
      }

      if (resultado.processados >= maximo) break;
      item = claimProximoOutbox();
    }
  } catch (erro: unknown) {
    // Falha do worker é interna: nunca propaga (jamais bloqueia uma venda).
    console.error('Worker do WhatsApp falhou:', sanitizarErroOutbox(erro));
  }

  return resultado;
}

/** Reavalia os alertas (sem tocar a rede). */
function reavaliarAlertas(): void {
  try {
    gerarAlertas();
  } catch (erro: unknown) {
    console.error('Falha ao reavaliar alertas:', sanitizarErroOutbox(erro));
  }
}

/**
 * Inicia o worker da fila WhatsApp.
 *
 * Devolve a função de parada (`() => void`). Idempotente: chamar de novo
 * devolve a mesma função de parada.
 */
export function iniciarWorkerOutbox(): () => void {
  if (pararAtual) return pararAtual;

  timerWorker = setInterval(() => {
    void processarOutboxAgora();
  }, INTERVALO_WORKER_MS);

  timerAlertas = setInterval(() => {
    reavaliarAlertas();
  }, INTERVALO_ALERTAS_MS);

  // Primeira rodada logo no boot (fila persistida é drenada).
  void processarOutboxAgora();
  reavaliarAlertas();

  ouvinteOnline = () => {
    limparCacheOnline();
    void processarOutboxAgora();
  };

  try {
    const emissor = app as unknown as EmissorDeEventos;
    emissor.on?.('online', ouvinteOnline);
  } catch {
    /* ambiente sem `app` (testes) — o worker continua pelo timer */
  }

  pararAtual = () => {
    if (timerWorker) clearInterval(timerWorker);
    if (timerAlertas) clearInterval(timerAlertas);
    timerWorker = null;
    timerAlertas = null;
    try {
      const emissor = app as unknown as EmissorDeEventos;
      if (ouvinteOnline) emissor.removeListener?.('online', ouvinteOnline);
    } catch {
      /* ignora */
    }
    ouvinteOnline = null;
    pararAtual = null;
  };

  return pararAtual;
}

/** Para o worker (usado no shutdown e nos testes). */
export function pararWorkerOutbox(): void {
  if (pararAtual) pararAtual();
}
