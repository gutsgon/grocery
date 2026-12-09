/**
 * Link de envio manual do WhatsApp (Spec 04 — §4).
 *
 * Função pura (sem I/O) para ser testável isoladamente.
 *
 * O número no `wa.me` é apenas com dígitos (o `+` do E.164 é removido) e a
 * mensagem é codificada para URL.
 */

/** Número do WhatsApp apenas com dígitos (sem `+`, espaços ou hífens). */
export function somenteDigitos(telefone: string): string {
  return telefone.replace(/\D/g, '');
}

/**
 * Monta o link `https://wa.me/<numero>?text=<mensagem codificada>`.
 *
 * @param telefone Telefone em E.164 (ex.: +5511999999999).
 * @param mensagem Texto da mensagem (é codificado com `encodeURIComponent`).
 */
export function construirLinkWhatsApp(telefone: string, mensagem: string): string {
  const numero = somenteDigitos(telefone);
  return `https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`;
}
