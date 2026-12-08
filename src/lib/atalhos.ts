/**
 * Atalhos de teclado do PDV (Spec 03 — §4).
 *
 * - F2 confirmar · F4 alterar · F9 estornar · F3 foco na busca
 * - Esc fecha modal · Ctrl+G abre a Gestão · +/- ajustam a linha selecionada
 * - Nenhum atalho dispara enquanto houver um modal aberto.
 */

export type AtalhoPdv =
  | 'confirmar'
  | 'alterar'
  | 'estornar'
  | 'focarBusca'
  | 'abrirGestao'
  | 'fecharModal'
  | 'aumentarLinha'
  | 'diminuirLinha';

export interface AtalhosOpcoes {
  /** true enquanto um modal estiver aberto (atalhos ficam bloqueados). */
  modalAberto: boolean;
  /** true quando o foco está em um campo de texto (o atalho global cede). */
  emCampoDeTexto?: boolean;
  onConfirmar?: () => void;
  onAlterar?: () => void;
  onEstornar?: () => void;
  onFocarBusca?: () => void;
  onAbrirGestao?: () => void;
  onFecharModal?: () => void;
  onAumentarLinha?: () => void;
  onDiminuirLinha?: () => void;
}

/** Traduz o evento de teclado em um atalho do PDV (ou null). */
export function atalhoDoEvento(event: KeyboardEvent): AtalhoPdv | null {
  switch (event.key) {
    case 'F2':
      return 'confirmar';
    case 'F3':
      return 'focarBusca';
    case 'F4':
      return 'alterar';
    case 'F9':
      return 'estornar';
    case 'Escape':
      return 'fecharModal';
    case '+':
      return 'aumentarLinha';
    case '-':
      return 'diminuirLinha';
    default:
      break;
  }

  if (event.ctrlKey && (event.key === 'g' || event.key === 'G')) {
    return 'abrirGestao';
  }
  return null;
}

/**
 * Decide se o atalho deve ser executado agora.
 *
 * Regras:
 * - Com modal aberto: só "fecharModal" é permitido.
 * - Em campo de texto: apenas `+`/`−` ficam de fora (eles digitariam
 *   caracteres no campo). F2/F4/F9/F3/Ctrl+G continuam funcionando — o
 *   operador precisa confirmar a venda com F2 mesmo com o foco na busca.
 */
export function deveExecutar(
  atalho: AtalhoPdv,
  opcoes: AtalhosOpcoes
): boolean {
  if (opcoes.modalAberto) {
    return atalho === 'fecharModal';
  }
  if (opcoes.emCampoDeTexto) {
    return atalho !== 'aumentarLinha' && atalho !== 'diminuirLinha';
  }
  return true;
}

/** Handler pronto para `window.addEventListener('keydown', ...)`. */
export function criarHandlerAtalhos(opcoes: AtalhosOpcoes) {
  return (event: KeyboardEvent) => {
    const atalho = atalhoDoEvento(event);
    if (!atalho) return;

    // O foco pode ter mudado depois do último render: avaliamos agora.
    const emCampoDeTexto =
      opcoes.emCampoDeTexto ?? elementoEhCampoDeTexto(document.activeElement);

    if (!deveExecutar(atalho, { ...opcoes, emCampoDeTexto })) return;

    switch (atalho) {
      case 'confirmar':
        opcoes.onConfirmar?.();
        break;
      case 'alterar':
        opcoes.onAlterar?.();
        break;
      case 'estornar':
        opcoes.onEstornar?.();
        break;
      case 'focarBusca':
        opcoes.onFocarBusca?.();
        break;
      case 'abrirGestao':
        opcoes.onAbrirGestao?.();
        break;
      case 'fecharModal':
        opcoes.onFecharModal?.();
        break;
      case 'aumentarLinha':
        opcoes.onAumentarLinha?.();
        break;
      case 'diminuirLinha':
        opcoes.onDiminuirLinha?.();
        break;
    }
  };
}

/** Tipos de `<input>` que aceitam digitação de texto. */
const INPUTS_DE_TEXTO = new Set([
  'text',
  'search',
  'email',
  'url',
  'tel',
  'password',
  'number',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
]);

/**
 * true quando o elemento focado aceita digitação de texto.
 *
 * Botões, radios, checkboxes e selects de opção NÃO contam: neles o F2
 * precisa continuar confirmando a venda.
 */
export function elementoEhCampoDeTexto(elemento: Element | null): boolean {
  if (!elemento) return false;
  const tag = elemento.tagName.toLowerCase();
  if (tag === 'input') {
    return INPUTS_DE_TEXTO.has(((elemento as HTMLInputElement).type || 'text').toLowerCase());
  }
  if (tag === 'textarea') return true;
  if (tag === 'select') {
    const tipo = ((elemento as HTMLSelectElement).type || 'select-one').toLowerCase();
    return tipo === 'select-one' || tipo === 'select-multiple';
  }
  return (elemento as HTMLElement).isContentEditable === true;
}
