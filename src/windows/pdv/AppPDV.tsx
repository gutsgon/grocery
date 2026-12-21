/**
 * Empório — Janela Caixa (PDV) — Spec 03.
 *
 * Fluxo: bipar/digitar → escolher UN ou pesar G → conferir total → confirmar
 * (F2). Também: alterar venda (F4), cancelar/estornar (F9) e abrir a Gestão
 * (Ctrl+G). Toda escrita passa pelo IPC transacional do core (Spec 02).
 */

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import QRCode from 'qrcode';
import type { PDVMobileBridgeStatus, PDVMobileScanPreview } from '../../ipc-contract';
import type {
  AlertaResumo,
  CashSession,
  Product,
  Sale,
  SaleItem,
  ShopSettings,
} from '../../types';
import { ipcPdv, ipcGestao, abrirJanelaGestao, imprimirCupom, ouvirDataChanged, ouvirLeituraMobile } from '../../lib/ipc-client';
import { mensagemErro, tituloErro, textoAvisoAlertas } from '../../lib/erros';
import { precoGramasParaCentavos } from '../../lib/units';
import { criarHandlerAtalhos } from '../../lib/atalhos';
import { Banner } from '../../components/ui/Banner';
import { ToastArea, type ToastItem } from '../../components/ui/Toast';
import { CabecalhoPDV } from './components/CabecalhoPDV';
import { BarraBusca } from './components/BarraBusca';
import { GradeProdutos } from './components/GradeProdutos';
import { PainelCarrinho, type FormaPagamentoPDV } from './components/PainelCarrinho';
import { ModalGramas } from './components/ModalGramas';
import { ModalCupom } from './components/ModalCupom';
import { ModalAlterar } from './components/ModalAlterar';
import { ModalEstorno, type ItemEstornoSelecionado } from './components/ModalEstorno';
import { ModalAbrirCaixa } from './components/ModalAbrirCaixa';
import {
  adicionarItem,
  assinaturaCarrinho,
  carrinhoComPrecosAtuais,
  definirQuantidade,
  itemDeProduto,
  novaChaveIdempotencia,
  paraItemVenda,
  removerItem,
  subtotalCarrinho,
  totalComDesconto,
  type ItemCarrinho,
} from './carrinho';

type ModalAberto =
  | 'nenhum'
  | 'gramas'
  | 'cupom'
  | 'alterar'
  | 'estorno'
  | 'caixa';

interface BannerErro {
  titulo: string;
  mensagem: string;
}

interface EstadoGramas {
  produto: Product;
  indice?: number;
}

const OPERADOR_PADRAO = 'Atendente';

