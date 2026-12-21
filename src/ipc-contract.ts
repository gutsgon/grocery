/**
 * Contrato de IPC entre Main Process e Renderer (CONGELADO — Spec 02).
 *
 * Regras:
 * - Canais explícitos, tipados e mínimos. Nada de canal genérico de SQL.
 * - Todo payload é validado no main (`src/main/ipc-validators.ts`).
 * - Resposta padrão: `Result<T>` ({ ok: true, data } | { ok: false, error }).
 * - Este arquivo é importado tanto pelo main quanto pelo renderer.
 */

import type {
  Product,
  Sale,
  SaleItem,
  Expense,
  CashSession,
  WhatsAppOutboxItem,
  ShopSettings,
  AlertaResumo,
  ProductBatch,
  TipoVenda,
} from './types';
import type { Result } from './lib/result';

/* ── Canais do PDV ────────────────────────────────────────────── */

export const IPC_PDV = {
  buscarProduto: 'pdv:buscarProduto',
  produtosAtivos: 'pdv:produtosAtivos',
  confirmarVenda: 'pdv:confirmarVenda',
  alterarVenda: 'pdv:alterarVenda',
  cancelarVenda: 'pdv:cancelarVenda',
  estornarItens: 'pdv:estornarItens',
  ultimasVendas: 'pdv:ultimasVendas',
  buscarVenda: 'pdv:buscarVenda',
  alertasResumo: 'pdv:alertasResumo',
  sessaoAtual: 'pdv:sessaoAtual',
  abrirCaixa: 'pdv:abrirCaixa',
  fecharCaixa: 'pdv:fecharCaixa',
  movimentoCaixa: 'pdv:movimentoCaixa',
  movimentoCaixaAdicionar: 'pdv:movimentoCaixaAdicionar',
  resumoFinanceiro: 'pdv:resumoFinanceiro',
  proximasMovimentacoes: 'pdv:proximasMovimentacoes',
  sessoesCaixa: 'pdv:sessoesCaixa',
  lotesProduto: 'pdv:lotes:produto',
  mobileBridgeIniciar: 'pdv:mobile:iniciar',
  mobileBridgeParar: 'pdv:mobile:parar',
  mobileBridgeStatus: 'pdv:mobile:status',
  mobileScanResolver: 'pdv:mobile:resolver',
  mobileScanRecebida: 'pdv:mobile:recebida',
} as const;

/* ── Canais da Gestão ─────────────────────────────────────────── */

export const IPC_GESTAO = {
  produtosListar: 'gestao:produtos:listar',
  produtosBuscar: 'gestao:produtos:buscar',
  categoriasListar: 'gestao:categorias:listar',
  categoriasCriar: 'gestao:categorias:criar',
  marcasListar: 'gestao:marcas:listar',
  marcasCriar: 'gestao:marcas:criar',
  produtosSalvar: 'gestao:produtos:salvar',
  produtosDesativar: 'gestao:produtos:desativar',
  produtosDetalhe: 'gestao:produtos:detalhe',
  lotesListar: 'gestao:lotes:listar',
  lotesListarTodos: 'gestao:lotes:listarTodos',
  lotesCriar: 'gestao:lotes:criar',
  estoqueEntrada: 'gestao:estoque:entrada',
  estoqueEntradaMultipla: 'gestao:estoque:entradaMultipla',
  estoqueMovimentos: 'gestao:estoque:movimentos',
  estoqueSaida: 'gestao:estoque:saida',
  estoqueEditarSaida: 'gestao:estoque:editarSaida',
  estoqueHistorico: 'gestao:estoque:historico',
  relatoriosVendas: 'gestao:relatorios:vendas',
  financeiroListar: 'gestao:financeiro:listar',
  financeiroSalvar: 'gestao:financeiro:salvar',
  financeiroQuitar: 'gestao:financeiro:quitar',
  financeiroCancelar: 'gestao:financeiro:cancelar',
  financeiroResumo: 'gestao:financeiro:resumo',
  financeiroProximas: 'gestao:financeiro:proximas',
  outboxListar: 'gestao:outbox:listar',
  outboxReenviar: 'gestao:outbox:reenviar',
  outboxClaim: 'gestao:outbox:claim',
  outboxMarcarEnviado: 'gestao:outbox:marcarEnviado',
  outboxMarcarFalha: 'gestao:outbox:marcarFalha',
  outboxAbrirWhatsapp: 'gestao:outbox:abrirWhatsapp',
  whatsappStatus: 'gestao:whatsapp:status',
  whatsappSalvar: 'gestao:whatsapp:salvar',
  configLer: 'gestao:config:ler',
  configSalvar: 'gestao:config:salvar',
  backupCriar: 'gestao:backup:criar',
  alertasListar: 'gestao:alertas:listar',
  alertasGerar: 'gestao:alertas:gerar',
  alertasResolver: 'gestao:alertas:resolver',
} as const;

