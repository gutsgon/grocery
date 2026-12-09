/**
 * Tipos do provider de WhatsApp (Spec 04 — §4).
 *
 * O renderer NUNCA decide o envio: apenas o main escolhe o provider, faz o
 * claim atômico do item da fila e chama `enviar`.
 */

/** Mensagem que será entregue ao WhatsApp (número da loja + texto). */
export interface MensagemWhatsApp {
  /** Telefone do destinatário em E.164 (na prática, o número da loja). */
  telefone: string;
  /** Texto da mensagem (PT-BR, curto). */
  texto: string;
}

/**
 * Provider de WhatsApp.
 *
 * - `CLOUD_API` (Meta): envia de verdade via HTTP.
 * - `MANUAL`: **não envia sozinho** — devolve um link `wa.me` e o item
 *   permanece `PENDENTE` até a confirmação manual ("Marcar como enviado").
 */
export interface WhatsAppProvider {
  enviar(mensagem: { telefone: string; texto: string }): Promise<void>;
  /**
   * `MANUAL` = o provider não envia sozinho (o worker não deve consumi-lo).
   * Ausente = envio automático.
   */
  modo?: 'AUTO' | 'MANUAL';
}

/**
 * Erro de envio já sanitizado (sem token, sem stack).
 *
 * A mensagem pode ser gravada em `whatsapp_outbox.ultimo_erro` e devolvida
 * ao renderer com segurança.
 */
export class ErroEnvioWhatsApp extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroEnvioWhatsApp';
  }
}
