/**
 * Serviço de Produtos e Estoque (Spec 02).
 *
 * Regras:
 * - Toda escrita passa por withTransaction (BEGIN IMMEDIATE / COMMIT / ROLLBACK).
 * - O ledger `stock_movements` é a fonte da verdade; `products.estoque_atual`
 *   é materializado na MESMA transação.
 * - `stock_movements.quantidade` é ASSINADA: + entrada, - saída.
 * - Idempotência via tabela `idempotency_keys` (escopo + chave).
 * - Produto com lotes: toda entrada/saída é feita por lote; divergência entre
 *   a soma dos lotes e o estoque materializado é erro `LOTE_INCONSISTENTE`
 *   (nunca corrigida silenciosamente).
 */

import Database from 'better-sqlite3';
import { getDb, withTransaction } from '../db/db';
import type { Product, ProductBatch } from '../../types';
import { ok, fail, type Result } from '../../lib/result';
import { hojeLocalISO } from '../../lib/data-local';
import { ESCOPO_ESTOQUE_ENTRADA, chaveRegistrada, registrarChave } from './idempotencia';

const now = () => new Date().toISOString();

type DbRow = Record<string, unknown>;

function mapProduct(row: DbRow): Product {
  return {
    id: String(row.id),
    nome: String(row.nome),
    categoriaId: row.categoria_id ? String(row.categoria_id) : undefined,
    categoriaNome: row.categoria_nome ? String(row.categoria_nome) : undefined,
    codigoBarras: row.codigo_barras ? String(row.codigo_barras) : undefined,
    tipoVenda: row.tipo_venda === 'G' ? 'G' : 'UN',
    precoVendaCentavos: Number(row.preco_venda_centavos),
    custoCentavos: Number(row.custo_centavos),
    estoqueAtual: Number(row.estoque_atual),
    estoqueMinimo: row.estoque_minimo !== null && row.estoque_minimo !== undefined
      ? Number(row.estoque_minimo)
      : undefined,
    alertaValidadeDias:
      row.alerta_validade_dias !== null && row.alerta_validade_dias !== undefined
        ? Number(row.alerta_validade_dias)
        : undefined,
    ativo: Number(row.ativo) === 1,
    criadoEm: String(row.criado_em),
    atualizadoEm: String(row.atualizado_em),
  };
}

function mapBatch(row: DbRow): ProductBatch {
  return {
    id: String(row.id),
    productId: String(row.product_id),
    codigoLote: String(row.codigo_lote),
    quantidadeInicial: Number(row.quantidade_inicial),
    quantidadeAtual: Number(row.quantidade_atual),
    validade: row.validade ? String(row.validade) : undefined,
    custoCentavos: Number(row.custo_centavos),
    recebidoEm: String(row.recebido_em),
    criadoEm: String(row.criado_em),
  };
}

/* ── Produtos ─────────────────────────────────────────────────── */

export interface ListProductsFilter {
  ativo?: boolean;
  categoriaId?: string;
  busca?: string;
  estoqueBaixo?: boolean;
  vencendoDias?: number;
}

/**
 * Normaliza o texto de pesquisa: minúsculas e sem acento.
 *
 * O dono digita "cafe" e precisa achar "Café"; digita "acucar" e acha
 * "Açúcar". O `LIKE` do SQLite só casa ASCII, então a comparação é feita
 * sobre a coluna já normalizada por `lower()` + um `replace` dos acentos
 * mais comuns do português.
 */
