/**
 * Serviço de Configurações da loja (Spec 02 — §9).
 *
 * Toda escrita passa por withTransaction. A configuração alimenta:
 * - alertas de validade (D-N padrão) e estoque baixo (limite padrão);
 * - WhatsApp (número + ativo) — a fila é local, o envio depende da rede.
 *
 * Spec 04: o token da Cloud API (Meta) fica no SQLite local e NUNCA é
 * devolvido ao renderer — a API pública deste módulo expõe apenas
 * `tokenConfigurado: boolean`. O token cru só sai por `getCredenciaisWhatsApp`,
 * usado exclusivamente pelo provider Cloud API (main).
 */

import { getDb, withTransaction } from '../db/db';
import type { ShopSettings } from '../../types';
import { ok, fail, type Result } from '../../lib/result';

type DbRow = Record<string, unknown>;

/** Padrão E.164: `+` seguido de 8 a 15 dígitos (primeiro dígito ≠ 0). */
const REGEX_E164 = /^\+[1-9]\d{7,14}$/;

/** Limite defensivo do token (o token real da Meta é bem menor que isso). */
const TAMANHO_MAX_TOKEN = 500;
const TAMANHO_MAX_PHONE_NUMBER_ID = 100;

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

      // O telefone do WhatsApp é compartilhado com a tela de WhatsApp
      // (mesma coluna). Quando o campo não vem no payload, ele é preservado
      // (a limpeza explícita é feita por `saveConfigWhatsApp`).
      const atual = d.prepare('SELECT whatsapp_numero FROM settings WHERE id = 1').get() as
        | { whatsapp_numero: string | null }
        | undefined;
      const whatsappNumero =
        input.whatsappNumero === undefined
          ? (atual?.whatsapp_numero ?? null)
          : input.whatsappNumero.trim().length > 0
            ? input.whatsappNumero.trim()
            : null;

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
        whatsappNumero,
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

/* ── WhatsApp (Spec 04 — §4 e §5) ─────────────────────────────── */

/**
 * Configuração pública do WhatsApp.
 *
 * Nunca contém o token: apenas a informação de que ele existe.
 */
export interface ConfigWhatsApp {
  /** Telefone da loja em E.164 (ex.: +5511999999999). */
  numero?: string;
  /** Envio automático ligado/desligado. */
  ativo: boolean;
  /** Há token da Cloud API configurado? (boolean — nunca o valor). */
  tokenConfigurado: boolean;
  /** `phone_number_id` da Meta. */
  phoneNumberId?: string;
}

/**
 * Credenciais cruas da Cloud API.
 *
 * USO RESTRITO AO MAIN (provider `CloudApiProvider`). Nunca devolver por IPC,
 * nunca logar.
 */
export interface CredenciaisWhatsApp {
  token?: string;
  phoneNumberId?: string;
  tokenConfigurado: boolean;
}

function lerLinhaWhatsApp(): DbRow | undefined {
  const db = getDb();
  return db
    .prepare(
      `SELECT whatsapp_numero, whatsapp_ativo, whatsapp_token, whatsapp_phone_number_id
       FROM settings WHERE id = 1`
    )
    .get() as DbRow | undefined;
}

/** Configuração pública do WhatsApp (sem token). */
export function getConfigWhatsApp(): ConfigWhatsApp {
  const row = lerLinhaWhatsApp();
  const token = row?.whatsapp_token ? String(row.whatsapp_token) : '';
  return {
    numero: row?.whatsapp_numero ? String(row.whatsapp_numero) : undefined,
    ativo: Number(row?.whatsapp_ativo ?? 0) === 1,
    tokenConfigurado: token.trim().length > 0,
    phoneNumberId: row?.whatsapp_phone_number_id
      ? String(row.whatsapp_phone_number_id)
      : undefined,
  };
}

/** Credenciais da Cloud API (uso exclusivo do main). */
export function getCredenciaisWhatsApp(): CredenciaisWhatsApp {
  const row = lerLinhaWhatsApp();
  const token = row?.whatsapp_token ? String(row.whatsapp_token).trim() : '';
  return {
    token: token.length > 0 ? token : undefined,
    phoneNumberId: row?.whatsapp_phone_number_id
      ? String(row.whatsapp_phone_number_id).trim()
      : undefined,
    tokenConfigurado: token.length > 0,
  };
}

export interface SalvarWhatsAppInput {
  /** `undefined` mantém o telefone atual; string vazia limpa. */
  telefone?: string;
  /** Liga/desliga o envio automático. */
  ativo: boolean;
  /** `undefined` ou vazio mantém o token atual (nunca é apagado por engano). */
  token?: string;
  /** `undefined` mantém; string vazia limpa. */
  phoneNumberId?: string;
}

/**
 * Salva a configuração do WhatsApp.
 *
 * Regras:
 * - Telefone validado em E.164 (`+55...`).
 * - Token em branco = manter o atual.
 * - O token NUNCA volta na resposta (só `tokenConfigurado`).
 */
export function saveConfigWhatsApp(input: SalvarWhatsAppInput): Result<ConfigWhatsApp> {
  const db = getDb();

  if (input.telefone !== undefined && input.telefone.trim().length > 0) {
    if (!REGEX_E164.test(input.telefone.trim())) {
      return fail(
        'VALIDACAO',
        'Telefone do WhatsApp deve estar em E.164 (ex.: +5511999999999)'
      );
    }
  }
  if (input.token !== undefined && input.token.trim().length > TAMANHO_MAX_TOKEN) {
    return fail('VALIDACAO', 'Token do WhatsApp excede o limite de caracteres');
  }
  if (
    input.phoneNumberId !== undefined &&
    input.phoneNumberId.trim().length > TAMANHO_MAX_PHONE_NUMBER_ID
  ) {
    return fail('VALIDACAO', 'phone_number_id excede o limite de caracteres');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = new Date().toISOString();

      const campos: string[] = ['whatsapp_ativo = ?', 'atualizado_em = ?'];
      const valores: unknown[] = [input.ativo ? 1 : 0, ts];

      if (input.telefone !== undefined) {
        campos.push('whatsapp_numero = ?');
        valores.push(input.telefone.trim().length > 0 ? input.telefone.trim() : null);
      }
      if (input.token !== undefined && input.token.trim().length > 0) {
        campos.push('whatsapp_token = ?');
        valores.push(input.token.trim());
      }
      if (input.phoneNumberId !== undefined) {
        campos.push('whatsapp_phone_number_id = ?');
        valores.push(
          input.phoneNumberId.trim().length > 0 ? input.phoneNumberId.trim() : null
        );
      }

      d.prepare(`UPDATE settings SET ${campos.join(', ')} WHERE id = 1`).run(valores);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, criado_em)
         VALUES (?, 'Update WhatsApp Settings', 'Settings', '1', ?)`
      ).run('Sistema', ts);

      return ok(getConfigWhatsApp());
    });
  } catch (error: unknown) {
    return fail(
      'DB',
      error instanceof Error ? error.message : 'Erro ao salvar a configuração do WhatsApp'
    );
  }
}
