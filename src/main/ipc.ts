/**
 * Handlers de IPC (Spec 02 — §8).
 *
 * Regras:
 * - Todo payload do renderer é `unknown` e passa por um parser explícito
 *   (`src/main/ipc-validators.ts`). Nada de `as any` cego.
 * - Handlers de escrita chamam serviços que já rodam em `withTransaction`.
 * - Após uma escrita bem-sucedida, as janelas são avisadas via
 *   `event:data-changed` (comunicação entre janelas só por SQLite + evento).
 */

import { ipcMain, shell } from 'electron';
import type { CartItem } from '../types';
import type { PDVItemVenda, GestaoWhatsappStatus } from '../ipc-contract';
import {
  confirmarVenda,
  alterarVenda,
  cancelarVenda,
  estornarItens,
  getSaleById,
  getSaleByNumero,
  listSales,
  listSaleItems,
} from './services/sales';
import {
  listProducts,
  listCategorias,
  createCategory,
  listAllBatches,
  getProductById,
  getProductsByBarcode,
  listBrands,
  createBrand,
  saveProduct,
  desativarProduct,
  listBatchesForProduct,
  createBatch,
  entradaEstoque,
  entradaEstoqueMultipla,
  getStockMovements,
  saidaEstoque,
  editarSaidaEstoque,
  listarHistoricoEstoque,
  type SaveProductInput,
} from './services/products';
import {
  abrirCaixa,
  fecharCaixa,
  adicionarMovimentoCaixa,
  getSessaoAtual,
  listSessoes,
  getMovimentoCaixa,
} from './services/cash';
import {
  listFinanceiro,
  salvarFinanceiro,
  quitarFinanceiro,
  cancelarFinanceiro,
  getResumoFinanceiro,
  listProximasMovimentacoes,
} from './services/finance';
import { listarRelatorioVendas } from './services/relatorios';
import {
  getConfig,
  saveConfig,
  getConfigWhatsApp,
  getCredenciaisWhatsApp,
  saveConfigWhatsApp,
} from './services/config';
import {
  gerarAlertas,
  listarAlertas,
  getAlertaResumo,
  listOutbox,
  obterOutboxPorId,
  contarOutbox,
  claimProximoOutbox,
  marcarOutboxEnviado,
  marcarOutboxFalha,
  reenviarOutbox,
  proximaTentativaBackoff,
  resolverAlerta,
} from './services/alertas';
import { construirLinkWhatsApp, tipoProviderWhatsApp } from './whatsapp';
import { estaOnline, iniciarWorkerOutbox, processarOutboxAgora } from './workers/outbox-worker';
import { criarBackup } from './db/backup';
import { startMobileBridge, stopMobileBridge, getMobileBridgeStatus, resolveMobileScan, acknowledgeMobileScanReceived } from './mobile/mobile-bridge';
import { notificarDataChanged, type EntidadeAlterada } from './events';
import { ok, fail } from '../lib/result';
import type { Result } from '../lib/result';
import {
  PayloadInvalidoError,
  exigirObjeto,
  textoObrigatorio,
  textoOpcional,
  inteiroObrigatorio,
  inteiroOpcional,
  booleanoOpcional,
  enumObrigatorio,
  enumOpcional,
  arrayObrigatorio,
  dataISO,
  dataISOOpcional,
  type Objeto,
} from './ipc-validators';

const FORMAS_PAGAMENTO = ['DINHEIRO', 'PIX', 'CARTAO', 'FIADO'] as const;
const TIPOS_VENDA = ['UN', 'G'] as const;

/** Handler de canal: recebe payload `unknown` e devolve Result (nunca lança). */
type HandlerFn = (payload: unknown) => Promise<unknown> | unknown;

/**
 * Executa um handler convertendo erros de validação em `Result` com
 * code VALIDACAO e demais erros em INTERNO (sem vazar stack/payload).
 */
async function executar(handler: HandlerFn, payload: unknown): Promise<unknown> {
  try {
    return await handler(payload);
  } catch (error: unknown) {
    if (error instanceof PayloadInvalidoError) {
      return fail('VALIDACAO', error.message);
    }
    const mensagem =
      error instanceof Error ? error.message : 'Erro interno do servidor';
    return fail('INTERNO', mensagem);
  }
}

/* ── Parsers de payload ───────────────────────────────────────── */

/**
 * Parser do item de venda enviado pelo renderer (Spec 03 §3).
 *
 * O renderer envia apenas `{productId, quantidade, tipoVenda}`: preço, custo
 * e total NUNCA vêm do renderer. Este parser valida o formato; o preço é
 * resolvido no servidor (catálogo), dentro da transação da venda.
 */
