/**
 * Serviço de Alertas e Fila WhatsApp (Spec 04).
 *
 * Regras normativas (§2):
 * - Janela efetiva de validade por lote/produto: `products.alerta_validade_dias`
 *   se não nulo, senão `settings.alerta_validade_dias_padrao` (default 7).
 *   `0` = sem alerta.
 * - Alerta de "vence em" dispara quando `validade <= hoje + janela` E
 *   `validade >= hoje` (vencido NÃO gera "vence em") E `quantidade_atual > 0`.
 * - Vencido gera alerta próprio `VALIDADE_VENCIDA` (interno, sem WhatsApp).
 * - Dedupe diário (data local da loja):
 *   `VALIDADE:<product_id>:<batch_id>:<YYYY-MM-DD>` e
 *   `ESTOQUE:<product_id>:<YYYY-MM-DD>`.
 * - Estoque baixo: `estoque_atual <= COALESCE(estoque_minimo, padrão)` e `ativo=1`.
 *
 * Fila (§4): enfileirar é SEMPRE local e transacional (`INSERT OR IGNORE`),
 * nunca depende de rede. `whatsapp_ativo = 0` não enfileira, mas os alertas
 * internos (badge/UI) continuam.
 *
 * O envio é responsabilidade do worker (`src/main/workers/outbox-worker.ts`).
 */

import Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { getDb, withTransaction } from '../db/db';
import type { WhatsAppOutboxItem, AlertaResumo } from '../../types';
import type {
  AlertaListado,
  GestaoResolverAlertaReq,
  ResumoAlertasGerados,
} from '../../ipc-contract';
import { Result, ok, fail } from '../../lib/result';
import { diasAte, hojeLocalISO } from '../../lib/data-local';
import { formatGramas } from '../../lib/format';
import { getConfigWhatsApp, getCredenciaisWhatsApp } from './config';

export type { AlertaListado };

/** Resultado da geração de alertas (mesmo formato do contrato IPC). */
export type GerarAlertasResult = ResumoAlertasGerados;

const now = () => new Date().toISOString();

type DbRow = Record<string, unknown>;

const TIPOS_PRODUTO = ['UN', 'G'] as const;
type TipoProduto = (typeof TIPOS_PRODUTO)[number];

/* ── Mensagens (PT-BR, curto) ─────────────────────────────────── */

/** `dd/mm` da validade (sem ano, conforme o payload da Spec 04 §4). */
function formatarDiaMes(validadeISO: string): string {
  const partes = validadeISO.split('-');
  if (partes.length !== 3) return validadeISO;
  return `${partes[2]}/${partes[1]}`;
}

/**
 * Quantidade + unidade no formato da loja:
 * - `UN` → `3 un`
 * - `G`  → `250 g` / `1,5 kg` (via `formatGramas`)
 */
function formatarQuantidade(tipoVenda: TipoProduto, quantidade: number): string {
  return tipoVenda === 'G' ? formatGramas(quantidade) : `${quantidade} un`;
}

/* ── Mapeadores ────────────────────────────────────────────────── */

function mapOutbox(row: DbRow): WhatsAppOutboxItem {
  return {
    id: Number(row.id),
    tipo: row.tipo as WhatsAppOutboxItem['tipo'],
    dedupeKey: String(row.dedupe_key),
    telefone: String(row.telefone),
    mensagem: String(row.mensagem),
    status: row.status as WhatsAppOutboxItem['status'],
    tentativas: Number(row.tentativas),
    proximaTentativaEm: row.proxima_tentativa_em ? String(row.proxima_tentativa_em) : undefined,
    ultimoErro: row.ultimo_erro ? String(row.ultimo_erro) : undefined,
    criadoEm: String(row.criado_em),
    atualizadoEm: String(row.atualizado_em),
    enviadoEm: row.enviado_em ? String(row.enviado_em) : undefined,
  };
}

/* ── Geração de alertas (transacional) ────────────────────────── */

interface DestinoWhatsApp {
  numero?: string;
  ativo: boolean;
}

