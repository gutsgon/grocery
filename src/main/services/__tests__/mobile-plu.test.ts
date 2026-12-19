import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

vi.mock('electron', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-mobile-test-'));
  return {
    app: { getPath: () => dir },
  };
});

import { closeDb, openDb } from '../../db/db';
import { initDb } from '../../db/init';
import { getActiveProductByPlu, saveProduct } from '../products';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'emporio-mobile-db-'));
let dbPath = '';

beforeEach(() => {
  closeDb();
  dbPath = path.join(tmpDir, `mobile-${Date.now()}-${Math.random()}.sqlite`);
  openDb(dbPath);
  initDb();
});

afterEach(() => closeDb());

describe('consulta local por PLU', () => {
  it('resolve o PLU textual preservando zeros à esquerda', () => {
    const saved = saveProduct({
      nome: 'Farinha da Felicidade',
      codigoBarras: 'EAN-TEST-066200',
      plu: '066200',
      tipoVenda: 'G',
      precoVendaCentavos: 4999,
      ativo: true,
    }, 'teste');

    expect(saved.ok).toBe(true);
    const found = getActiveProductByPlu('066200');
    expect(found?.nome).toBe('Farinha da Felicidade');
    expect(found?.plu).toBe('066200');
    expect(found?.tipoVenda).toBe('G');
  });

  it('não retorna produto inativo', () => {
    const saved = saveProduct({
      nome: 'Produto inativo',
      codigoBarras: 'EAN-TEST-INACTIVE',
      plu: '123456',
      tipoVenda: 'G',
      precoVendaCentavos: 1000,
      ativo: false,
    }, 'teste');

    expect(saved.ok).toBe(true);
    expect(getActiveProductByPlu('123456')).toBeUndefined();
  });

  it('não retorna PLU desconhecido nem entrada malformada', () => {
    expect(getActiveProductByPlu('999999')).toBeUndefined();
    expect(getActiveProductByPlu('06620x')).toBeUndefined();
  });
});
