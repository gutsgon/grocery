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

  const resolvedPath = dbPath ?? path.join(app.getPath('userData'), 'emporio.sqlite');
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
 * Executa fn dentro de uma transação atômica (BEGIN IMMEDIATE).
 * Qualquer erro dispara ROLLBACK e propaga a exceção.
 * Proibido iniciar transações aninhadas.
 */
export function withTransaction<T>(database: Database.Database, fn: (d: Database.Database) => T): T {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(database);
    database.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch (rollbackError) {
      // ROLLBACK falhou — estado possivelmente inconsistente, logar
      console.error('Falha no ROLLBACK:', rollbackError);
    }
    throw error;
  }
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
