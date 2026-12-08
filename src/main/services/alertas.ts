/**
 * Serviço de Alertas e Fila WhatsApp (Spec 04).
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

const now = () => new Date().toISOString();
const hojeISO = () => new Date().toISOString().split('T')[0]; // YYYY-MM-DD local

function mapOutbox(row: any): WhatsAppOutboxItem {
  return {
    id: row.id,
    tipo: row.tipo,
    dedupeKey: row.dedupe_key,
    telefone: row.telefone,
    mensagem: row.mensagem,
    status: row.status,
    tentativas: row.tentativas,
    proximaTentativaEm: row.proxima_tentativa_em || undefined,
    ultimoErro: row.ultimo_erro || undefined,
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
    enviadoEm: row.enviado_em || undefined,
  };
}

/* ── Geração de alertas (transacional) ────────────────────────── */

export interface GerarAlertasResult {
  estoqueBaixo: number;
  validadeProxima: number;
  enfileirados: number;
}

export function gerarAlertas(
  whatsappNumero?: string,
  whatsappAtivo = false
): GerarAlertasResult {
  const db = getDb();
  const hoje = hojeISO();
  const ts = now();

  let estoqueBaixo = 0;
  let validadeProxima = 0;
  let enfileirados = 0;

  withTransaction(db, (d) => {
    // --- Alerta de estoque baixo ---
    const settings = d
      .prepare(
        'SELECT estoque_baixo_padrao, alerta_validade_dias_padrao FROM settings WHERE id = 1'
      )
      .get() as {
      estoque_baixo_padrao: number;
      alerta_validade_dias_padrao: number;
    };
    const estoqueBaixoPadrao = Number(settings.estoque_baixo_padrao);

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
        const mensagem = `Estoque baixo: ${p.nome} — ${p.estoque_atual} un (mín. ${p.estoque_minimo ?? settings.estoque_baixo_padrao}).`;
        d.prepare(
          `INSERT INTO whatsapp_outbox (id, tipo, dedupe_key, telefone, mensagem, status, tentativas, criado_em, atualizado_em)
           VALUES (?, 'ESTOQUE_BAIXO', ?, ?, ?, 'PENDENTE', 0, ?, ?)`
        ).run(`wba-${Date.now()}`, dedupeKey, whatsappNumero, mensagem, ts, ts);
        enfileirados++;
      }
    }

    // --- Alerta de validade (D-N) ---
    const produtos = d
      .prepare(
        `SELECT p.id, p.nome, p.alerta_validade_dias, b.id AS batch_id, b.codigo_lote,
          b.quantidade_atual, b.validade
         FROM product_batches b
         JOIN products p ON p.id = b.product_id
         WHERE p.ativo = 1
           AND b.quantidade_atual > 0
           AND b.validade IS NOT NULL`
      )
      .all() as Array<{
      id: string;
      nome: string;
      alerta_validade_dias?: number;
      batch_id: string;
      codigo_lote: string;
      quantidade_atual: number;
      validade: string;
    }>;

    for (const p of produtos) {
      const janela = p.alerta_validade_dias ?? Number(settings.alerta_validade_dias_padrao);
      if (janela === 0) continue; // produto desabilitou alerta

      const validade = new Date(p.validade);
      const hojeDate = new Date(hoje);
      hojeDate.setHours(0, 0, 0, 0);
      const diasRestantes = Math.round(
        (validade.getTime() - hojeDate.getTime()) / (1000 * 60 * 60 * 24)
      );

      // Vencido (dias < 0) não gera "vence em", já está vencido
      if (diasRestantes < 0) continue;
      // Fora da janela de alerta
      if (diasRestantes > janela) continue;

      validadeProxima++;
      const dedupeKey = `VALIDADE:${p.id}:${p.batch_id}:${hoje}`;
      const jaExiste = d
        .prepare('SELECT id FROM whatsapp_outbox WHERE dedupe_key = ?')
        .get(dedupeKey);
      if (!jaExiste && whatsappAtivo && whatsappNumero) {
        const mensagem = `Validade: ${p.nome} (lote ${p.codigo_lote}) vence em ${diasRestantes} dia(s) (${validade.toLocaleDateString('pt-BR')}). Restam ${p.quantidade_atual} un.`;
        d.prepare(
          `INSERT INTO whatsapp_outbox (id, tipo, dedupe_key, telefone, mensagem, status, tentativas, criado_em, atualizado_em)
           VALUES (?, 'VALIDADE', ?, ?, ?, 'PENDENTE', 0, ?, ?)`
        ).run(`wbv-${Date.now()}`, dedupeKey, whatsappNumero, mensagem, ts, ts);
        enfileirados++;
      }
    }

    d.prepare(
      `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
       VALUES (?, 'Generate Alerts', 'Alert', null, ?, ?)`
    ).run(
      'Sistema',
      JSON.stringify({ estoqueBaixo, validadeProxima, enfileirados }),
      ts
    );
  });

  return { estoqueBaixo, validadeProxima, enfileirados };
}

