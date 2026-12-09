/**
 * Tradução de erros do core para mensagens legíveis em PT-BR (Spec 03).
 *
 * O PDV nunca mostra `alert()` nativo: erros viram banner/toast com texto
 * que o atendente entende (quanto falta de estoque, qual lote venceu etc.).
 */

import type { ErrorInfo } from './result';

interface DetalheEstoque {
  disponivel?: number;
  unidade?: string;
  materializado?: number;
  lotes?: number;
}

interface DetalheLotesVencidos {
  disponivel?: number;
  vencidos?: Array<{ lote: string; validade: string; quantidade: number }>;
}

function numeroBr(valor: number): string {
  return new Intl.NumberFormat('pt-BR').format(valor);
}

function dataBr(iso: string): string {
  const partes = iso.split('-');
  if (partes.length !== 3) return iso;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function unidadeRotulo(unidade?: string): string {
  if (unidade === 'g') return 'g';
  if (unidade === 'un') return 'un';
  return 'un';
}

/**
 * Converte um erro do core em mensagem amigável.
 * `detalhes` do core são usados quando ajudam o atendente (disponibilidade,
 * lotes vencidos, divergência de inventário).
 */
export function mensagemErro(error: ErrorInfo): string {
  const detalhes = (error.details ?? {}) as DetalheEstoque & DetalheLotesVencidos;

  switch (error.code) {
    case 'VALIDACAO':
      return error.message;

    case 'ESTOQUE_INSUFICIENTE': {
      const unidade = unidadeRotulo(detalhes.unidade);
      const disponivel =
        typeof detalhes.disponivel === 'number'
          ? numeroBr(detalhes.disponivel)
          : '—';
      return `Estoque insuficiente. Disponível: ${disponivel} ${unidade}.`;
    }

    case 'LOTE_VENCIDO': {
      const lista = detalhes.vencidos ?? [];
      if (lista.length === 0) {
        return 'O estoque disponível está em lote vencido. Não é possível vender.';
      }
      const resumo = lista
        .slice(0, 3)
        .map((l) => `${l.lote} (vence ${dataBr(l.validade)}, ${numeroBr(l.quantidade)})`)
        .join('; ');
      return `Estoque disponível está em lote vencido: ${resumo}. Venda bloqueada.`;
    }

    case 'LOTE_INCONSISTENTE':
      return error.message ||
        'Estoque do produto diverge da soma dos lotes. Chame o responsável para conferir o inventário.';

    case 'ESTORNO_EXCEDE_QUANTIDADE':
      return error.message;

    case 'VENDA_NAO_ALTERAVEL':
      return error.message;

    case 'CAIXA_FECHADO':
      return 'Caixa fechado. Abra o caixa para registrar esta operação.';

    case 'CONFLITO':
      return error.message;

    case 'NAO_ENCONTRADO':
      return error.message || 'Registro não encontrado.';

    case 'DB':
    case 'INTERNO':
    default:
      return 'Não foi possível concluir a operação. Tente novamente.';
  }
}

/** Título curto para o banner (aparece em negrito). */
export function tituloErro(error: ErrorInfo): string {
  switch (error.code) {
    case 'ESTOQUE_INSUFICIENTE':
      return 'Estoque insuficiente';
    case 'LOTE_VENCIDO':
      return 'Lote vencido';
    case 'LOTE_INCONSISTENTE':
      return 'Inconsistência de inventário';
    case 'VALIDACAO':
      return 'Dados inválidos';
    case 'CAIXA_FECHADO':
      return 'Caixa fechado';
    case 'VENDA_NAO_ALTERAVEL':
      return 'Venda não alterável';
    case 'ESTORNO_EXCEDE_QUANTIDADE':
      return 'Quantidade acima do estornável';
    case 'CONFLITO':
      return 'Conflito';
    case 'NAO_ENCONTRADO':
      return 'Não encontrado';
    default:
      return 'Erro';
  }
}

/**
 * Texto do aviso **não intrusivo** de alertas no PDV (Spec 04 §3).
 *
 * Ex.: "3 lote(s) vencem em 7 dias e 2 produto(s) com estoque baixo."
 * Devolve `null` quando não há nada a avisar (sem faixa na tela).
 */
export function textoAvisoAlertas(resumo: {
  estoqueBaixo: number;
  validadeProxima: number;
  total: number;
}): string | null {
  const partes: string[] = [];

  if (resumo.validadeProxima > 0) {
    partes.push(
      `${resumo.validadeProxima} lote(s) vencem em até 7 dias`
    );
  }
  if (resumo.estoqueBaixo > 0) {
    partes.push(
      `${resumo.estoqueBaixo} produto(s) com estoque baixo`
    );
  }
  if (partes.length === 0) return null;

  return `${partes.join(' e ')}. Toque em "Alertas" para ver.`;
}