function parseItemVenda(valor: unknown, indice: number): PDVItemVenda {
  const obj = exigirObjeto(valor, `itens[${indice}]`);
  return {
    productId: textoObrigatorio(obj, 'productId', { max: 100 }),
    quantidade: inteiroObrigatorio(obj, 'quantidade', { min: 1 }),
    tipoVenda: enumObrigatorio(obj, 'tipoVenda', TIPOS_VENDA),
  };
}

/**
 * Converte o item mínimo em `CartItem` para o serviço do core.
 *
 * Os valores de preço são preenchidos com o **catálogo do servidor** (nunca
 * com o que o renderer enviou) e o serviço recalcula o total de qualquer
 * forma — a duplicidade é proposital: a única fonte de verdade é o servidor.
 */
function paraCartItemDoServico(item: PDVItemVenda): CartItem {
  const produto = getProductById(item.productId);
  return {
    productId: item.productId,
    productName: produto?.nome ?? '',
    tipoVenda: item.tipoVenda,
    quantidade: item.quantidade,
    precoCentavos: produto?.precoVendaCentavos ?? 0,
    custoCentavos: produto?.custoCentavos ?? 0,
    totalCentavos: 0,
  };
}

function parseItensVenda(obj: Objeto): CartItem[] {
  return arrayObrigatorio(obj, 'itens', parseItemVenda, 500).map(paraCartItemDoServico);
}

function parseProduto(obj: Objeto): SaveProductInput {
  const tipoVenda = enumObrigatorio(obj, 'tipoVenda', TIPOS_VENDA);
  return {
    id: textoOpcional(obj, 'id', { max: 100 }),
    nome: textoObrigatorio(obj, 'nome', { max: 200 }),
    categoriaId: textoOpcional(obj, 'categoriaId', { max: 100 }),
    codigoBarras: textoObrigatorio(obj, 'codigoBarras', { max: 100 }),
    marcaId: textoOpcional(obj, 'marcaId', { max: 100 }),
    plu: textoOpcional(obj, 'plu', { max: 20 }),
    tipoVenda,
    precoVendaCentavos: inteiroObrigatorio(obj, 'precoVendaCentavos', { min: 0 }),
    custoCentavos: inteiroOpcional(obj, 'custoCentavos', { min: 0 }),
    estoqueAtual: inteiroOpcional(obj, 'estoqueAtual', { min: 0 }),
    estoqueMinimo: inteiroObrigatorio(obj, 'estoqueMinimo', { min: 1 }),
    alertaValidadeDias: inteiroOpcional(obj, 'alertaValidadeDias', { min: 0 }),
    ativo: booleanoOpcional(obj, 'ativo'),
  };
}

/**
 * Texto opcional "cru": distingue campo ausente (`undefined` = manter o valor
 * atual) de string vazia (`''` = limpar o valor).
 *
 * Usado na config do WhatsApp (token em branco = manter, phone_number_id em
 * branco = limpar).
 */
function textoOpcionalBruto(obj: Objeto, chave: string, max: number): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(obj, chave)) return undefined;
  const valor = obj[chave];
  if (valor === undefined || valor === null) return undefined;
  if (typeof valor !== 'string') {
    throw new PayloadInvalidoError(`${chave} deve ser texto`);
  }
  const trimmed = valor.trim();
  if (trimmed.length > max) {
    throw new PayloadInvalidoError(`${chave} excede o limite de ${max} caracteres`);
  }
  return trimmed;
}

/** Booleano obrigatório (o validador só oferece o opcional). */
function booleanoObrigatorioLocal(obj: Objeto, chave: string): boolean {
  const valor = booleanoOpcional(obj, chave);
  if (valor === undefined) {
    throw new PayloadInvalidoError(`${chave} é obrigatório (verdadeiro/falso)`);
  }
  return valor;
}

/* ── Registro dos handlers ────────────────────────────────────── */