export const AppPDV: React.FC = () => {
  // ── Dados ──
  const [produtos, setProdutos] = React.useState<Product[]>([]);
  const [validadeLote, setValidadeLote] = React.useState<Record<string, string>>({});
  const [alertas, setAlertas] = React.useState<AlertaResumo>({
    estoqueBaixo: 0,
    validadeProxima: 0,
    total: 0,
  });
  const [sessao, setSessao] = React.useState<CashSession | undefined>(undefined);
  const [config, setConfig] = React.useState<ShopSettings | undefined>(undefined);
  const [relogio, setRelogio] = React.useState(() => new Date().toLocaleTimeString('pt-BR'));

  // ── Carrinho ──
  const [carrinho, setCarrinho] = React.useState<ItemCarrinho[]>([]);
  const [indiceSelecionado, setIndiceSelecionado] = React.useState<number | null>(null);
  const [formaPagamento, setFormaPagamento] = React.useState<FormaPagamentoPDV>('DINHEIRO');
  const [descontoCentavos, setDescontoCentavos] = React.useState(0);
  const [recebidoCentavos, setRecebidoCentavos] = React.useState(0);
  const [clienteNome, setClienteNome] = React.useState('');
  const [clienteTelefone, setClienteTelefone] = React.useState('');

  // ── Modais / venda ──
  const [modal, setModal] = React.useState<ModalAberto>('nenhum');
  const [estadoGramas, setEstadoGramas] = React.useState<EstadoGramas | null>(null);
  const [vendaEmEdicao, setVendaEmEdicao] = React.useState<Sale | null>(null);
  const [ultimaVenda, setUltimaVenda] = React.useState<Sale | null>(null);
  const [itensUltimaVenda, setItensUltimaVenda] = React.useState<SaleItem[]>([]);
  const [vendasRecentes, setVendasRecentes] = React.useState<Sale[]>([]);
  const [vendaEstorno, setVendaEstorno] = React.useState<Sale | null>(null);
  const [itensEstorno, setItensEstorno] = React.useState<SaleItem[]>([]);
  const [carregando, setCarregando] = React.useState(false);
  const [mobilePainelAberto, setMobilePainelAberto] = React.useState(false);
  const [mobileBridge, setMobileBridge] = React.useState<PDVMobileBridgeStatus | null>(null);
  const [mobileQrImages, setMobileQrImages] = React.useState<Array<{ address: string; dataUrl: string }>>([]);
  const [leituraMobile, setLeituraMobile] = React.useState<PDVMobileScanPreview | null>(null);
  const [processandoMobile, setProcessandoMobile] = React.useState(false);

  // ── Mensagens ──
  const [banner, setBanner] = React.useState<BannerErro | null>(null);
  /**
   * Aviso **não intrusivo** de alertas (Spec 04 §3).
   * Nunca é modal: aparece como faixa e some sozinho — a venda continua.
   */
  const [avisoAlertas, setAvisoAlertas] = React.useState<string | null>(null);
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);
  const [enviando, setEnviando] = React.useState(false);

  const [busca, setBusca] = React.useState('');
  const [sugestoes, setSugestoes] = React.useState<Product[]>([]);
  /** Termo para o qual as sugestões atuais foram carregadas (freshness). */
  const [termoSugestoes, setTermoSugestoes] = React.useState('');
  const [produtosBarcodePendentes, setProdutosBarcodePendentes] = React.useState<Product[]>([]);

  const refBusca = React.useRef<HTMLInputElement | null>(null);

  /**
   * Chave de idempotência da tentativa atual.
   *
   * A chave muda quando o carrinho muda (nova tentativa = nova venda) e
   * permanece a mesma quando o operador aperta F2 / clica duas vezes: assim o
   * servidor devolve a MESMA venda (replay) em vez de duplicar.
   */
  const chaveRef = React.useRef<{ assinatura: string; chave: string }>({
    assinatura: '',
    chave: novaChaveIdempotencia(),
  });

  function chaveDaTentativa(): string {
    const assinatura = `${assinaturaCarrinho(carrinho)}|${vendaEmEdicao?.id ?? ''}`;
    if (chaveRef.current.assinatura !== assinatura) {
      chaveRef.current = { assinatura, chave: novaChaveIdempotencia() };
    }
    return chaveRef.current.chave;
  }

  /* ── Carga de dados ─────────────────────────────────────────── */

  const mostrarToast = React.useCallback((texto: string, tipo: ToastItem['tipo'] = 'sucesso') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((atuais) => [...atuais, { id, texto, tipo }]);
    window.setTimeout(() => {
      setToasts((atuais) => atuais.filter((t) => t.id !== id));
    }, 6000);
  }, []);

  const mostrarErro = React.useCallback((error: { code: string; message: string; details?: unknown }) => {
    setBanner({
      titulo: tituloErro(error as never),
      mensagem: mensagemErro(error as never),
    });
  }, []);

  const carregarProdutos = React.useCallback(async () => {
    const resultado = await ipcPdv.produtosAtivos();
    if (!resultado.ok) return;
    setProdutos(resultado.data);

    // Validade do lote mais próximo (somente leitura, para exibir no card)
    const proximos = resultado.data.slice(0, 24);
    const pares = await Promise.all(
      proximos.map(async (produto) => {
        const lotes = await ipcPdv.lotesProduto({ productId: produto.id });
        if (!lotes.ok) return null;
        const valido = lotes.data.find((lote) => lote.quantidadeAtual > 0 && lote.validade);
        return valido?.validade
          ? ([produto.id, valido.validade] as const)
          : null;
      })
    );
    const mapa: Record<string, string> = {};
    for (const par of pares) {
      if (par) mapa[par[0]] = par[1];
    }
    setValidadeLote(mapa);
  }, []);

  const carregarCabecalho = React.useCallback(async () => {
    const [sessaoResultado, alertasResultado, configResultado] = await Promise.all([
      ipcPdv.sessaoAtual(),
      ipcPdv.alertasResumo(),
      ipcGestao.configLer(),
    ]);
    if (sessaoResultado.ok) setSessao(sessaoResultado.data);
    if (alertasResultado.ok) {
      setAlertas(alertasResultado.data);
      setAvisoAlertas(textoAvisoAlertas(alertasResultado.data));
    }
    if (configResultado.ok) setConfig(configResultado.data);
  }, []);

  React.useEffect(() => {
    void carregarProdutos();
    void carregarCabecalho();
  }, [carregarProdutos, carregarCabecalho]);

  React.useEffect(() => {
    void ipcPdv.mobileBridgeStatus().then((resultado) => {
      if (resultado.ok) setMobileBridge(resultado.data);
    });
    return ouvirLeituraMobile((leitura) => {
      void (async () => {
        const confirmacao = await ipcPdv.mobileScanRecebida({ scanId: leitura.scanId });
        if (!confirmacao.ok) {
          mostrarErro(confirmacao.error);
          return;
        }
        const detalhe = await ipcGestao.produtosDetalhe({ id: leitura.product.id });
        if (!detalhe.ok) {
          mostrarErro(detalhe.error);
          await ipcPdv.mobileScanResolver({ scanId: leitura.scanId });
          return;
        }
        const produto = detalhe.data;
        const quantidade = leitura.mode === 'UNIT' ? 1 : leitura.weightGrams;
        const unidadeCorreta = leitura.mode === 'UNIT'
          ? produto.tipoVenda === 'UN'
          : produto.tipoVenda === 'G' && Boolean(produto.plu) && produto.plu === leitura.plu;
        if (!produto.ativo || !unidadeCorreta || !Number.isSafeInteger(quantidade) || !quantidade || quantidade <= 0) {
          mostrarErro({ code: 'VALIDACAO', message: 'O produto ou a unidade n?o corresponde ao modo de leitura. Confira o cadastro e tente novamente.' });
          await ipcPdv.mobileScanResolver({ scanId: leitura.scanId });
          return;
        }
        const quantidadeNoCarrinho = carrinho
          .filter((item) => item.productId === produto.id)
          .reduce((total, item) => total + item.quantidade, 0);
        if (produto.estoqueAtual - quantidadeNoCarrinho < quantidade) {
          mostrarErro({ code: 'ESTOQUE_INSUFICIENTE', message: 'Estoque insuficiente para ' + produto.nome + '. Dispon?vel: ' + Math.max(0, produto.estoqueAtual - quantidadeNoCarrinho) + (produto.tipoVenda === 'G' ? ' g.' : ' un.') });
          await ipcPdv.mobileScanResolver({ scanId: leitura.scanId });
          return;
        }
        const liberado = await ipcPdv.mobileScanResolver({ scanId: leitura.scanId });
        if (!liberado.ok) {
          mostrarErro(liberado.error);
          return;
        }
        setCarrinho((atual) => adicionarItem(atual, produto, quantidade));
        setLeituraMobile(null);
        setMobilePainelAberto(false);
        mostrarToast(produto.tipoVenda === 'G'
          ? produto.nome + ': ' + quantidade + ' g adicionados ao carrinho.'
          : produto.nome + ': 1 unidade adicionada ao carrinho.');
        focarBusca();
      })();
    });
  }, [carrinho]);

  React.useEffect(() => {
    const payloads = mobileBridge?.pairingQrPayloads ?? [];
    let ativo = true;
    void Promise.all(payloads.map(async ({ address, payload }) => ({
      address,
      dataUrl: await QRCode.toDataURL(payload, { width: 220, margin: 2, errorCorrectionLevel: 'M' }),
    }))).then((images) => { if (ativo) setMobileQrImages(images); })
      .catch(() => { if (ativo) setMobileQrImages([]); });
    return () => { ativo = false; };
  }, [mobileBridge?.pairingQrPayloads]);

  React.useEffect(() => {
    const intervalo = window.setInterval(() => {
      setRelogio(new Date().toLocaleTimeString('pt-BR'));
    }, 1000);
    return () => window.clearInterval(intervalo);
  }, []);

  React.useEffect(() => {
    if (!mobileBridge?.running) return;
    const intervalo = window.setInterval(() => {
      void ipcPdv.mobileBridgeStatus().then((resultado) => {
        if (resultado.ok) setMobileBridge(resultado.data);
      });
    }, 2500);
    return () => window.clearInterval(intervalo);
  }, [mobileBridge?.running]);

  React.useEffect(() => {
    return ouvirDataChanged((entities) => {
      if (entities.includes('produtos') || entities.includes('estoque') || entities.includes('lotes')) {
        void carregarProdutos();
      }
      if (entities.includes('caixa')) void carregarCabecalho();
      if (entities.includes('alertas') || entities.includes('outbox')) {
        void ipcPdv.alertasResumo().then((r) => {
          if (r.ok) {
            setAlertas(r.data);
            setAvisoAlertas(textoAvisoAlertas(r.data));
          }
        });
      }
    });
  }, [carregarProdutos, carregarCabecalho]);

  /* ── Atalhos ────────────────────────────────────────────────── */

  const modalAberto = modal !== 'nenhum';

  const focarBusca = React.useCallback(() => {
    refBusca.current?.focus();
    refBusca.current?.select();
  }, []);



  React.useEffect(() => {
    const handler = criarHandlerAtalhos({
      modalAberto,
      onConfirmar: () => void confirmarVenda(),
      onAlterar: () => abrirModalAlterar(),
      onEstornar: () => abrirModalEstorno(),
      onFocarBusca: focarBusca,
      onAbrirGestao: () => void abrirJanelaGestao(),
      onFecharModal: () => setModal('nenhum'),
      onAumentarLinha: () => ajustarLinhaSelecionada(1),
      onDiminuirLinha: () => ajustarLinhaSelecionada(-1),
    });

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  /* ── Carrinho ───────────────────────────────────────────────── */

  function ajustarLinhaSelecionada(delta: number) {
    if (indiceSelecionado === null) return;
    const item = carrinho[indiceSelecionado];
    if (!item) return;
    const passo = item.tipoVenda === 'G' ? 100 : 1;
    setCarrinho((atual) => definirQuantidade(atual, indiceSelecionado, item.quantidade + delta * passo));
  }

  function adicionarProduto(produto: Product) {
    if (produto.estoqueAtual <= 0) {
      setBanner({
        titulo: 'Sem estoque',
        mensagem: `${produto.nome} está sem estoque no momento.`,
      });
      return;
    }
    if (produto.tipoVenda === 'G') {
      setEstadoGramas({ produto });
      setModal('gramas');
      return;
    }
    setCarrinho((atual) => adicionarItem(atual, produto, 1));
    setBusca('');
    setSugestoes([]);
    focarBusca();
  }

  function confirmarGramas(gramas: number) {
    if (!estadoGramas) return;
    const { produto, indice } = estadoGramas;
    setCarrinho((atual) => {
      if (indice !== undefined) {
        return definirQuantidade(atual, indice, gramas);
      }
      return adicionarItem(atual, produto, gramas);
    });
    setEstadoGramas(null);
    setModal('nenhum');
    focarBusca();
  }

  async function iniciarLeitorMobile() {
    setProcessandoMobile(true);
    const resultado = await ipcPdv.mobileBridgeIniciar();
    if (resultado.ok) {
      setMobileBridge(resultado.data);
      setMobilePainelAberto(true);
    } else {
      mostrarErro(resultado.error);
    }
    setProcessandoMobile(false);
  }

  async function pararLeitorMobile() {
    setProcessandoMobile(true);
    const resultado = await ipcPdv.mobileBridgeParar();
    if (resultado.ok) {
      setMobileBridge(resultado.data);
      setLeituraMobile(null);
      mostrarToast('Leitor móvel desconectado.');
    } else {
      mostrarErro(resultado.error);
    }
    setProcessandoMobile(false);
  }

  async function renovarPareamentoMobile() {
    setProcessandoMobile(true);
    const encerrado = await ipcPdv.mobileBridgeParar();
    if (!encerrado.ok) {
      mostrarErro(encerrado.error);
      setProcessandoMobile(false);
      return;
    }
    const iniciado = await ipcPdv.mobileBridgeIniciar();
    if (iniciado.ok) setMobileBridge(iniciado.data);
    else mostrarErro(iniciado.error);
    setProcessandoMobile(false);
  }

  async function cancelarLeituraMobile() {
    if (leituraMobile) {
      const resultado = await ipcPdv.mobileScanResolver({ scanId: leituraMobile.scanId });
      if (!resultado.ok) mostrarErro(resultado.error);
    }
    setLeituraMobile(null);
  }

  async function confirmarLeituraMobile() {
    if (!leituraMobile || processandoMobile) return;
    setProcessandoMobile(true);
    const leitura = leituraMobile;
    const detalhe = await ipcGestao.produtosDetalhe({ id: leitura.product.id });
    if (!detalhe.ok) {
      mostrarErro(detalhe.error);
      setProcessandoMobile(false);
      return;
    }

    const produto = detalhe.data;
    if (
      produto.nome !== leitura.product.nome ||
      produto.precoVendaCentavos !== leitura.product.precoVendaCentavos ||
      produto.estoqueAtual !== leitura.product.estoqueAtual
    ) {
      setLeituraMobile({
        ...leitura,
        product: {
          ...leitura.product,
          nome: produto.nome,
          precoVendaCentavos: produto.precoVendaCentavos,
          estoqueAtual: produto.estoqueAtual,
        },
      });
      setBanner({
        titulo: 'Dados do produto atualizados',
        mensagem: 'O nome, preço ou estoque mudou desde a leitura. Confira os dados atualizados antes de confirmar.',
      });
      setProcessandoMobile(false);
      return;
    }
    if (!produto.ativo || produto.tipoVenda !== 'G' || produto.plu !== leitura.plu) {
      setBanner({
        titulo: 'Produto não corresponde ao PLU',
        mensagem: 'O cadastro mudou desde a leitura. Faça uma nova captura da etiqueta.',
      });
      setProcessandoMobile(false);
      return;
    }

    const quantidadeNoCarrinho = carrinho
      .filter((item) => item.productId === produto.id)
      .reduce((total, item) => total + item.quantidade, 0);
    const pesoGramas = leitura.weightGrams ?? 0;
    if (produto.estoqueAtual - quantidadeNoCarrinho < pesoGramas) {
      setBanner({
        titulo: 'Estoque insuficiente',
        mensagem: `Estoque disponível: ${Math.max(0, produto.estoqueAtual - quantidadeNoCarrinho)} g. Etiqueta: ${pesoGramas} g.`,
      });
      setProcessandoMobile(false);
      return;
    }

    const liberado = await ipcPdv.mobileScanResolver({ scanId: leitura.scanId });
    if (!liberado.ok) {
      mostrarErro(liberado.error);
      setProcessandoMobile(false);
      return;
    }

    setCarrinho((atual) => adicionarItem(atual, produto, pesoGramas));
    setLeituraMobile(null);
    mostrarToast(`${produto.nome}: ${pesoGramas} g adicionados ao carrinho.`);
    setProcessandoMobile(false);
    focarBusca();
  }

  /* ── Busca ──────────────────────────────────────────────────── */

  /**
   * Busca as sugestões enquanto o operador digita (com atraso).
   *
   * Assim, um Enter já escolhe o item destacado — inclusive o código de barras
   * digitado por USB wedge.
   */
  React.useEffect(() => {
    const termo = busca.trim();
    if (termo.length < 2) {
      setSugestoes([]);
      setTermoSugestoes('');
      return;
    }
    const timer = window.setTimeout(() => {
      void ipcPdv.buscarProduto({ q: termo, limite: 8 }).then((resultado) => {
        if (!resultado.ok) return;
        const barcodeExato = resultado.data.some((produto) => produto.codigoBarras === termo);
        setSugestoes(barcodeExato ? [] : resultado.data.slice(0, 8));
        setTermoSugestoes(termo);
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [busca]);

  async function aoBuscar(termo: string) {
    const limpo = termo.trim();
    if (limpo.length < 2) {
      setSugestoes([]);
      setTermoSugestoes('');
      return;
    }

    const resultado = await ipcPdv.buscarProduto({ q: limpo, limite: 8 });
    if (!resultado.ok) {
      mostrarErro(resultado.error);
      return;
    }

    const encontrados = resultado.data;
    const exatos = encontrados.filter((produto) => produto.codigoBarras === limpo);

    if (exatos.length === 1) {
      adicionarProduto(exatos[0]);
      setBusca('');
      setSugestoes([]);
      setTermoSugestoes('');
      return;
    }
    if (exatos.length > 1) {
      setProdutosBarcodePendentes(exatos);
      setBusca('');
      setSugestoes([]);
      setTermoSugestoes('');
      return;
    }

    setSugestoes(encontrados.slice(0, 8));
    setTermoSugestoes(limpo);
    if (encontrados.length === 0) {
      setBanner({
        titulo: 'Produto não encontrado',
        mensagem: `Nenhum produto para "${limpo}". Confira o código ou o nome.`,
      });
    }
  }

  /* ── Venda ──────────────────────────────────────────────────── */

  async function confirmarVenda() {
    if (carrinho.length === 0 || enviando) return;

    if (formaPagamento === 'FIADO' && !clienteNome.trim()) {
      setBanner({
        titulo: 'Cliente obrigatório',
        mensagem: 'Informe o nome do cliente para registrar venda fiada.',
      });
      return;
    }

    if (formaPagamento === 'DINHEIRO' && recebidoCentavos <= 0) {
      setBanner({
        titulo: 'Valor recebido obrigatório',
        mensagem: 'Informe quanto o cliente entregou antes de confirmar a venda.',
      });
      return;
    }

    if (formaPagamento === 'DINHEIRO' && recebidoCentavos < totalCentavos) {
      setBanner({
        titulo: 'Valor recebido insuficiente',
        mensagem: 'O valor recebido precisa ser igual ou maior que o total da venda.',
      });
      return;
    }

    if (formaPagamento === 'DINHEIRO' && !sessao) {
      setBanner({
        titulo: 'Caixa fechado',
        mensagem: 'Abra o caixa para registrar venda em dinheiro.',
      });
      setModal('caixa');
      return;
    }

    setEnviando(true);
    try {
      // Dinheiro exige o valor digitado; PIX/cartão são liquidados pelo total
      // após confirmação do operador/provedor; fiado registra zero recebido.
      const recebido = formaPagamento === 'DINHEIRO' ? recebidoCentavos : undefined;

      if (vendaEmEdicao) {
        const resultado = await ipcPdv.alterarVenda({
          saleId: vendaEmEdicao.id,
          idempotencyKey: chaveDaTentativa(),
          itens: carrinho.map(paraItemVenda),
          formaPagamento,
          recebidoCentavos: recebido,
          descontoCentavos,
          totalEsperadoCentavos: totalCentavos,
          clienteNome: clienteNome.trim() || undefined,
          clienteTelefone: clienteTelefone.trim() || undefined,
          operador: OPERADOR_PADRAO,
        });

        if (!resultado.ok) {
          mostrarErro(resultado.error);
          return;
        }

        setVendaEmEdicao(null);
        setCarrinho([]);
        setModal('nenhum');
        setDescontoCentavos(0);
        setRecebidoCentavos(0);
        setClienteNome('');
        setClienteTelefone('');
        mostrarToast(`Venda ${resultado.data.numero} alterada.`);
        await recarregarTudo();
        focarBusca();
        return;
      }

      const resultado = await ipcPdv.confirmarVenda({
        idempotencyKey: chaveDaTentativa(),
        itens: carrinho.map(paraItemVenda),
        formaPagamento,
        recebidoCentavos: recebido,
        descontoCentavos,
        totalEsperadoCentavos: totalCentavos,
        clienteNome: clienteNome.trim() || undefined,
        clienteTelefone: clienteTelefone.trim() || undefined,
        operador: OPERADOR_PADRAO,
      });

      if (!resultado.ok) {
        mostrarErro(resultado.error);
        return;
      }

      const venda = resultado.data;
      const itens = await ipcPdv.buscarVenda({ id: venda.id });
      setUltimaVenda(venda);
      setItensUltimaVenda(itens.ok ? itens.data.itens : []);
      setCarrinho([]);
      setIndiceSelecionado(null);
      setDescontoCentavos(0);
      setRecebidoCentavos(0);
      setClienteNome('');
      setClienteTelefone('');
      setModal('cupom');
      mostrarToast(`Venda ${venda.numero} confirmada.`);
      await recarregarTudo();
    } finally {
      setEnviando(false);
    }
  }

  async function recarregarTudo() {
    await Promise.all([carregarProdutos(), carregarCabecalho()]);
  }

  /* ── Alterar / estornar ─────────────────────────────────────── */

  async function abrirModalAlterar() {
    setModal('alterar');
    setCarregando(true);
    const resultado = await ipcPdv.ultimasVendas({ limite: 20 });
    setCarregando(false);
    if (resultado.ok) setVendasRecentes(resultado.data);
  }

  async function reimprimirComprovante(venda: Sale) {
    setCarregando(true);
    const resultado = await ipcPdv.buscarVenda({ id: venda.id });
    setCarregando(false);
    if (!resultado.ok) {
      mostrarErro(resultado.error);
      return;
    }
    setUltimaVenda(resultado.data.venda);
    setItensUltimaVenda(resultado.data.itens);
    setModal('cupom');
  }

  async function carregarVendaParaAlterar(venda: Sale) {
    const resultado = await ipcPdv.buscarVenda({ id: venda.id });
    if (!resultado.ok) {
      mostrarErro(resultado.error);
      return;
    }
    if (resultado.data.venda.status !== 'CONFIRMADA') {
      setBanner({
        titulo: 'Venda não alterável',
        mensagem: `A venda ${venda.numero} está ${resultado.data.venda.status === 'CANCELADA' ? 'cancelada' : 'com estorno parcial'} e não pode ser alterada.`,
      });
      return;
    }

    setVendaEmEdicao(resultado.data.venda);
    setCarrinho(carrinhoComPrecosAtuais(resultado.data.itens, produtos));
    setDescontoCentavos(resultado.data.venda.descontoCentavos);
    setRecebidoCentavos(resultado.data.venda.recebidoCentavos);
    setFormaPagamento(resultado.data.venda.formaPagamento);
    setIndiceSelecionado(null);
    setModal('nenhum');
    focarBusca();
  }

  async function buscarVendaPorNumero(numero: string, destino: 'alterar' | 'estorno') {
    if (!numero.trim()) return;
    setCarregando(true);
    const resultado = await ipcPdv.buscarVenda({ numero: numero.trim() });
    setCarregando(false);

    if (!resultado.ok) {
      mostrarErro(resultado.error);
      return;
    }

    if (destino === 'alterar') {
      await carregarVendaParaAlterar(resultado.data.venda);
    } else {
      setVendaEstorno(resultado.data.venda);
      setItensEstorno(resultado.data.itens);
    }
  }

  async function abrirModalEstorno() {
    setModal('estorno');
    setVendaEstorno(null);
    setItensEstorno([]);
    setCarregando(true);
    const resultado = await ipcPdv.ultimasVendas({ limite: 20 });
    setCarregando(false);
    if (resultado.ok) setVendasRecentes(resultado.data);
  }

  async function cancelarVenda(venda: Sale, motivo: string, devolverEstoque: boolean) {
    setEnviando(true);
    try {
      const resultado = await ipcPdv.cancelarVenda({
        saleId: venda.id,
        idempotencyKey: novaChaveIdempotencia('cancelar'),
        motivo,
        devolverEstoque,
        operador: OPERADOR_PADRAO,
      });
      if (!resultado.ok) {
        mostrarErro(resultado.error);
        return;
      }
      setModal('nenhum');
      setVendaEstorno(null);
      setItensEstorno([]);
      mostrarToast(`Venda ${venda.numero} cancelada. ${devolverEstoque ? 'Estoque reposto.' : 'Estoque mantido baixado.'}`);
      await recarregarTudo();
    } finally {
      setEnviando(false);
    }
  }

  async function estornarItens(
    venda: Sale,
    selecoes: ItemEstornoSelecionado[],
    motivo: string,
    devolverEstoque: boolean
  ) {
    if (selecoes.length === 0) return;
    setEnviando(true);
    try {
      const resultado = await ipcPdv.estornarItens({
        saleId: venda.id,
        idempotencyKey: novaChaveIdempotencia('estornar'),
        itens: selecoes,
        motivo,
        devolverEstoque,
        operador: OPERADOR_PADRAO,
      });
      if (!resultado.ok) {
        mostrarErro(resultado.error);
        return;
      }
      setModal('nenhum');
      setVendaEstorno(null);
      setItensEstorno([]);
      mostrarToast(`Estorno da venda ${venda.numero} registrado. ${devolverEstoque ? 'Estoque reposto.' : 'Estoque mantido baixado.'}`);
      await recarregarTudo();
    } finally {
      setEnviando(false);
    }
  }

  async function abrirCaixa(operador: string, aberturaCentavos: number) {
    setEnviando(true);
    try {
      const resultado = await ipcPdv.abrirCaixa({ operador, aberturaCentavos });
      if (!resultado.ok) {
        mostrarErro(resultado.error);
        return;
      }
      setSessao(resultado.data);
      setModal('nenhum');
      mostrarToast('Caixa aberto.');
    } finally {
      setEnviando(false);
    }
  }

  /* ── Derivados ──────────────────────────────────────────────── */

  const subtotalCentavos = subtotalCarrinho(carrinho);
  const totalCentavos = totalComDesconto(carrinho, descontoCentavos);
  const trocoCentavos = Math.max(
    0,
    (formaPagamento === 'DINHEIRO' ? recebidoCentavos : totalCentavos) - totalCentavos
  );

  const itemEmEdicao =
    indiceSelecionado !== null ? carrinho[indiceSelecionado] : undefined;

  /* ── Render ─────────────────────────────────────────────────── */

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-50 text-[18px] text-slate-900 antialiased">
      <CabecalhoPDV
        nomeLoja={config?.nomeLoja ?? 'Empório Nature'}
        sessao={sessao}
        alertas={alertas}
        relogio={relogio}
        aoAbrirGestao={() => void abrirJanelaGestao()}
        aoAlternarCaixa={() => setModal('caixa')}
        aoVerAlertas={() => void abrirJanelaGestao('alertas')}
        aoVerHistorico={() => void abrirModalAlterar()}
        aoCancelarVenda={() => void abrirModalEstorno()}
      />

      <div className="flex items-center justify-end px-6 pt-3">
        <button
          type="button"
          onClick={() => setMobilePainelAberto((aberto) => !aberto)}
          className="min-h-[42px] rounded-lg border-2 border-sky-700 bg-white px-4 text-sm font-bold text-sky-800 hover:bg-sky-50"
        >
          {mobileBridge?.running ? 'Leitor móvel conectado' : 'Conectar leitor móvel'}
        </button>
      </div>

      {mobilePainelAberto && (
        <section className="mx-6 mt-2 rounded-xl border-2 border-sky-200 bg-sky-50 p-4" aria-label="Conexão do leitor móvel">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold text-slate-900">Leitor de etiquetas pelo celular</h2>
              <p className="text-sm text-slate-700">O celular e o PDV precisam estar na mesma rede Wi-Fi.</p>
            </div>
            <div className="flex gap-2">
              {mobileBridge?.running ? (
                <>
                  {!mobileBridge.paired && !mobileBridge.pairingCode && (
                    <button type="button" disabled={processandoMobile} onClick={() => void renovarPareamentoMobile()} className="min-h-[40px] rounded-lg bg-sky-700 px-3 text-sm font-semibold text-white disabled:opacity-50">Gerar novo código</button>
                  )}
                  <button type="button" disabled={processandoMobile} onClick={() => void pararLeitorMobile()} className="min-h-[40px] rounded-lg border border-rose-300 bg-white px-3 text-sm font-semibold text-rose-700 disabled:opacity-50">Desconectar</button>
                </>
              ) : (
                <button type="button" disabled={processandoMobile} onClick={() => void iniciarLeitorMobile()} className="min-h-[40px] rounded-lg bg-sky-700 px-4 text-sm font-semibold text-white disabled:opacity-50">Iniciar pareamento</button>
              )}
              <button type="button" onClick={() => setMobilePainelAberto(false)} className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700">Fechar</button>
            </div>
          </div>
          {mobileBridge?.running && (
            <div className="mt-3 grid gap-3 text-sm text-slate-800 md:grid-cols-2">
              <div className="rounded-lg bg-white p-3">
                <p className="font-semibold">Escaneie para conectar</p>
                <p className="mb-2 text-xs text-slate-600">No Android, toque em “Escanear QR de conexão” e aponte a câmera para um dos códigos abaixo.</p>
                {mobileQrImages.length > 0 ? (
                  <div className="flex flex-wrap gap-4">
                    {mobileQrImages.map(({ address, dataUrl }) => (
                      <div key={address} className="flex flex-col items-center rounded-lg border border-slate-200 p-2">
                        <img src={dataUrl} alt={`QR Code de conexão para ${address}`} width={180} height={180} />
                        <span className="font-mono text-xs">{address}:{mobileBridge.port}</span>
                      </div>
                    ))}
                  </div>
                ) : <p className="text-amber-800">Nenhum endereço IPv4 privado disponível para gerar o QR Code.</p>}
              </div>
              <div className="rounded-lg bg-white p-3">
                {mobileBridge.pairingCode ? (
                  <>
                    <p className="font-semibold">Código temporário de pareamento (alternativa manual)</p>
                    <p className="font-mono text-2xl font-bold tracking-[0.25em]">{mobileBridge.pairingCode}</p>
                    <p className="text-xs text-slate-600">Expira em 5 minutos. Use o QR Code ou informe o endereço e código manualmente.</p>
                  </>
                ) : mobileBridge.connected ? (
                  <p className="font-semibold text-emerald-800">Celular conectado e respondendo ao ping/pong. Aguardando leitura de etiqueta.</p>
                ) : mobileBridge.paired ? (
                  <p className="font-semibold text-amber-800">Celular pareado, mas sem heartbeat recente. Verifique o Wi-Fi ou abra o aplicativo no celular.</p>
                ) : (
                  <p className="text-amber-800">Código expirado ou sessão encerrada. Gere um novo código para conectar o celular.</p>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {leituraMobile && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="mobile-scan-title" className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="mobile-scan-title" className="text-xl font-bold text-slate-900">Conferir etiqueta lida</h2>
            <p className="mt-1 text-sm text-slate-600">Confira o produto e a gramatura antes de adicionar ao carrinho.</p>
            <div className="mt-4 space-y-3 rounded-xl bg-slate-50 p-4">
              <div><p className="text-xs uppercase text-slate-500">Produto</p><p className="text-lg font-bold">{leituraMobile.product.nome}</p></div>
              <div className="grid grid-cols-2 gap-3">
                <div><p className="text-xs uppercase text-slate-500">PLU</p><p className="font-mono text-lg font-semibold">{leituraMobile.plu}</p></div>
                <div><p className="text-xs uppercase text-slate-500">Peso da etiqueta</p><p className="text-lg font-bold">{(leituraMobile.weightGrams ?? 0).toLocaleString('pt-BR')} g</p></div>
                <div><p className="text-xs uppercase text-slate-500">Preço cadastrado</p><p className="font-semibold">{(leituraMobile.product.precoVendaCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}/kg</p></div>
                <div><p className="text-xs uppercase text-slate-500">Total calculado no PDV</p><p className="text-lg font-bold text-emerald-800">{(precoGramasParaCentavos(leituraMobile.weightGrams ?? 0, leituraMobile.product.precoVendaCentavos) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</p></div>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" disabled={processandoMobile} onClick={() => void cancelarLeituraMobile()} className="min-h-[46px] rounded-lg border-2 border-slate-300 px-5 font-semibold text-slate-700 disabled:opacity-50">Cancelar leitura</button>
              <button type="button" disabled={processandoMobile} onClick={() => void confirmarLeituraMobile()} className="min-h-[46px] rounded-lg bg-emerald-700 px-5 font-bold text-white disabled:opacity-50">{processandoMobile ? 'Aguarde...' : 'Confirmar e adicionar'}</button>
            </div>
          </section>
        </div>
      )}

      {banner && (
        <div className="px-6 pt-4">
          <Banner
            titulo={banner.titulo}
            mensagem={banner.mensagem}
            onFechar={() => setBanner(null)}
          />
        </div>
      )}

      {/* Aviso não intrusivo de alertas (Spec 04 §3): nunca modal durante a venda. */}
      {!banner && avisoAlertas && (
        <div className="px-6 pt-4">
          <Banner
            tom="aviso"
            titulo="Alertas"
            mensagem={avisoAlertas}
            onFechar={() => setAvisoAlertas(null)}
          />
        </div>
      )}

      {produtosBarcodePendentes.length > 1 && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="barcode-escolha-titulo" className="w-full max-w-xl rounded-2xl bg-white p-6 shadow-2xl">
            <h2 id="barcode-escolha-titulo" className="text-xl font-bold text-slate-900">Escolha o produto</h2>
            <p className="mt-1 text-sm text-slate-600">Este código está associado a mais de um produto da mesma marca. Selecione a variante correta.</p>
            <div className="mt-4 flex flex-col gap-2">
              {produtosBarcodePendentes.map((produto) => (
                <button key={produto.id} type="button" onClick={() => { setProdutosBarcodePendentes([]); adicionarProduto(produto); }} className="flex min-h-[64px] items-center justify-between gap-4 rounded-xl border-2 border-slate-200 px-4 py-3 text-left hover:border-emerald-600 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-300">
                  <span className="min-w-0"><span className="block font-semibold text-slate-900">{produto.nome}</span><span className="block text-sm text-slate-500">{produto.marcaNome || 'Sem marca'} · {produto.tipoVenda === 'G' ? 'Granel (preço/kg)' : 'Unidade'}</span></span>
                  <span className="shrink-0 font-bold tabular-nums text-slate-900">{(produto.precoVendaCentavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}{produto.tipoVenda === 'G' ? '/kg' : ''}</span>
                </button>
              ))}
            </div>
            <div className="mt-5 flex justify-end"><button type="button" onClick={() => setProdutosBarcodePendentes([])} className="min-h-[44px] rounded-lg border-2 border-slate-300 px-5 font-semibold text-slate-700">Cancelar</button></div>
          </section>
        </div>
      )}

      <main className="flex min-h-0 flex-1 overflow-hidden">
        {/* Coluna esquerda: busca + grade */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden p-6">
          <BarraBusca
            valor={busca}
            aoMudar={(valor) => {
              setBusca(valor);
              if (valor.trim().length < 2) setSugestoes([]);
            }}
            aoEnviar={(termo) => void aoBuscar(termo)}
            sugestoes={sugestoes}
            termoSugestoes={termoSugestoes}
            aoEscolherSugestao={(produto) => {
              setSugestoes([]);
              setTermoSugestoes('');
              setBusca('');
              adicionarProduto(produto);
            }}
            aoFocarBusca={focarBusca}
            refInputExterno={refBusca}
            mensagem={
              vendaEmEdicao
                ? `Alterando a venda ${vendaEmEdicao.numero}: ajuste o carrinho e salve com F2.`
                : undefined
            }
          />

          <div className="mt-5 min-h-0 flex-1 overflow-y-auto pr-1">
            <GradeProdutos
              produtos={produtos}
              validadeLote={validadeLote}
              aoEscolher={adicionarProduto}
            />
          </div>
        </div>

        {/* Coluna direita: carrinho (≈40%) */}
        <div className="w-[40%] min-w-[420px] shrink-0">
          <PainelCarrinho
            carrinho={carrinho}
            indiceSelecionado={indiceSelecionado}
            aoSelecionar={setIndiceSelecionado}
            aoAlterarQuantidade={(indice, quantidade) =>
              setCarrinho((atual) => definirQuantidade(atual, indice, quantidade))
            }
            aoEditarGramas={(indice) => {
              const item = carrinho[indice];
              const produto = produtos.find((p) => p.id === item.productId);
              if (!produto) return;
              setEstadoGramas({ produto, indice });
              setModal('gramas');
            }}
            aoRemover={(indice) =>
              setCarrinho((atual) => removerItem(atual, indice))
            }
            formaPagamento={formaPagamento}
            aoMudarFormaPagamento={(forma) => {
              setFormaPagamento(forma);
              if (forma !== 'DINHEIRO') setRecebidoCentavos(0);
            }}
            descontoCentavos={descontoCentavos}
            aoMudarDesconto={setDescontoCentavos}
            recebidoCentavos={recebidoCentavos}
            aoMudarRecebido={setRecebidoCentavos}
            subtotalCentavos={subtotalCentavos}
            totalCentavos={totalCentavos}
            trocoCentavos={trocoCentavos}
            clienteNome={clienteNome}
            aoMudarClienteNome={setClienteNome}
            clienteTelefone={clienteTelefone}
            aoMudarClienteTelefone={setClienteTelefone}
            aoConfirmar={() => void confirmarVenda()}
            aoAbrirCaixa={() => setModal('caixa')}
            enviando={enviando}
            caixaAberto={Boolean(sessao)}
            modoEdicao={Boolean(vendaEmEdicao)}
            numeroVendaEmEdicao={vendaEmEdicao?.numero}
            totalVendaOriginal={vendaEmEdicao?.totalCentavos}
            aoCancelarEdicao={() => {
              setVendaEmEdicao(null);
              setCarrinho([]);
              setDescontoCentavos(0);
              setRecebidoCentavos(0);
              focarBusca();
            }}
          />
        </div>
      </main>

      {/* Modais */}
      <ModalGramas
        aberto={modal === 'gramas' && estadoGramas !== null}
        nomeProduto={estadoGramas?.produto.nome ?? ''}
        precoKgCentavos={estadoGramas?.produto.precoVendaCentavos ?? 0}
        valorInicial={itemEmEdicao?.quantidade ?? 0}
        onConfirmar={confirmarGramas}
        onCancelar={() => {
          setEstadoGramas(null);
          setModal('nenhum');
        }}
      />

      <ModalCupom
        aberto={modal === 'cupom'}
        venda={ultimaVenda ?? undefined}
        itens={itensUltimaVenda}
        config={config}
        onFechar={() => {
          setModal('nenhum');
          setUltimaVenda(null);
          setItensUltimaVenda([]);
          focarBusca();
        }}
        aoImprimir={() => void imprimirCupom()}
      />

      <ModalAlterar
        aberto={modal === 'alterar'}
        vendas={vendasRecentes}
        carregando={carregando}
        onFechar={() => setModal('nenhum')}
        aoBuscarPorNumero={(numero) => void buscarVendaPorNumero(numero, 'alterar')}
        aoEscolherVenda={(venda) => void carregarVendaParaAlterar(venda)}
        aoReimprimir={(venda) => void reimprimirComprovante(venda)}
      />

      <ModalEstorno
        aberto={modal === 'estorno'}
        venda={vendaEstorno ?? undefined}
        vendasRecentes={vendasRecentes}
        itens={itensEstorno}
        carregando={carregando}
        onFechar={() => setModal('nenhum')}
        aoBuscarPorNumero={(numero) => void buscarVendaPorNumero(numero, 'estorno')}
        aoSelecionarVenda={(venda) => void buscarVendaPorNumero(venda.numero, 'estorno')}
        aoCancelarVenda={(venda, motivo, devolverEstoque) => void cancelarVenda(venda, motivo, devolverEstoque)}
        aoEstornarItens={(venda, selecoes, motivo, devolverEstoque) =>
          void estornarItens(venda, selecoes, motivo, devolverEstoque)
        }
        aoAbrirCaixa={() => setModal('caixa')}
        caixaAberto={Boolean(sessao)}
      />

      <ModalAbrirCaixa
        aberto={modal === 'caixa'}
        onFechar={() => setModal('nenhum')}
        aoAbrir={(operador, valor) => void abrirCaixa(operador, valor)}
      />

      <ToastArea toasts={toasts} onFechar={(id) => setToasts((atuais) => atuais.filter((t) => t.id !== id))} />

      {alertas.total > 0 && (
        <div className="pointer-events-none fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-xl border-2 border-amber-300 bg-amber-50 px-3 py-2 text-[16px] font-semibold text-amber-900">
          <AlertTriangle className="h-5 w-5" aria-hidden="true" />
          {alertas.total} alerta(s)
        </div>
      )}
    </div>
  );
};
