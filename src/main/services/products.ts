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
import { randomInt } from 'node:crypto';
import { getDb, withTransaction } from '../db/db';
import type { Product, ProductBatch } from '../../types';
import { ok, fail, type Result } from '../../lib/result';
import { hojeLocalISO } from '../../lib/data-local';
import { ESCOPO_ESTOQUE_ENTRADA, ESCOPO_ESTOQUE_SAIDA, chaveRegistrada, registrarChave } from './idempotencia';

const now = () => new Date().toISOString();

type DbRow = Record<string, unknown>;

function mapProduct(row: DbRow): Product {
  return {
    id: String(row.id),
    nome: String(row.nome),
    categoriaId: row.categoria_id ? String(row.categoria_id) : undefined,
    categoriaNome: row.categoria_nome ? String(row.categoria_nome) : undefined,
    codigoBarras: row.codigo_barras ? String(row.codigo_barras) : undefined,
    marcaId: row.marca_id ? String(row.marca_id) : undefined,
    marcaNome: row.marca_nome ? String(row.marca_nome) : undefined,
    plu: row.plu ? String(row.plu) : undefined,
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
    SELECT p.*, c.nome AS categoria_nome, b.nome AS marca_nome
    FROM products p
    LEFT JOIN categories c ON c.id = p.categoria_id
    LEFT JOIN brands b ON b.id = p.marca_id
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

/** Lista marcas ativas do catálogo. */
export function listBrands(): Array<{ id: string; nome: string }> {
  const rows = getDb().prepare('SELECT id, nome FROM brands WHERE ativo = 1 ORDER BY nome').all() as DbRow[];
  return rows.map((row) => ({ id: String(row.id), nome: String(row.nome) }));
}

/** Cria marca com nome único, ignorando caixa e acentos. */
export function createBrand(nome: string): Result<{ id: string; nome: string }> {
  const normalizado = nome.trim().replace(/\s+/g, ' ');
  if (!normalizado) return fail('VALIDACAO', 'Nome da marca é obrigatório');
  if (normalizado.length > 100) return fail('VALIDACAO', 'Marca deve ter até 100 caracteres');
  const chave = normalizado.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  try {
    return withTransaction(getDb(), (d) => {
      if (d.prepare('SELECT id FROM brands WHERE nome_normalizado = ?').get(chave)) {
        return fail('CONFLITO', 'Esta marca já está cadastrada');
      }
      const id = crypto.randomUUID();
      d.prepare('INSERT INTO brands (id, nome, nome_normalizado, ativo) VALUES (?, ?, ?, 1)').run(id, normalizado, chave);
      return ok({ id, nome: normalizado });
    });
  } catch (error) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao criar marca');
  }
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
    SELECT b.*, p.nome AS produto_nome, p.tipo_venda AS tipo_venda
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
  return rows.map((row) => ({ ...mapBatch(row), produtoNome: String(row.produto_nome), tipoVenda: row.tipo_venda === 'G' ? 'G' as const : 'UN' as const }));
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
      `SELECT p.*, c.nome AS categoria_nome, b.nome AS marca_nome
       FROM products p
       LEFT JOIN categories c ON c.id = p.categoria_id
       LEFT JOIN brands b ON b.id = p.marca_id
       WHERE p.id = ?`
    )
    .get(id) as DbRow | undefined;
  if (!row) return undefined;
  return mapProduct(row);
}

export function getProductsByBarcode(codigoBarras: string): Product[] {
  const db = getDb();
  const rows = db.prepare(
    `SELECT p.*, c.nome AS categoria_nome, b.nome AS marca_nome
     FROM products p
     LEFT JOIN categories c ON c.id = p.categoria_id
     LEFT JOIN brands b ON b.id = p.marca_id
     WHERE p.codigo_barras = ? AND p.ativo = 1
     ORDER BY p.nome, p.id`
  ).all(codigoBarras) as DbRow[];
  return rows.map(mapProduct);
}

export function getProductByBarcode(codigoBarras: string): Product | undefined {
  return getProductsByBarcode(codigoBarras)[0];
}

