/**
 * Empório — Janela Gestão (Spec 04: Alertas + Fila WhatsApp; Spec 05: Dashboard/Financeiro).
 *
 * Navegação por hash (`#/dashboard`, `#/alertas`, `#/fila`, `#/financeiro`,
 * `#/config`) para que o badge do PDV possa abrir a tela certa.
 *
 * - Dashboard (Spec 05): 4 cards do dinheiro + próximas movimentações + contas.
 * - Financeiro (Spec 05): contas a pagar e a receber com filtro e ações.
 * - Alertas / Fila / Config (Spec 04): validade, estoque e WhatsApp.
 */

import React from 'react';
import {
  Layout,
  Package,
  ShieldAlert,
  Truck,
  BarChart3,
  Settings,
  MessageCircle,
  ClipboardList,
} from 'lucide-react';
import type {
  AlertaListado,
  GestaoCategoria,
  GestaoLoteListado,
  GestaoWhatsappStatus,
  RelatorioVendas,
  ResumoFinanceiro,
  StatusOutbox,
  HistoricoMovimentoEstoque,
  MotivoSaidaEstoque,
  ModoSaidaEstoque,
} from '../../ipc-contract';
import type { Expense, Product, ShopSettings, WhatsAppOutboxItem } from '../../types';
import { ipcGestao, ouvirDataChanged, ouvirNavegar } from '../../lib/ipc-client';
import { ipcFinanceiro } from '../../lib/ipc-financeiro';
import { ipcCatalogo } from '../../lib/ipc-catalogo';
import { mensagemErro } from '../../lib/erros';
import { ToastArea, type ToastItem } from '../../components/ui/Toast';
import { TelaAlertas } from './components/TelaAlertas';
import { TelaOutbox } from './components/TelaOutbox';
import { TelaConfiguracoes } from './components/TelaConfiguracoes';
import { TelaDashboard } from './components/TelaDashboard';
import { TelaFinanceiro, type FiltroStatus } from './components/TelaFinanceiro';
import { TelaCatalogo } from './components/TelaCatalogo';
import { TelaLotes } from './components/TelaLotes';
import { TelaEntradaEstoque } from './components/TelaEntradaEstoque';
import { TelaMovimentacoesEstoque } from './components/TelaMovimentacoesEstoque';
import { TelaRelatorios } from './components/TelaRelatorios';
import { ModalNovaConta, type DadosNovaConta } from './components/ModalNovaConta';
import { ModalQuitarConta, type FormaQuitacao } from './components/ModalQuitarConta';
import { ModalCancelarConta } from './components/ModalCancelarConta';
import { ModalProduto, type DadosProduto } from './components/ModalProduto';
import { ModalDesativarProduto } from './components/ModalDesativarProduto';

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: Layout },
  { id: 'produtos', label: 'Catálogo', icon: Package },
  { id: 'lotes', label: 'Lotes & Validade', icon: ShieldAlert },
  { id: 'estoque', label: 'Entrada de Estoque', icon: Truck },
  { id: 'movimentos', label: 'Movimentações', icon: ClipboardList },
  { id: 'alertas', label: 'Alertas', icon: ShieldAlert },
  { id: 'fila', label: 'Fila WhatsApp', icon: MessageCircle },
  { id: 'financeiro', label: 'Financeiro', icon: BarChart3 },
  { id: 'relatorios', label: 'Relatórios', icon: BarChart3 },
  { id: 'config', label: 'Configurações', icon: Settings },
] as const;

type Rota = (typeof NAV)[number]['id'];

const ROTAS_VALIDAS = new Set<string>(NAV.map((n) => n.id));

