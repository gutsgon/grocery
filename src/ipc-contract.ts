/**
 * Contrato de IPC entre Main Process e Renderer.
 * Canais explícitos, tipados e mínimos. Nada de canal genérico de SQL.
 * Este arquivo é importado tanto por main (CJS/ESM) quanto por renderer.
 */

import type {
  Product,
  Sale,
  CartItem,
  Expense,
  CashSession,
  WhatsAppOutboxItem,
  ShopSettings,
  AlertaResumo,
  ProductBatch,
} from './types';
import type { Result } from './lib/result';
import type { TipoVenda } from './types';

/* ── Canais do PDV ────────────────────────────────────────────── */

export const IPC_PDV = {
  buscarProduto: 'pdv:buscarProduto', // { q: string } => Product[]
  produtosAtivos: 'pdv:produtosAtivos', // => Product[]
  confirmarVenda: 'pdv:confirmarVenda', // { idempotencyKey, itens: CartItem[], formaPagamento, ... } => Sale
  alterarVenda: 'pdv:alterarVenda', // { saleId, idempotencyKey, itens } => Sale
  cancelarVenda: 'pdv:cancelarVenda', // { saleId, idempotencyKey, motivo } => Sale
  estornarItens: 'pdv:estornarItens', // { saleId, idempotencyKey, itens: {saleItemId, quantidade}[] } => Sale
  ultimasVendas: 'pdv:ultimasVendas', // { limite?: number } => Sale[]
  alertasResumo: 'pdv:alertasResumo', // => AlertaResumo
  sessaoAtual: 'pdv:sessaoAtual', // => CashSession | null
  abrirCaixa: 'pdv:abrirCaixa', // { operador, aberturaCentavos } => CashSession
  fecharCaixa: 'pdv:fecharCaixa', // { fechamentoCentavos, diferencaCentavos, observacao } => CashSession
  movimentoCaixa: 'pdv:movimentoCaixa', // { sessionId } => { entradas, saidas, saldo }
  cupomImprimir: 'pdv:cupomImprimir', // { saleId } => void (impressão)
} as const;

export type IPCChannel = (typeof IPC_PDV)[keyof typeof IPC_PDV] | (typeof IPC_GESTAO)[keyof typeof IPC_GESTAO];

// Payloads de request por canal
export interface PDVBuscarProdutoReq { q: string; limite?: number; }
export interface PDVConfirmarVendaReq {
  idempotencyKey: string;
  itens: CartItem[];
  formaPagamento: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  recebidoCentavos?: number;
  clienteNome?: string;
  clienteTelefone?: string;
  descontoCentavos?: number;
}
export interface PDVAlterarVendaReq {
  saleId: string;
  idempotencyKey: string;
  itens: CartItem[];
  formaPagamento: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  recebidoCentavos?: number;
  descontoCentavos?: number;
}
export interface PDVCancelarVendaReq {
  saleId: string;
  idempotencyKey: string;
  motivo: string;
}
export interface PDVEstornarItensReq {
  saleId: string;
  idempotencyKey: string;
  itens: { saleItemId: string; quantidade: number }[];
}
export interface PDVAbrirCaixaReq {
  operador: string;
  aberturaCentavos: number;
}
export interface PDVFecharCaixaReq {
  fechamentoCentavos: number;
  diferencaCentavos: number;
  observacao?: string;
}

/* ── Canais da Gestão ─────────────────────────────────────────── */

export const IPC_GESTAO = {
  produtosListar: 'gestao:produtos:listar',
  produtosSalvar: 'gestao:produtos:salvar',
  produtosDesativar: 'gestao:produtos:desativar',
  lotesListar: 'gestao:lotes:listar',
  lotesCriar: 'gestao:lotes:criar',
  estoqueEntrada: 'gestao:estoque:entrada',
  estoqueMovimentos: 'gestao:estoque:movimentos',
  financeiroListar: 'gestao:financeiro:listar',
  financeiroSalvar: 'gestao:financeiro:salvar',
  financeiroQuitar: 'gestao:financeiro:quitar',
  outboxListar: 'gestao:outbox:listar',
  outboxReenviar: 'gestao:outbox:reenviar',
  configLer: 'gestao:config:ler',
  configSalvar: 'gestao:config:salvar',
  backupCriar: 'gestao:backup:criar',
  alertasListar: 'gestao:alertas:listar',
} as const;

/* ── Respostas padrão ─────────────────────────────────────────── */