/**
 * Resolve o destino do WhatsApp.
 *
 * - Com número explícito → usa o número informado (`ativo` default `true`).
 * - Sem número → lê das settings (numero + `whatsapp_ativo`).
 */
function resolverDestinoWhatsApp(numero?: string, ativo?: boolean): DestinoWhatsApp {
  if (numero !== undefined) {
    return { numero: numero.trim().length > 0 ? numero.trim() : undefined, ativo: ativo ?? true };
  }
  const config = getConfigWhatsApp();
  return { numero: config.numero, ativo: ativo ?? config.ativo };
}

/**
 * Gera os alertas do dia. Sempre local e transacional.
 *
 * `whatsapp_ativo = 0` não impede a criação dos alertas internos (o badge da
 * UI), apenas não enfileira mensagem no WhatsApp.
 */
export function gerarAlertas(
  whatsappNumero?: string,
  whatsappAtivo?: boolean
): GerarAlertasResult {
  const db = getDb();
  const hoje = hojeLocalISO();
  const ts = now();
  const destino = resolverDestinoWhatsApp(whatsappNumero, whatsappAtivo);
  const podeEnfileirar = destino.ativo && destino.numero !== undefined;

  let estoqueBaixo = 0;
  let validadeProxima = 0;
  let enfileirados = 0;

  withTransaction(db, (d) => {
    const settings = d
      .prepare(
        'SELECT estoque_baixo_padrao, alerta_validade_dias_padrao FROM settings WHERE id = 1'
      )
      .get() as
      | { estoque_baixo_padrao: number; alerta_validade_dias_padrao: number }
      | undefined;
    const estoqueBaixoPadrao = Number(settings?.estoque_baixo_padrao ?? 5);
    const janelaPadrao = Number(settings?.alerta_validade_dias_padrao ?? 7);

    // --- Alerta de estoque baixo ---
    const produtosBaixo = d
      .prepare(
        `SELECT id, nome, tipo_venda, estoque_atual, estoque_minimo
         FROM products
         WHERE ativo = 1
           AND estoque_atual <= COALESCE(estoque_minimo, ?)`
      )
      .all(estoqueBaixoPadrao) as Array<{
      id: string;
      nome: string;
      tipo_venda: TipoProduto;
      estoque_atual: number;
      estoque_minimo?: number | null;
    }>;

    for (const p of produtosBaixo) {
      estoqueBaixo++;
      if (!podeEnfileirar) continue;

      const minimo = p.estoque_minimo ?? estoqueBaixoPadrao;
      const dedupeKey = `ESTOQUE:${p.id}:${hoje}`;
      const mensagem = `Estoque baixo: ${p.nome} — ${formatarQuantidade(
        p.tipo_venda,
        p.estoque_atual
      )} (mín. ${formatarQuantidade(p.tipo_venda, minimo)}).`;

      const info = d
        .prepare(
          `INSERT OR IGNORE INTO whatsapp_outbox
             (tipo, dedupe_key, telefone, mensagem, status, tentativas, criado_em, atualizado_em)
           VALUES ('ESTOQUE_BAIXO', ?, ?, ?, 'PENDENTE', 0, ?, ?)`
        )
        .run(dedupeKey, destino.numero, mensagem, ts, ts);
      if (info.changes > 0) enfileirados++;
    }

    // --- Alerta de validade (D-N) ---
    const lotes = d
      .prepare(
        `SELECT p.id AS produto_id, p.nome AS produto_nome, p.tipo_venda,
                p.alerta_validade_dias,
                b.id AS batch_id, b.codigo_lote, b.quantidade_atual, b.validade
         FROM product_batches b
         JOIN products p ON p.id = b.product_id
         WHERE p.ativo = 1
           AND b.quantidade_atual > 0
           AND b.validade IS NOT NULL`
      )
      .all() as Array<{
      produto_id: string;
      produto_nome: string;
      tipo_venda: TipoProduto;
      alerta_validade_dias?: number | null;
      batch_id: string;
      codigo_lote: string;
      quantidade_atual: number;
      validade: string;
    }>;

    for (const l of lotes) {
      const janela = l.alerta_validade_dias ?? janelaPadrao;
      if (janela === 0) continue; // produto desabilitou o alerta de validade

      const diasRestantes = diasAte(l.validade, hoje);
      if (diasRestantes < 0) continue; // vencido: alerta próprio na UI, sem "vence em"
      if (diasRestantes > janela) continue; // fora da janela

      validadeProxima++;
      if (!podeEnfileirar) continue;

      const dedupeKey = `VALIDADE:${l.produto_id}:${l.batch_id}:${hoje}`;
      const mensagem = `Empório: Lote ${l.codigo_lote} de ${l.produto_nome} vence em ${diasRestantes} dia(s) (${formatarDiaMes(
        l.validade
      )}). Restam ${formatarQuantidade(l.tipo_venda, l.quantidade_atual)}.`;

      const info = d
        .prepare(
          `INSERT OR IGNORE INTO whatsapp_outbox
             (tipo, dedupe_key, telefone, mensagem, status, tentativas, criado_em, atualizado_em)
           VALUES ('VALIDADE', ?, ?, ?, 'PENDENTE', 0, ?, ?)`
        )
        .run(dedupeKey, destino.numero, mensagem, ts, ts);
      if (info.changes > 0) enfileirados++;
    }

    d.prepare(
      `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
       VALUES (?, 'Generate Alerts', 'Alert', null, ?, ?)`
    ).run('Sistema', JSON.stringify({ estoqueBaixo, validadeProxima, enfileirados }), ts);
  });

  return { estoqueBaixo, validadeProxima, enfileirados };
}