export type IPCChannel =
  | (typeof IPC_PDV)[keyof typeof IPC_PDV]
  | (typeof IPC_GESTAO)[keyof typeof IPC_GESTAO];

/* ── Tipos de apoio ───────────────────────────────────────────── */

export type FormaPagamento = 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
export type StatusFinanceiro = 'ABERTA' | 'QUITADA' | 'CANCELADA';
export type StatusOutbox = 'PENDENTE' | 'ENVIANDO' | 'ENVIADO' | 'FALHA' | 'CANCELADO';

/** Tipo de alerta interno (não confundir com o status do outbox). */
export type TipoAlerta = 'ESTOQUE_BAIXO' | 'VALIDADE_PROXIMA' | 'VALIDADE_VENCIDA';

/** Provider de WhatsApp em uso (Spec 04 §4). */
export type ProviderWhatsApp = 'CLOUD_API' | 'MANUAL';

export interface MovimentoCaixaResumo {
  entradasCentavos: number;
  saidasCentavos: number;
  saldoCentavos: number;
}

export interface ResumoFinanceiro {
  vendasHojeCentavos: number;
  aReceberCentavos: number;
  aPagarCentavos: number;
  saldoPrevistoCentavos: number;
  caixaAtualCentavos: number;
}

/**
 * Alerta interno exibido na tela de Alertas (Gestão) e no badge do PDV.
 *
 * `dedupeKey` identifica o alerta no dia (data local da loja).
 */
export interface AlertaListado {
  tipo: TipoAlerta;
  produtoId: string;
  produtoNome: string;
  /** Unidade-base do estoque: UN ou G (gramas). */
  tipoVenda: TipoVenda;
  /** Código do lote (apenas em alertas de validade). */
  lote?: string;
  /** Id do lote (apenas em alertas de validade). */
  loteId?: string;
  /** Validade do lote em YYYY-MM-DD (apenas em alertas de validade). */
  validade?: string;
  /** Dias restantes até a validade (negativo = já vencido). */
  dias?: number;
  /** Quantidade atual (gramas para G, unidades para UN). */
  quantidade: number;
  /** Estoque mínimo que dispara o alerta (apenas estoque baixo). */
  quantidadeMinima?: number;
  dedupeKey: string;
  /** true quando o dono já dispensou/resolvou este alerta hoje. */
  resolvido?: boolean;
}

export interface ResumoAlertasGerados {
  estoqueBaixo: number;
  validadeProxima: number;
  enfileirados: number;
}

export interface SalvarProdutoReq {
  id?: string;
  nome: string;
  categoriaId?: string;
  codigoBarras?: string;
  marcaId?: string;
  plu?: string;
  tipoVenda: TipoVenda;
  precoVendaCentavos: number;
  custoCentavos?: number;
  estoqueAtual?: number;
  estoqueMinimo?: number;
  alertaValidadeDias?: number;
  ativo?: boolean;
}

export interface SalvarConfigReq {
  nomeLoja: string;
  endereco?: string;
  telefone?: string;
  cnpj?: string;
  whatsappNumero?: string;
  whatsappAtivo?: boolean;
  alertaValidadeDiasPadrao?: number;
  estoqueBaixoPadrao?: number;
}

/* ── Requests por canal ───────────────────────────────────────── */

export interface PDVMobileBridgeStatus {
  running: boolean;
  port?: number;
  addresses: string[];
  pairingQrPayloads: Array<{ address: string; payload: string }>;
  pairingCode?: string;
  pairingExpiresAt?: string;
  paired: boolean;
  connected: boolean;
  lastHeartbeatAt?: string;
  tokenExpiresAt?: string;
}

export interface PDVMobileScanPreview {
  scanId: string;
  mode: 'WEIGHT' | 'UNIT';
  plu: string;
  weightGrams?: number;
  product: {
    id: string;
    nome: string;
    plu: string;
    precoVendaCentavos: number;
    estoqueAtual: number;
    tipoVenda: TipoVenda;
  };
}

