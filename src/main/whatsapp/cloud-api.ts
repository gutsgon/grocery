/**
 * Provider Cloud API do WhatsApp (Meta) — Spec 04 — §4.
 *
 * Regras de segurança (Spec 04 — §5):
 * - O token vem do SQLite local (`settings.whatsapp_token`) e **NUNCA** vai
 *   para log, erro ou UI.
 * - Os erros expostos carregam apenas o código HTTP e um motivo genérico.
 * - Timeout de 10 s (AbortController).
 */

import { getCredenciaisWhatsApp } from '../services/config';
import { somenteDigitos } from './link';
import { ErroEnvioWhatsApp, type MensagemWhatsApp, type WhatsAppProvider } from './types';

/** Versão da Graph API usada pela app. */
const VERSAO_GRAFICO = 'v21.0';

/** Timeout do envio (10 segundos). */
const TIMEOUT_ENVIO_MS = 10_000;

/** Função de fetch injetável (testes). */
export type FetchImplementacao = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
) => Promise<{
  ok: boolean;
  status: number;
}>;

/** Lê as credenciais da Cloud API (uso exclusivo do main). */
export type ObterCredenciais = () => { token?: string; phoneNumberId?: string };

/** Mensagem genérica por código HTTP (sem corpo da resposta e sem token). */
function mensagemPorStatus(status: number): string {
  if (status === 400) return 'HTTP 400 — requisição inválida ao WhatsApp';
  if (status === 401) return 'HTTP 401 — credenciais do WhatsApp inválidas';
  if (status === 403) return 'HTTP 403 — sem permissão para enviar no WhatsApp';
  if (status === 404) return 'HTTP 404 — número do WhatsApp não encontrado';
  if (status === 429) return 'HTTP 429 — limite de requisições do WhatsApp excedido';
  if (status >= 500) return `HTTP ${status} — falha no serviço do WhatsApp`;
  return `HTTP ${status} — falha ao enviar a mensagem`;
}

export class CloudApiProvider implements WhatsAppProvider {
  readonly modo = 'AUTO' as const;

  private readonly obterCredenciais: ObterCredenciais;
  private readonly fetchImpl: FetchImplementacao;

  constructor(opcoes?: { obterCredenciais?: ObterCredenciais; fetchImpl?: FetchImplementacao }) {
    this.obterCredenciais = opcoes?.obterCredenciais ?? (() => getCredenciaisWhatsApp());
    this.fetchImpl =
      opcoes?.fetchImpl ?? ((input, init) => fetch(input, init as RequestInit) as never);
  }

  /** Envia a mensagem pela Cloud API da Meta. */
  async enviar(mensagem: MensagemWhatsApp): Promise<void> {
    const credenciais = this.obterCredenciais();
    if (!credenciais.token || !credenciais.phoneNumberId) {
      throw new ErroEnvioWhatsApp('WhatsApp Cloud API não configurada');
    }

    const numero = somenteDigitos(mensagem.telefone);
    const url = `https://graph.facebook.com/${VERSAO_GRAFICO}/${credenciais.phoneNumberId}/messages`;
    const corpo = JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: numero,
      type: 'text',
      text: { preview_url: false, body: mensagem.texto },
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_ENVIO_MS);

    try {
      const resposta = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${credenciais.token}`,
        },
        body: corpo,
        signal: controller.signal,
      });

      if (!resposta.ok) {
        throw new ErroEnvioWhatsApp(mensagemPorStatus(resposta.status));
      }
    } catch (erro: unknown) {
      if (erro instanceof ErroEnvioWhatsApp) throw erro;
      if (erro instanceof Error && erro.name === 'AbortError') {
        throw new ErroEnvioWhatsApp('Tempo limite de 10 s excedido no envio');
      }
      throw new ErroEnvioWhatsApp('Falha de rede ao enviar a mensagem');
    } finally {
      clearTimeout(timer);
    }
  }
}