/* ── Listagem de alertas (UI) ──────────────────────────────────── */

/** Dedupe key do dia de um alerta de estoque. */
export function chaveDedupeEstoque(produtoId: string, dia = hojeLocalISO()): string {
  return `ESTOQUE:${produtoId}:${dia}`;
}

/** Dedupe key do dia de um alerta de validade. */
export function chaveDedupeValidade(
  produtoId: string,
  loteId: string,
  dia = hojeLocalISO()
): string {
  return `VALIDADE:${produtoId}:${loteId}:${dia}`;
}

/**
 * Lista os alertas do dia no formato do contrato (`AlertaListado`).
 *
 * `resolvido` = existe registro em `alert_resolutions` com a mesma dedupeKey.
 */
export function listarAlertas(): AlertaListado[] {
  const db = getDb();
  const hoje = hojeLocalISO();
  const resultado: AlertaListado[] = [];

  const settings = db
    .prepare(
      'SELECT estoque_baixo_padrao, alerta_validade_dias_padrao FROM settings WHERE id = 1'
    )
    .get() as
    | { estoque_baixo_padrao: number; alerta_validade_dias_padrao: number }
    | undefined;
  const estoqueBaixoPadrao = Number(settings?.estoque_baixo_padrao ?? 5);
  const janelaPadrao = Number(settings?.alerta_validade_dias_padrao ?? 7);

  const resolvidas = new Set(
    (
      db.prepare('SELECT dedupe_key FROM alert_resolutions').all() as Array<{
        dedupe_key: string;
      }>
    ).map((r) => String(r.dedupe_key))
  );

  // Estoque baixo
  const baixo = db
    .prepare(
      `SELECT id, nome, tipo_venda, estoque_atual, estoque_minimo
       FROM products
       WHERE ativo = 1
         AND estoque_atual <= COALESCE(estoque_minimo, ?)`
    )
    .all(estoqueBaixoPadrao) as Array<{
    id: string;
    nome: string;
    tipo_venda: TipoProduto;
    estoque_atual: number;
    estoque_minimo?: number | null;
  }>;

  for (const p of baixo) {
    const dedupeKey = chaveDedupeEstoque(p.id, hoje);
    resultado.push({
      tipo: 'ESTOQUE_BAIXO',
      produtoId: p.id,
      produtoNome: p.nome,
      tipoVenda: p.tipo_venda,
      quantidade: p.estoque_atual,
      quantidadeMinima: p.estoque_minimo ?? estoqueBaixoPadrao,
      dedupeKey,
      resolvido: resolvidas.has(dedupeKey),
    });
  }

  // Validade próxima/vencida
  const lotes = db
    .prepare(
      `SELECT p.id AS produto_id, p.nome AS produto_nome, p.tipo_venda, p.alerta_validade_dias,
              b.id AS batch_id, b.codigo_lote, b.quantidade_atual, b.validade
       FROM product_batches b
       JOIN products p ON p.id = b.product_id
       WHERE p.ativo = 1 AND b.quantidade_atual > 0 AND b.validade IS NOT NULL`
    )
    .all() as Array<{
    produto_id: string;
    produto_nome: string;
    tipo_venda: TipoProduto;
    alerta_validade_dias?: number | null;
    batch_id: string;
    codigo_lote: string;
    quantidade_atual: number;
    validade: string;
  }>;

  for (const l of lotes) {
    const janela = l.alerta_validade_dias ?? janelaPadrao;
    if (janela === 0) continue; // sem alerta de validade para este produto

    const diasRestantes = diasAte(l.validade, hoje);
    let tipo: AlertaListado['tipo'] | null = null;
    if (diasRestantes < 0) tipo = 'VALIDADE_VENCIDA';
    else if (diasRestantes <= janela) tipo = 'VALIDADE_PROXIMA';

    if (!tipo) continue;

    const dedupeKey = chaveDedupeValidade(l.produto_id, l.batch_id, hoje);
    resultado.push({
      tipo,
      produtoId: l.produto_id,
      produtoNome: l.produto_nome,
      tipoVenda: l.tipo_venda,
      lote: l.codigo_lote,
      loteId: l.batch_id,
      validade: l.validade,
      dias: diasRestantes,
      quantidade: l.quantidade_atual,
      dedupeKey,
      resolvido: resolvidas.has(dedupeKey),
    });
  }

  return resultado;
}

