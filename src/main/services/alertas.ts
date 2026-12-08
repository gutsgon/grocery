/**
 * Serviço de Alertas e Fila WhatsApp (Spec 04 — base criada na Spec 02).
 *
 * Regras:
 * - Alerta de validade: padrão D-7 (settings.alerta_validade_dias_padrao),
 *   override por produto (products.alerta_validade_dias). 0 = sem alerta.
 * - 1 alerta por (produto, lote) por dia → dedupe_key.
 * - Estoque baixo: estoque_atual <= estoque_minimo (ou padrão).
 * - Outbox: enfileiramento sempre local, transacional, nunca depende de rede.
 * - Claim atômico para envio (um worker por vez).
 */

import Database from 'better-sqlite3';
import { getDb, withTransaction } from '../db/db';
import type { WhatsAppOutboxItem, AlertaResumo } from '../../types';
import { Result, ok, fail } from '../../lib/result';
import { diasAte, hojeLocalISO } from '../../lib/data-local';

const now = () => new Date().toISOString();

type DbRow = Record<string, unknown>;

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

export interface GerarAlertasResult {
  estoqueBaixo: number;
  validadeProxima: number;
  enfileirados: number;
}

/**
 * Gera os alertas do dia. Sempre local e transacional.
 * `whatsapp_ativo = 0` não impede a criação dos alertas internos (o badge da
 * UI), apenas não enfileira mensagem no WhatsApp.
 */
