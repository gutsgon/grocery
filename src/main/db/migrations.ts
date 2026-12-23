/**
 * Migrations do banco do Empório (Spec 02).
 *
 * Regras:
 * - Nunca editar uma migration já aplicada.
 * - user_version controla a versão aplicada.
 * - Cada migration roda dentro de uma transação única (BEGIN IMMEDIATE).
 * - SQL sempre parametrizado; DDL aqui é estático (não há concatenação de input do usuário).
 */

export const MIGRATIONS: Array<{ version: number; sql: string }> = [
  {
    version: 1,
    sql: `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  nome_loja TEXT NOT NULL,
  endereco TEXT,
  telefone TEXT,
  cnpj TEXT,
  whatsapp_numero TEXT,
  whatsapp_ativo INTEGER NOT NULL DEFAULT 0,
  alerta_validade_dias_padrao INTEGER NOT NULL DEFAULT 7 CHECK (alerta_validade_dias_padrao >= 0),
  estoque_baixo_padrao INTEGER NOT NULL DEFAULT 5 CHECK (estoque_baixo_padrao >= 0),
  atualizado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE,
  ativo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  categoria_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  codigo_barras TEXT UNIQUE,
  tipo_venda TEXT NOT NULL CHECK (tipo_venda IN ('UN','G')),
  preco_venda_centavos INTEGER NOT NULL CHECK (preco_venda_centavos >= 0),
  custo_centavos INTEGER NOT NULL DEFAULT 0 CHECK (custo_centavos >= 0),
  estoque_atual INTEGER NOT NULL DEFAULT 0 CHECK (estoque_atual >= 0),
  estoque_minimo INTEGER,
  alerta_validade_dias INTEGER CHECK (alerta_validade_dias IS NULL OR alerta_validade_dias >= 0),
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_batches (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  codigo_lote TEXT NOT NULL,
  quantidade_inicial INTEGER NOT NULL CHECK (quantidade_inicial > 0),
  quantidade_atual INTEGER NOT NULL CHECK (quantidade_atual >= 0),
  validade TEXT,
  custo_centavos INTEGER NOT NULL DEFAULT 0,
  recebido_em TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE (product_id, codigo_lote)
);
CREATE INDEX IF NOT EXISTS idx_batches_produto_validade ON product_batches(product_id, validade, recebido_em);

CREATE TABLE IF NOT EXISTS stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('ENTRADA','VENDA','ESTORNO','AJUSTE','PERDA')),
  quantidade INTEGER NOT NULL,
  sale_id TEXT,
  sale_item_id TEXT,
  motivo TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mov_produto ON stock_movements(product_id, criado_em);

CREATE TABLE IF NOT EXISTS cash_sessions (
  id TEXT PRIMARY KEY,
  operador TEXT NOT NULL,
  aberto_em TEXT NOT NULL,
  fechado_em TEXT,
  abertura_centavos INTEGER NOT NULL DEFAULT 0 CHECK (abertura_centavos >= 0),
  fechamento_centavos INTEGER,
  esperado_centavos INTEGER,
  diferenca_centavos INTEGER,
  status TEXT NOT NULL CHECK (status IN ('ABERTO','FECHADO')),
  observacao TEXT,
  criado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sales (
  id TEXT PRIMARY KEY,
  numero TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('CONFIRMADA','CANCELADA','ESTORNO_PARCIAL')),
  subtotal_centavos INTEGER NOT NULL CHECK (subtotal_centavos >= 0),
  desconto_centavos INTEGER NOT NULL DEFAULT 0 CHECK (desconto_centavos >= 0),
  total_centavos INTEGER NOT NULL CHECK (total_centavos >= 0),
  forma_pagamento TEXT NOT NULL CHECK (forma_pagamento IN ('DINHEIRO','PIX','CARTAO','FIADO')),
  recebido_centavos INTEGER NOT NULL DEFAULT 0,
  troco_centavos INTEGER NOT NULL DEFAULT 0,
  cliente_nome TEXT,
  cliente_telefone TEXT,
  operador TEXT NOT NULL,
  caixa_sessao_id TEXT REFERENCES cash_sessions(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  cancelado_em TEXT,
  motivo_cancelamento TEXT
);

CREATE TABLE IF NOT EXISTS sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL,
  descricao TEXT NOT NULL,
  tipo_venda TEXT NOT NULL CHECK (tipo_venda IN ('UN','G')),
  quantidade INTEGER NOT NULL CHECK (quantidade > 0),
  preco_centavos INTEGER NOT NULL,
  custo_centavos INTEGER NOT NULL DEFAULT 0,
  total_centavos INTEGER NOT NULL CHECK (total_centavos >= 0),
  quantidade_estornada INTEGER NOT NULL DEFAULT 0 CHECK (quantidade_estornada >= 0),
  CHECK (quantidade_estornada <= quantidade)
);

CREATE TABLE IF NOT EXISTS sale_returns (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
  sale_item_id TEXT NOT NULL REFERENCES sale_items(id) ON DELETE RESTRICT,
  quantidade INTEGER NOT NULL CHECK (quantidade > 0),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos >= 0),
  motivo TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  criado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cash_movements (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES cash_sessions(id) ON DELETE RESTRICT,
  tipo TEXT NOT NULL CHECK (tipo IN ('SANGRIA','SUPRIMENTO','VENDA','ESTORNO')),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
  sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
  motivo TEXT,
  criado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS finance_entries (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('PAGAR','RECEBER')),
  descricao TEXT NOT NULL,
  categoria TEXT,
  contraparte TEXT,
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
  vencimento TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ABERTA','QUITADA','CANCELADA')),
  quitado_em TEXT,
  sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fin_venc ON finance_entries(status, vencimento);

CREATE TABLE IF NOT EXISTS whatsapp_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL CHECK (tipo IN ('ESTOQUE_BAIXO','VALIDADE')),
  dedupe_key TEXT NOT NULL UNIQUE,
  telefone TEXT NOT NULL,
  mensagem TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDENTE','ENVIANDO','ENVIADO','FALHA','CANCELADO')),
  tentativas INTEGER NOT NULL DEFAULT 0,
  proxima_tentativa_em TEXT,
  ultimo_erro TEXT,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  enviado_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_outbox_status ON whatsapp_outbox(status, proxima_tentativa_em);

CREATE TABLE IF NOT EXISTS counters (
  nome TEXT PRIMARY KEY,
  valor INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ator TEXT NOT NULL,
  acao TEXT NOT NULL,
  entidade TEXT NOT NULL,
  entidade_id TEXT,
  detalhe_json TEXT,
  criado_em TEXT NOT NULL
);

PRAGMA user_version = 1;
    `,
  },
  {
    // v2 — Tabelas aditivas (nunca editar migrations já aplicadas).
    // 1) idempotency_keys: registro genérico de chaves de idempotência para
    //    operações que não possuem coluna própria (entrada de estoque,
    //    alteração/cancelamento/estorno de venda, quitação financeira).
    // 2) sale_item_batches: vínculo item de venda × lote consumido, para
    //    devolver o estoque exatamente ao lote de origem (FEFO reversível).
    // 3) sale_items.substituido: marca itens substituídos por uma alteração
    //    (mantidos por histórico/FK, mas fora da venda corrente).
    // 4) sale_returns.batch_id: lote de origem do estorno — permite devolver
    //    o estoque exatamente ao lote que foi consumido (FEFO reversível).
    version: 2,
    sql: `
CREATE TABLE IF NOT EXISTS idempotency_keys (
  escopo TEXT NOT NULL,
  chave TEXT NOT NULL,
  entidade_id TEXT,
  criado_em TEXT NOT NULL,
  PRIMARY KEY (escopo, chave)
);

CREATE TABLE IF NOT EXISTS sale_item_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_item_id TEXT NOT NULL REFERENCES sale_items(id) ON DELETE CASCADE,
  batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL,
  quantidade INTEGER NOT NULL CHECK (quantidade > 0),
  UNIQUE (sale_item_id, batch_id)
);
CREATE INDEX IF NOT EXISTS idx_sib_item ON sale_item_batches(sale_item_id);

ALTER TABLE sale_items ADD COLUMN substituido INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_items_substituido ON sale_items(sale_id, substituido);

ALTER TABLE sale_returns ADD COLUMN batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL;

PRAGMA user_version = 2;
    `,
  },
  {
    // v3 — Spec 04 (aditiva; nunca editar migrations já aplicadas).
    // 1) settings.whatsapp_token: token da Cloud API (Meta) guardado localmente.
    //    NUNCA sai do main: o IPC responde apenas `tokenConfigurado: boolean`.
    // 2) settings.whatsapp_phone_number_id: id do número na Cloud API.
    // 3) alert_resolutions: alertas "dispensados"/resolvidos pelo dono (por
    //    dedupeKey do dia) — evita reexibir o mesmo alerta já resolvido.
    version: 3,
    sql: `
ALTER TABLE settings ADD COLUMN whatsapp_token TEXT;
ALTER TABLE settings ADD COLUMN whatsapp_phone_number_id TEXT;

CREATE TABLE IF NOT EXISTS alert_resolutions (
  dedupe_key TEXT PRIMARY KEY,
  criado_em TEXT NOT NULL
);

PRAGMA user_version = 3;
    `,
  },
  {
    // v4 — marcas, PLU e regras de identificação; migration aditiva.
    version: 4,
    sql: `
CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  nome_normalizado TEXT NOT NULL UNIQUE,
  ativo INTEGER NOT NULL DEFAULT 1
);

-- Reconstrói products para remover o UNIQUE global antigo de codigo_barras.
CREATE TABLE products_v4 (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  categoria_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  codigo_barras TEXT,
  tipo_venda TEXT NOT NULL CHECK (tipo_venda IN ('UN','G')),
  preco_venda_centavos INTEGER NOT NULL CHECK (preco_venda_centavos >= 0),
  custo_centavos INTEGER NOT NULL DEFAULT 0 CHECK (custo_centavos >= 0),
  estoque_atual INTEGER NOT NULL DEFAULT 0 CHECK (estoque_atual >= 0),
  estoque_minimo INTEGER,
  alerta_validade_dias INTEGER CHECK (alerta_validade_dias IS NULL OR alerta_validade_dias >= 0),
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  marca_id TEXT REFERENCES brands(id) ON DELETE RESTRICT,
  plu TEXT
);
INSERT INTO products_v4 (
  id, nome, categoria_id, codigo_barras, tipo_venda, preco_venda_centavos,
  custo_centavos, estoque_atual, estoque_minimo, alerta_validade_dias,
  ativo, criado_em, atualizado_em, marca_id, plu
)
SELECT id, nome, categoria_id, codigo_barras, tipo_venda, preco_venda_centavos,
  custo_centavos, estoque_atual, estoque_minimo, alerta_validade_dias,
  ativo, criado_em, atualizado_em, NULL, NULL
FROM products;
DROP TABLE products;
ALTER TABLE products_v4 RENAME TO products;
CREATE INDEX IF NOT EXISTS idx_products_codigo_barras ON products(codigo_barras);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_plu_unique
  ON products(plu) WHERE plu IS NOT NULL AND trim(plu) <> '';
CREATE TRIGGER IF NOT EXISTS trg_products_barcode_brand_insert
BEFORE INSERT ON products
WHEN NEW.codigo_barras IS NOT NULL AND EXISTS (
  SELECT 1 FROM products p WHERE p.codigo_barras = NEW.codigo_barras
    AND p.marca_id IS NOT NEW.marca_id
)
BEGIN SELECT RAISE(ABORT, 'BARCODE_BRAND_CONFLICT'); END;
CREATE TRIGGER IF NOT EXISTS trg_products_barcode_brand_update
BEFORE UPDATE OF codigo_barras, marca_id ON products
WHEN NEW.codigo_barras IS NOT NULL AND EXISTS (
  SELECT 1 FROM products p WHERE p.codigo_barras = NEW.codigo_barras
    AND p.id <> NEW.id AND p.marca_id IS NOT NEW.marca_id
)
BEGIN SELECT RAISE(ABORT, 'BARCODE_BRAND_CONFLICT'); END;
CREATE TRIGGER IF NOT EXISTS trg_products_plu_insert
BEFORE INSERT ON products
WHEN NEW.plu IS NOT NULL AND trim(NEW.plu) <> '' AND NEW.tipo_venda <> 'G'
BEGIN SELECT RAISE(ABORT, 'PLU_REQUIRES_BULK'); END;
CREATE TRIGGER IF NOT EXISTS trg_products_plu_update
BEFORE UPDATE OF plu, tipo_venda ON products
WHEN NEW.plu IS NOT NULL AND trim(NEW.plu) <> '' AND NEW.tipo_venda <> 'G'
BEGIN SELECT RAISE(ABORT, 'PLU_REQUIRES_BULK'); END;
PRAGMA user_version = 4;
    `,
  },
  {
    // v5 — observação separada nas saídas para edição estruturada do histórico.
    version: 5,
    sql: `
ALTER TABLE stock_movements ADD COLUMN observacao TEXT;
PRAGMA user_version = 5;
    `,
  },
];

export const CURRENT_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