/** Resumo para o badge do PDV. */
export function getAlertaResumo(): AlertaResumo {
  const alertas = listarAlertas();
  return {
    estoqueBaixo: alertas.filter((a) => a.tipo === 'ESTOQUE_BAIXO').length,
    validadeProxima: alertas.filter(
      (a) => a.tipo === 'VALIDADE_PROXIMA' || a.tipo === 'VALIDADE_VENCIDA'
    ).length,
    total: alertas.length,
  };
}

/* ── Resolução de alertas ──────────────────────────────────────── */

interface DedupeParseada {
  produtoId: string;
  loteId?: string;
}

/** Extrai produto/lote da dedupe key (`ESTOQUE:<id>:<dia>` / `VALIDADE:<id>:<lote>:<dia>`). */
function parseDedupeKey(dedupeKey: string): DedupeParseada | null {
  const estoque = dedupeKey.match(/^ESTOQUE:([^:]+):(\d{4}-\d{2}-\d{2})$/);
  if (estoque) return { produtoId: estoque[1] };

  const validade = dedupeKey.match(/^VALIDADE:([^:]+):([^:]+):(\d{4}-\d{2}-\d{2})$/);
  if (validade) return { produtoId: validade[1], loteId: validade[2] };

  return null;
}

/**
 * Entrada de estoque equivalente a `entradaEstoque` do serviço de produtos,
 * porém executada na MESMA transação do resolvedor (transações aninhadas são
 * proibidas). Mantém o ledger (`stock_movements`) e o estoque materializado
 * em sincronia.
 */