export function gerarAlertas(
  whatsappNumero?: string,
  whatsappAtivo = false
): GerarAlertasResult {
  const db = getDb();
  const hoje = hojeLocalISO();
  const ts = now();

  let estoqueBaixo = 0;
  let validadeProxima = 0;
  let enfileirados = 0;

  withTransaction(db, (d) => {
    const settings = d
      .prepare(
        'SELECT estoque_baixo_padrao, alerta_validade_dias_padrao FROM settings WHERE id = 1'
      )
      .get() as { estoque_baixo_padrao: number; alerta_validade_dias_padrao: number };
    const estoqueBaixoPadrao = Number(settings.estoque_baixo_padrao);

    // --- Alerta de estoque baixo ---
    const produtosBaixo = d
      .prepare(
        `SELECT id, nome, estoque_atual, estoque_minimo
         FROM products
         WHERE ativo = 1
           AND estoque_atual <= COALESCE(estoque_minimo, ?)`
      )
      .all(estoqueBaixoPadrao) as Array<{
      id: string;
      nome: string;
      estoque_atual: number;
      estoque_minimo?: number;
    }>;

    for (const p of produtosBaixo) {
      estoqueBaixo++;
      const dedupeKey = `ESTOQUE:${p.id}:${hoje}`;
      const jaExiste = d
        .prepare('SELECT id FROM whatsapp_outbox WHERE dedupe_key = ?')
        .get(dedupeKey);
      if (!jaExiste && whatsappAtivo && whatsappNumero) {
        const minimo = p.estoque_minimo ?? estoqueBaixoPadrao;
        const mensagem = `Estoque baixo: ${p.nome} — ${p.estoque_atual} un (mín. ${minimo}).`;
        d.prepare(
          `INSERT INTO whatsapp_outbox (tipo, dedupe_key, telefone, mensagem, status, tentativas, criado_em, atualizado_em)
           VALUES ('ESTOQUE_BAIXO', ?, ?, ?, 'PENDENTE', 0, ?, ?)`
        ).run(dedupeKey, whatsappNumero, mensagem, ts, ts);
        enfileirados++;
      }
    }

    // --- Alerta de validade (D-N) ---
    const lotes = d
      .prepare(
        `SELECT p.id AS produto_id, p.nome AS produto_nome, p.alerta_validade_dias,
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
      alerta_validade_dias?: number;
      batch_id: string;
      codigo_lote: string;
      quantidade_atual: number;
      validade: string;
    }>;

    for (const l of lotes) {
      const janela = l.alerta_validade_dias ?? Number(settings.alerta_validade_dias_padrao);
      if (janela === 0) continue; // produto desabilitou o alerta

      const diasRestantes = diasAte(l.validade, hoje);
      if (diasRestantes < 0) continue; // já vencido: não é "vence em", é perdeu a validade
      if (diasRestantes > janela) continue; // fora da janela

      validadeProxima++;
      const dedupeKey = `VALIDADE:${l.produto_id}:${l.batch_id}:${hoje}`;
      const jaExiste = d
        .prepare('SELECT id FROM whatsapp_outbox WHERE dedupe_key = ?')
        .get(dedupeKey);
      if (!jaExiste && whatsappAtivo && whatsappNumero) {
        const dataFormatada = new Date(`${l.validade}T12:00:00`).toLocaleDateString('pt-BR');
        const mensagem = `Validade: ${l.produto_nome} (lote ${l.codigo_lote}) vence em ${diasRestantes} dia(s) (${dataFormatada}). Restam ${l.quantidade_atual} un.`;
        d.prepare(
          `INSERT INTO whatsapp_outbox (tipo, dedupe_key, telefone, mensagem, status, tentativas, criado_em, atualizado_em)
           VALUES ('VALIDADE', ?, ?, ?, 'PENDENTE', 0, ?, ?)`
        ).run(dedupeKey, whatsappNumero, mensagem, ts, ts);
        enfileirados++;
      }
    }

    d.prepare(
      `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
       VALUES (?, 'Generate Alerts', 'Alert', null, ?, ?)`
    ).run('Sistema', JSON.stringify({ estoqueBaixo, validadeProxima, enfileirados }), ts);
  });

  return { estoqueBaixo, validadeProxima, enfileirados };
}

export interface AlertaListado {
  tipo: string;
  produtoId: string;
  produtoNome: string;
  lote?: string;
  dias?: number;
  quantidade: number;
  dedupeKey: string;
}

export function listarAlertas(): AlertaListado[] {
  const db = getDb();
  const hoje = hojeLocalISO();
  const resultado: AlertaListado[] = [];

  const settings = db
    .prepare(
      'SELECT estoque_baixo_padrao, alerta_validade_dias_padrao FROM settings WHERE id = 1'
    )
    .get() as { estoque_baixo_padrao: number; alerta_validade_dias_padrao: number };

  // Estoque baixo
  const baixo = db
    .prepare(
      `SELECT id, nome, estoque_atual, estoque_minimo
       FROM products
       WHERE ativo = 1
         AND estoque_atual <= COALESCE(estoque_minimo, ?)`
    )
    .all(settings.estoque_baixo_padrao) as Array<{
    id: string;
    nome: string;
    estoque_atual: number;
    estoque_minimo?: number;
  }>;
  for (const p of baixo) {
    resultado.push({
      tipo: 'ESTOQUE_BAIXO',
      produtoId: p.id,
      produtoNome: p.nome,
      quantidade: p.estoque_atual,
      dedupeKey: `ESTOQUE:${p.id}:${hoje}`,
    });
  }

  // Validade próxima/vencida
  const lotes = db
    .prepare(
      `SELECT p.id AS produto_id, p.nome AS produto_nome, p.alerta_validade_dias,
        b.id AS batch_id, b.codigo_lote, b.quantidade_atual, b.validade
       FROM product_batches b
       JOIN products p ON p.id = b.product_id
       WHERE p.ativo = 1 AND b.quantidade_atual > 0 AND b.validade IS NOT NULL`
    )
    .all() as Array<{
    produto_id: string;
    produto_nome: string;
    alerta_validade_dias?: number;
    batch_id: string;
    codigo_lote: string;
    quantidade_atual: number;
    validade: string;
  }>;

  for (const l of lotes) {
    const janela = l.alerta_validade_dias ?? Number(settings.alerta_validade_dias_padrao);
    const diasRestantes = diasAte(l.validade, hoje);

    if (diasRestantes < 0) {
      resultado.push({
        tipo: 'VALIDADE_VENCIDA',
        produtoId: l.produto_id,
        produtoNome: l.produto_nome,
        lote: l.codigo_lote,
        dias: diasRestantes,
        quantidade: l.quantidade_atual,
        dedupeKey: `VALIDADE:${l.produto_id}:${l.batch_id}:${hoje}`,
      });
    } else if (diasRestantes <= janela) {
      resultado.push({
        tipo: 'VALIDADE_PROXIMA',
        produtoId: l.produto_id,
        produtoNome: l.produto_nome,
        lote: l.codigo_lote,
        dias: diasRestantes,
        quantidade: l.quantidade_atual,
        dedupeKey: `VALIDADE:${l.produto_id}:${l.batch_id}:${hoje}`,
      });
    }
  }

  return resultado;
}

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

/* ── Outbox WhatsApp ─────────────────────────────────────────── */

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
  sql += ' ORDER BY criado_em ASC';
  if (filtro.limite) {
    sql += ' LIMIT ?';
    params.push(filtro.limite);
  }

  const rows = db.prepare(sql).all(params) as DbRow[];
  return rows.map(mapOutbox);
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
           ORDER BY criado_em ASC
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

export function marcarOutboxFalha(id: number, erro: string, proximaTentativaEm?: string): void {
  const db = getDb();
  const ts = now();
  withTransaction(db, (d) => {
    d.prepare(
      `UPDATE whatsapp_outbox
       SET status = 'FALHA', ultimo_erro = ?, proxima_tentativa_em = ?, atualizado_em = ?
       WHERE id = ?`
    ).run(erro.slice(0, 500), proximaTentativaEm ?? null, ts, id);
  });
}

export function reenviarOutbox(id: number): Result<void> {
  const db = getDb();

  try {
    return withTransaction(db, (d) => {
      const item = d.prepare('SELECT * FROM whatsapp_outbox WHERE id = ?').get(id) as DbRow | undefined;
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

/** Lê as configurações de WhatsApp do banco. */
export function getConfigWhatsApp(): { numero?: string; ativo: boolean } {
  const db = getDb();
  const row = db
    .prepare('SELECT whatsapp_numero, whatsapp_ativo FROM settings WHERE id = 1')
    .get() as { whatsapp_numero: string | null; whatsapp_ativo: number } | undefined;
  return {
    numero: row?.whatsapp_numero ?? undefined,
    ativo: Number(row?.whatsapp_ativo ?? 0) === 1,
  };
}