function normalizarBusca(texto: string): string {
  return texto
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Trocas de caracteres acentuados → ASCII, para a busca sem acento.
 *
 * O SQLite não tem `unaccent` e o `lower()` só trata ASCII, então removemos
 * os diacríticos mais comuns do português com `replace` aninhado — nas duas
 * caixas (o `lower()` deixa 'É' como 'É').
 */
const ACENTOS: ReadonlyArray<readonly [string, string]> = [
  ['á', 'a'],
  ['à', 'a'],
  ['â', 'a'],
  ['ã', 'a'],
  ['ä', 'a'],
  ['é', 'e'],
  ['ê', 'e'],
  ['è', 'e'],
  ['í', 'i'],
  ['ó', 'o'],
  ['ô', 'o'],
  ['õ', 'o'],
  ['ú', 'u'],
  ['ü', 'u'],
  ['ç', 'c'],
  ['Á', 'a'],
  ['À', 'a'],
  ['Â', 'a'],
  ['Ã', 'a'],
  ['É', 'e'],
  ['Ê', 'e'],
  ['Í', 'i'],
  ['Ó', 'o'],
  ['Ô', 'o'],
  ['Õ', 'o'],
  ['Ú', 'u'],
  ['Ç', 'c'],
];

/** Coluna de busca sem acento, para o `LIKE` do SQLite. */
const SQL_BUSCA_NORMALIZADA = `lower(${ACENTOS.reduce(
  (sql, [de, para]) => `replace(${sql}, '${de}', '${para}')`,
  'p.nome'
)})`;

export function listProducts(filter: ListProductsFilter = {}): Product[] {
  const db = getDb();
  let sql = `
    SELECT p.*, c.nome AS categoria_nome
    FROM products p
    LEFT JOIN categories c ON c.id = p.categoria_id
    WHERE 1=1
  `;
  const params: unknown[] = [];

  if (filter.ativo !== undefined) {
    sql += ' AND p.ativo = ?';
    params.push(filter.ativo ? 1 : 0);
  }
  if (filter.categoriaId) {
    sql += ' AND p.categoria_id = ?';
    params.push(filter.categoriaId);
  }
  if (filter.busca) {
    const termo = normalizarBusca(filter.busca);
    if (termo) {
      sql += ` AND (
        ${SQL_BUSCA_NORMALIZADA} LIKE ?
        OR lower(replace(p.codigo_barras, ' ', '')) LIKE ?
      )`;
      params.push(`%${termo}%`, `%${termo}%`);
    }
  }
  if (filter.estoqueBaixo) {
    const padrao = getEstoqueBaixoPadrao();
    sql += ' AND p.estoque_atual <= COALESCE(p.estoque_minimo, ?)';
    params.push(padrao);
  }
  if (filter.vencendoDias !== undefined) {
    sql += ` AND EXISTS (
      SELECT 1 FROM product_batches b
      WHERE b.product_id = p.id AND b.quantidade_atual > 0
        AND b.validade IS NOT NULL AND b.validade <= date(?, '+' || ? || ' days')
    )`;
    params.push(hojeLocalISO(), filter.vencendoDias);
  }

  sql += ' ORDER BY p.nome';

  const rows = db.prepare(sql).all(params) as DbRow[];
  return rows.map(mapProduct);
}

/** Categorias ativas do catálogo (para o filtro da tela). */
export function createCategory(nome: string): Result<{ id: string; nome: string }> {
  const normalizado = nome.trim().replace(/\s+/g, ' ');
  if (!normalizado) return fail('VALIDACAO', 'Nome da categoria e obrigatorio');
  if (normalizado.length > 100) return fail('VALIDACAO', 'Categoria deve ter ate 100 caracteres');

  const db = getDb();
  try {
    return withTransaction(db, (d) => {
      const existentes = d.prepare('SELECT nome FROM categories').all() as Array<{ nome: string }>;
      if (existentes.some((categoria) => normalizarBusca(categoria.nome) === normalizarBusca(normalizado))) {
        return fail('CONFLITO', 'Ja existe uma categoria com esse nome');
      }

      const id = crypto.randomUUID();
      d.prepare('INSERT INTO categories (id, nome, ativo) VALUES (?, ?, 1)').run(id, normalizado);
      return ok({ id, nome: normalizado });
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao criar categoria');
  }
}

/** Categorias ativas do cat?logo (para o filtro da tela). */
export function listCategorias(): Array<{ id: string; nome: string }> {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, nome FROM categories WHERE ativo = 1 ORDER BY nome')
    .all() as DbRow[];
  return rows.map((r) => ({ id: String(r.id), nome: String(r.nome) }));
}

/**
 * Todos os lotes com o nome do produto (tela "Lotes & Validade").
 *
 * `vencendoDias` filtra os lotes que vencem dentro da janela (ou já
 * venceram) — o mesmo filtro usado pelos alertas.
 */
export function listAllBatches(vencendoDias?: number): Array<
  ProductBatch & { produtoNome: string }
> {
  const db = getDb();
  let sql = `
    SELECT b.*, p.nome AS produto_nome
    FROM product_batches b
    JOIN products p ON p.id = b.product_id
    WHERE 1=1
  `;
  const params: unknown[] = [];

  if (vencendoDias !== undefined) {
    sql += ` AND b.validade IS NOT NULL
              AND b.quantidade_atual > 0
              AND b.validade <= date(?, '+' || ? || ' days')`;
    params.push(hojeLocalISO(), vencendoDias);
  }

  sql += ` ORDER BY (b.validade IS NULL), b.validade ASC, b.recebido_em ASC`;

  const rows = db.prepare(sql).all(params) as DbRow[];
  return rows.map((row) => ({ ...mapBatch(row), produtoNome: String(row.produto_nome) }));
}

function getEstoqueBaixoPadrao(): number {
  const db = getDb();
  const row = db
    .prepare('SELECT estoque_baixo_padrao FROM settings WHERE id = 1')
    .get() as { estoque_baixo_padrao: number } | undefined;
  return row ? Number(row.estoque_baixo_padrao) : 5;
}

export function getProductById(id: string): Product | undefined {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT p.*, c.nome AS categoria_nome
       FROM products p
       LEFT JOIN categories c ON c.id = p.categoria_id
       WHERE p.id = ?`
    )
    .get(id) as DbRow | undefined;
  if (!row) return undefined;
  return mapProduct(row);
}

export function getProductByBarcode(codigoBarras: string): Product | undefined {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT p.*, c.nome AS categoria_nome
       FROM products p
       LEFT JOIN categories c ON c.id = p.categoria_id
       WHERE p.codigo_barras = ? AND p.ativo = 1`
    )
    .get(codigoBarras) as DbRow | undefined;
  if (!row) return undefined;
  return mapProduct(row);
}

export interface SaveProductInput {
  id?: string;
  nome: string;
  categoriaId?: string;
  codigoBarras?: string;
  tipoVenda: 'UN' | 'G';
  precoVendaCentavos: number; // UN: por unidade; G: por kg
  custoCentavos?: number;
  estoqueAtual?: number;
  estoqueMinimo?: number;
  alertaValidadeDias?: number;
  ativo?: boolean;
}

/**
 * Cria ou atualiza um produto. Preço e custo são gravados em centavos.
 * Para tipo 'G', precoVendaCentavos é o preço por kg.
 *
 * `estoqueAtual` só é aplicado na CRIAÇÃO e gera um movimento de ledger
 * `ENTRADA` na mesma transação — o estoque nunca muda "por fora" do ledger.
 */
export function saveProduct(input: SaveProductInput, ator: string): Result<Product> {
  const db = getDb();

  if (!input.nome.trim()) {
    return fail('VALIDACAO', 'Nome do produto é obrigatório');
  }
  if (!input.codigoBarras?.trim()) {
    return fail('VALIDACAO', 'Código de barras é obrigatório');
  }
  if (!Number.isInteger(input.precoVendaCentavos) || input.precoVendaCentavos < 0) {
    return fail('VALIDACAO', 'Preço de venda deve ser um inteiro >= 0 (centavos)');
  }
  if (!Number.isInteger(input.custoCentavos ?? 0) || (input.custoCentavos ?? 0) < 0) {
    return fail('VALIDACAO', 'Custo deve ser um inteiro >= 0 (centavos)');
  }
  if (
    (input.estoqueMinimo !== undefined && (!Number.isInteger(input.estoqueMinimo) || input.estoqueMinimo < 1))
  ) {
    return fail('VALIDACAO', 'Estoque mínimo deve ser um inteiro >= 0');
  }
  if (
    input.alertaValidadeDias !== undefined &&
    (!Number.isInteger(input.alertaValidadeDias) || input.alertaValidadeDias < 0)
  ) {
    return fail('VALIDACAO', 'Alerta de validade deve ser um inteiro >= 0');
  }
  if (input.estoqueAtual !== undefined && (!Number.isInteger(input.estoqueAtual) || input.estoqueAtual < 0)) {
    return fail('VALIDACAO', 'Estoque inicial deve ser um inteiro >= 0');
  }
  if (!input.id && input.tipoVenda === 'G' && (input.estoqueAtual ?? 0) > 0) {
    return fail(
      'VALIDACAO',
      'Produto vendido por peso deve receber estoque pela tela Entrada de estoque, com controle por lote.'
    );
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      if (input.id) {
        const existing = d
          .prepare('SELECT id, tipo_venda, estoque_atual FROM products WHERE id = ?')
          .get(input.id) as { id: string; tipo_venda: string; estoque_atual: number } | undefined;
        if (!existing) {
          return fail('NAO_ENCONTRADO', 'Produto não encontrado');
        }
        if (input.tipoVenda !== existing.tipo_venda && existing.estoque_atual > 0) {
          return fail(
            'VALIDACAO',
            'Não é possível alterar o tipo de venda enquanto houver estoque. Zere o saldo antes de mudar entre unidade e peso.'
          );
        }

        d.prepare(
          `UPDATE products SET
            nome = ?, categoria_id = ?, codigo_barras = ?, tipo_venda = ?,
            preco_venda_centavos = ?, custo_centavos = ?, estoque_minimo = ?,
            alerta_validade_dias = ?, ativo = ?, atualizado_em = ?
           WHERE id = ?`
        ).run(
          input.nome.trim(),
          input.categoriaId ?? null,
          input.codigoBarras ?? null,
          input.tipoVenda,
          input.precoVendaCentavos,
          input.custoCentavos ?? 0,
          input.estoqueMinimo ?? null,
          input.alertaValidadeDias ?? null,
          input.ativo === false ? 0 : 1,
          ts,
          input.id
        );

        d.prepare(
          `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
           VALUES (?, 'Update Product', 'Product', ?, ?, ?)`
        ).run(ator, input.id, JSON.stringify(input), ts);

        return ok(mapProduct(d.prepare('SELECT * FROM products WHERE id = ?').get(input.id) as DbRow));
      }

      const id = crypto.randomUUID();
      const estoqueInicial = input.estoqueAtual ?? 0;

      d.prepare(
        `INSERT INTO products (id, nome, categoria_id, codigo_barras, tipo_venda,
          preco_venda_centavos, custo_centavos, estoque_atual, estoque_minimo,
          alerta_validade_dias, ativo, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        input.nome.trim(),
        input.categoriaId ?? null,
        input.codigoBarras ?? null,
        input.tipoVenda,
        input.precoVendaCentavos,
        input.custoCentavos ?? 0,
        estoqueInicial,
        input.estoqueMinimo ?? null,
        input.alertaValidadeDias ?? null,
        input.ativo === false ? 0 : 1,
        ts,
        ts
      );

      // Estoque inicial entra pelo ledger (fonte da verdade)
      if (estoqueInicial > 0) {
        d.prepare(
          `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, motivo, criado_em)
           VALUES (?, null, 'ENTRADA', ?, 'Estoque inicial', ?)`
        ).run(id, estoqueInicial, ts);
      }

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Create Product', 'Product', ?, ?, ?)`
      ).run(ator, id, JSON.stringify({ ...input, estoqueInicial }), ts);

      return ok(mapProduct(d.prepare('SELECT * FROM products WHERE id = ?').get(id) as DbRow));
    });
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: products.codigo_barras')) {
      return fail('CONFLITO', 'Código de barras já cadastrado para outro produto');
    }
    return fail('DB', error instanceof Error ? error.message : 'Erro ao salvar produto');
  }
}