function aplicarEntradaEstoque(
  d: Database.Database,
  produtoId: string,
  loteId: string | undefined,
  quantidade: number,
  ts: string,
  motivo: string
): void {
  let alvoLoteId: string | null = loteId ?? null;
  let loteCriado = false;

  if (!alvoLoteId) {
    const lote = d
      .prepare(
        `SELECT id FROM product_batches
         WHERE product_id = ?
         ORDER BY (validade IS NULL), validade ASC, criado_em ASC
         LIMIT 1`
      )
      .get(produtoId) as { id: string } | undefined;
    if (lote) alvoLoteId = lote.id;
  }

  const produto = d
    .prepare('SELECT tipo_venda, custo_centavos FROM products WHERE id = ?')
    .get(produtoId) as { tipo_venda: string; custo_centavos: number } | undefined;

  // Ajuste de produto a peso sem lote conhecido: registra explicitamente como
  // SEM-VALIDADE, em vez de criar saldo G que não possa ser baixado por FEFO.
  if (!alvoLoteId && produto?.tipo_venda === 'G') {
    const loteSemValidade = d
      .prepare('SELECT id FROM product_batches WHERE product_id = ? AND codigo_lote = ?')
      .get(produtoId, 'SEM-VALIDADE') as { id: string } | undefined;
    if (loteSemValidade) {
      alvoLoteId = loteSemValidade.id;
    } else {
      alvoLoteId = randomUUID();
      d.prepare(
        `INSERT INTO product_batches
          (id, product_id, codigo_lote, quantidade_inicial, quantidade_atual, validade, custo_centavos, recebido_em, criado_em)
         VALUES (?, ?, 'SEM-VALIDADE', ?, ?, NULL, ?, ?, ?)`
      ).run(alvoLoteId, produtoId, quantidade, quantidade, produto.custo_centavos, ts, ts);
      loteCriado = true;
    }
  }

  if (alvoLoteId && !loteCriado) {
    d.prepare(
      'UPDATE product_batches SET quantidade_atual = quantidade_atual + ? WHERE id = ?'
    ).run(quantidade, alvoLoteId);
  }

  d.prepare(
    'UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?'
  ).run(quantidade, ts, produtoId);

  d.prepare(
    `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, motivo, criado_em)
     VALUES (?, ?, 'ENTRADA', ?, ?, ?)`
  ).run(produtoId, alvoLoteId, quantidade, motivo, ts);
}

/**
 * Resolve um alerta do dia.
 *
 * - `DISPENSAR`: registra a resolução (o alerta deixa de aparecer como novo).
 * - `AJUSTAR_ESTOQUE`: registra a resolução E dá entrada de estoque
 *   (gramas para produtos `G`, unidades para `UN`).
 *
 * Idempotente: se a dedupeKey já foi resolvida, nada acontece de novo.
 */
export function resolverAlerta(req: GestaoResolverAlertaReq): Result<void> {
  const db = getDb();
  const dedupeKey = (req.dedupeKey ?? '').trim();

  if (!dedupeKey) return fail('VALIDACAO', 'Chave do alerta é obrigatória');
  if (req.ato !== 'DISPENSAR' && req.ato !== 'AJUSTAR_ESTOQUE') {
    return fail('VALIDACAO', 'Ação de resolução inválida');
  }

  const parseada = parseDedupeKey(dedupeKey);
  if (!parseada) return fail('VALIDACAO', 'Chave do alerta inválida');

  const quantidade = req.quantidade;
  if (
    req.ato === 'AJUSTAR_ESTOQUE' &&
    (quantidade === undefined || !Number.isInteger(quantidade) || quantidade <= 0)
  ) {
    return fail('VALIDACAO', 'Quantidade do ajuste deve ser um inteiro maior que zero');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      // Idempotência: já resolvido → sem efeitos colaterais.
      const jaResolvido = d
        .prepare('SELECT 1 FROM alert_resolutions WHERE dedupe_key = ?')
        .get(dedupeKey);
      if (jaResolvido) return ok(undefined);

      const produto = d
        .prepare('SELECT id, nome, tipo_venda FROM products WHERE id = ?')
        .get(parseada.produtoId) as DbRow | undefined;
      if (!produto) return fail('NAO_ENCONTRADO', 'Produto do alerta não encontrado');

      d.prepare(
        'INSERT OR IGNORE INTO alert_resolutions (dedupe_key, criado_em) VALUES (?, ?)'
      ).run(dedupeKey, ts);

      if (req.ato === 'AJUSTAR_ESTOQUE' && quantidade !== undefined) {
        aplicarEntradaEstoque(
          d,
          parseada.produtoId,
          parseada.loteId,
          quantidade,
          ts,
          `Ajuste de alerta (${req.observacao?.trim() || 'resolução de alerta'})`
        );
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Resolve Alert', 'Alert', ?, ?, ?)`
      ).run(
        req.ator?.trim() || 'Sistema',
        dedupeKey,
        JSON.stringify({
          ato: req.ato,
          quantidade: req.ato === 'AJUSTAR_ESTOQUE' ? quantidade : undefined,
          observacao: req.observacao?.trim() || undefined,
        }),
        ts
      );

      return ok(undefined);
    });
  } catch (error: unknown) {
    return fail(
      'DB',
      error instanceof Error ? error.message : 'Erro ao resolver o alerta'
    );
  }
}

