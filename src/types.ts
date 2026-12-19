/**
 * Tipos do Empório (PT-BR / BRL).
 * Apenas o que o empório realmente usa: PDV, catálogo, lotes/validade, estoque e financeiro.
 * Fonte de verdade para dinheiro: centavos (INTEGER). Fonte de verdade para granel: gramas (INTEGER).
 */

export type TipoVenda = 'UN' | 'G';

export interface ShopSettings {
  id: number;
  nomeLoja: string;
  endereco?: string;
  telefone?: string;
  cnpj?: string;
  /** Número de WhatsApp da loja (E.164, ex: +5511999999999) */
  whatsappNumero?: string;
  whatsappAtivo: boolean;
  /** Alerta de validade padrão em dias antes do vencimento (padrão 7) */
  alertaValidadeDiasPadrao: number;
  /** Limite de estoque baixo padrão (padrão 5) */
  estoqueBaixoPadrao: number;
  /** Último número sequencial usado (dia) – mantido no banco; aqui só cache */
  ultimaAtualizacaoEm?: string;
}

export interface Category {
  id: string;
  nome: string;
  ativo: boolean;
}

export interface Product {
  id: string;
  nome: string;
  categoriaId?: string;
  categoriaNome?: string;
  codigoBarras?: string; // EAN ou interno; NULL permitido (granel sem código)
  marcaId?: string;
  marcaNome?: string;
  plu?: string;
  tipoVenda: TipoVenda; // 'UN' unidade, 'G' gramas
  precoVendaCentavos: number; // UN: preço por unidade. G: preço por kg.
  custoCentavos: number;
  estoqueAtual: number; // UN: unidades. G: gramas.
  estoqueMinimo?: number; // NULL => usa settings.estoqueBaixoPadrao
  alertaValidadeDias?: number; // NULL => usa settings.alertaValidadeDiasPadrao; 0 = sem alerta
  ativo: boolean;
  criadoEm: string;
  atualizadoEm: string;
}

export interface ProductBatch {
  id: string;
  productId: string;
  codigoLote: string;
  quantidadeInicial: number; // gramas ou unidades
  quantidadeAtual: number;
  validade?: string; // YYYY-MM-DD
  custoCentavos: number;
  recebidoEm: string;
  criadoEm: string;
}

export interface CartItem {
  productId: string;
  productName: string;
  codigoBarras?: string;
  tipoVenda: TipoVenda;
  quantidade: number; // UN: unidades inteiras. G: gramas inteiras.
  precoCentavos: number; // snapshot: UN=por unidade, G=por kg
  custoCentavos: number;
  totalCentavos: number;
  quantidadeEstornada?: number;
}

export interface SaleItem {
  id: string;
  saleId: string;
  productId: string;
  productName: string;
  tipoVenda: TipoVenda;
  quantidade: number;
  precoCentavos: number;
  custoCentavos: number;
  totalCentavos: number;
  quantidadeEstornada: number;
}

export interface Sale {
  id: string;
  numero: string; // V-YYYYMMDD-0001
  status: 'CONFIRMADA' | 'CANCELADA' | 'ESTORNO_PARCIAL';
  subtotalCentavos: number;
  descontoCentavos: number;
  totalCentavos: number;
  formaPagamento: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  recebidoCentavos: number;
  trocoCentavos: number;
  clienteNome?: string;
  clienteTelefone?: string;
  operador: string;
  caixaSessaoId?: string;
  idempotencyKey: string;
  criadoEm: string;
  atualizadoEm: string;
  canceladoEm?: string;
  motivoCancelamento?: string;
  /** true quando a resposta veio de um replay da mesma idempotencyKey (sem efeitos colaterais) */
  replayed?: boolean;
}

export interface Expense {
  id: string;
  tipo: 'PAGAR' | 'RECEBER';
  descricao: string;
  categoria?: string;
  contraparte?: string;
  valorCentavos: number;
  vencimento: string; // YYYY-MM-DD
  status: 'ABERTA' | 'QUITADA' | 'CANCELADA';
  quitadoEm?: string;
  saleId?: string;
  idempotencyKey: string;
  criadoEm: string;
  atualizadoEm: string;
}

export interface CashSession {
  id: string;
  operador: string;
  abertoEm: string;
  fechadoEm?: string;
  aberturaCentavos: number;
  fechamentoCentavos?: number;
  esperadoCentavos?: number;
  diferencaCentavos?: number;
  status: 'ABERTO' | 'FECHADO';
  observacao?: string;
}

export interface WhatsAppOutboxItem {
  id: number;
  tipo: 'ESTOQUE_BAIXO' | 'VALIDADE';
  dedupeKey: string;
  telefone: string;
  mensagem: string;
  status: 'PENDENTE' | 'ENVIANDO' | 'ENVIADO' | 'FALHA' | 'CANCELADO';
  tentativas: number;
  proximaTentativaEm?: string;
  ultimoErro?: string;
  criadoEm: string;
  atualizadoEm: string;
  enviadoEm?: string;
  /**
   * Link `https://wa.me/<numero>?text=...` para envio manual.
   * Só é preenchido enquanto o item não foi enviado (provider MANUAL).
   */
  linkWhatsapp?: string;
}

export interface AlertaResumo {
  estoqueBaixo: number;
  validadeProxima: number;
  total: number;
}

export type TabType =
  | 'dashboard'
  | 'pos'
  | 'produtos'
  | 'estoque'
  | 'lotes'
  | 'alertas'
  | 'financeiro'
  | 'config';

export interface IPCResult<T> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string; details?: unknown };
}
