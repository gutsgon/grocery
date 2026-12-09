/**
 * Escolha do provider de WhatsApp (Spec 04 — §4).
 *
 * - `CLOUD_API` quando há token **e** `phone_number_id` configurados.
 * - `MANUAL` (padrão) quando não há credenciais: o item fica `PENDENTE` e a
 *   UI oferece "Abrir WhatsApp" + "Marcar como enviado".
 *
 * A escolha acontece SEMPRE no main — o renderer nunca decide o envio.
 */

import type { ProviderWhatsApp } from '../../ipc-contract';
import { getCredenciaisWhatsApp } from '../services/config';
import { CloudApiProvider } from './cloud-api';
import { ManualProvider } from './manual';
import type { WhatsAppProvider } from './types';

/** Provider em uso segundo as configurações locais. */
export function tipoProviderWhatsApp(): ProviderWhatsApp {
  const credenciais = getCredenciaisWhatsApp();
  return credenciais.token && credenciais.phoneNumberId ? 'CLOUD_API' : 'MANUAL';
}

/** Instancia o provider correspondente às configurações locais. */
export function escolherProvider(): WhatsAppProvider {
  return tipoProviderWhatsApp() === 'CLOUD_API' ? new CloudApiProvider() : new ManualProvider();
}

export { CloudApiProvider } from './cloud-api';
export { ManualProvider } from './manual';
export { construirLinkWhatsApp, somenteDigitos } from './link';
export { ErroEnvioWhatsApp } from './types';
export type { MensagemWhatsApp, WhatsAppProvider } from './types';
