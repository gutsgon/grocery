/**
 * Serviço de Configurações da loja (Spec 02 — §9).
 *
 * Toda escrita passa por withTransaction. A configuração alimenta:
 * - alertas de validade (D-N padrão) e estoque baixo (limite padrão);
 * - WhatsApp (número + ativo) — a fila é local, o envio depende da rede.
 */

import { getDb, withTransaction } from '../db/db';
import type { ShopSettings } from '../../types';
import { ok, fail, type Result } from '../../lib/result';

type DbRow = Record<string, unknown>;

function mapSettings(row: DbRow): ShopSettings {
  return {
    id: Number(row.id),
    nomeLoja: String(row.nome_loja),
    endereco: row.endereco ? String(row.endereco) : undefined,
    telefone: row.telefone ? String(row.telefone) : undefined,
    cnpj: row.cnpj ? String(row.cnpj) : undefined,
    whatsappNumero: row.whatsapp_numero ? String(row.whatsapp_numero) : undefined,
    whatsappAtivo: Number(row.whatsapp_ativo) === 1,
    alertaValidadeDiasPadrao: Number(row.alerta_validade_dias_padrao),
    estoqueBaixoPadrao: Number(row.estoque_baixo_padrao),
    ultimaAtualizacaoEm: row.atualizado_em ? String(row.atualizado_em) : undefined,
  };
}

export function getConfig(): Result<ShopSettings> {
  const db = getDb();
  const row = db.prepare('SELECT * FROM settings WHERE id = 1').get() as DbRow | undefined;
  if (!row) return fail('NAO_ENCONTRADO', 'Configurações não encontradas');
  return ok(mapSettings(row));
}

export interface SalvarConfigInput {
  nomeLoja: string;
  endereco?: string;
  telefone?: string;
  cnpj?: string;
  whatsappNumero?: string;
  whatsappAtivo: boolean;
  alertaValidadeDiasPadrao: number;
  estoqueBaixoPadrao: number;
}

export function saveConfig(input: SalvarConfigInput): Result<ShopSettings> {
  const db = getDb();

  if (!input.nomeLoja?.trim()) {
    return fail('VALIDACAO', 'Nome da loja é obrigatório');
  }
  if (
    !Number.isInteger(input.alertaValidadeDiasPadrao) ||
    input.alertaValidadeDiasPadrao < 0
  ) {
    return fail('VALIDACAO', 'Alerta de validade padrão deve ser um inteiro >= 0');
  }
  if (!Number.isInteger(input.estoqueBaixoPadrao) || input.estoqueBaixoPadrao < 0) {
    return fail('VALIDACAO', 'Estoque baixo padrão deve ser um inteiro >= 0');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = new Date().toISOString();

      d.prepare(
        `UPDATE settings SET
          nome_loja = ?, endereco = ?, telefone = ?, cnpj = ?,
          whatsapp_numero = ?, whatsapp_ativo = ?,
          alerta_validade_dias_padrao = ?, estoque_baixo_padrao = ?,
          atualizado_em = ?
         WHERE id = 1`
      ).run(
        input.nomeLoja.trim(),
        input.endereco ?? null,
        input.telefone ?? null,
        input.cnpj ?? null,
        input.whatsappNumero ?? null,
        input.whatsappAtivo ? 1 : 0,
        input.alertaValidadeDiasPadrao,
        input.estoqueBaixoPadrao,
        ts
      );

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, criado_em)
         VALUES (?, 'Update Settings', 'Settings', '1', ?)`
      ).run('Sistema', ts);

      const row = d.prepare('SELECT * FROM settings WHERE id = 1').get() as DbRow;
      return ok(mapSettings(row));
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao salvar configurações');
  }
}