export function listarAlertas(): Array<{
  tipo: string;
  produtoId: string;
  produtoNome: string;
  lote?: string;
  dias?: number;
  quantidade: number;
  dedupeKey: string;
}> {
  const db = getDb();
  const hoje = hojeISO();
  const resultado: Array<{
    tipo: string;
    produtoId: string;
    produtoNome: string;
    lote?: string;
    dias?: number;
    quantidade: number;
    dedupeKey: string;
  }> = [];

  const settings = db
    .prepare(
      'SELECT estoque_baixo_padrao, alerta_validade_dias_padrao FROM settings WHERE id = 1'
    )
    .get() as {
    estoque_baixo_padrao: number;
    alerta_validade_dias_padrao: number;
  };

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
    const validade = new Date(l.validade);
    const hojeDate = new Date(hoje);
    hojeDate.setHours(0, 0, 0, 0);
    const diasRestantes = Math.round(
      (validade.getTime() - hojeDate.getTime()) / (1000 * 60 * 60 * 24)
    );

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

  return db.prepare(sql).all(params).map(mapOutbox);
}

/**
 * Claim atômico: pega o próximo item PENDENTE e marca como ENVIANDO.
 * Retorna null se não houver itens.
 */
export function claimProximoOutbox(): WhatsAppOutboxItem | null {
  const db = getDb();
  const ts = now();

  const row = db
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
    .get(ts) as any;

  if (!row) return null;
  return mapOutbox(row);
}

export function marcarOutboxEnviado(id: number): void {
  const db = getDb();
  const ts = now();
  db.prepare(
    `UPDATE whatsapp_outbox SET status = 'ENVIADO', atualizado_em = ?, enviado_em = ?
     WHERE id = ?`
  ).run(ts, ts, id);
}

export function marcarOutboxFalha(
  id: number,
  erro: string,
  proximaTentativaEm?: string
): void {
  const db = getDb();
  const ts = now();
  db.prepare(
    `UPDATE whatsapp_outbox
     SET status = 'FALHA', ultimo_erro = ?, proxima_tentativa_em = ?, atualizado_em = ?
     WHERE id = ?`
  ).run(erro.slice(0, 500), proximaTentativaEm ?? null, ts, id);
}

export function reenviarOutbox(id: number): Result<void> {
  const db = getDb();
  const item = db
    .prepare('SELECT * FROM whatsapp_outbox WHERE id = ?')
    .get(id) as any;
  if (!item) return fail('NAO_ENCONTRADO', 'Item da fila não encontrado');

  db.prepare(
    `UPDATE whatsapp_outbox SET status = 'PENDENTE', ultimo_erro = NULL,
      proxima_tentativa_em = NULL, atualizado_em = ?
     WHERE id = ? AND status IN ('FALHA', 'CANCELADO')`
  ).run(now(), id);

  return ok(undefined);
}

/**
 * Backoff exponencial: 30s, 2min, 10min, 1h. Após 5 tentativas → FALHA permanente.
 */
export function proximaTentativaBackoff(tentativas: number): string | null {
  const atrasosMs = [30_000, 120_000, 600_000, 3_600_000];
  if (tentativas >= atrasosMs.length + 1) return null; // desiste
  const atraso = atrasosMs[Math.min(tentativas - 1, atrasosMs.length - 1)];
  return new Date(Date.now() + atraso).toISOString();
}