function rotaDoHash(): Rota {
  const bruto = window.location.hash.replace(/^#\/?/, '').trim();
  return ROTAS_VALIDAS.has(bruto) ? (bruto as Rota) : 'dashboard';
}

export const AppGestao: React.FC = () => {
  const [rota, setRota] = React.useState<Rota>(() => rotaDoHash());

  const [alertas, setAlertas] = React.useState<AlertaListado[]>([]);
  const [outbox, setOutbox] = React.useState<WhatsAppOutboxItem[]>([]);
  const [status, setStatus] = React.useState<GestaoWhatsappStatus | undefined>(undefined);
  const [config, setConfig] = React.useState<ShopSettings | undefined>(undefined);
  const [ocupado, setOcupado] = React.useState(false);
  const [erro, setErro] = React.useState('');
  const [aviso, setAviso] = React.useState('');

  /* ── Catálogo, lotes, estoque e relatórios (Spec 05) ─────────── */

  /* ── Financeiro (Spec 05) ─────────────────────────────────────── */

  const [resumo, setResumo] = React.useState<ResumoFinanceiro | undefined>(undefined);
  const [contas, setContas] = React.useState<Expense[]>([]);
  /** Contas abertas — é o que o Dashboard mostra (independente do filtro). */
  const [contasAbertas, setContasAbertas] = React.useState<Expense[]>([]);
  const [proximas, setProximas] = React.useState<Expense[]>([]);
  const [filtro, setFiltro] = React.useState<FiltroStatus>('ABERTA');
  const [modalNova, setModalNova] = React.useState(false);
  const [contaQuitar, setContaQuitar] = React.useState<Expense | undefined>(undefined);
  const [contaCancelar, setContaCancelar] = React.useState<Expense | undefined>(undefined);
  const [erroFinanceiro, setErroFinanceiro] = React.useState('');

  /* ── Catálogo, lotes, estoque e relatórios (Spec 05) ─────────── */

  const [produtos, setProdutos] = React.useState<Product[]>([]);
  /** Lista SEM filtros — usada pela tela de entrada de estoque. */
  const [todosProdutos, setTodosProdutos] = React.useState<Product[]>([]);
  const [categorias, setCategorias] = React.useState<GestaoCategoria[]>([]);
  const [marcas, setMarcas] = React.useState<GestaoCategoria[]>([]);
  const [busca, setBusca] = React.useState('');
  const [filtroCategoria, setFiltroCategoria] = React.useState('');
  const [filtroAtivo, setFiltroAtivo] = React.useState<'' | 'true' | 'false'>('');
  const [filtroEstoqueBaixo, setFiltroEstoqueBaixo] = React.useState(false);
  const [modalProduto, setModalProduto] = React.useState(false);
  const [produtoEmEdicao, setProdutoEmEdicao] = React.useState<Product | undefined>(undefined);
  const [produtoParaDesativar, setProdutoParaDesativar] = React.useState<Product | undefined>(
    undefined
  );
  const [erroCatalogo, setErroCatalogo] = React.useState('');

  const [lotes, setLotes] = React.useState<GestaoLoteListado[]>([]);
  /** Lista completa de lotes — usada para escolher o lote na entrada. */
  const [todosLotes, setTodosLotes] = React.useState<GestaoLoteListado[]>([]);
  const [lotesVencendoDias, setLotesVencendoDias] = React.useState<number | undefined>(undefined);
  const [historicoEstoque, setHistoricoEstoque] = React.useState<HistoricoMovimentoEstoque[]>([]);

  const [relatorio, setRelatorio] = React.useState<RelatorioVendas | undefined>(undefined);
  const [relatorioDias, setRelatorioDias] = React.useState(7);

  const [toasts, setToasts] = React.useState<ToastItem[]>([]);

  /** Mostra um aviso temporário na região `aria-live` da Gestão. */
  const mostrarToast = React.useCallback((texto: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((atuais) => [...atuais, { id, texto, tipo: 'sucesso' }]);
    window.setTimeout(() => {
      setToasts((atuais) => atuais.filter((t) => t.id !== id));
    }, 6000);
  }, []);

  /** Carrega o catálogo com os filtros da tela. */
  const carregarCatalogo = React.useCallback(async () => {
    const [resultadoProdutos, resultadoCategorias] = await Promise.all([
      ipcCatalogo.buscar({
        busca: busca.trim() || undefined,
        categoriaId: filtroCategoria || undefined,
        ativo: filtroAtivo === '' ? undefined : filtroAtivo === 'true',
        estoqueBaixo: filtroEstoqueBaixo || undefined,
      }),
      ipcCatalogo.categorias(),
    ]);
    if (resultadoProdutos.ok) setProdutos(resultadoProdutos.data);
    else setErroCatalogo(mensagemErro(resultadoProdutos.error));
    if (resultadoCategorias.ok) setCategorias(resultadoCategorias.data);
    else setErroCatalogo(mensagemErro(resultadoCategorias.error));
  }, [busca, filtroCategoria, filtroAtivo, filtroEstoqueBaixo]);

  /** Carrega a lista completa de produtos (sem os filtros da tela). */
  const carregarTodosProdutos = React.useCallback(async () => {
    const resultado = await ipcCatalogo.listar();
    if (resultado.ok) setTodosProdutos(resultado.data);
    else setErroCatalogo(mensagemErro(resultado.error));
  }, []);

  const carregarHistoricoEstoque = React.useCallback(async () => {
    const resultado = await ipcCatalogo.historicoEstoque({ limite: 100 });
    if (resultado.ok) setHistoricoEstoque(resultado.data);
    else setErroCatalogo(mensagemErro(resultado.error));
  }, []);

  /** Carrega os lotes (com o filtro de vencimento). */
  const carregarLotes = React.useCallback(async () => {
    const [resultado, resultadoTodos] = await Promise.all([
      ipcCatalogo.lotes(
        lotesVencendoDias === undefined ? undefined : { vencendoDias: lotesVencendoDias }
      ),
      ipcCatalogo.lotes(),
    ]);
    if (resultado.ok) setLotes(resultado.data);
    else setErroCatalogo(mensagemErro(resultado.error));
    if (resultadoTodos.ok) setTodosLotes(resultadoTodos.data);
    else setErroCatalogo(mensagemErro(resultadoTodos.error));
  }, [lotesVencendoDias]);

  /** Carrega o relatório mínimo de vendas. */
  const carregarRelatorio = React.useCallback(async () => {
    const resultado = await ipcCatalogo.relatorioVendas({ dias: relatorioDias });
    if (resultado.ok) setRelatorio(resultado.data);
    else setErroCatalogo(mensagemErro(resultado.error));
  }, [relatorioDias]);

  React.useEffect(() => {
    void carregarCatalogo();
    void ipcCatalogo.marcas().then((resultado) => { if (resultado.ok) setMarcas(resultado.data); });
  }, [carregarCatalogo]);

  React.useEffect(() => {
    void carregarTodosProdutos();
  }, [carregarTodosProdutos]);

  React.useEffect(() => {
    void carregarLotes();
  }, [carregarLotes]);

  React.useEffect(() => {
    void carregarHistoricoEstoque();
  }, [carregarHistoricoEstoque]);

  React.useEffect(() => {
    void carregarRelatorio();
  }, [carregarRelatorio]);

  /* ── Navegação ───────────────────────────────────────────────── */

  React.useEffect(() => {
    const aoMudarHash = () => setRota(rotaDoHash());
    window.addEventListener('hashchange', aoMudarHash);
    return () => window.removeEventListener('hashchange', aoMudarHash);
  }, []);

  // Rota inicial:?rota=alertas (o main abre a Gestão já na tela pedida).
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const inicial = params.get('rota');
    if (inicial && ROTAS_VALIDAS.has(inicial)) {
      window.location.hash = `#/${inicial}`;
      setRota(inicial as Rota);
    }
  }, []);

  React.useEffect(() => {
    return ouvirNavegar((destino) => {
      const limpo = destino.replace(/^#\/?/, '');
      if (!ROTAS_VALIDAS.has(limpo)) return;
      window.location.hash = `#/${limpo}`;
      setRota(limpo as Rota);
    });
  }, []);

  function navegar(destino: Rota) {
    window.location.hash = `#/${destino}`;
    setRota(destino);
  }

  /* ── Dados ───────────────────────────────────────────────────── */

  const carregarAlertas = React.useCallback(async () => {
    const resultado = await ipcGestao.alertasListar();
    if (resultado.ok) setAlertas(resultado.data);
    else setErro(mensagemErro(resultado.error));
  }, []);

  const carregarOutbox = React.useCallback(async (filtro?: { status?: StatusOutbox }) => {
    const resultado = await ipcGestao.outboxListar(filtro);
    if (resultado.ok) setOutbox(resultado.data);
    else setErro(mensagemErro(resultado.error));
  }, []);

  const carregarStatus = React.useCallback(async () => {
    const [resultado, resultadoConfig] = await Promise.all([
      ipcGestao.whatsappStatus(),
      ipcGestao.configLer(),
    ]);
    if (resultado.ok) setStatus(resultado.data);
    else setErro(mensagemErro(resultado.error));
    if (resultadoConfig.ok) setConfig(resultadoConfig.data);
  }, []);

  /** Carrega cards, contas e próximas movimentações do financeiro. */
  const carregarFinanceiro = React.useCallback(async () => {
    const statusFiltro =
      filtro === 'TODAS' ? undefined : filtro === 'ABERTA' ? 'ABERTA' : 'QUITADA';
    const [resultadoResumo, resultadoContas, resultadoAbertas, resultadoProximas] = await Promise.all([
      ipcFinanceiro.resumo(),
      ipcFinanceiro.listar(statusFiltro ? { status: statusFiltro } : undefined),
      ipcFinanceiro.listar({ status: 'ABERTA' }),
      ipcFinanceiro.proximas({ dias: 7 }),
    ]);
    if (resultadoResumo.ok) setResumo(resultadoResumo.data);
    else setErro(mensagemErro(resultadoResumo.error));
    if (resultadoContas.ok) setContas(resultadoContas.data);
    else setErro(mensagemErro(resultadoContas.error));
    if (resultadoAbertas.ok) setContasAbertas(resultadoAbertas.data);
    else setErro(mensagemErro(resultadoAbertas.error));
    if (resultadoProximas.ok) setProximas(resultadoProximas.data);
    else setErro(mensagemErro(resultadoProximas.error));
  }, [filtro]);

  React.useEffect(() => {
    void carregarAlertas();
    void carregarOutbox();
    void carregarStatus();
    void carregarFinanceiro();
  }, [carregarAlertas, carregarOutbox, carregarStatus, carregarFinanceiro, carregarHistoricoEstoque]);

  React.useEffect(() => {
    return ouvirDataChanged((entities) => {
      if (entities.includes('alertas') || entities.includes('lotes') || entities.includes('produtos')) {
        void carregarAlertas();
      }
      if (entities.includes('estoque') || entities.includes('lotes') || entities.includes('produtos')) {
        void carregarHistoricoEstoque();
      }
      if (entities.includes('outbox')) {
        void carregarOutbox();
      }
      if (entities.includes('config')) {
        void carregarStatus();
      }
      if (
        entities.includes('financeiro') ||
        entities.includes('vendas') ||
        entities.includes('caixa')
      ) {
        void carregarFinanceiro();
      }
    });
  }, [carregarAlertas, carregarOutbox, carregarStatus, carregarFinanceiro]);

  /* ── Ações ───────────────────────────────────────────────────── */

  /* Catálogo (Spec 05) */

  async function criarCategoria(nome: string): Promise<GestaoCategoria> {
    const resultado = await ipcCatalogo.criarCategoria(nome);
    if (!resultado.ok) {
      const mensagem = mensagemErro(resultado.error);
      setErroCatalogo(mensagem);
      throw new Error(mensagem);
    }
    await carregarCatalogo();
    return resultado.data;
  }

  async function criarMarca(nome: string): Promise<GestaoCategoria> {
    const resultado = await ipcCatalogo.criarMarca(nome);
    if (!resultado.ok) throw new Error(mensagemErro(resultado.error));
    const marca = resultado.data;
    setMarcas((atuais) => [...atuais.filter((m) => m.id !== marca.id), marca].sort((a, b) => a.nome.localeCompare(b.nome)));
    return marca;
  }

  async function salvarProduto(dados: DadosProduto) {
    setOcupado(true);
    setErroCatalogo('');
    try {
      const resultado = await ipcCatalogo.salvar({
        ator: 'Dono',
        product: {
          id: dados.id,
          nome: dados.nome,
          codigoBarras: dados.codigoBarras,
          marcaId: dados.marcaId,
          plu: dados.plu,
          categoriaId: dados.categoriaId,
          tipoVenda: dados.tipoVenda,
          precoVendaCentavos: dados.precoCentavos,
          custoCentavos: dados.custoCentavos,
          estoqueMinimo: dados.estoqueMinimo,
          alertaValidadeDias: dados.alertaValidadeDias,
          estoqueAtual: dados.estoqueInicial,
          ativo: dados.ativo,
        },
      });
      if (!resultado.ok) {
        setErroCatalogo(mensagemErro(resultado.error));
        return;
      }
      setModalProduto(false);
      setProdutoEmEdicao(undefined);
      mostrarToast(`Produto "${resultado.data.nome}" salvo.`);
      await Promise.all([carregarCatalogo(), carregarTodosProdutos(), carregarLotes()]);
    } finally {
      setOcupado(false);
    }
  }

  async function desativarProduto() {
    if (!produtoParaDesativar) return;
    setOcupado(true);
    setErroCatalogo('');
    try {
      const resultado = await ipcCatalogo.desativar({
        id: produtoParaDesativar.id,
        ator: 'Dono',
      });
      if (!resultado.ok) {
        setErroCatalogo(mensagemErro(resultado.error));
        return;
      }
      mostrarToast(`Produto "${produtoParaDesativar.nome}" desativado.`);
      setProdutoParaDesativar(undefined);
      await carregarCatalogo();
    } finally {
      setOcupado(false);
    }
  }

  async function registrarEntrada(dados: {
    itens: Array<{ productId: string; quantidade: number; validade?: string; custoCentavos: number }>;
    idempotencyKey: string;
  }): Promise<boolean> {
    setOcupado(true);
    setErroCatalogo('');
    try {
      const resultado = await ipcCatalogo.entradaEstoqueMultipla({
        itens: dados.itens,
        idempotencyKey: dados.idempotencyKey,
        ator: 'Dono',
      });
      if (!resultado.ok) { setErroCatalogo(mensagemErro(resultado.error)); return false; }
      mostrarToast('Recebimento registrado. Lote: ' + resultado.data.codigoLote);
      await Promise.all([carregarCatalogo(), carregarTodosProdutos(), carregarLotes(), carregarHistoricoEstoque(), carregarAlertas()]);
      return true;
    } finally { setOcupado(false); }
  }

  async function registrarSaida(dados: {
    productId: string; quantidade: number; modo: ModoSaidaEstoque; motivo: MotivoSaidaEstoque;
    loteId?: string; observacao?: string; idempotencyKey: string;
  }): Promise<boolean> {
    setOcupado(true);
    setErroCatalogo('');
    try {
      const resultado = await ipcCatalogo.saidaEstoque({ ...dados, ator: 'Dono' });
      if (!resultado.ok) { setErroCatalogo(mensagemErro(resultado.error)); return false; }
      mostrarToast('Saída registrada. Estoque atualizado e movimentação gravada.');
      await Promise.all([carregarCatalogo(), carregarTodosProdutos(), carregarLotes(), carregarHistoricoEstoque(), carregarAlertas()]);
      return true;
    } finally { setOcupado(false); }
  }

  async function editarSaidaEstoque(dados: {
    movimentoId: number; productId: string; quantidade: number;
    motivo: MotivoSaidaEstoque; loteId?: string; observacao?: string;
  }): Promise<boolean> {
    setOcupado(true);
    setErroCatalogo('');
    try {
      const resultado = await ipcCatalogo.editarSaidaEstoque({ ...dados, ator: 'Dono' });
      if (!resultado.ok) { setErroCatalogo(mensagemErro(resultado.error)); return false; }
      mostrarToast('Saída corrigida. Estoque, lote e histórico foram atualizados.');
      await Promise.all([carregarCatalogo(), carregarTodosProdutos(), carregarLotes(), carregarHistoricoEstoque(), carregarAlertas()]);
      return true;
    } finally {
      setOcupado(false);
    }
  }

  /* Financeiro (Spec 05) */

  async function salvarConta(dados: DadosNovaConta) {
    setOcupado(true);
    setErroFinanceiro('');
    try {
      const resultado = await ipcFinanceiro.salvar({
        tipo: dados.tipo,
        descricao: dados.descricao,
        categoria: dados.categoria || undefined,
        contraparte: dados.contraparte || undefined,
        valorCentavos: dados.valorCentavos,
        vencimento: dados.vencimento,
        idempotencyKey: `conta:${Date.now()}:${Math.floor(Math.random() * 100000)}`,
      });
      if (!resultado.ok) {
        setErroFinanceiro(mensagemErro(resultado.error));
        return;
      }
      setModalNova(false);
      await carregarFinanceiro();
    } finally {
      setOcupado(false);
    }
  }

  async function quitarConta(dados: { forma: FormaQuitacao; chave: string }) {
    if (!contaQuitar) return;
    setOcupado(true);
    setErroFinanceiro('');
    try {
      const resultado = await ipcFinanceiro.quitar({
        id: contaQuitar.id,
        idempotencyKey: dados.chave,
        valorCentavos: contaQuitar.valorCentavos,
        formaPagamento: dados.forma,
        operador: 'Dono',
      });
      if (!resultado.ok) {
        setErroFinanceiro(mensagemErro(resultado.error));
        return;
      }
      setContaQuitar(undefined);
      await carregarFinanceiro();
    } finally {
      setOcupado(false);
    }
  }

  async function cancelarConta(dados: { motivo: string }) {
    if (!contaCancelar) return;
    setOcupado(true);
    setErroFinanceiro('');
    try {
      const resultado = await ipcFinanceiro.cancelar({
        id: contaCancelar.id,
        motivo: dados.motivo,
        ator: 'Dono',
      });
      if (!resultado.ok) {
        setErroFinanceiro(mensagemErro(resultado.error));
        return;
      }
      setContaCancelar(undefined);
      await carregarFinanceiro();
    } finally {
      setOcupado(false);
    }
  }

  async function reavaliar() {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.alertasGerar();
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await Promise.all([carregarAlertas(), carregarOutbox()]);
    } finally {
      setOcupado(false);
    }
  }

  async function resolver(alerta: AlertaListado) {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.alertasResolver({
        dedupeKey: alerta.dedupeKey,
        ato: 'DISPENSAR',
        ator: 'Dono',
      });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await carregarAlertas();
    } finally {
      setOcupado(false);
    }
  }

  async function enviarWhatsapp(alerta: AlertaListado) {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      // A geração é idempotente por dedupe (1 alerta/produto/lote/dia):
      // clicar de novo não duplica a mensagem.
      const resultado = await ipcGestao.alertasGerar();
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await Promise.all([carregarAlertas(), carregarOutbox(), carregarStatus()]);
      navegar('fila');
    } finally {
      setOcupado(false);
    }
  }

  async function abrirWhatsapp(item: WhatsAppOutboxItem) {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.outboxAbrirWhatsapp({ id: item.id });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      setAviso('O WhatsApp foi aberto no navegador. Marque como enviado depois de enviar.');
    } finally {
      setOcupado(false);
    }
  }

  async function marcarEnviado(item: WhatsAppOutboxItem) {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.outboxMarcarEnviado({ id: item.id });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await carregarOutbox();
    } finally {
      setOcupado(false);
    }
  }

  async function reenviar(item: WhatsAppOutboxItem) {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await ipcGestao.outboxReenviar({ id: item.id });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      await carregarOutbox();
    } finally {
      setOcupado(false);
    }
  }

  async function salvarWhatsapp(dados: {
    telefone: string;
    ativo: boolean;
    token: string;
    phoneNumberId: string;
  }) {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      const resultado = await ipcGestao.whatsappSalvar({
        telefone: dados.telefone || undefined,
        ativo: dados.ativo,
        token: dados.token || undefined,
        phoneNumberId: dados.phoneNumberId || undefined,
      });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      setStatus(resultado.data);
      setAviso('Configuração do WhatsApp salva.');
    } finally {
      setOcupado(false);
    }
  }

  async function salvarAlertas(dados: {
    alertaValidadeDiasPadrao: number;
    estoqueBaixoPadrao: number;
  }) {
    setOcupado(true);
    setErro('');
    setAviso('');
    try {
      const resultado = await ipcGestao.configSalvar({
        nomeLoja: config?.nomeLoja ?? 'Empório Nature',
        alertaValidadeDiasPadrao: dados.alertaValidadeDiasPadrao,
        estoqueBaixoPadrao: dados.estoqueBaixoPadrao,
      });
      if (!resultado.ok) {
        setErro(mensagemErro(resultado.error));
        return;
      }
      setConfig(resultado.data);
      setAviso('Regra de alertas salva.');
      await carregarAlertas();
    } finally {
      setOcupado(false);
    }
  }

  /* ── Render ──────────────────────────────────────────────────── */

  const manual = status?.provider !== 'CLOUD_API';

  const aPagar = contas.filter((c) => c.tipo === 'PAGAR');
  const aReceber = contas.filter((c) => c.tipo === 'RECEBER');

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 font-sans text-slate-900 antialiased">
      <aside className="flex h-full w-64 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-6">
          <h2 className="text-[20px] font-bold tracking-tight">Empório</h2>
          <p className="mt-1 text-[15px] text-slate-500">Gestão</p>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-4">
          {NAV.map((item) => {
            const Icon = item.icon;
            const ativo = rota === item.id;
            const contagem = item.id === 'alertas' ? alertas.length : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navegar(item.id)}
                data-testid={`nav-${item.id}`}
                aria-current={ativo ? 'page' : undefined}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-xl px-4 py-3 text-[17px] font-medium focus:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300 ${
                  ativo
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Icon className={`h-5 w-5 ${ativo ? 'text-white' : 'text-slate-400'}`} aria-hidden="true" />
                <span className="flex-1 text-left">{item.label}</span>
                {contagem > 0 && (
                  <span
                    className={`rounded-lg px-2 py-0.5 text-[15px] font-bold tabular-nums ${
                      ativo ? 'bg-white text-emerald-800' : 'bg-amber-200 text-amber-900'
                    }`}
                  >
                    {contagem}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 text-[14px] text-slate-500">
          Empório • v1.0 • PT-BR / R$
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto p-8">
        {rota === 'alertas' && (
          <TelaAlertas
            alertas={alertas}
            ocupado={ocupado}
            erro={erro || undefined}
            aoAbrirConfig={() => navegar('config')}
            aoResolver={(alerta) => void resolver(alerta)}
            aoEnviarWhatsapp={(alerta) => void enviarWhatsapp(alerta)}
            aoReavaliar={() => void reavaliar()}
            aoAbrirFila={() => navegar('fila')}
          />
        )}

        {rota === 'fila' && (
          <TelaOutbox
            itens={outbox}
            ocupado={ocupado}
            erro={erro || undefined}
            manual={manual}
            aoAbrirWhatsapp={(item) => void abrirWhatsapp(item)}
            aoMarcarEnviado={(item) => void marcarEnviado(item)}
            aoReenviar={(item) => void reenviar(item)}
            aoAtualizar={() => void carregarOutbox()}
            aoAbrirConfig={() => navegar('config')}
          />
        )}

        {rota === 'config' && (
          <TelaConfiguracoes
            status={status}
            config={config}
            ocupado={ocupado}
            erro={erro || undefined}
            aviso={aviso || undefined}
            aoSalvarWhatsapp={(dados) => void salvarWhatsapp(dados)}
            aoSalvarAlertas={(dados) => void salvarAlertas(dados)}
          />
        )}

        {rota === 'dashboard' && (
          <TelaDashboard
            resumo={resumo}
            proximas={proximas}
            aoNovaConta={() => setModalNova(true)}
            aoVerFinanceiro={() => navegar('financeiro')}
          />
        )}

        {rota === 'financeiro' && (
          <TelaFinanceiro
            aPagar={aPagar}
            aReceber={aReceber}
            filtro={filtro}
            aoMudarFiltro={(novo) => setFiltro(novo)}
            aoNovaConta={() => setModalNova(true)}
            aoQuitar={(conta) => setContaQuitar(conta)}
            aoCancelar={(conta) => setContaCancelar(conta)}
          />
        )}

        {rota === 'produtos' && (
          <TelaCatalogo
            produtos={produtos}
            categorias={categorias}
            busca={busca}
            categoriaId={filtroCategoria}
            filtroAtivo={filtroAtivo}
            filtroEstoqueBaixo={filtroEstoqueBaixo}
            ocupado={ocupado}
            erro={erroCatalogo || undefined}
            aoMudarBusca={(valor) => setBusca(valor)}
            aoMudarCategoria={(valor) => setFiltroCategoria(valor)}
            aoMudarAtivo={(valor) => setFiltroAtivo(valor)}
            aoMudarEstoqueBaixo={(valor) => setFiltroEstoqueBaixo(valor)}
            aoLimparFiltros={() => {
              setBusca('');
              setFiltroCategoria('');
              setFiltroAtivo('');
              setFiltroEstoqueBaixo(false);
            }}
            aoNovoProduto={() => {
              setErroCatalogo('');
              setProdutoEmEdicao(undefined);
              setModalProduto(true);
            }}
            aoEditarProduto={(produto) => {
              setErroCatalogo('');
              setProdutoEmEdicao(produto);
              setModalProduto(true);
            }}
            aoDesativarProduto={(produto) => {
              setErroCatalogo('');
              setProdutoParaDesativar(produto);
            }}
          />
        )}

        {rota === 'lotes' && (
          <TelaLotes
            lotes={lotes}
            vencendoDias={lotesVencendoDias}
            ocupado={ocupado}
            erro={erroCatalogo || undefined}
            aoMudarVencimento={(dias) => setLotesVencendoDias(dias)}
          />
        )}

        {rota === 'estoque' && (
          <TelaEntradaEstoque
            produtos={todosProdutos}
            ocupado={ocupado}
            erro={erroCatalogo || undefined}
            aoRegistrar={(dados) => registrarEntrada(dados)}
          />
        )}

        {rota === 'movimentos' && (
          <TelaMovimentacoesEstoque
            produtos={todosProdutos}
            lotes={todosLotes}
            historico={historicoEstoque}
            ocupado={ocupado}
            erro={erroCatalogo || undefined}
            aoRegistrar={(dados) => registrarSaida(dados)}
            aoEditar={(dados) => editarSaidaEstoque(dados)}
            aoAtualizar={() => { void carregarHistoricoEstoque(); }}
          />
        )}

        {rota === 'relatorios' && (
          <TelaRelatorios
            relatorio={relatorio}
            dias={relatorioDias}
            ocupado={ocupado}
            erro={erroCatalogo || undefined}
            aoMudarDias={(dias) => setRelatorioDias(dias)}
          />
        )}
      </main>

      <ToastArea
        toasts={toasts}
        onFechar={(id) => setToasts((atuais) => atuais.filter((t) => t.id !== id))}
      />

      <ModalProduto
        aberto={modalProduto}
        produto={produtoEmEdicao}
        categorias={categorias}
        marcas={marcas}
        aoCriarCategoria={criarCategoria}
        aoCriarMarca={criarMarca}
        ocupado={ocupado}
        erroServidor={erroCatalogo || undefined}
        aoFechar={() => {
          setModalProduto(false);
          setProdutoEmEdicao(undefined);
          setErroCatalogo('');
        }}
        aoSalvar={(dados) => void salvarProduto(dados)}
      />

      <ModalDesativarProduto
        aberto={Boolean(produtoParaDesativar)}
        produto={produtoParaDesativar}
        ocupado={ocupado}
        erroServidor={erroCatalogo || undefined}
        aoFechar={() => {
          setProdutoParaDesativar(undefined);
          setErroCatalogo('');
        }}
        aoConfirmar={() => void desativarProduto()}
      />

      <ModalNovaConta
        aberto={modalNova}
        ocupado={ocupado}
        erroServidor={erroFinanceiro || undefined}
        aoFechar={() => {
          setModalNova(false);
          setErroFinanceiro('');
        }}
        aoSalvar={(dados) => void salvarConta(dados)}
      />

      <ModalQuitarConta
        aberto={Boolean(contaQuitar)}
        conta={contaQuitar}
        ocupado={ocupado}
        erroServidor={erroFinanceiro || undefined}
        aoFechar={() => {
          setContaQuitar(undefined);
          setErroFinanceiro('');
        }}
        aoSalvar={(dados) => void quitarConta(dados)}
      />

      <ModalCancelarConta
        aberto={Boolean(contaCancelar)}
        conta={contaCancelar}
        ocupado={ocupado}
        erroServidor={erroFinanceiro || undefined}
        aoFechar={() => {
          setContaCancelar(undefined);
          setErroFinanceiro('');
        }}
        aoConfirmar={(dados) => void cancelarConta(dados)}
      />
    </div>
  );
};
