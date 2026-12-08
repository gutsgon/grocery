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

import { ipcMain } from 'electron';
import type { CartItem } from '../types';
import type { PDVItemVenda } from '../ipc-contract';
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
  getProductById,
  getProductByBarcode,
  saveProduct,
  desativarProduct,
  listBatchesForProduct,
  createBatch,
  entradaEstoque,
  getStockMovements,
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
import { getConfig, saveConfig } from './services/config';
import {
  gerarAlertas,
  listarAlertas,
  getAlertaResumo,
  listOutbox,
  claimProximoOutbox,
  marcarOutboxEnviado,
  marcarOutboxFalha,
  reenviarOutbox,
  proximaTentativaBackoff,
} from './services/alertas';
import { criarBackup } from './db/backup';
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
    codigoBarras: textoOpcional(obj, 'codigoBarras', { max: 100 }),
    tipoVenda,
    precoVendaCentavos: inteiroObrigatorio(obj, 'precoVendaCentavos', { min: 0 }),
    custoCentavos: inteiroOpcional(obj, 'custoCentavos', { min: 0 }),
    estoqueAtual: inteiroOpcional(obj, 'estoqueAtual', { min: 0 }),
    estoqueMinimo: inteiroOpcional(obj, 'estoqueMinimo', { min: 0 }),
    alertaValidadeDias: inteiroOpcional(obj, 'alertaValidadeDias', { min: 0 }),
    ativo: booleanoOpcional(obj, 'ativo'),
  };
}

/* ── Registro dos handlers ────────────────────────────────────── */

export function registerIpcHandlers(): void {
  const handlers: Record<string, HandlerFn> = {
    // ── PDV ──
    'pdv:buscarProduto': (payload: unknown) => {
      const obj = exigirObjeto(payload ?? {}, 'busca');
      const q = textoObrigatorio(obj, 'q', { max: 200 });
      const limite = inteiroOpcional(obj, 'limite', { min: 1, max: 100 }) ?? 20;
      if (q.length < 2) return ok([]);

      const porBarcode = getProductByBarcode(q);
      const resultados = porBarcode ? [porBarcode] : [];
      const porNome = listProducts({ busca: q, ativo: true }).slice(0, limite);
      for (const p of porNome) {
        if (!resultados.find((r) => r.id === p.id)) resultados.push(p);
      }
      return ok(resultados.slice(0, limite));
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
      return ok(
        listOutbox({
          status: enumOpcional(obj, 'status', [
            'PENDENTE',
            'ENVIANDO',
            'ENVIADO',
            'FALHA',
            'CANCELADO',
          ] as const),
          limite: inteiroOpcional(obj, 'limite', { min: 1, max: 500 }),
        })
      );
    },

    'gestao:outbox:reenviar': (payload: unknown) => {
      const obj = exigirObjeto(payload, 'outbox:reenviar');
      const resultado = reenviarOutbox(inteiroObrigatorio(obj, 'id', { min: 1 }));
      if (resultado.ok) notificarDataChanged(['outbox']);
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
      const obj = exigirObjeto(payload ?? {}, 'alertas:gerar');
      const config = getConfig();
      const numero = config.ok ? config.data.whatsappNumero : undefined;
      const ativo = config.ok ? config.data.whatsappAtivo : false;
      const resultado = gerarAlertas(numero, ativo);
      notificarDataChanged(['alertas', 'outbox']);
      return ok(resultado);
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
}

/** Canais registrados (usado por testes e documentação). */
export const IPC_CHANNELS: readonly string[] = [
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
  'gestao:produtos:salvar',
  'gestao:produtos:desativar',
  'gestao:lotes:listar',
  'gestao:lotes:criar',
  'gestao:estoque:entrada',
  'gestao:estoque:movimentos',
  'gestao:financeiro:listar',
  'gestao:financeiro:salvar',
  'gestao:financeiro:quitar',
  'gestao:outbox:listar',
  'gestao:outbox:reenviar',
  'gestao:config:ler',
  'gestao:config:salvar',
  'gestao:backup:criar',
  'gestao:alertas:listar',
];

export type { EntidadeAlterada, Result };