export interface PDVBuscarProdutoReq {
  q: string;
  limite?: number;
}

/**
 * Item de venda no payload do renderer (Spec 03 §3).
 *
 * O renderer envia **apenas** o que o operador digitou: produto, quantidade e
 * tipo. Preço, custo e total são SEMPRE recalculados no servidor a partir do
 * catálogo — o renderer não tem poder de influencear no valor cobrado.
 */
export interface PDVItemVenda {
  productId: string;
  /** UN: unidades inteiras · G: gramas inteiras */
  quantidade: number;
  tipoVenda: TipoVenda;
}

export interface PDVConfirmarVendaReq {
  idempotencyKey: string;
  itens: PDVItemVenda[];
  formaPagamento: FormaPagamento;
  recebidoCentavos?: number;
  clienteNome?: string;
  clienteTelefone?: string;
  descontoCentavos?: number;
  /**
   * Total que o operador viu na tela. Se o servidor recalcular um valor
   * diferente em mais de 1 centavo, a venda é recusada com `VALIDACAO`
   * (proteção contra preço velho em cache — Spec 03 §3).
   */
  totalEsperadoCentavos?: number;
  operador: string;
}

export interface PDVAlterarVendaReq {
  saleId: string;
  idempotencyKey: string;
  itens: PDVItemVenda[];
  formaPagamento: FormaPagamento;
  recebidoCentavos?: number;
  descontoCentavos?: number;
  clienteNome?: string;
  clienteTelefone?: string;
  totalEsperadoCentavos?: number;
  operador: string;
}

export interface PDVCancelarVendaReq {
  saleId: string;
  idempotencyKey: string;
  motivo: string;
  devolverEstoque: boolean;
  operador: string;
}

export interface PDVEstornarItensReq {
  saleId: string;
  idempotencyKey: string;
  itens: Array<{ saleItemId: string; quantidade: number }>;
  motivo: string;
  devolverEstoque: boolean;
  operador: string;
}

export interface PDVAbrirCaixaReq {
  operador: string;
  aberturaCentavos: number;
}

export interface PDVFecharCaixaReq {
  fechamentoCentavos: number;
  diferencaCentavos: number;
  observacao?: string;
  operador: string;
}

export interface GestaoLoteReq {
  productId: string;
  codigoLote: string;
  quantidade: number;
  validade?: string;
  custoCentavos?: number;
  ator: string;
}

export interface GestaoEntradaEstoqueMultiplaReq {
  itens: Array<{ productId: string; quantidade: number; validade?: string; custoCentavos?: number }>;
  idempotencyKey: string;
  ator: string;
}

export type MotivoSaidaEstoque = 'CONSUMO_INTERNO' | 'PERDA' | 'AVARIA' | 'VENCIMENTO' | 'OUTROS';
export type ModoSaidaEstoque = 'AUTOMATICO' | 'MANUAL';

export interface GestaoSaidaEstoqueReq {
  productId: string;
  quantidade: number;
  modo: ModoSaidaEstoque;
  motivo: MotivoSaidaEstoque;
  loteId?: string;
  observacao?: string;
  idempotencyKey: string;
  ator: string;
}

export interface GestaoEditarSaidaEstoqueReq {
  movimentoId: number;
  productId: string;
  quantidade: number;
  motivo: MotivoSaidaEstoque;
  loteId?: string;
  observacao?: string;
  ator: string;
}

export interface HistoricoMovimentoEstoque {
  id: number;
  productId: string;
  produtoNome: string;
  tipoVenda: TipoVenda;
  tipo: string;
  quantidade: number;
  criadoEm: string;
  motivo?: string;
  observacao?: string;
  batchId?: string;
  codigoLote?: string;
  ator?: string;
}

export interface GestaoEntradaEstoqueReq {
  productId: string;
  quantidade: number;
  loteId?: string;
  codigoLote?: string;
  validade?: string;
  custoCentavos?: number;
  idempotencyKey: string;
  ator: string;
}

export interface GestaoSalvarFinanceiroReq {
  tipo: 'PAGAR' | 'RECEBER';
  descricao: string;
  categoria?: string;
  contraparte?: string;
  valorCentavos: number;
  vencimento: string;
  idempotencyKey: string;
}

export interface GestaoQuitarFinanceiroReq {
  id: string;
  idempotencyKey: string;
  valorCentavos: number;
  formaPagamento?: 'DINHEIRO' | 'PIX' | 'CARTAO';
  operador: string;
}