export function registerIpcHandlers(): void {
  const handlers: Record<string, HandlerFn> = {
    // ── Leitor móvel (LAN; credenciais temporárias mantidas apenas em memória) ──
    'pdv:mobile:iniciar': async () => ok(await startMobileBridge()),
    'pdv:mobile:parar': async () => ok(await stopMobileBridge()),
    'pdv:mobile:status': () => ok(getMobileBridgeStatus()),
    'pdv:mobile:recebida': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'mobileScanRecebida');
      const acknowledged = acknowledgeMobileScanReceived(textoObrigatorio(obj, 'scanId', { max: 36 }));
      return acknowledged ? ok(undefined) : fail('NAO_ENCONTRADO', 'Leitura m?vel pendente n?o encontrada.');
    },
    'pdv:mobile:resolver': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'mobileScanResolver');
      const resolved = resolveMobileScan(textoObrigatorio(obj, 'scanId', { max: 36 }));
      return resolved ? ok(undefined) : fail('NAO_ENCONTRADO', 'Leitura móvel pendente não encontrada.');
    },

    // ── PDV ──
    'pdv:buscarProduto': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'busca');
      const q = textoObrigatorio(obj, 'q', { max: 200 });
      const limite = inteiroOpcional(obj, 'limite', { min: 1, max: 100 }) ?? 20;
      if (q.length < 2) return ok([]);

      const porBarcode = getProductsByBarcode(q);
      const resultados = [...porBarcode];
      const porNome = listProducts({ busca: q, ativo: true }).slice(0, limite);
      for (const p of porNome) {
        if (!resultados.find((r) => r.id === p.id)) resultados.push(p);
      }
      return porBarcode.length > 0 ? ok(porBarcode) : ok(resultados.slice(0, limite));
    },

    'pdv:produtosAtivos': () => ok(listProducts({ ativo: true })),

    'pdv:confirmarVenda': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'confirmarVenda');
      const resultado = confirmarVenda({
        idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }),
        itens: parseItensVenda(obj),
        formaPagamento: enumObrigatorio(obj, 'formaPagamento', FORMAS_PAGAMENTO),
        recebidoCentavos: inteiroOpcional(obj, 'recebidoCentavos', { min: 0 }),
        clienteNome: textoOpcional(obj, 'clienteNome', { max: 200 }),
        clienteTelefone: textoOpcional(obj, 'clienteTelefone', { max: 40 }),
        descontoCentavos: inteiroOpcional(obj, 'descontoCentavos', { min: 0 }),
        totalEsperadoCentavos: inteiroOpcional(obj, 'totalEsperadoCentavos', { min: 0 }),
        operador: textoObrigatorio(obj, 'operador', { max: 100 }),
      });
      if (resultado.ok) {
        notificarDataChanged(['vendas', 'estoque', 'produtos', 'caixa', 'financeiro']);
      }
      return resultado;
    },

    'pdv:alterarVenda': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'alterarVenda');
      const resultado = alterarVenda({
        saleId: textoObrigatorio(obj, 'saleId', { max: 100 }),
        idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }),
        itens: parseItensVenda(obj),
        formaPagamento: enumObrigatorio(obj, 'formaPagamento', FORMAS_PAGAMENTO),
        recebidoCentavos: inteiroOpcional(obj, 'recebidoCentavos', { min: 0 }),
        descontoCentavos: inteiroOpcional(obj, 'descontoCentavos', { min: 0 }),
        totalEsperadoCentavos: inteiroOpcional(obj, 'totalEsperadoCentavos', { min: 0 }),
        clienteNome: textoOpcional(obj, 'clienteNome', { max: 200 }),
        clienteTelefone: textoOpcional(obj, 'clienteTelefone', { max: 40 }),
        operador: textoObrigatorio(obj, 'operador', { max: 100 }),
      });
      if (resultado.ok) {
        notificarDataChanged(['vendas', 'estoque', 'caixa', 'financeiro']);
      }
      return resultado;
    },

    'pdv:cancelarVenda': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'cancelarVenda');
      const resultado = cancelarVenda({
        saleId: textoObrigatorio(obj, 'saleId', { max: 100 }),
        idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }),
        motivo: textoObrigatorio(obj, 'motivo', { max: 500 }),
        devolverEstoque: booleanoObrigatorioLocal(obj, 'devolverEstoque'),
        operador: textoObrigatorio(obj, 'operador', { max: 100 }),
      });
      if (resultado.ok) {
        notificarDataChanged(['vendas', 'estoque', 'caixa', 'financeiro']);
      }
      return resultado;
    },

    'pdv:estornarItens': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'estornarItens');
      const resultado = estornarItens({
        saleId: textoObrigatorio(obj, 'saleId', { max: 100 }),
        idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }),
        devolverEstoque: booleanoObrigatorioLocal(obj, 'devolverEstoque'),
        itens: arrayObrigatorio(
          obj,
          'itens',
          (valor, indice) => {
            const item = exigirObjeto(valor, `itens[${indice}]`);
            return {
              saleItemId: textoObrigatorio(item, 'saleItemId', { max: 100 }),
              quantidade: inteiroObrigatorio(item, 'quantidade', { min: 1 }),
            };
          },
          500
        ),
        motivo: textoObrigatorio(obj, 'motivo', { max: 500 }),
        operador: textoObrigatorio(obj, 'operador', { max: 100 }),
      });
      if (resultado.ok) {
        notificarDataChanged(['vendas', 'estoque', 'caixa', 'financeiro']);
      }
      return resultado;
    },

    'pdv:ultimasVendas': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'ultimasVendas');
      const limite = inteiroOpcional(obj, 'limite', { min: 1, max: 200 }) ?? 20;
      return ok(listSales(limite));
    },

    'pdv:alertasResumo': () => ok(getAlertaResumo()),

    'pdv:sessaoAtual': () => ok(getSessaoAtual()),

    'pdv:abrirCaixa': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'abrirCaixa');
      const resultado = abrirCaixa({
        operador: textoObrigatorio(obj, 'operador', { max: 100 }),
        aberturaCentavos: inteiroObrigatorio(obj, 'aberturaCentavos', { min: 0 }),
      });
      if (resultado.ok) notificarDataChanged(['caixa']);
      return resultado;
    },

    'pdv:fecharCaixa': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'fecharCaixa');
      const resultado = fecharCaixa({
        fechamentoCentavos: inteiroObrigatorio(obj, 'fechamentoCentavos', { min: 0 }),
        diferencaCentavos: inteiroObrigatorio(obj, 'diferencaCentavos'),
        observacao: textoOpcional(obj, 'observacao', { max: 500 }),
        operador: textoObrigatorio(obj, 'operador', { max: 100 }),
      });
      if (resultado.ok) notificarDataChanged(['caixa']);
      return resultado;
    },

    'pdv:movimentoCaixa': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'movimentoCaixa');
      const sessionId = textoObrigatorio(obj, 'sessionId', { max: 100 });
      return ok(getMovimentoCaixa(sessionId));
    },

    'pdv:movimentoCaixaAdicionar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'movimentoCaixa');
      const resultado = adicionarMovimentoCaixa({
        tipo: enumObrigatorio(obj, 'tipo', ['SANGRIA', 'SUPRIMENTO'] as const),
        valorCentavos: inteiroObrigatorio(obj, 'valorCentavos', { min: 1 }),
        motivo: textoObrigatorio(obj, 'motivo', { max: 500 }),
        operador: textoObrigatorio(obj, 'operador', { max: 100 }),
      });
      if (resultado.ok) notificarDataChanged(['caixa']);
      return resultado;
    },

    'pdv:buscarVenda': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'buscarVenda');
      const id = textoOpcional(obj, 'id', { max: 100 });
      const numero = textoOpcional(obj, 'numero', { max: 40 });
      const venda = id ? getSaleById(id) : numero ? getSaleByNumero(numero) : undefined;
      if (!venda) return fail('NAO_ENCONTRADO', 'Venda não encontrada');
      return ok({ venda, itens: listSaleItems(venda.id) });
    },

    'pdv:resumoFinanceiro': () => ok(getResumoFinanceiro()),
    'pdv:proximasMovimentacoes': () => ok(listProximasMovimentacoes(7)),
    'pdv:sessoesCaixa': () => ok(listSessoes()),

    'pdv:lotes:produto': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'lotes:produto');
      const productId = textoObrigatorio(obj, 'productId', { max: 100 });
      return ok(listBatchesForProduct(productId));
    },

    // ── Gestão ──
    'gestao:produtos:listar': () => ok(listProducts()),

    'gestao:produtos:buscar': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'produtos:buscar');
      return ok(
        listProducts({
          busca: textoOpcional(obj, 'busca', { max: 200 }),
          categoriaId: textoOpcional(obj, 'categoriaId', { max: 100 }),
          ativo: booleanoOpcional(obj, 'ativo'),
          estoqueBaixo: booleanoOpcional(obj, 'estoqueBaixo'),
        })
      );
    },

    'gestao:categorias:listar': () => ok(listCategorias()),

    'gestao:marcas:listar': () => ok(listBrands()),

    'gestao:marcas:criar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'marcas:criar');
      return createBrand(textoObrigatorio(obj, 'nome', { max: 100 }));
    },

    'gestao:categorias:criar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'categorias:criar');
      const resultado = createCategory(textoObrigatorio(obj, 'nome', { max: 100 }));
      if (resultado.ok) notificarDataChanged(['produtos']);
      return resultado;
    },

    'gestao:relatorios:vendas': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'relatorios:vendas');
      const dias = inteiroOpcional(obj, 'dias', { min: 1, max: 365 }) ?? 7;
      return ok(listarRelatorioVendas(dias));
    },

    'gestao:produtos:salvar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'produtos:salvar');
      const produto = exigirObjeto(obj.product ?? {}, 'produto');
      const ator = textoObrigatorio(obj, 'ator', { max: 100 });
      const resultado = saveProduct(parseProduto(produto), ator);
      if (resultado.ok) notificarDataChanged(['produtos']);
      return resultado;
    },

    'gestao:produtos:desativar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'produtos:desativar');
      const resultado = desativarProduct(
        textoObrigatorio(obj, 'id', { max: 100 }),
        textoObrigatorio(obj, 'ator', { max: 100 })
      );
      if (resultado.ok) notificarDataChanged(['produtos']);
      return resultado;
    },

    'gestao:produtos:detalhe': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'produtos:detalhe');
      const produto = getProductById(textoObrigatorio(obj, 'id', { max: 100 }));
      if (!produto) return fail('NAO_ENCONTRADO', 'Produto não encontrado');
      return ok(produto);
    },

    'gestao:lotes:listar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'lotes:listar');
      return ok(listBatchesForProduct(textoObrigatorio(obj, 'productId', { max: 100 })));
    },

    'gestao:lotes:listarTodos': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'lotes:listarTodos');
      return ok(listAllBatches(inteiroOpcional(obj, 'vencendoDias', { min: 0, max: 365 })));
    },

    'gestao:lotes:criar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'lotes:criar');
      const resultado = createBatch(
        {
          productId: textoObrigatorio(obj, 'productId', { max: 100 }),
          codigoLote: textoObrigatorio(obj, 'codigoLote', { max: 100 }),
          quantidade: inteiroObrigatorio(obj, 'quantidade', { min: 1 }),
          validade: dataISOOpcional(obj, 'validade'),
          custoCentavos: inteiroOpcional(obj, 'custoCentavos', { min: 0 }),
        },
        textoObrigatorio(obj, 'ator', { max: 100 })
      );
      if (resultado.ok) notificarDataChanged(['lotes', 'estoque', 'produtos']);
      return resultado;
    },

    'gestao:estoque:entrada': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'estoque:entrada');
      const resultado = entradaEstoque(
        {
          productId: textoObrigatorio(obj, 'productId', { max: 100 }),
          quantidade: inteiroObrigatorio(obj, 'quantidade', { min: 1 }),
          loteId: textoOpcional(obj, 'loteId', { max: 100 }),
          codigoLote: textoOpcional(obj, 'codigoLote', { max: 100 }),
          validade: dataISOOpcional(obj, 'validade'),
          custoCentavos: inteiroOpcional(obj, 'custoCentavos', { min: 0 }),
          idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }),
        },
        textoObrigatorio(obj, 'ator', { max: 100 })
      );
      if (resultado.ok) notificarDataChanged(['estoque', 'produtos', 'lotes']);
      return resultado;
    },

    'gestao:estoque:entradaMultipla': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'estoque:entradaMultipla');
      const itens = arrayObrigatorio(obj, 'itens', (valor, indice) => {
        const item = exigirObjeto(valor, 'itens[' + indice + ']');
        return {
          productId: textoObrigatorio(item, 'productId', { max: 100 }),
          quantidade: inteiroObrigatorio(item, 'quantidade', { min: 1 }),
          validade: dataISOOpcional(item, 'validade'),
          custoCentavos: inteiroOpcional(item, 'custoCentavos', { min: 0 }),
        };
      }, 100);
      const resultado = entradaEstoqueMultipla({ itens, idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }) }, textoObrigatorio(obj, 'ator', { max: 100 }));
      if (resultado.ok) notificarDataChanged(['estoque', 'produtos', 'lotes', 'alertas']);
      return resultado;
    },

    'gestao:estoque:saida': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'estoque:saida');
      const resultado = saidaEstoque({
        productId: textoObrigatorio(obj, 'productId', { max: 100 }),
        quantidade: inteiroObrigatorio(obj, 'quantidade', { min: 1 }),
        modo: enumObrigatorio(obj, 'modo', ['AUTOMATICO', 'MANUAL'] as const),
        motivo: enumObrigatorio(obj, 'motivo', ['CONSUMO_INTERNO', 'PERDA', 'AVARIA', 'VENCIMENTO', 'OUTROS'] as const),
        loteId: textoOpcional(obj, 'loteId', { max: 100 }),
        observacao: textoOpcional(obj, 'observacao', { max: 500 }),
        idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }),
      }, textoObrigatorio(obj, 'ator', { max: 100 }));
      if (resultado.ok) notificarDataChanged(['estoque', 'produtos', 'lotes', 'alertas']);
      return resultado;
    },

    'gestao:estoque:editarSaida': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'estoque:editarSaida');
      const resultado = editarSaidaEstoque({
        movimentoId: inteiroObrigatorio(obj, 'movimentoId', { min: 1 }),
        productId: textoObrigatorio(obj, 'productId', { max: 100 }),
        quantidade: inteiroObrigatorio(obj, 'quantidade', { min: 1 }),
        motivo: enumObrigatorio(obj, 'motivo', ['CONSUMO_INTERNO', 'PERDA', 'AVARIA', 'VENCIMENTO', 'OUTROS'] as const),
        loteId: textoOpcional(obj, 'loteId', { max: 100 }),
        observacao: textoOpcional(obj, 'observacao', { max: 500 }),
      }, textoObrigatorio(obj, 'ator', { max: 100 }));
      if (resultado.ok) notificarDataChanged(['estoque', 'produtos', 'lotes', 'alertas']);
      return resultado;
    },

    'gestao:estoque:historico': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'estoque:historico');
      return ok(listarHistoricoEstoque({
        productId: textoOpcional(obj, 'productId', { max: 100 }),
        tipo: enumOpcional(obj, 'tipo', ['ENTRADA', 'VENDA', 'ESTORNO', 'AJUSTE', 'PERDA'] as const),
        limite: inteiroOpcional(obj, 'limite', { min: 1, max: 500 }) ?? 100,
      }));
    },

    'gestao:estoque:movimentos': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'estoque:movimentos');
      const productId = textoObrigatorio(obj, 'productId', { max: 100 });
      const limite = inteiroOpcional(obj, 'limite', { min: 1, max: 500 }) ?? 50;
      return ok(getStockMovements(productId, limite));
    },

    'gestao:financeiro:listar': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'financeiro:listar');
      return ok(
        listFinanceiro({
          tipo: enumOpcional(obj, 'tipo', ['PAGAR', 'RECEBER'] as const),
          status: enumOpcional(obj, 'status', ['ABERTA', 'QUITADA', 'CANCELADA'] as const),
        })
      );
    },

    'gestao:financeiro:salvar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'financeiro:salvar');
      const resultado = salvarFinanceiro({
        tipo: enumObrigatorio(obj, 'tipo', ['PAGAR', 'RECEBER'] as const),
        descricao: textoObrigatorio(obj, 'descricao', { max: 200 }),
        categoria: textoOpcional(obj, 'categoria', { max: 100 }),
        contraparte: textoOpcional(obj, 'contraparte', { max: 200 }),
        valorCentavos: inteiroObrigatorio(obj, 'valorCentavos', { min: 1 }),
        vencimento: dataISO(obj.vencimento, 'vencimento'),
        idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }),
      });
      if (resultado.ok) notificarDataChanged(['financeiro']);
      return resultado;
    },

    'gestao:financeiro:quitar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'financeiro:quitar');
      const resultado = quitarFinanceiro({
        id: textoObrigatorio(obj, 'id', { max: 100 }),
        idempotencyKey: textoObrigatorio(obj, 'idempotencyKey', { max: 200 }),
        valorCentavos: inteiroObrigatorio(obj, 'valorCentavos', { min: 0 }),
        formaPagamento: enumOpcional(obj, 'formaPagamento', [
          'DINHEIRO',
          'PIX',
          'CARTAO',
        ] as const),
        operador: textoObrigatorio(obj, 'operador', { max: 100 }),
      });
      if (resultado.ok) notificarDataChanged(['financeiro', 'caixa']);
      return resultado;
    },

    'gestao:financeiro:cancelar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'financeiro:cancelar');
      const resultado = cancelarFinanceiro(
        textoObrigatorio(obj, 'id', { max: 100 }),
        textoObrigatorio(obj, 'motivo', { max: 500 }),
        textoObrigatorio(obj, 'ator', { max: 100 })
      );
      if (resultado.ok) notificarDataChanged(['financeiro']);
      return resultado;
    },

    'gestao:financeiro:resumo': () => ok(getResumoFinanceiro()),

    'gestao:financeiro:proximas': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'financeiro:proximas');
      const dias = inteiroOpcional(obj, 'dias', { min: 1, max: 90 }) ?? 7;
      return ok(listProximasMovimentacoes(dias));
    },

    'gestao:outbox:listar': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'outbox:listar');
      const itens = listOutbox({
        status: enumOpcional(obj, 'status', [
          'PENDENTE',
          'ENVIANDO',
          'ENVIADO',
          'FALHA',
          'CANCELADO',
        ] as const),
        limite: inteiroOpcional(obj, 'limite', { min: 1, max: 500 }),
      });

      // No provider MANUAL cada item ainda não enviado ganha o link wa.me
      // (o envio é feito pelo dono; o item continua PENDENTE até a confirmação).
      if (tipoProviderWhatsApp() === 'MANUAL') {
        return ok(
          itens.map((item) =>
            item.status === 'ENVIADO' || item.status === 'CANCELADO'
              ? item
              : {
                  ...item,
                  linkWhatsapp: construirLinkWhatsApp(item.telefone, item.mensagem),
                }
          )
        );
      }
      return ok(itens);
    },

    'gestao:outbox:reenviar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'outbox:reenviar');
      const resultado = reenviarOutbox(inteiroObrigatorio(obj, 'id', { min: 1 }));
      if (resultado.ok) {
        notificarDataChanged(['outbox']);
        // Tentativa imediata de envio (o worker periódico continua como
        // garantia; offline não perde nada — o item fica PENDENTE).
        void processarOutboxAgora();
      }
      return resultado;
    },

    'gestao:outbox:claim': () => ok(claimProximoOutbox()),

    'gestao:outbox:marcarEnviado': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'outbox:marcarEnviado');
      marcarOutboxEnviado(inteiroObrigatorio(obj, 'id', { min: 1 }));
      notificarDataChanged(['outbox']);
      return ok(undefined);
    },

    'gestao:outbox:marcarFalha': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'outbox:marcarFalha');
      const id = inteiroObrigatorio(obj, 'id', { min: 1 });
      const erro = textoObrigatorio(obj, 'erro', { max: 500 });
      const tentativas = inteiroOpcional(obj, 'tentativas', { min: 0 }) ?? 1;
      marcarOutboxFalha(id, erro, proximaTentativaBackoff(tentativas) ?? undefined);
      notificarDataChanged(['outbox']);
      return ok(undefined);
    },

    'gestao:alertas:listar': () => ok(listarAlertas()),

    'gestao:alertas:gerar': (payload: unknown) => {
      exigirObjeto(payload ?? {}, 'alertas:gerar');
      // Lê o destino do WhatsApp das settings (numero + whatsapp_ativo).
      const resultado = gerarAlertas();
      notificarDataChanged(['alertas', 'outbox']);
      return ok(resultado);
    },

    'gestao:alertas:resolver': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'alertas:resolver');
      const resultado = resolverAlerta({
        dedupeKey: textoObrigatorio(obj, 'dedupeKey', { max: 200 }),
        ato: enumObrigatorio(obj, 'ato', ['DISPENSAR', 'AJUSTAR_ESTOQUE'] as const),
        quantidade: inteiroOpcional(obj, 'quantidade', { min: 1 }),
        observacao: textoOpcional(obj, 'observacao', { max: 500 }),
        ator: textoObrigatorio(obj, 'ator', { max: 100 }),
      });
      if (resultado.ok) {
        notificarDataChanged(['alertas', 'estoque', 'produtos', 'lotes', 'outbox']);
      }
      return resultado;
    },

    /* ── WhatsApp (Spec 04) ── */

    'gestao:whatsapp:status': () => {
      const config = getConfigWhatsApp();
      const credenciais = getCredenciaisWhatsApp();
      const status: GestaoWhatsappStatus = {
        online: estaOnline(),
        provider: tipoProviderWhatsApp(),
        telefone: config.numero,
        ativo: config.ativo,
        // O token NUNCA é devolvido — apenas se está configurado.
        tokenConfigurado: credenciais.tokenConfigurado,
        phoneNumberId: credenciais.phoneNumberId,
        pendentes: contarOutbox(['PENDENTE', 'ENVIANDO']),
        falhas: contarOutbox(['FALHA']),
      };
      return ok(status);
    },

    'gestao:whatsapp:salvar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'whatsapp:salvar');
      const resultado = saveConfigWhatsApp({
        telefone: textoOpcionalBruto(obj, 'telefone', 40),
        ativo: booleanoObrigatorioLocal(obj, 'ativo'),
        // Token em branco = manter o atual.
        token: textoOpcionalBruto(obj, 'token', 500),
        phoneNumberId: textoOpcionalBruto(obj, 'phoneNumberId', 100),
      });
      if (!resultado.ok) return resultado;

      const config = getConfigWhatsApp();
      const credenciais = getCredenciaisWhatsApp();
      const status: GestaoWhatsappStatus = {
        online: estaOnline(),
        provider: tipoProviderWhatsApp(),
        telefone: config.numero,
        ativo: config.ativo,
        tokenConfigurado: credenciais.tokenConfigurado,
        phoneNumberId: credenciais.phoneNumberId,
        pendentes: contarOutbox(['PENDENTE', 'ENVIANDO']),
        falhas: contarOutbox(['FALHA']),
      };
      notificarDataChanged(['config', 'outbox', 'alertas']);
      return ok(status);
    },

    'gestao:outbox:abrirWhatsapp': async (payload: unknown) => {
      const obj = exigirObjeto(payload, 'outbox:abrirWhatsapp');
      const id = inteiroObrigatorio(obj, 'id', { min: 1 });
      const item = obterOutboxPorId(id);
      if (!item) return fail('NAO_ENCONTRADO', 'Item da fila não encontrado');
      if (item.status !== 'PENDENTE' && item.status !== 'FALHA') {
        return fail('VALIDACAO', 'Item da fila não está disponível para envio manual');
      }
      const link = construirLinkWhatsApp(item.telefone, item.mensagem);
      await shell.openExternal(link);
      return ok(undefined);
    },

    'gestao:config:ler': () => getConfig(),

    'gestao:config:salvar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'config:salvar');
      const atual = getConfig();
      const base = atual.ok ? atual.data : undefined;

      const resultado = saveConfig({
        nomeLoja: textoObrigatorio(obj, 'nomeLoja', { max: 200 }),
        endereco: textoOpcional(obj, 'endereco', { max: 300 }),
        telefone: textoOpcional(obj, 'telefone', { max: 40 }),
        cnpj: textoOpcional(obj, 'cnpj', { max: 30 }),
        whatsappNumero: textoOpcional(obj, 'whatsappNumero', { max: 40 }),
        whatsappAtivo: booleanoOpcional(obj, 'whatsappAtivo') ?? base?.whatsappAtivo ?? false,
        alertaValidadeDiasPadrao:
          inteiroOpcional(obj, 'alertaValidadeDiasPadrao', { min: 0 }) ??
          base?.alertaValidadeDiasPadrao ??
          7,
        estoqueBaixoPadrao:
          inteiroOpcional(obj, 'estoqueBaixoPadrao', { min: 0 }) ??
          base?.estoqueBaixoPadrao ??
          5,
      });
      if (resultado.ok) notificarDataChanged(['config', 'alertas']);
      return resultado;
    },

    'gestao:backup:criar': async () => {
      const resultado = await criarBackup();
      return resultado;
    },
  };

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (_event, payload: unknown) =>
      executar(handler, payload)
    );
  }

  // Worker da fila WhatsApp (offline-first): roda no main, drena o backlog
  // a cada 30 s e reage ao evento `online`. Started aqui (e não no index)
  // para que o boot do app já tenha a fila ativa.
  iniciarWorkerOutbox();
}

