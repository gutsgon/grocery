/**
 * Backup do banco (Spec 02 — §4).
 *
 * Regras:
 * - Usar `db.backup(destino)` (API do better-sqlite3): NUNCA copiar o arquivo
 *   com `fs.copyFile` enquanto o WAL está ativo.
 * - Destino: `userData/backups/emporio-YYYYMMDD-HHmmss.sqlite`.
 * - Retenção: mantém os 14 backups mais recentes.
 * - Roda no início do app e uma vez por dia.
 */

import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { getDb } from './db';
import { ok, fail, type Result } from '../../lib/result';

const RETENCAO = 14;

export function pastaBackups(): string {
  return path.join(app.getPath('userData'), 'backups');
}

function nomeBackup(): string {
  const agora = new Date();
  const d = agora.toISOString().slice(0, 10).replace(/-/g, '');
  const hhmmss = agora.toISOString().slice(11, 19).replace(/:/g, '');
  return `emporio-${d}-${hhmmss}.sqlite`;
}

/** Remove backups antigos, mantendo os `RETENCAO` mais recentes. */
export function limparBackupsAntigos(): number {
  const pasta = pastaBackups();
  if (!fs.existsSync(pasta)) return 0;

  const arquivos = fs
    .readdirSync(pasta)
    .filter((n) => n.startsWith('emporio-') && n.endsWith('.sqlite'))
    .sort()
    .reverse();

  let removidos = 0;
  for (const nome of arquivos.slice(RETENCAO)) {
    try {
      fs.unlinkSync(path.join(pasta, nome));
      removidos++;
    } catch {
      /* arquivo bloqueado: tenta de novo no próximo backup */
    }
  }
  return removidos;
}

/**
 * Cria um backup consistente do banco. Retorna o caminho do arquivo gerado.
 */
export async function criarBackup(): Promise<Result<{ caminho: string }>> {
  const db = getDb();
  const pasta = pastaBackups();

  try {
    fs.mkdirSync(pasta, { recursive: true });
    const destino = path.join(pasta, nomeBackup());

    // `backup()` do better-sqlite3 usa a API de backup do SQLite (WAL-safe).
    await db.backup(destino);

    limparBackupsAntigos();

    return ok({ caminho: destino });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao criar backup');
  }
}

/**
 * Backup automático: cria um por dia. Chamado no boot do app.
 * Falhas não derrubam o app (o banco segue funcionando).
 */
export async function backupAutomatico(): Promise<void> {
  const pasta = pastaBackups();
  const hoje = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const jaTemHoje = fs.existsSync(pasta)
    ? fs
        .readdirSync(pasta)
        .some((n) => n.startsWith(`emporio-${hoje}-`) && n.endsWith('.sqlite'))
    : false;

  if (jaTemHoje) return;

  const resultado = await criarBackup();
  if (!resultado.ok) {
    console.error('Falha no backup automático:', resultado.error.message);
  }
}