/* ── Spec 05: catálogo, lotes e relatórios ─────────────────────── */

/** Filtros do catálogo de produtos (pesquisa + filtros da tela). */
export interface GestaoProdutosFiltro {
  /** Pesquisa por nome OU código de barras (parcial, sem acento). */
  busca?: string;
  /** Filtra por categoria. */
  categoriaId?: string;
  /** `true` = só ativos, `false` = só inativos, ausente = todos. */
  ativo?: boolean;
  /** Só produtos no ou abaixo do estoque mínimo. */
  estoqueBaixo?: boolean;
}

/** Categoria do catálogo (somente leitura). */
export interface GestaoCategoria {
  id: string;
  nome: string;
}

export interface GestaoMarca {
  id: string;
  nome: string;
}

/** Lote com o nome do produto (para a tela "Lotes & Validade"). */
export interface GestaoLoteListado {
  id: string;
  tipoVenda: TipoVenda;
  productId: string;
  produtoNome: string;
  codigoLote: string;
  quantidadeInicial: number;
  quantidadeAtual: number;
  validade?: string;
  custoCentavos: number;
  recebidoEm: string;
  criadoEm: string;
}

/** Vendas de um dia (relatório "vendas por dia"). */
export interface RelatorioVendaPorDia {
  data: string;
  totalCentavos: number;
  quantidade: number;
}

/** Produto mais vendido (relatório "top 10 produtos"). */
export interface RelatorioTopProduto {
  productId: string;
  nome: string;
  quantidade: number;
  totalCentavos: number;
}

/** Total por forma de pagamento (relatório "vendas por forma de pagamento"). */
export interface RelatorioVendaPorForma {
  forma: 'DINHEIRO' | 'PIX' | 'CARTAO' | 'FIADO';
  totalCentavos: number;
  quantidade: number;
}

/** Relatório mínimo de vendas (Spec 05 §5). */
export interface RelatorioVendas {
  dias: number;
  porDia: RelatorioVendaPorDia[];
  topProdutos: RelatorioTopProduto[];
  porFormaPagamento: RelatorioVendaPorForma[];
}

/* ── Spec 04: alertas, outbox e WhatsApp ───────────────────────── */

/** Ações possíveis ao resolver um alerta. */
export type AtoResolverAlerta = 'DISPENSAR' | 'AJUSTAR_ESTOQUE';

export interface GestaoResolverAlertaReq {
  /** Chave do alerta (dedupe do dia). */
  dedupeKey: string;
  ato: AtoResolverAlerta;
  /**
   * Quantidade a adicionar ao estoque (apenas `AJUSTAR_ESTOQUE`).
   * Em produtos granel (G) a quantidade é em gramas.
   */
  quantidade?: number;
  /** Motivo/observação da resolução (opcional). */
  observacao?: string;
  ator: string;
}

export interface GestaoAbrirWhatsappReq {
  /** Id do item da fila. */
  id: number;
}

/**
 * Estado da integração WhatsApp.
 *
 * O token NUNCA é devolvido — apenas se está configurado.
 */
export interface GestaoWhatsappStatus {
  /** Há rede? (checagem no main, cache de 10 s) */
  online: boolean;
  /** Provider em uso: `MANUAL` é o padrão quando não há token configurado. */
  provider: ProviderWhatsApp;
  /** Telefone da loja configurado (E.164). */
  telefone?: string;
  /** Envio automático ativo. */
  ativo: boolean;
  /** Token da Cloud API configurado (boolean — nunca o valor). */
  tokenConfigurado: boolean;
  /** `phone_number_id` configurado. */
  phoneNumberId?: string;
  /** Itens na fila aguardando envio. */
  pendentes: number;
  /** Itens que falharam (aguardando reenvio manual). */
  falhas: number;
}

export interface GestaoWhatsappSalvarReq {
  /** Telefone da loja em E.164 (ex.: +5511999999999). */
  telefone?: string;
  /** Liga/desliga o envio automático. */
  ativo: boolean;
  /** Token da Cloud API — em branco mantém o token atual. */
  token?: string;
  /** `phone_number_id` da Meta. */
  phoneNumberId?: string;
}

/* ── Respostas por canal ──────────────────────────────────────── */