/** Canais registrados (usado por testes e documentação). */
export const IPC_CHANNELS: readonly string[] = [
  'pdv:mobile:iniciar',
  'pdv:mobile:parar',
  'pdv:mobile:status',
  'pdv:mobile:resolver',
  'pdv:buscarProduto',
  'pdv:produtosAtivos',
  'pdv:confirmarVenda',
  'pdv:alterarVenda',
  'pdv:cancelarVenda',
  'pdv:estornarItens',
  'pdv:ultimasVendas',
  'pdv:alertasResumo',
  'pdv:sessaoAtual',
  'pdv:abrirCaixa',
  'pdv:fecharCaixa',
  'pdv:movimentoCaixa',
  'pdv:lotes:produto',
  'gestao:produtos:listar',
  'gestao:produtos:buscar',
  'gestao:categorias:listar',
  'gestao:marcas:listar',
  'gestao:marcas:criar',
  'gestao:categorias:criar',
  'gestao:relatorios:vendas',
  'gestao:produtos:salvar',
  'gestao:produtos:desativar',
  'gestao:lotes:listar',
  'gestao:lotes:listarTodos',
  'gestao:lotes:criar',
  'gestao:estoque:entrada',
  'gestao:estoque:entradaMultipla',
  'gestao:estoque:movimentos',
  'gestao:estoque:saida',
  'gestao:estoque:historico',
  'gestao:financeiro:listar',
  'gestao:financeiro:salvar',
  'gestao:financeiro:quitar',
  'gestao:outbox:listar',
  'gestao:outbox:reenviar',
  'gestao:outbox:claim',
  'gestao:outbox:marcarEnviado',
  'gestao:outbox:marcarFalha',
  'gestao:outbox:abrirWhatsapp',
  'gestao:whatsapp:status',
  'gestao:whatsapp:salvar',
  'gestao:config:ler',
  'gestao:config:salvar',
  'gestao:backup:criar',
  'gestao:alertas:listar',
  'gestao:alertas:gerar',
  'gestao:alertas:resolver',
];

export type { EntidadeAlterada, Result };
