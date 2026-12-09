/**
 * Provider manual do WhatsApp (Spec 04 — §4).
 *
 * Regra dura: **este provider NÃO envia sozinho**.
 *
 * Ele apenas monta o link `https://wa.me/<numero>?text=...` para o dono
 * enviar pelo próprio WhatsApp. O item da fila permanece `PENDENTE` até a
 * confirmação manual ("Marcar como enviado"). É PROIBIDO marcar `ENVIADO`
 * sem envio real/confirmação.
 */

import { construirLinkWhatsApp } from './link';
import { ErroEnvioWhatsApp, type MensagemWhatsApp, type WhatsAppProvider } from './types';

export class ManualProvider implements WhatsAppProvider {
  readonly modo = 'MANUAL' as const;

  /**
   * Nunca envia: sinaliza que o envio depende do usuário.
   * O worker não consome itens de um provider manual.
   */
  async enviar(_mensagem: MensagemWhatsApp): Promise<void> {
    throw new ErroEnvioWhatsApp(
      'Envio manual: abra o WhatsApp e marque o item como enviado'
    );
  }

  /** Link de envio manual da mensagem. */
  construirLink(mensagem: MensagemWhatsApp): string {
    return construirLinkWhatsApp(mensagem.telefone, mensagem.texto);
  }
}