export function desativarProduct(id: string, ator: string): Result<void> {
  const db = getDb();
  const exists = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
  if (!exists) return fail('NAO_ENCONTRADO', 'Produto não encontrado');

  try {
    return withTransaction(db, (d) => {
      const ts = now();
      d.prepare('UPDATE products SET ativo = 0, atualizado_em = ? WHERE id = ?').run(ts, id);
      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, criado_em)
         VALUES (?, 'Deactivate Product', 'Product', ?, ?)`
      ).run(ator, id, ts);
      return ok(undefined);
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao desativar produto');
  }
}

/* ── Lotes ────────────────────────────────────────────────────── */

export interface CreateBatchInput {
  productId: string;
  codigoLote: string;
  quantidade: number; // gramas ou unidades
  validade?: string; // YYYY-MM-DD
  custoCentavos?: number;
}

export function listBatchesForProduct(productId: string): ProductBatch[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM product_batches
       WHERE product_id = ?
       ORDER BY (validade IS NULL), validade ASC, recebido_em ASC`
    )
    .all(productId) as DbRow[];
  return rows.map(mapBatch);
}

/**
 * Insere a linha do lote. NÃO toca estoque nem ledger — quem chama decide.
 * Usado internamente para evitar transações aninhadas.
 */
function inserirLote(
  d: Database.Database,
  input: CreateBatchInput,
  ts: string
): Result<{ id: string }> {
  if (!input.codigoLote.trim()) {
    return fail('VALIDACAO', 'Código do lote é obrigatório');
  }
  if (!Number.isInteger(input.quantidade) || input.quantidade <= 0) {
    return fail('VALIDACAO', 'Quantidade deve ser um inteiro maior que zero');
  }

  const dup = d
    .prepare('SELECT id FROM product_batches WHERE product_id = ? AND codigo_lote = ?')
    .get(input.productId, input.codigoLote.trim());
  if (dup) {
    return fail('CONFLITO', 'Lote já cadastrado para este produto');
  }

  const id = crypto.randomUUID();
  d.prepare(
    `INSERT INTO product_batches (id, product_id, codigo_lote, quantidade_inicial,
      quantidade_atual, validade, custo_centavos, recebido_em, criado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.productId,
    input.codigoLote.trim(),
    input.quantidade,
    input.quantidade,
    input.validade ?? null,
    input.custoCentavos ?? 0,
    ts,
    ts
  );

  return ok({ id });
}

/**
 * Cria um lote novo com entrada de estoque no ledger.
 * Produto granel (G) e lote explícito: o estoque entra pelo lote.
 */
export function createBatch(input: CreateBatchInput, ator: string): Result<ProductBatch> {
  const db = getDb();

  if (!input.productId) {
    return fail('VALIDACAO', 'Produto é obrigatório');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      const produto = d
        .prepare('SELECT id, nome, tipo_venda FROM products WHERE id = ?')
        .get(input.productId) as DbRow | undefined;
      if (!produto) return fail('NAO_ENCONTRADO', 'Produto não encontrado');

      const lote = inserirLote(d, input, ts);
      if (!lote.ok) return fail(lote.error.code, lote.error.message);

      d.prepare(
        'UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?'
      ).run(input.quantidade, ts, input.productId);

      d.prepare(
        `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, motivo, criado_em)
         VALUES (?, ?, 'ENTRADA', ?, 'Entrada via lote', ?)`
      ).run(input.productId, lote.data.id, input.quantidade, ts);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Create Batch', 'ProductBatch', ?, ?, ?)`
      ).run(ator, lote.data.id, JSON.stringify(input), ts);

      return ok(
        mapBatch(d.prepare('SELECT * FROM product_batches WHERE id = ?').get(lote.data.id) as DbRow)
      );
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao criar lote');
  }
}

