/**
 * Testes da fronteira IPC (validação de payload) e do backup do banco.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import Database from 'better-sqlite3';

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-ipc-'));

vi.mock('electron', () => {
  return {
    app: {
      getPath: () => tmpUserData,
      requestSingleInstanceLock: () => true,
      on: vi.fn(),
      whenReady: () => Promise.resolve(),
      quit: vi.fn(),
    },
    BrowserWindow: { getAllWindows: () => [] },
    ipcMain: { handle: vi.fn(), on: vi.fn() },
    dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
  } as any;
});

import { openDb, closeDb } from '../db/db';
import { initDb } from '../db/init';
import { criarBackup, pastaBackups, limparBackupsAntigos } from '../db/backup';
import {
  PayloadInvalidoError,
  exigirObjeto,
  textoObrigatorio,
  inteiroObrigatorio,
  arrayObrigatorio,
  enumObrigatorio,
  dataISO,
} from '../ipc-validators';

beforeEach(() => {
  closeDb();
  openDb(path.join(tmpUserData, `ipc-${Date.now()}.sqlite`));
  initDb();
});

afterEach(() => {
  closeDb();
});

/* ── Validação de payload ─────────────────────────────────────── */

describe('Validação de payload IPC', () => {
  it('rejeita payload que não é objeto', () => {
    expect(() => exigirObjeto('texto')).toThrow(PayloadInvalidoError);
    expect(() => exigirObjeto(null)).toThrow(PayloadInvalidoError);
    expect(() => exigirObjeto([1, 2, 3])).toThrow(PayloadInvalidoError);
  });

  it('exige texto não vazio e limitado', () => {
    expect(() => textoObrigatorio({}, 'nome')).toThrow(PayloadInvalidoError);
    expect(() => textoObrigatorio({ nome: '   ' }, 'nome')).toThrow(PayloadInvalidoError);
    expect(() => textoObrigatorio({ nome: 'x'.repeat(501) }, 'nome')).toThrow(
      PayloadInvalidoError
    );
    expect(textoObrigatorio({ nome: '  Chá  ' }, 'nome')).toBe('Chá');
  });

  it('exige número inteiro e finito', () => {
    expect(() => inteiroObrigatorio({}, 'valor')).toThrow(PayloadInvalidoError);
    expect(() => inteiroObrigatorio({ valor: 1.5 }, 'valor')).toThrow(PayloadInvalidoError);
    expect(() => inteiroObrigatorio({ valor: Number.NaN }, 'valor')).toThrow(
      PayloadInvalidoError
    );
    expect(() => inteiroObrigatorio({ valor: Number.POSITIVE_INFINITY }, 'valor')).toThrow(
      PayloadInvalidoError
    );
    expect(inteiroObrigatorio({ valor: 100 }, 'valor', { min: 0 })).toBe(100);
  });

  it('limita o tamanho de listas', () => {
    const itens = Array.from({ length: 501 }, (_, i) => i);
    expect(() => arrayObrigatorio({ itens }, 'itens', (v) => v)).toThrow(
      PayloadInvalidoError
    );
    expect(arrayObrigatorio({ itens: [1, 2] }, 'itens', (v) => v)).toEqual([1, 2]);
  });

  it('valida enums e datas', () => {
    expect(() => enumObrigatorio({ tipo: 'XX' }, 'tipo', ['UN', 'G'])).toThrow(
      PayloadInvalidoError
    );
    expect(enumObrigatorio({ tipo: 'G' }, 'tipo', ['UN', 'G'])).toBe('G');
    expect(() => dataISO('08/12/2026', 'vencimento')).toThrow(PayloadInvalidoError);
    expect(dataISO('2026-12-08', 'vencimento')).toBe('2026-12-08');
  });
});

/* ── Backup ───────────────────────────────────────────────────── */

describe('Backup do banco', () => {
  it('cria um arquivo .sqlite íntegro', async () => {
    const resultado = await criarBackup();
    expect(resultado.ok).toBe(true);
    if (!resultado.ok) return;

    const caminho = (resultado as any).data.caminho as string;
    expect(fs.existsSync(caminho)).toBe(true);
    expect(path.dirname(caminho)).toBe(pastaBackups());

    // O backup é um SQLite válido e íntegro
    const backup = new Database(caminho, { readonly: true });
    const integridade = backup.pragma('integrity_check', { simple: true }) as string;
    const tabelas = backup
      .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table'")
      .get() as { c: number };
    backup.close();

    expect(integridade).toBe('ok');
    expect(tabelas.c).toBeGreaterThan(10);
  });

  it('mantém apenas os 14 backups mais recentes', () => {
    const pasta = pastaBackups();
    fs.mkdirSync(pasta, { recursive: true });
    const base = Date.UTC(2026, 0, 1, 0, 0, 0);
    for (let i = 0; i < 20; i++) {
      const stamp = new Date(base + i * 60_000).toISOString().replace(/\D/g, '').slice(0, 14);
      const nome = `emporio-${stamp.slice(0, 8)}-${stamp.slice(8, 14)}.sqlite`;
      fs.writeFileSync(path.join(pasta, nome), 'x');
    }

    const antes = fs
      .readdirSync(pasta)
      .filter((n) => n.startsWith('emporio-') && n.endsWith('.sqlite')).length;

    const removidos = limparBackupsAntigos();
    const restantes = fs
      .readdirSync(pasta)
      .filter((n) => n.startsWith('emporio-') && n.endsWith('.sqlite'));

    expect(antes).toBeGreaterThan(14);
    expect(restantes.length).toBeLessThanOrEqual(14);
    expect(removidos).toBe(antes - restantes.length);
  });
});