export type IPCHandlers = {
  [IPC_PDV.mobileBridgeIniciar]: () => Promise<Result<PDVMobileBridgeStatus>>;
  [IPC_PDV.mobileBridgeParar]: () => Promise<Result<PDVMobileBridgeStatus>>;
  [IPC_PDV.mobileBridgeStatus]: () => Promise<Result<PDVMobileBridgeStatus>>;
  [IPC_PDV.mobileScanResolver]: (req: { scanId: string }) => Promise<Result<void>>;
  [IPC_PDV.mobileScanRecebida]: (req: { scanId: string }) => Promise<Result<void>>;
  [IPC_PDV.buscarProduto]: (req: PDVBuscarProdutoReq) => Promise<Result<Product[]>>;
  [IPC_PDV.produtosAtivos]: () => Promise<Result<Product[]>>;
  [IPC_PDV.confirmarVenda]: (req: PDVConfirmarVendaReq) => Promise<Result<Sale>>;
  [IPC_PDV.alterarVenda]: (req: PDVAlterarVendaReq) => Promise<Result<Sale>>;
  [IPC_PDV.cancelarVenda]: (req: PDVCancelarVendaReq) => Promise<Result<Sale>>;
  [IPC_PDV.estornarItens]: (req: PDVEstornarItensReq) => Promise<Result<Sale>>;
  [IPC_PDV.ultimasVendas]: (req?: { limite?: number }) => Promise<Result<Sale[]>>;
  [IPC_PDV.buscarVenda]: (req: { id?: string; numero?: string }) => Promise<
    Result<{ venda: Sale; itens: SaleItem[] }>
  >;
  [IPC_PDV.alertasResumo]: () => Promise<Result<AlertaResumo>>;
  [IPC_PDV.sessaoAtual]: () => Promise<Result<CashSession | undefined>>;
  [IPC_PDV.abrirCaixa]: (req: PDVAbrirCaixaReq) => Promise<Result<CashSession>>;
  [IPC_PDV.fecharCaixa]: (req: PDVFecharCaixaReq) => Promise<Result<CashSession>>;
  [IPC_PDV.movimentoCaixa]: (req: { sessionId: string }) => Promise<Result<MovimentoCaixaResumo>>;
  [IPC_PDV.movimentoCaixaAdicionar]: (req: {
    tipo: 'SANGRIA' | 'SUPRIMENTO';
    valorCentavos: number;
    motivo: string;
    operador: string;
  }) => Promise<Result<void>>;
  [IPC_PDV.resumoFinanceiro]: () => Promise<Result<ResumoFinanceiro>>;
  [IPC_PDV.proximasMovimentacoes]: () => Promise<Result<Expense[]>>;
  [IPC_PDV.sessoesCaixa]: () => Promise<Result<CashSession[]>>;
  [IPC_PDV.lotesProduto]: (req: { productId: string }) => Promise<Result<ProductBatch[]>>;

  [IPC_GESTAO.produtosListar]: () => Promise<Result<Product[]>>;
  [IPC_GESTAO.produtosBuscar]: (req?: GestaoProdutosFiltro) => Promise<Result<Product[]>>;
  [IPC_GESTAO.categoriasListar]: () => Promise<Result<GestaoCategoria[]>>;
  [IPC_GESTAO.categoriasCriar]: (req: { nome: string }) => Promise<Result<GestaoCategoria>>;
  [IPC_GESTAO.marcasListar]: () => Promise<Result<GestaoMarca[]>>;
  [IPC_GESTAO.marcasCriar]: (req: { nome: string }) => Promise<Result<GestaoMarca>>;
  [IPC_GESTAO.produtosSalvar]: (req: { product: SalvarProdutoReq; ator: string }) => Promise<
    Result<Product>
  >;
  [IPC_GESTAO.produtosDesativar]: (req: { id: string; ator: string }) => Promise<Result<void>>;
  [IPC_GESTAO.produtosDetalhe]: (req: { id: string }) => Promise<Result<Product>>;
  [IPC_GESTAO.lotesListar]: (req: { productId: string }) => Promise<Result<ProductBatch[]>>;
  [IPC_GESTAO.lotesListarTodos]: (req?: { vencendoDias?: number }) => Promise<
    Result<GestaoLoteListado[]>
  >;
  [IPC_GESTAO.lotesCriar]: (req: GestaoLoteReq) => Promise<Result<ProductBatch>>;
  [IPC_GESTAO.estoqueEntrada]: (req: GestaoEntradaEstoqueReq) => Promise<Result<void>>;
  [IPC_GESTAO.estoqueEntradaMultipla]: (req: GestaoEntradaEstoqueMultiplaReq) => Promise<Result<{ codigoLote: string }>>;
  [IPC_GESTAO.estoqueSaida]: (req: GestaoSaidaEstoqueReq) => Promise<Result<{ movimentos: number; replayed?: boolean }>>;
  [IPC_GESTAO.estoqueEditarSaida]: (req: GestaoEditarSaidaEstoqueReq) => Promise<Result<void>>;
  [IPC_GESTAO.estoqueHistorico]: (req?: { productId?: string; tipo?: 'ENTRADA' | 'VENDA' | 'ESTORNO' | 'AJUSTE' | 'PERDA'; limite?: number }) => Promise<Result<HistoricoMovimentoEstoque[]>>;
  [IPC_GESTAO.estoqueMovimentos]: (req: { productId: string; limite?: number }) => Promise<
    Result<
      Array<{
        tipo: string;
        quantidade: number;
        criadoEm: string;
        motivo?: string;
        batchId?: string;
      }>
    >
  >;
  [IPC_GESTAO.relatoriosVendas]: (req?: { dias?: number }) => Promise<Result<RelatorioVendas>>;
  [IPC_GESTAO.financeiroListar]: (req?: {
    tipo?: 'PAGAR' | 'RECEBER';
    status?: StatusFinanceiro;
  }) => Promise<Result<Expense[]>>;
  [IPC_GESTAO.financeiroSalvar]: (req: GestaoSalvarFinanceiroReq) => Promise<Result<Expense>>;
  [IPC_GESTAO.financeiroQuitar]: (req: GestaoQuitarFinanceiroReq) => Promise<Result<Expense>>;
  [IPC_GESTAO.financeiroCancelar]: (req: { id: string; motivo: string; ator: string }) => Promise<
    Result<void>
  >;
  [IPC_GESTAO.financeiroResumo]: () => Promise<Result<ResumoFinanceiro>>;
  [IPC_GESTAO.financeiroProximas]: (req?: { dias?: number }) => Promise<Result<Expense[]>>;
  [IPC_GESTAO.outboxListar]: (req?: { status?: StatusOutbox; limite?: number }) => Promise<
    Result<WhatsAppOutboxItem[]>
  >;
  [IPC_GESTAO.outboxReenviar]: (req: { id: number }) => Promise<Result<void>>;
  [IPC_GESTAO.outboxClaim]: () => Promise<Result<WhatsAppOutboxItem | null>>;
  [IPC_GESTAO.outboxMarcarEnviado]: (req: { id: number }) => Promise<Result<void>>;
  [IPC_GESTAO.outboxMarcarFalha]: (req: { id: number; erro: string; tentativas?: number }) => Promise<
    Result<void>
  >;
  [IPC_GESTAO.outboxAbrirWhatsapp]: (req: GestaoAbrirWhatsappReq) => Promise<Result<void>>;
  [IPC_GESTAO.whatsappStatus]: () => Promise<Result<GestaoWhatsappStatus>>;
  [IPC_GESTAO.whatsappSalvar]: (req: GestaoWhatsappSalvarReq) => Promise<
    Result<GestaoWhatsappStatus>
  >;
  [IPC_GESTAO.alertasResolver]: (req: GestaoResolverAlertaReq) => Promise<Result<void>>;
  [IPC_GESTAO.configLer]: () => Promise<Result<ShopSettings>>;
  [IPC_GESTAO.configSalvar]: (req: SalvarConfigReq) => Promise<Result<ShopSettings>>;
  [IPC_GESTAO.backupCriar]: () => Promise<Result<{ caminho: string }>>;
  [IPC_GESTAO.alertasListar]: () => Promise<Result<AlertaListado[]>>;
  [IPC_GESTAO.alertasGerar]: () => Promise<Result<ResumoAlertasGerados>>;
};

/* ── Evento main → renderer (invalidar cache entre janelas) ───── */

export const IPC_EVENT_DATA_CHANGED = 'event:data-changed';

/** Evento de navegação: o PDV pede a Gestão para abrir uma tela. */
export const IPC_EVENT_NAVEGAR = 'event:navegar';

export interface NavegarPayload {
  /** Rota da Gestão: `dashboard` | `alertas` | `financeiro` | … */
  rota: string;
}

export type EntidadeAlterada =
  | 'produtos'
  | 'estoque'
  | 'lotes'
  | 'vendas'
  | 'caixa'
  | 'financeiro'
  | 'alertas'
  | 'outbox'
  | 'config';

export interface DataChangedPayload {
  entities: EntidadeAlterada[];
}