export type IPCHandlers = {
  [IPC_PDV.buscarProduto]: (req: PDVBuscarProdutoReq) => Promise<Result<Product[]>>;
  [IPC_PDV.produtosAtivos]: () => Promise<Result<Product[]>>;
  [IPC_PDV.confirmarVenda]: (req: PDVConfirmarVendaReq) => Promise<Result<Sale>>;
  [IPC_PDV.alterarVenda]: (req: PDVAlterarVendaReq) => Promise<Result<Sale>>;
  [IPC_PDV.cancelarVenda]: (req: PDVCancelarVendaReq) => Promise<Result<Sale>>;
  [IPC_PDV.estornarItens]: (req: PDVEstornarItensReq) => Promise<Result<Sale>>;
  [IPC_PDV.ultimasVendas]: (req?: { limite?: number }) => Promise<Result<Sale[]>>;
  [IPC_PDV.alertasResumo]: () => Promise<Result<AlertaResumo>>;
  [IPC_PDV.sessaoAtual]: () => Promise<Result<CashSession | null>>;
  [IPC_PDV.abrirCaixa]: (req: PDVAbrirCaixaReq) => Promise<Result<CashSession>>;
  [IPC_PDV.fecharCaixa]: (req: PDVFecharCaixaReq) => Promise<Result<CashSession>>;
  [IPC_PDV.movimentoCaixa]: (req: { sessionId: string }) => Promise<
    Result<{ entradasCentavos: number; saidasCentavos: number; saldoCentavos: number }>
  >;
  [IPC_PDV.cupomImprimir]: (req: { saleId: string }) => Promise<Result<void>>;

  [IPC_GESTAO.produtosListar]: () => Promise<Result<Product[]>>;
  [IPC_GESTAO.produtosSalvar]: (req: {
    product: Partial<Product> & { nome: string; tipoVenda: TipoVenda; precoVendaCentavos: number };
  }) => Promise<Result<Product>>;
  [IPC_GESTAO.produtosDesativar]: (req: { id: string }) => Promise<Result<void>>;
  [IPC_GESTAO.lotesListar]: (req: { productId: string }) => Promise<Result<ProductBatch[]>>;
  [IPC_GESTAO.lotesCriar]: (req: {
    productId: string;
    codigoLote: string;
    quantidade: number;
    validade?: string;
    custoCentavos?: number;
  }) => Promise<Result<ProductBatch>>;
  [IPC_GESTAO.estoqueEntrada]: (req: {
    productId: string;
    quantidade: number;
    loteId?: string;
    codigoLote?: string;
    validade?: string;
    custoCentavos?: number;
    idempotencyKey: string;
  }) => Promise<Result<void>>;
  [IPC_GESTAO.estoqueMovimentos]: (req: { productId: string; limite?: number }) => Promise<
    Result<Array<{ tipo: 'ENTRADA' | 'VENDA' | 'ESTORNO' | 'AJUSTE'; quantidade: number; criadoEm: string; motivo?: string }>>
  >;
  [IPC_GESTAO.financeiroListar]: (req?: { tipo?: 'PAGAR' | 'RECEBER'; status?: 'ABERTA' | 'QUITADA' | 'CANCELADA' }) =>
    Promise<Result<Expense[]>>;
  [IPC_GESTAO.financeiroSalvar]: (req: Omit<Expense, 'id' | 'idempotencyKey' | 'criadoEm' | 'atualizadoEm'> & { idempotencyKey: string }) =>
    Promise<Result<Expense>>;
  [IPC_GESTAO.financeiroQuitar]: (req: { id: string; idempotencyKey: string; valorCentavos: number }) =>
    Promise<Result<Expense>>;
  [IPC_GESTAO.outboxListar]: () => Promise<Result<WhatsAppOutboxItem[]>>;
  [IPC_GESTAO.outboxReenviar]: (req: { id: number }) => Promise<Result<void>>;
  [IPC_GESTAO.configLer]: () => Promise<Result<ShopSettings>>;
  [IPC_GESTAO.configSalvar]: (req: Partial<ShopSettings>) => Promise<Result<ShopSettings>>;
  [IPC_GESTAO.backupCriar]: () => Promise<Result<{ caminho: string }>>;
  [IPC_GESTAO.alertasListar]: () => Promise<Result<Array<{ tipo: string; produtoId: string; produtoNome: string; lote?: string; dias: number; quantidade: number; dedupeKey: string }>>>;
};

/* ── Evento main → renderer (invalidar cache) ─────────────────── */

export const IPC_EVENT_DATA_CHANGED = 'event:data-changed';
export interface DataChangedPayload { entities: string[]; }