/** Resolve PLU somente para produto ativo vendido por peso. */
export function getActiveProductByPlu(plu: string): Product | undefined {
  if (!/^\d{1,20}$/.test(plu)) return undefined;
  const row = getDb().prepare(
    `SELECT p.*, c.nome AS categoria_nome, b.nome AS marca_nome
     FROM products p
     LEFT JOIN categories c ON c.id = p.categoria_id
     LEFT JOIN brands b ON b.id = p.marca_id
     WHERE p.plu = ? AND p.ativo = 1 AND p.tipo_venda = 'G'
     LIMIT 1`
  ).get(plu) as DbRow | undefined;
  return row ? mapProduct(row) : undefined;
}

export interface SaveProductInput {
  id?: string;
  nome: string;
  categoriaId?: string;
  codigoBarras?: string;
  marcaId?: string;
  plu?: string;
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
  const codigoBarras = input.codigoBarras?.trim() || undefined;
  if (input.tipoVenda === 'UN' && !codigoBarras) {
    return fail('VALIDACAO', 'C\u00f3digo de barras\u00a0\u00e9 obrigat\u00f3rio para produto vendido por unidade');
  }
  const marcaId = input.marcaId?.trim() || undefined;
  const plu = input.plu?.trim() || undefined;
  if (input.tipoVenda === 'G' && !plu) return fail('VALIDACAO', 'PLU\u00a0\u00e9 obrigat\u00f3rio para produto vendido a granel');
  if (plu && input.tipoVenda !== 'G') return fail('VALIDACAO', 'PLU s\u00f3 pode ser informado para produto vendido por peso (G)');
  if (plu && !/^\d{1,6}$/.test(plu)) return fail('VALIDACAO', 'PLU deve conter de 1 a 6 d\u00edgitos num\u00e9ricos');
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
            nome = ?, categoria_id = ?, codigo_barras = ?, marca_id = ?, plu = ?, tipo_venda = ?,
            preco_venda_centavos = ?, custo_centavos = ?, estoque_minimo = ?,
            alerta_validade_dias = ?, ativo = ?, atualizado_em = ?
           WHERE id = ?`
        ).run(
          input.nome.trim(),
          input.categoriaId ?? null,
          codigoBarras ?? null,
          marcaId ?? null,
          plu ?? null,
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

        return ok(mapProduct(d.prepare('SELECT p.*, b.nome AS marca_nome FROM products p LEFT JOIN brands b ON b.id = p.marca_id WHERE p.id = ?').get(input.id) as DbRow));
      }

      const id = crypto.randomUUID();
      const estoqueInicial = input.estoqueAtual ?? 0;

      d.prepare(
        `INSERT INTO products (id, nome, categoria_id, codigo_barras, marca_id, plu, tipo_venda,
          preco_venda_centavos, custo_centavos, estoque_atual, estoque_minimo,
          alerta_validade_dias, ativo, criado_em, atualizado_em)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        input.nome.trim(),
        input.categoriaId ?? null,
        codigoBarras ?? null,
        marcaId ?? null,
        plu ?? null,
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