/* ── Entrada de estoque ───────────────────────────────────────── */

export interface EntradaEstoqueInput {
  productId: string;
  quantidade: number;
  loteId?: string;
  codigoLote?: string;
  validade?: string;
  custoCentavos?: number;
  idempotencyKey: string;
}

/**
 * Entrada de estoque idempotente.
 *
 * - Mesma `idempotencyKey` → retorna OK sem efeitos colaterais.
 * - Produto COM lotes: exige `loteId` ou `codigoLote`; o saldo do lote é
 *   atualizado e o estoque materializado junto (mesma transação).
 * - Produto SEM lotes (UN): entrada direta no estoque materializado.
 */
export function entradaEstoque(input: EntradaEstoqueInput, ator: string): Result<void> {
  const db = getDb();

  if (!input.productId) {
    return fail('VALIDACAO', 'Produto é obrigatório');
  }
  if (!Number.isInteger(input.quantidade) || input.quantidade <= 0) {
    return fail('VALIDACAO', 'Quantidade deve ser um inteiro maior que zero');
  }
  if (!input.idempotencyKey || !input.idempotencyKey.trim()) {
    return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  }

  try {
    return withTransaction(db, (d) => {
      const ts = now();

      // Replay: chave já processada → nada a fazer
      if (chaveRegistrada(d, ESCOPO_ESTOQUE_ENTRADA, input.idempotencyKey)) {
        return ok(undefined);
      }

      const produto = d
        .prepare('SELECT id, nome, tipo_venda FROM products WHERE id = ?')
        .get(input.productId) as DbRow | undefined;
      if (!produto) return fail('NAO_ENCONTRADO', 'Produto não encontrado');

      const temLotes = d
        .prepare('SELECT COUNT(*) AS c FROM product_batches WHERE product_id = ?')
        .get(input.productId) as { c: number };

      const exigeLote = Number(temLotes.c) > 0 || produto.tipo_venda === 'G';
      if (exigeLote && !input.loteId && !input.codigoLote?.trim()) {
        return fail(
          'VALIDACAO',
          'Este produto exige controle por lote. Informe um lote existente ou cadastre um novo.'
        );
      }

      let batchId: string | null = null;

      if (exigeLote || input.loteId || input.codigoLote) {
        // Produto com lotes e todo produto vendido por peso recebem mercadoria por lote.
        if (input.loteId) {
          const lote = d
            .prepare('SELECT id, codigo_lote, validade FROM product_batches WHERE id = ? AND product_id = ?')
            .get(input.loteId, input.productId) as
            | { id: string; codigo_lote: string; validade: string | null }
            | undefined;
          if (!lote) return fail('NAO_ENCONTRADO', 'Lote não encontrado para este produto');
          if (
            produto.tipo_venda === 'G' &&
            !lote.validade &&
            lote.codigo_lote.trim().toUpperCase() !== 'SEM-VALIDADE'
          ) {
            return fail('VALIDACAO', 'Produto vendido por peso exige lote com validade ou código SEM-VALIDADE.');
          }
          batchId = lote.id;

          d.prepare(
            'UPDATE product_batches SET quantidade_atual = quantidade_atual + ? WHERE id = ?'
          ).run(input.quantidade, batchId);
        } else {
          if (!input.codigoLote || !input.codigoLote.trim()) {
            return fail(
              'VALIDACAO',
              'Produto com lotes exige loteId ou codigoLote na entrada de estoque'
            );
          }
          if (
            produto.tipo_venda === 'G' &&
            !input.validade &&
            input.codigoLote.trim().toUpperCase() !== 'SEM-VALIDADE'
          ) {
            return fail('VALIDACAO', 'Produto vendido por peso exige lote com validade ou código SEM-VALIDADE.');
          }
          const lote = inserirLote(
            d,
            {
              productId: input.productId,
              codigoLote: input.codigoLote,
              quantidade: input.quantidade,
              validade: input.validade,
              custoCentavos: input.custoCentavos,
            },
            ts
          );
          if (!lote.ok) return fail(lote.error.code, lote.error.message);
          batchId = lote.data.id;
        }
      }

      d.prepare(
        'UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?'
      ).run(input.quantidade, ts, input.productId);

      d.prepare(
        `INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, motivo, criado_em)
         VALUES (?, ?, 'ENTRADA', ?, 'Entrada de estoque', ?)`
      ).run(input.productId, batchId, input.quantidade, ts);

      d.prepare(
        `INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em)
         VALUES (?, 'Add Stock', 'Product', ?, ?, ?)`
      ).run(ator, input.productId, JSON.stringify({ ...input, batchId }), ts);

      registrarChave(d, ESCOPO_ESTOQUE_ENTRADA, input.idempotencyKey, input.productId, ts);

      return ok(undefined);
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro na entrada de estoque');
  }
}

export interface StockMovement {
  tipo: string;
  quantidade: number;
  criadoEm: string;
  motivo?: string;
  batchId?: string;
}

export function getStockMovements(productId: string, limite = 50): StockMovement[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT tipo, quantidade, criado_em AS criadoEm, motivo, batch_id AS batchId
       FROM stock_movements
       WHERE product_id = ?
       ORDER BY criado_em DESC, id DESC
       LIMIT ?`
    )
    .all(productId, limite) as DbRow[];

  return rows.map((r) => ({
    tipo: String(r.tipo),
    quantidade: Number(r.quantidade),
    criadoEm: String(r.criadoEm),
    motivo: r.motivo ? String(r.motivo) : undefined,
    batchId: r.batchId ? String(r.batchId) : undefined,
  }));
}

/**
 * Reconciliação: compara o estoque materializado com a soma do ledger.
 * Usado por auditoria e testes de invariante.
 */
export function reconciliarEstoque(productId: string): {
  materializado: number;
  ledger: number;
  consistente: boolean;
} {
  const db = getDb();
  const prod = db.prepare('SELECT estoque_atual FROM products WHERE id = ?').get(productId) as
    | { estoque_atual: number }
    | undefined;
  const mov = db
    .prepare('SELECT COALESCE(SUM(quantidade), 0) AS total FROM stock_movements WHERE product_id = ?')
    .get(productId) as { total: number };

  const materializado = Number(prod?.estoque_atual ?? 0);
  const ledger = Number(mov.total);
  return { materializado, ledger, consistente: materializado === ledger };
}