/* ── Outbox WhatsApp ───────────────────────────────────────────── */

export interface OutboxFiltro {
  status?: 'PENDENTE' | 'ENVIANDO' | 'ENVIADO' | 'FALHA' | 'CANCELADO';
  limite?: number;
}

export function listOutbox(filtro: OutboxFiltro = {}): WhatsAppOutboxItem[] {
  const db = getDb();
  let sql = 'SELECT * FROM whatsapp_outbox WHERE 1=1';
  const params: unknown[] = [];

  if (filtro.status) {
    sql += ' AND status = ?';
    params.push(filtro.status);
  }
  sql += ' ORDER BY criado_em ASC, id ASC';
  if (filtro.limite) {
    sql += ' LIMIT ?';
    params.push(filtro.limite);
  }

  const rows = db.prepare(sql).all(params) as DbRow[];
  return rows.map(mapOutbox);
}

/** Busca um item da fila pelo id. */
export function obterOutboxPorId(id: number): WhatsAppOutboxItem | undefined {
  const db = getDb();
  const row = db.prepare('SELECT * FROM whatsapp_outbox WHERE id = ?').get(id) as
    | DbRow
    | undefined;
  return row ? mapOutbox(row) : undefined;
}

/** Conta itens da fila por status (usado no status do WhatsApp). */
export function contarOutbox(status: WhatsAppOutboxItem['status'][]): number {
  const db = getDb();
  if (status.length === 0) return 0;
  const marcadores = status.map(() => '?').join(', ');
  const row = db
    .prepare(`SELECT COUNT(*) AS c FROM whatsapp_outbox WHERE status IN (${marcadores})`)
    .get(...status) as { c: number };
  return Number(row.c);
}

/**
 * Claim atômico: pega o próximo item PENDENTE e marca como ENVIANDO.
 * Retorna null se não houver itens.
 *
 * Roda dentro de transação (BEGIN IMMEDIATE) — o claim precisa ser
 * indivisível para que dois workers não peguem o mesmo item.
 */
export function claimProximoOutbox(): WhatsAppOutboxItem | null {
  const db = getDb();
  const ts = now();

  const row = withTransaction(db, (d) =>
    d
      .prepare(
        `UPDATE whatsapp_outbox
         SET status = 'ENVIANDO', tentativas = tentativas + 1, atualizado_em = ?
         WHERE id = (
           SELECT id FROM whatsapp_outbox
           WHERE status = 'PENDENTE'
             AND (proxima_tentativa_em IS NULL OR proxima_tentativa_em <= ?)
           ORDER BY criado_em ASC, id ASC
           LIMIT 1
         )
         RETURNING *`
      )
      .get(ts, ts) as DbRow | undefined
  );

  if (!row) return null;
  return mapOutbox(row);
}

export function marcarOutboxEnviado(id: number): void {
  const db = getDb();
  const ts = now();
  withTransaction(db, (d) => {
    d.prepare(
      `UPDATE whatsapp_outbox SET status = 'ENVIADO', atualizado_em = ?, enviado_em = ?
       WHERE id = ?`
    ).run(ts, ts, id);
  });
}

/**
 * Sanitiza o erro antes de gravar em `ultimo_erro`:
 * sem token, sem stack e no máximo 500 caracteres.
 */
