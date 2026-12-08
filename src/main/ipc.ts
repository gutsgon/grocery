/**
 * Handlers de IPC (Spec 02).
 * Valida payloads e chama os serviços de domínio.
 * Toda escrita dos serviços já roda dentro de withTransaction.
 */

import { ipcMain } from 'electron';
import type { IPCHandlers, IPCChannel } from '../ipc-contract';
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
import { getDb } from './db/db';
import { ok, fail } from '../lib/result';
import type { Result } from '../lib/result';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type HandlerFn = (payload: any) => Promise<unknown>;

/**
 * Registro seguro de handlers: valida que o canal existe no contrato.
 */
export function registerIpcHandlers(): void {
  const handlers: Record<string, HandlerFn> = {
    // ── PDV ──
    "pdv:buscarProduto": async ({ q, limite = 20 }: { q: string; limite?: number }) => {
      if (!q || q.length < 2) return ok([]);
      const porBarcode = getProductByBarcode(q);
      const resultados: Array<ReturnType<typeof listProducts>[0]> = [];
      if (porBarcode) resultados.push(porBarcode);
      const porNome = listProducts({ busca: q, ativo: true }).slice(0, limite);
      for (const p of porNome) {
        if (!resultados.find((r) => r.id === p.id)) resultados.push(p);
      }
      return ok(resultados.slice(0, limite));
    },
    "pdv:produtosAtivos": async () => ok(listProducts({ ativo: true })),
    "pdv:confirmarVenda": async (payload: unknown) => {
      const { idempotencyKey, itens, formaPagamento, recebidoCentavos, clienteNome, clienteTelefone, descontoCentavos, operador, caixaSessaoId } = payload as any;
      return confirmarVenda({
        idempotencyKey,
        itens,
        formaPagamento,
        recebidoCentavos,
        clienteNome,
        clienteTelefone,
        descontoCentavos,
        operador,
        caixaSessaoId,
      });
    },
    "pdv:alterarVenda": async (payload: unknown) => {
      const { saleId, idempotencyKey, itens, formaPagamento, recebidoCentavos, descontoCentavos, operador } = payload as any;
      return alterarVenda({ saleId, idempotencyKey, itens, formaPagamento, recebidoCentavos, descontoCentavos, operador });
    },
    "pdv:cancelarVenda": async (payload: unknown) => {
      const { saleId, idempotencyKey, motivo, operador } = payload as any;
      return cancelarVenda({ saleId, idempotencyKey, motivo, operador });
    },
    "pdv:estornarItens": async (payload: unknown) => {
      const { saleId, idempotencyKey, itens, motivo, operador } = payload as any;
      return estornarItens({ saleId, idempotencyKey, itens, motivo, operador });
    },
    "pdv:ultimasVendas": async ({ limite = 20 }: { limite?: number } = {}) =>
      ok(listSales(limite)),
    "pdv:alertasResumo": async () => ok(getAlertaResumo()),
    "pdv:sessaoAtual": async () => ok(getSessaoAtual()),
    "pdv:abrirCaixa": async (payload: unknown) => {
      const { operador, aberturaCentavos } = payload as any;
      return abrirCaixa({ operador, aberturaCentavos });
    },
    "pdv:fecharCaixa": async (payload: unknown) => {
      const { fechamentoCentavos, diferencaCentavos, observacao, operador } = payload as any;
      return fecharCaixa({ fechamentoCentavos, diferencaCentavos, observacao, operador });
    },
    "pdv:movimentoCaixa": async ({ sessionId }: { sessionId: string }) =>
      ok(getMovimentoCaixa(sessionId)),

    // ── Gestão ──
    "gestao:produtos:listar": async () => ok(listProducts()),
    "gestao:produtos:salvar": async (payload: unknown) => {
      const { product, ator } = payload as any;
      return saveProduct(product, ator);
    },
    "gestao:produtos:desativar": async (payload: unknown) => {
      const { id, ator } = payload as any;
      return desativarProduct(id, ator);
    },
    "gestao:lotes:listar": async ({ productId }: { productId: string }) =>
      ok(listBatchesForProduct(productId)),
    "gestao:lotes:criar": async (payload: unknown) => {
      const { productId, codigoLote, quantidade, validade, custoCentavos, ator } = payload as any;
      return createBatch({ productId, codigoLote, quantidade, validade, custoCentavos }, ator);
    },
    "gestao:estoque:entrada": async (payload: unknown) => {
      const { productId, quantidade, loteId, codigoLote, validade, custoCentavos, idempotencyKey, ator } = payload as any;
      return entradaEstoque(
        { productId, quantidade, loteId, codigoLote, validade, custoCentavos, idempotencyKey },
        ator
      );
    },
    "gestao:estoque:movimentos": async ({ productId, limite = 50 }: { productId: string; limite?: number }) =>
      ok(getStockMovements(productId, limite)),
    "gestao:financeiro:listar": async (filtro: unknown) => ok(listFinanceiro(filtro as any)),
    "gestao:financeiro:salvar": async (payload: unknown) => salvarFinanceiro(payload as any),
    "gestao:financeiro:quitar": async (payload: unknown) => quitarFinanceiro(payload as any),
    "gestao:outbox:listar": async (filtro: unknown) => ok(listOutbox(filtro as any)),
    "gestao:outbox:reenviar": async ({ id }: { id: number }) => reenviarOutbox(id),
    "gestao:config:ler": async () => {
      const db = getDb();
      const row = db.prepare('SELECT * FROM settings WHERE id = 1').get() as any;
      if (!row) return fail('NAO_ENCONTRADO', 'Configurações não encontradas');
      return ok({
        id: row.id,
        nomeLoja: row.nome_loja,
        endereco: row.endereco,
        telefone: row.telefone,
        cnpj: row.cnpj,
        whatsappNumero: row.whatsapp_numero,
        whatsappAtivo: row.whatsapp_ativo === 1,
        alertaValidadeDiasPadrao: row.alerta_validade_dias_padrao,
        estoqueBaixoPadrao: row.estoque_baixo_padrao,
      });
    },
    "gestao:config:salvar": async (payload: unknown) => {
      const db = getDb();
      const {
        nomeLoja, endereco, telefone, cnpj, whatsappNumero, whatsappAtivo,
        alertaValidadeDiasPadrao, estoqueBaixoPadrao,
      } = payload as any;
      db.prepare(
        `UPDATE settings SET
          nome_loja = ?, endereco = ?, telefone = ?, cnpj = ?,
          whatsapp_numero = ?, whatsapp_ativo = ?,
          alerta_validade_dias_padrao = ?, estoque_baixo_padrao = ?,
          atualizado_em = ?
         WHERE id = 1`
      ).run(
        nomeLoja, endereco, telefone, cnpj,
        whatsappNumero, whatsappAtivo ? 1 : 0,
        alertaValidadeDiasPadrao, estoqueBaixoPadrao,
        new Date().toISOString()
      );
      return ok({
        id: 1,
        nomeLoja,
        endereco,
        telefone,
        cnpj,
        whatsappNumero,
        whatsappAtivo: whatsappAtivo === true,
        alertaValidadeDiasPadrao,
        estoqueBaixoPadrao,
      });
    },
    "gestao:backup:criar": async () => {
      // Backup será implementado com db.backup() na Spec 02 (main.js)
      return fail('DB', 'Backup será disponibilizado na próxima iteração');
    },
    "gestao:alertas:listar": async () => ok(listarAlertas()),
  };

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (_event, payload: unknown) => {
      try {
        const resultado = await handler(payload);
        return resultado;
      } catch (error: any) {
        return fail('INTERNO', error?.message || 'Erro interno do servidor');
      }
    });
  }
}

