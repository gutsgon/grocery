/**
 * Conexão SQLite única do Main Process.
 *
 * Regras inegociáveis (Spec 02):
 * - Uma única conexão, aberta no main, nunca no renderer.
 * - WAL + synchronous=NORMAL + foreign_keys=ON + busy_timeout.
 * - TODA escrita passa por withTransaction (BEGIN IMMEDIATE / COMMIT / ROLLBACK).
 * - Melhor-sqlite3 é síncrono; serializamos naturalmente.
 */

import Database from 'better-sqlite3';
import path from 'path';
import { app } from 'electron';

let db: Database.Database | null = null;

export function openDb(dbPath?: string): Database.Database {
  if (db) return db;

  // `EMPORIO_DB_PATH` permite isolar o banco em testes E2E (arquivo próprio
  // por execução). Não altera nenhuma regra de validação — é só o caminho.
  const caminhoEnv = process.env.EMPORIO_DB_PATH;
  const resolvedPath =
    dbPath ?? caminhoEnv ?? path.join(app.getPath('userData'), 'emporio.sqlite');
  db = new Database(resolvedPath);

  // PRAGMAs de segurança e desempenho
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  return db;
}

export function getDb(): Database.Database {
  if (!db) throw new Error('Banco não inicializado. Chame openDb() primeiro.');
  return db;
}

/**
 * Resultado de domínio que indica falha (usado para abortar a transação).
 * Verificação estrutural: não importa nada, evitando ciclo com src/lib.
 */
function ehResultadoComFalha(valor: unknown): valor is { ok: false; error: unknown } {
  return (
    typeof valor === 'object' &&
    valor !== null &&
    'ok' in valor &&
    (valor as { ok: unknown }).ok === false
  );
}

/**
 * Executa fn dentro de uma transação atômica (BEGIN IMMEDIATE).
 *
 * - Se fn lançar → ROLLBACK e a exceção é propagada.
 * - Se fn devolver um Result com `ok: false` → ROLLBACK e o valor é devolvido
 *   (nada é persistido; validações que falham no meio não deixam estado parcial).
 * - Caso contrário → COMMIT.
 *
 * Transações aninhadas são proibidas: use funções internas que recebem `d`.
 */
export function withTransaction<T>(database: Database.Database, fn: (d: Database.Database) => T): T {
  if (database.inTransaction) {
    throw new Error('Transação aninhada não é permitida');
  }

  database.exec('BEGIN IMMEDIATE');
  let resultado: T;
  try {
    resultado = fn(database);
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch (rollbackError) {
      console.error('Falha no ROLLBACK:', rollbackError);
    }
    throw error;
  }

  if (ehResultadoComFalha(resultado)) {
    try {
      database.exec('ROLLBACK');
    } catch (rollbackError) {
      console.error('Falha no ROLLBACK:', rollbackError);
    }
    return resultado;
  }

  database.exec('COMMIT');
  return resultado;
}

export function closeDb(): void {
  if (db) {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      /* ignorar falha de checkpoint no fechamento */
    }
    db.close();
    db = null;
  }
}