      return ok(mapProduct(d.prepare('SELECT p.*, b.nome AS marca_nome FROM products p LEFT JOIN brands b ON b.id = p.marca_id WHERE p.id = ?').get(id) as DbRow));
    });
  } catch (error: unknown) {
    if (error instanceof Error && error.message.includes('BARCODE_BRAND_CONFLICT')) return fail('CONFLITO', 'Este código de barras já está associado a outra marca.');
    if (error instanceof Error && error.message.includes('UNIQUE constraint failed: products.plu')) return fail('CONFLITO', 'Este PLU já está cadastrado em outro produto.');
    if (error instanceof Error && error.message.includes('PLU_REQUIRES_BULK')) return fail('VALIDACAO', 'PLU só pode ser informado para produto vendido por peso (G).');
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


export interface EntradaEstoqueItemInput {
  productId: string;
  quantidade: number;
  validade?: string;
  custoCentavos?: number;
}

export interface EntradaEstoqueMultiplaInput {
  itens: EntradaEstoqueItemInput[];
  idempotencyKey: string;
}

function gerarCodigoRecebimento(d: Database.Database, ts: string): string {
  const data = new Date(ts);
  const prefixo = 'LT-' + String(data.getDate()).padStart(2, '0') + String(data.getMonth() + 1).padStart(2, '0') + data.getFullYear() + '-';
  for (let tentativa = 0; tentativa < 20; tentativa += 1) {
    const codigo = prefixo + String(randomInt(0, 100_000_000)).padStart(8, '0');
    const existe = d.prepare('SELECT 1 FROM product_batches WHERE codigo_lote = ? LIMIT 1').get(codigo);
    if (!existe) return codigo;
  }
  throw new Error('Não foi possível gerar um código único para o recebimento. Tente novamente.');
}

/** Registra todos os itens de um recebimento sob um único código, numa transação. */
export function entradaEstoqueMultipla(input: EntradaEstoqueMultiplaInput, ator: string): Result<{ codigoLote: string }> {
  const db = getDb();
  if (!input.idempotencyKey?.trim()) return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  if (!Array.isArray(input.itens) || input.itens.length < 1 || input.itens.length > 100) {
    return fail('VALIDACAO', 'Selecione entre 1 e 100 produtos para o recebimento');
  }
  const ids = input.itens.map((item) => item.productId);
  if (new Set(ids).size !== ids.length) return fail('VALIDACAO', 'Remova produtos duplicados da lista de recebimento');
  for (const item of input.itens) {
    if (!item.productId || !Number.isSafeInteger(item.quantidade) || item.quantidade <= 0) {
      return fail('VALIDACAO', 'Cada produto precisa de uma quantidade inteira maior que zero');
    }
    if (item.custoCentavos !== undefined && (!Number.isSafeInteger(item.custoCentavos) || item.custoCentavos < 0)) {
      return fail('VALIDACAO', 'Custo inválido em um dos produtos');
    }
    if (item.validade && !/^\d{4}-\d{2}-\d{2}$/.test(item.validade)) {
      return fail('VALIDACAO', 'Validade inválida em um dos produtos');
    }
  }
  try {
    return withTransaction(db, (d) => {
      const ts = now();
      if (chaveRegistrada(d, ESCOPO_ESTOQUE_ENTRADA, input.idempotencyKey)) {
        const anterior = d.prepare('SELECT entidade_id FROM idempotency_keys WHERE escopo = ? AND chave = ?').get(ESCOPO_ESTOQUE_ENTRADA, input.idempotencyKey) as { entidade_id?: string } | undefined;
        return ok({ codigoLote: anterior?.entidade_id ?? '' });
      }
      const produtos = input.itens.map((item) => {
        const produto = d.prepare('SELECT id, nome, tipo_venda FROM products WHERE id = ? AND ativo = 1').get(item.productId) as { id: string; nome: string; tipo_venda: string } | undefined;
        if (!produto) throw new Error('Um dos produtos selecionados não existe ou está inativo.');
        if (produto.tipo_venda === 'G' && !item.validade) throw new Error('Informe a validade do produto vendido por peso: ' + produto.nome + '.');
        return { item, produto };
      });
      // If a UN product had stock without lot tracking, move that pre-existing balance
      // into a neutral, no-expiry batch so the batch ledger remains consistent.
      for (const { item, produto } of produtos) {
        if (produto.tipo_venda !== 'G') {
          const quantidadeLotes = d.prepare('SELECT COUNT(*) AS total FROM product_batches WHERE product_id = ?').get(item.productId) as { total: number };
          const saldo = d.prepare('SELECT estoque_atual FROM products WHERE id = ?').get(item.productId) as { estoque_atual: number };
          if (Number(quantidadeLotes.total) === 0 && Number(saldo.estoque_atual) > 0) {
            const existente = inserirLote(d, { productId: item.productId, codigoLote: 'SALDO-ANTERIOR', quantidade: Number(saldo.estoque_atual) }, ts);
            if (!existente.ok) throw new Error(existente.error.message);
          }
        }
      }
      const codigoLote = gerarCodigoRecebimento(d, ts);
      for (const { item, produto } of produtos) {
        const lote = inserirLote(d, {
          productId: item.productId,
          codigoLote,
          quantidade: item.quantidade,
          validade: item.validade,
          custoCentavos: item.custoCentavos,
        }, ts);
        if (!lote.ok) throw new Error(lote.error.message);
        d.prepare('UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?').run(item.quantidade, ts, item.productId);
        d.prepare("INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, motivo, criado_em) VALUES (?, ?, 'ENTRADA', ?, ?, ?)").run(item.productId, lote.data.id, item.quantidade, 'Recebimento ' + codigoLote, ts);
        d.prepare("INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em) VALUES (?, 'Recebimento de estoque', 'ProductBatch', ?, ?, ?)").run(ator, lote.data.id, JSON.stringify({ codigoLote, ...item, produto: produto.nome }), ts);
      }
      registrarChave(d, ESCOPO_ESTOQUE_ENTRADA, input.idempotencyKey, codigoLote, ts);
      return ok({ codigoLote });
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao registrar recebimento');
  }
}


export type MotivoSaidaEstoque = 'CONSUMO_INTERNO' | 'PERDA' | 'AVARIA' | 'VENCIMENTO' | 'OUTROS';
export type ModoSaidaEstoque = 'AUTOMATICO' | 'MANUAL';

export interface SaidaEstoqueInput {
  productId: string;
  quantidade: number;
  modo: ModoSaidaEstoque;
  motivo: MotivoSaidaEstoque;
  loteId?: string;
  observacao?: string;
  idempotencyKey: string;
}

export interface SaidaEstoqueResultado {
  movimentos: number;
  replayed?: boolean;
}

const MOTIVOS_SAIDA_VALIDOS: readonly MotivoSaidaEstoque[] = [
  'CONSUMO_INTERNO', 'PERDA', 'AVARIA', 'VENCIMENTO', 'OUTROS',
];

/** Baixa confirmada pelo operador; o modo automático apenas escolhe lotes por FEFO. */
export function saidaEstoque(input: SaidaEstoqueInput, ator: string): Result<SaidaEstoqueResultado> {
  const productId = input.productId?.trim();
  const observacao = input.observacao?.trim() || undefined;
  if (!productId) return fail('VALIDACAO', 'Produto é obrigatório');
  if (!Number.isSafeInteger(input.quantidade) || input.quantidade <= 0) return fail('VALIDACAO', 'Quantidade deve ser um inteiro maior que zero');
  if (input.modo !== 'AUTOMATICO' && input.modo !== 'MANUAL') return fail('VALIDACAO', 'Modo de baixa inválido');
  if (!MOTIVOS_SAIDA_VALIDOS.includes(input.motivo)) return fail('VALIDACAO', 'Motivo da saída inválido');
  if (input.motivo === 'OUTROS' && !observacao) return fail('VALIDACAO', 'Descreva o motivo da saída');
  if (!input.idempotencyKey?.trim()) return fail('VALIDACAO', 'Chave de idempotência é obrigatória');
  if (!ator?.trim()) return fail('VALIDACAO', 'Responsável pela movimentação é obrigatório');

  try {
    return withTransaction(getDb(), (d) => {
      const ts = now();
      if (chaveRegistrada(d, ESCOPO_ESTOQUE_SAIDA, input.idempotencyKey)) return ok({ movimentos: 0, replayed: true });
      const produto = d.prepare('SELECT id, nome, tipo_venda, estoque_atual FROM products WHERE id = ? AND ativo = 1')
        .get(productId) as { id: string; nome: string; tipo_venda: 'UN' | 'G'; estoque_atual: number } | undefined;
      if (!produto) return fail('NAO_ENCONTRADO', 'Produto não encontrado ou inativo');
      if (input.quantidade > Number(produto.estoque_atual)) return fail('ESTOQUE_INSUFICIENTE', 'A quantidade informada é maior que o estoque disponível');

      const resumo = d.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(quantidade_atual), 0) AS saldo FROM product_batches WHERE product_id = ?')
        .get(productId) as { total: number; saldo: number };
      const controlaLote = Number(resumo.total) > 0 || produto.tipo_venda === 'G';
      if (controlaLote && Number(resumo.saldo) !== Number(produto.estoque_atual)) {
        return fail('LOTE_INCONSISTENTE', 'O saldo dos lotes não corresponde ao estoque do produto. Confira o histórico antes de registrar a saída.');
      }

      type LoteSaida = { id: string; codigo_lote: string; validade: string | null; quantidade_atual: number };
      let alocacoes: Array<{ lote: LoteSaida | null; quantidade: number }> = [];
      if (!controlaLote) {
        if (input.loteId) return fail('VALIDACAO', 'Este produto não possui controle por lote');
        alocacoes = [{ lote: null, quantidade: input.quantidade }];
      } else if (input.modo === 'MANUAL') {
        if (!input.loteId) return fail('VALIDACAO', 'Selecione o lote de origem para a baixa manual');
        const lote = d.prepare('SELECT id, codigo_lote, validade, quantidade_atual FROM product_batches WHERE id = ? AND product_id = ?')
          .get(input.loteId, productId) as LoteSaida | undefined;
        if (!lote) return fail('NAO_ENCONTRADO', 'Lote não encontrado para este produto');
        if (Number(lote.quantidade_atual) < input.quantidade) return fail('ESTOQUE_INSUFICIENTE', 'O lote selecionado não possui quantidade suficiente');
        const vencido = Boolean(lote.validade && lote.validade < hojeLocalISO());
        if (input.motivo === 'VENCIMENTO' && !vencido) return fail('VALIDACAO', 'Para baixa por vencimento, selecione um lote cuja validade já passou');
        if (input.motivo !== 'VENCIMENTO' && vencido) return fail('VALIDACAO', 'Este lote está vencido. Utilize o motivo Vencimento para registrar a baixa');
        alocacoes = [{ lote, quantidade: input.quantidade }];
      } else {
        const filtroValidade = input.motivo === 'VENCIMENTO'
          ? 'AND validade IS NOT NULL AND validade < ?'
          : 'AND (validade IS NULL OR validade >= ?)';
        const lotes = d.prepare(
          'SELECT id, codigo_lote, validade, quantidade_atual FROM product_batches WHERE product_id = ? AND quantidade_atual > 0 ' +
          filtroValidade + ' ORDER BY (validade IS NULL) ASC, validade ASC, recebido_em ASC, criado_em ASC'
        ).all(productId, hojeLocalISO()) as LoteSaida[];
        let restante = input.quantidade;
        for (const lote of lotes) {
          if (restante <= 0) break;
          const quantidade = Math.min(restante, Number(lote.quantidade_atual));
          if (quantidade > 0) { alocacoes.push({ lote, quantidade }); restante -= quantidade; }
        }
        if (restante > 0) return fail('ESTOQUE_INSUFICIENTE',
          input.motivo === 'VENCIMENTO' ? 'Não há quantidade vencida suficiente para essa baixa' : 'Não há estoque válido suficiente nos lotes para essa baixa');
      }

      const tipoMovimento = ['PERDA', 'AVARIA', 'VENCIMENTO'].includes(input.motivo) ? 'PERDA' : 'AJUSTE';
      const detalhes: Array<{ movimentoId: number; loteId?: string; codigoLote?: string; quantidade: number }> = [];
      for (const alocacao of alocacoes) {
        if (alocacao.lote) {
          const alterado = d.prepare('UPDATE product_batches SET quantidade_atual = quantidade_atual - ? WHERE id = ? AND quantidade_atual >= ?')
            .run(alocacao.quantidade, alocacao.lote.id, alocacao.quantidade);
          if (alterado.changes !== 1) return fail('ESTOQUE_INSUFICIENTE', 'O saldo do lote mudou. Atualize a tela e tente novamente');
        }
        const movimento = d.prepare('INSERT INTO stock_movements (product_id, batch_id, tipo, quantidade, motivo, observacao, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(productId, alocacao.lote?.id ?? null, tipoMovimento, -alocacao.quantidade,
            input.motivo, observacao ?? null, ts);
        detalhes.push({ movimentoId: Number(movimento.lastInsertRowid), loteId: alocacao.lote?.id,
          codigoLote: alocacao.lote?.codigo_lote, quantidade: alocacao.quantidade });
      }
      const alterado = d.prepare('UPDATE products SET estoque_atual = estoque_atual - ?, atualizado_em = ? WHERE id = ? AND estoque_atual >= ?')
        .run(input.quantidade, ts, productId, input.quantidade);
      if (alterado.changes !== 1) return fail('ESTOQUE_INSUFICIENTE', 'O saldo do produto mudou. Atualize a tela e tente novamente');

      for (const detalhe of detalhes) {
        d.prepare('INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
          .run(ator.trim(), 'Stock Outflow', 'StockMovement', detalhe.movimentoId.toString(), JSON.stringify({
            productId, produto: produto.nome, motivo: input.motivo, modo: input.modo,
            quantidade: detalhe.quantidade, unidade: produto.tipo_venda === 'G' ? 'g' : 'un',
            loteId: detalhe.loteId, codigoLote: detalhe.codigoLote, observacao,
            idempotencyKey: input.idempotencyKey,
          }), ts);
      }
      registrarChave(d, ESCOPO_ESTOQUE_SAIDA, input.idempotencyKey, productId, ts);
      return ok({ movimentos: detalhes.length });
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao registrar saída de estoque');
  }
}

export interface EditarSaidaEstoqueInput {
  movimentoId: number;
  productId: string;
  quantidade: number;
  motivo: MotivoSaidaEstoque;
  loteId?: string;
  observacao?: string;
}

/** Corrige uma baixa manual elegível sem apagar a trilha histórica. */
export function editarSaidaEstoque(input: EditarSaidaEstoqueInput, ator: string): Result<void> {
  const observacao = input.observacao?.trim() || undefined;
  if (!Number.isSafeInteger(input.movimentoId) || input.movimentoId <= 0) return fail('VALIDACAO', 'Movimentação inválida');
  if (!input.productId?.trim()) return fail('VALIDACAO', 'Produto é obrigatório');
  if (!Number.isSafeInteger(input.quantidade) || input.quantidade <= 0) return fail('VALIDACAO', 'Quantidade deve ser um inteiro maior que zero');
  if (!MOTIVOS_SAIDA_VALIDOS.includes(input.motivo)) return fail('VALIDACAO', 'Motivo da saída inválido');
  if (input.motivo === 'OUTROS' && !observacao) return fail('VALIDACAO', 'Descreva o motivo da saída');
  if (!ator?.trim()) return fail('VALIDACAO', 'Responsável pela alteração é obrigatório');

  try {
    return withTransaction(getDb(), (d) => {
      const atual = d.prepare(`SELECT sm.id, sm.product_id, sm.batch_id, sm.tipo, sm.quantidade,
        sm.motivo, sm.observacao, p.tipo_venda
        FROM stock_movements sm JOIN products p ON p.id = sm.product_id
        WHERE sm.id = ?`).get(input.movimentoId) as {
          id: number; product_id: string; batch_id: string | null; tipo: string;
          quantidade: number; motivo: string | null; observacao: string | null; tipo_venda: string;
        } | undefined;
      if (!atual || !['AJUSTE', 'PERDA'].includes(atual.tipo) || Number(atual.quantidade) >= 0 ||
          !d.prepare("SELECT 1 FROM audit_log WHERE entidade = 'StockMovement' AND entidade_id = ? AND acao = 'Stock Outflow' LIMIT 1")
            .get(String(input.movimentoId))) {
        return fail('VALIDACAO', 'Somente saídas manuais podem ser editadas. Entradas, vendas e estornos são protegidos.');
      }

      const produtoNovo = d.prepare('SELECT id, nome, tipo_venda, estoque_atual, ativo FROM products WHERE id = ?')
        .get(input.productId) as { id: string; nome: string; tipo_venda: string; estoque_atual: number; ativo: number } | undefined;
      if (!produtoNovo || Number(produtoNovo.ativo) !== 1) return fail('NAO_ENCONTRADO', 'Produto novo não encontrado ou inativo');

      const qtdAntiga = Math.abs(Number(atual.quantidade));
      const produtoAntigo = String(atual.product_id);
      const loteAntigo = atual.batch_id;
      const mesmaOrigem = produtoAntigo === input.productId;
      const saldoNovo = Number(produtoNovo.estoque_atual) + (mesmaOrigem ? qtdAntiga : 0);
      if (input.quantidade > saldoNovo) return fail('ESTOQUE_INSUFICIENTE', 'A quantidade editada supera o saldo disponível após restaurar a baixa original.');

      const resumo = d.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(quantidade_atual), 0) AS saldo FROM product_batches WHERE product_id = ?')
        .get(input.productId) as { total: number; saldo: number };
      const controlaLote = Number(resumo.total) > 0 || produtoNovo.tipo_venda === 'G';
      let loteNovo: { id: string; quantidade_atual: number; validade: string | null } | undefined;
      if (controlaLote) {
        if (!input.loteId) return fail('VALIDACAO', 'Selecione o lote de origem para este produto.');
        loteNovo = d.prepare('SELECT id, quantidade_atual, validade FROM product_batches WHERE id = ? AND product_id = ?')
          .get(input.loteId, input.productId) as typeof loteNovo;
        if (!loteNovo) return fail('VALIDACAO', 'O lote selecionado não pertence ao produto escolhido.');
        const saldoLoteNovo = Number(loteNovo.quantidade_atual) +
          (loteAntigo === loteNovo.id ? qtdAntiga : 0);
        if (input.quantidade > saldoLoteNovo) return fail('ESTOQUE_INSUFICIENTE', 'A quantidade supera o saldo do lote selecionado.');
        const vencido = Boolean(loteNovo.validade && loteNovo.validade < hojeLocalISO());
        if (input.motivo === 'VENCIMENTO' && !vencido) return fail('VALIDACAO', 'O lote selecionado não está vencido.');
        if (input.motivo !== 'VENCIMENTO' && vencido) return fail('VALIDACAO', 'O lote está vencido. Use o motivo Vencimento.');
      } else if (input.loteId) {
        return fail('VALIDACAO', 'O produto selecionado não utiliza lotes.');
      }

      // Restaura a baixa anterior e aplica a nova dentro da mesma transação.
      d.prepare('UPDATE products SET estoque_atual = estoque_atual + ?, atualizado_em = ? WHERE id = ?')
        .run(qtdAntiga, now(), produtoAntigo);
      if (loteAntigo) {
        const restore = d.prepare('UPDATE product_batches SET quantidade_atual = quantidade_atual + ? WHERE id = ? AND product_id = ?')
          .run(qtdAntiga, loteAntigo, produtoAntigo);
        if (restore.changes !== 1) return fail('LOTE_INCONSISTENTE', 'Não foi possível restaurar o saldo do lote original.');
      }
      const debitar = d.prepare('UPDATE products SET estoque_atual = estoque_atual - ?, atualizado_em = ? WHERE id = ? AND estoque_atual >= ?')
        .run(input.quantidade, now(), input.productId, input.quantidade);
      if (debitar.changes !== 1) return fail('ESTOQUE_INSUFICIENTE', 'O saldo do produto mudou. Atualize e tente novamente.');
      if (loteNovo) {
        const debitarLote = d.prepare('UPDATE product_batches SET quantidade_atual = quantidade_atual - ? WHERE id = ? AND product_id = ? AND quantidade_atual >= ?')
          .run(input.quantidade, loteNovo.id, input.productId, input.quantidade);
        if (debitarLote.changes !== 1) return fail('ESTOQUE_INSUFICIENTE', 'O saldo do lote mudou. Atualize e tente novamente.');
      }

      const tipoNovo = ['PERDA', 'AVARIA', 'VENCIMENTO'].includes(input.motivo) ? 'PERDA' : 'AJUSTE';
      d.prepare('UPDATE stock_movements SET product_id = ?, batch_id = ?, tipo = ?, quantidade = ?, motivo = ?, observacao = ? WHERE id = ?')
        .run(input.productId, loteNovo?.id ?? null, tipoNovo, -input.quantidade, input.motivo, observacao ?? null, input.movimentoId);
      const ts = now();
      d.prepare('INSERT INTO audit_log (ator, acao, entidade, entidade_id, detalhe_json, criado_em) VALUES (?, ?, ?, ?, ?, ?)')
        .run(ator.trim(), 'Edit Stock Outflow', 'StockMovement', String(input.movimentoId), JSON.stringify({
          anterior: { productId: produtoAntigo, quantidade: qtdAntiga, motivo: atual.motivo, observacao: atual.observacao, batchId: loteAntigo },
          novo: { productId: input.productId, produto: produtoNovo.nome, quantidade: input.quantidade, motivo: input.motivo, observacao, batchId: loteNovo?.id ?? null },
        }), ts);
      return ok(undefined);
    });
  } catch (error: unknown) {
    return fail('DB', error instanceof Error ? error.message : 'Erro ao editar saída de estoque');
  }
}

export interface HistoricoMovimentoEstoque {
  id: number; productId: string; produtoNome: string; tipoVenda: 'UN' | 'G';
  tipo: string; quantidade: number; criadoEm: string; motivo?: string;
  observacao?: string; batchId?: string; codigoLote?: string; ator?: string;
}
export function listarHistoricoEstoque(filtro: {
  productId?: string; tipo?: 'ENTRADA' | 'VENDA' | 'ESTORNO' | 'AJUSTE' | 'PERDA'; limite?: number;
} = {}): HistoricoMovimentoEstoque[] {
  const db = getDb();
  const limite = Math.min(500, Math.max(1, Math.trunc(filtro.limite ?? 100)));
  let sql = 'SELECT sm.id, sm.product_id, p.nome AS produto_nome, p.tipo_venda, sm.tipo, sm.quantidade, sm.criado_em, sm.motivo, sm.observacao, sm.batch_id, b.codigo_lote, ' +
    '(SELECT a.ator FROM audit_log a WHERE a.entidade = ? AND a.entidade_id = CAST(sm.id AS TEXT) AND a.acao IN (?, ?) ORDER BY a.id DESC LIMIT 1) AS ator ' +
    'FROM stock_movements sm JOIN products p ON p.id = sm.product_id LEFT JOIN product_batches b ON b.id = sm.batch_id WHERE 1 = 1';
  const params: Array<string | number> = ['StockMovement', 'Stock Outflow', 'Edit Stock Outflow'];
  if (filtro.productId) { sql += ' AND sm.product_id = ?'; params.push(filtro.productId); }
  if (filtro.tipo) { sql += ' AND sm.tipo = ?'; params.push(filtro.tipo); }
  sql += ' ORDER BY sm.criado_em DESC, sm.id DESC LIMIT ?';
  params.push(limite);
  return (db.prepare(sql).all(...params) as DbRow[]).map((row) => ({
    id: Number(row.id), productId: String(row.product_id), produtoNome: String(row.produto_nome),
    tipoVenda: row.tipo_venda === 'G' ? 'G' : 'UN', tipo: String(row.tipo),
    quantidade: Number(row.quantidade), criadoEm: String(row.criado_em),
    motivo: row.motivo ? String(row.motivo) : undefined,
    observacao: row.observacao ? String(row.observacao) : undefined,
    batchId: row.batch_id ? String(row.batch_id) : undefined,
    codigoLote: row.codigo_lote ? String(row.codigo_lote) : undefined,
    ator: row.ator ? String(row.ator) : undefined,
  }));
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