export function sanitizarErroOutbox(erro: unknown): string {
  let texto = erro instanceof Error ? erro.message : String(erro ?? '');
  // Só a primeira linha (nunca stack).
  texto = texto.split('\n')[0] ?? '';
  // Tokens/segredos genéricos.
  texto = texto.replace(/Bearer\s+\S+/gi, 'Bearer [redigido]');
  texto = texto.replace(
    /((?:access_token|token|senha|password|authorization|api[_-]?key)\s*[=:]\s*)\S+/gi,
    '$1[redigido]'
  );
  // Token configurado (se existir) nunca aparece no erro.
  const token = getCredenciaisWhatsApp().token;
  if (token) texto = texto.split(token).join('[redigido]');
  return texto.slice(0, 500);
}

/**
 * Marca o item como falha.
 *
 * - Enquanto há tentativas restantes (backoff exponencial): o item volta para
 *   `PENDENTE` com `proxima_tentativa_em` — assim ele é retomado
 *   automaticamente quando a janela expira (nada se perde).
 * - Ao atingir o limite (5 tentativas): `FALHA` com `proxima_tentativa_em = null`
 *   (mantido para reenvio manual).
 */
export function registrarFalhaEnvio(id: number, tentativas: number, erro: unknown): void {
  const db = getDb();
  const ts = now();
  const mensagem = sanitizarErroOutbox(erro);
  const proxima = proximaTentativaBackoff(tentativas);

  withTransaction(db, (d) => {
    if (proxima === null) {
      d.prepare(
        `UPDATE whatsapp_outbox
         SET status = 'FALHA', ultimo_erro = ?, proxima_tentativa_em = NULL, atualizado_em = ?
         WHERE id = ?`
      ).run(mensagem, ts, id);
    } else {
      d.prepare(
        `UPDATE whatsapp_outbox
         SET status = 'PENDENTE', ultimo_erro = ?, proxima_tentativa_em = ?, atualizado_em = ?
         WHERE id = ?`
      ).run(mensagem, proxima, ts, id);
    }
  });
}

/**
 * Marca o item como falha (usado pelo handler IPC `gestao:outbox:marcarFalha`).
 * O item fica em `FALHA` — reenvio manual via `gestao:outbox:reenviar`.
 */
export function marcarOutboxFalha(id: number, erro: string, proximaTentativaEm?: string): void {
  const db = getDb();
  const ts = now();
  const mensagem = sanitizarErroOutbox(erro);
  withTransaction(db, (d) => {
    d.prepare(
      `UPDATE whatsapp_outbox
       SET status = 'FALHA', ultimo_erro = ?, proxima_tentativa_em = ?, atualizado_em = ?
       WHERE id = ?`
    ).run(mensagem, proximaTentativaEm ?? null, ts, id);
  });
}

export function reenviarOutbox(id: number): Result<void> {
  const db = getDb();

  try {
    return withTransaction(db, (d) => {
      const item = d.prepare('SELECT * FROM whatsapp_outbox WHERE id = ?').get(id) as
        | DbRow
        | undefined;
      if (!item) return fail('NAO_ENCONTRADO', 'Item da fila não encontrado');

      d.prepare(
        `UPDATE whatsapp_outbox SET status = 'PENDENTE', ultimo_erro = NULL,
          proxima_tentativa_em = NULL, atualizado_em = ?
         WHERE id = ? AND status IN ('FALHA', 'CANCELADO')`
      ).run(now(), id);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, criado_em)
         VALUES (?, 'Requeue Outbox', 'WhatsAppOutbox', ?, ?)`
      ).run('Sistema', String(id), now());

      return ok(undefined);
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao reenfileirar mensagem');
  }
}

/**
 * Backoff exponencial: 30s, 2min, 10min, 1h. Após 5 tentativas → desistir.
 */
export function proximaTentativaBackoff(tentativas: number): string | null {
  const atrasosMs = [30_000, 120_000, 600_000, 3_600_000];
  if (tentativas >= atrasosMs.length + 1) return null; // desiste
  const atraso = atrasosMs[Math.min(tentativas - 1, atrasosMs.length - 1)];
  return new Date(Date.now() + atraso).toISOString();
}
