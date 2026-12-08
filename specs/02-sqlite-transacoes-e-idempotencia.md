# Spec 02 — SQLite Real, Transações ACID e Idempotência (Core)

**Status:** Aprovada para implementação · **Depende de:** Spec 01 (shell/janelas) apenas para o wiring de IPC · **Bloqueia:** 03, 04, 05
**Branch/worktree:** `wt-sqlite-core` (branch `feature/02-sqlite-core`). **Esta branch é a BASE**: tipos/schema/IPC mergeados em `main` antes de 03–05 começarem.

## 1. Objetivo
Substituir o mock `localStorage` (`src/db/sqliteStorage.ts`) por **SQLite real** em arquivo local, acessado exclusivamente pelo **Main Process** via **better-sqlite3**, com schema versionado, FKs, dinheiro em centavos, quantidades em UN (inteiro) ou G (gramas inteiras), transações `BEGIN IMMEDIATE`, idempotência obrigatória e backup.

## 2. Decisões de Domínio (normativas)

| Tema | Decisão |
|---|---|
| Dinheiro | **Sempre `INTEGER` centavos**. Proibido `REAL`/float para dinheiro. Conversão só na borda de UI com `formatBRL`. |
| Quantidade UN | `INTEGER` unidades (≥ 0; venda > 0). |
| Quantidade G | **`INTEGER` gramas** (evita erro de ponto flutuante; precisão 1 g). Exibir também em kg quando ≥ 1000 g. |
| Preço G | `products.preco_venda_centavos` = **preço por kg** quando `tipo_venda='G'`. Total da linha = `Math.round(gramas * preco_kg_centavos / 1000)`. Snapshot no item da venda guarda `preco_kg_centavos` e `quantidade_gramas`. |
| Preço UN | `preco_venda_centavos` = preço por unidade. Total = `quantidade * preco`. |
| Arredondamento | `Math.round` no total de cada linha; soma das linhas = subtotal; desconto em centavos no nível da venda; total = subtotal − desconto (nunca negativo, mínimo 0). |
| Tempo | ISO-8601 UTC (`new Date().toISOString()`) no banco; exibição `pt-BR` no renderer. |
| IDs | `TEXT` UUID v4 (`crypto.randomUUID()`) para vendas/entidades expostas; `INTEGER PRIMARY KEY` para tabelas internas de alto volume (movimentos/outbox). |
| Numeração de venda | Sequencial **por dia**, transacional, formato `V-YYYYMMDD-0001`, `UNIQUE`. Nunca derivada de `COUNT(*)`. |
| Estoque | Fonte da verdade = `stock_movements` (ledger assinado). `products.estoque_atual` é **materializado** e atualizado na MESMA transação. Reconciliação por query de verificação. |
| Lotes | Estoque por lote em `product_batches.quantidade_atual`; baixa **FEFO** (validade ASC, nulos por último, depois `recebido_em` ASC). Produto G também pode ter lote (gramas). |

## 3. Dependências e Runtime
- `better-sqlite3` + `@types/better-sqlite3` (native; `electron-builder` fará rebuild). `asarUnpack: ["node_modules/better-sqlite3/**"]`.
- `vitest` (unit/integration, DB real em arquivo temporário), `@playwright/test` (E2E, fase 03/05).
- Remover `bun.lock`; usar `package-lock.json`. Node 22.

## 4. Localização e Configuração do Banco (Main Process)
```ts
// src/main/db/open.ts
const dbPath = path.join(app.getPath('userData'), 'emporio.sqlite');
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');
```
- `userData` padrão: `C:\Users\<user>\AppData\Roaming\Emporio\emporio.sqlite`.
- Uma única conexão no main (better-sqlite3 é síncrono; serializa). Nunca abrir DB no renderer.
- `app.on('before-quit')`: `db.pragma('wal_checkpoint(TRUNCATE)'); db.close();`.
- Backup: `db.backup(destino)` em `userData/backups/emporio-YYYYMMDD-HHmmss.sqlite`; retenção 14; executar no início do app + diário; **nunca** copiar o arquivo com `fs.copyFile` com WAL ativo.

## 5. Schema (DDL v1)
> Migrations em `src/main/db/migrations.ts` como array indexado; `PRAGMA user_version` controla a versão. Aplicar em transação única (`BEGIN IMMEDIATE` → migra → `PRAGMA user_version = n` → `COMMIT`). Nunca editar migration já aplicada.

```sql
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  nome_loja TEXT NOT NULL,
  cnpj TEXT,
  endereco TEXT,
  telefone TEXT,
  alerta_validade_dias_padrao INTEGER NOT NULL DEFAULT 7 CHECK (alerta_validade_dias_padrao >= 0),
  estoque_baixo_padrao INTEGER NOT NULL DEFAULT 5 CHECK (estoque_baixo_padrao >= 0),
  whatsapp_numero TEXT,
  whatsapp_ativo INTEGER NOT NULL DEFAULT 0,
  atualizado_em TEXT NOT NULL
);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL UNIQUE,
  ativo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE products (
  id TEXT PRIMARY KEY,
  nome TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  codigo_barras TEXT UNIQUE,                -- NULL permitido (granel sem EAN)
  tipo_venda TEXT NOT NULL CHECK (tipo_venda IN ('UN','G')),
  preco_venda_centavos INTEGER NOT NULL CHECK (preco_venda_centavos >= 0),
  custo_centavos INTEGER NOT NULL DEFAULT 0 CHECK (custo_centavos >= 0),
  estoque_atual INTEGER NOT NULL DEFAULT 0 CHECK (estoque_atual >= 0),
  estoque_minimo INTEGER,                   -- NULL => usa settings.estoque_baixo_padrao
  alerta_validade_dias INTEGER CHECK (alerta_validade_dias IS NULL OR alerta_validade_dias >= 0),
  ativo INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  CHECK (tipo_venda = 'G' OR tipo_venda = 'UN')
);

CREATE TABLE product_batches (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  codigo_lote TEXT NOT NULL,
  quantidade_inicial INTEGER NOT NULL CHECK (quantidade_inicial > 0),
  quantidade_atual INTEGER NOT NULL CHECK (quantidade_atual >= 0),
  validade TEXT,                            -- ISO date 'YYYY-MM-DD'; NULL = sem validade
  custo_centavos INTEGER NOT NULL DEFAULT 0,
  recebido_em TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  UNIQUE (product_id, codigo_lote)
);
CREATE INDEX idx_batches_produto_validade ON product_batches(product_id, validade, recebido_em);

CREATE TABLE stock_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('ENTRADA','VENDA','ESTORNO','AJUSTE','PERDA')),
  quantidade INTEGER NOT NULL,              -- assinado: + entrada, - saída
  sale_id TEXT,
  sale_item_id TEXT,
  motivo TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX idx_mov_produto ON stock_movements(product_id, criado_em);

CREATE TABLE sales (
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

CREATE TABLE sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  batch_id TEXT REFERENCES product_batches(id) ON DELETE SET NULL,
  descricao TEXT NOT NULL,                  -- snapshot
  tipo_venda TEXT NOT NULL CHECK (tipo_venda IN ('UN','G')),
  quantidade INTEGER NOT NULL CHECK (quantidade > 0),   -- UN=unidades, G=gramas
  preco_centavos INTEGER NOT NULL,          -- UN=por unidade, G=por kg (snapshot)
  custo_centavos INTEGER NOT NULL DEFAULT 0,
  total_centavos INTEGER NOT NULL CHECK (total_centavos >= 0),
  quantidade_estornada INTEGER NOT NULL DEFAULT 0 CHECK (quantidade_estornada >= 0),
  CHECK (quantidade_estornada <= quantidade)
);

CREATE TABLE sale_returns (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
  sale_item_id TEXT NOT NULL REFERENCES sale_items(id) ON DELETE RESTRICT,
  quantidade INTEGER NOT NULL CHECK (quantidade > 0),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos >= 0),
  motivo TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  criado_em TEXT NOT NULL
);

CREATE TABLE cash_sessions (
  id TEXT PRIMARY KEY,
  operador TEXT NOT NULL,
  aberto_em TEXT NOT NULL,
  fechado_em TEXT,
  abertura_centavos INTEGER NOT NULL DEFAULT 0,
  fechamento_centavos INTEGER,
  esperado_centavos INTEGER,
  diferenca_centavos INTEGER,
  status TEXT NOT NULL CHECK (status IN ('ABERTO','FECHADO')),
  observacao TEXT
);

CREATE TABLE cash_movements (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES cash_sessions(id) ON DELETE RESTRICT,
  tipo TEXT NOT NULL CHECK (tipo IN ('SANGRIA','SUPRIMENTO','VENDA','ESTORNO')),
  valor_centavos INTEGER NOT NULL CHECK (valor_centavos > 0),
  sale_id TEXT REFERENCES sales(id) ON DELETE SET NULL,
  motivo TEXT,
  criado_em TEXT NOT NULL
);

CREATE TABLE finance_entries (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('PAGAR','RECEBER')),
  descricao TEXT NOT NULL,
  categoria TEXT,                           -- ex.: Aluguel, Energia, Insumos, Fiado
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
CREATE INDEX idx_fin_venc ON finance_entries(status, vencimento);

CREATE TABLE whatsapp_outbox (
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
CREATE INDEX idx_outbox_status ON whatsapp_outbox(status, proxima_tentativa_em);

CREATE TABLE counters (
  nome TEXT PRIMARY KEY,
  valor INTEGER NOT NULL
);

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ator TEXT NOT NULL,
  acao TEXT NOT NULL,
  entidade TEXT NOT NULL,
  entidade_id TEXT,
  detalhe_json TEXT,
  criado_em TEXT NOT NULL
);
```

## 6. Camada de Acesso (Main)
- `src/main/db/db.ts`: `openDb(path)`, `withTransaction<T>(db, fn)`:
```ts
export function withTransaction<T>(db: Database, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}
```
- **Toda** escrita passa por `withTransaction`. Proibido `db.prepare(...).run()` de escrita fora de transação (regra verificada por teste/lint custom).
- Nada de transações aninhadas; composição por funções internas que recebem o `db` já em transação.
- Prepared statements reutilizados; SQL **somente parametrizado** (`?`/`:named`).
- `PRAGMA integrity_check` em teste; `PRAGMA foreign_key_check` no boot (dev) e sob demanda.

## 7. Serviços de Domínio (puros, testáveis, sem Electron)
`src/main/services/`:
- `produtos.ts`: listar/criar/editar/desativar; validações (nome, tipo, preço ≥ 0, G exige lote na entrada? não — lote opcional, mas entrada sem lote é permitida com lote "SEM-LOTE" para G? **Decisão: toda entrada G exige lote com validade ou lote explícito "SEM-VALIDADE"**; validar).
- `estoque.ts`: `entradaEstoque({produtoId, quantidade, lote?, validade?, custoCentavos?, idempotencyKey})` → cria/atualiza lote + movimento + estoque materializado + audit + enfileira alerta se necessário (outbox na MESMA transação).
- `vendas.ts`: `confirmarVenda`, `alterarVenda`, `cancelarVenda`, `estornarItens`. Todas idempotentes e transacionais.
- `caixa.ts`: abrir/fechar/`sangria`/`suprimento`, `fecharCaixa` calcula esperado em SQL (`SUM` dinheiro/PIX/cartão/fiado) e diferença.
- `financeiro.ts`: CRUD de contas, quitar, saldo previsto.
- `outbox.ts`: enfileirar (dedupe), claim atômico (`UPDATE ... WHERE status='PENDENTE' RETURNING`), marcar enviado/falha com backoff.
- `alertas.ts`: query estoque baixo (min por produto ou global), validade D-N (override por produto), upsert de outbox com `dedupe_key = tipo:produto:lote:YYYY-MM-DD` (1 alerta/dia por item).
- `relatorios.ts`: dashboard (vendas do dia, a receber, a pagar, saldo previsto), listas.

### 7.1 Regras de Venda (contrato)
**Confirmar venda** (`idempotencyKey` obrigatória):
1. Valida payload (itens ≥ 1, qty > 0, produto ativo, preço/total recalculados **no servidor** — nunca confiar em total do renderer).
2. `SELECT` da `idempotency_key`; se existir → retorna a venda existente (`replayed: true`), sem side effects.
3. Gera `numero` via `counters` na transação.
4. Para cada item: calcula total; baixa estoque **FEFO** (consome lotes em ordem de validade; se insuficiente e produto G sem lotes → erro `ESTOQUE_INSUFICIENTE` com detalhe por lote).
5. Insere `sales`, `sale_items`, `stock_movements` (−qty), atualiza `products.estoque_atual`.
6. `FIADO` → cria `finance_entries` tipo `RECEBER` (`dedupe_key` = `venda:<id>`).
7. Se forma `DINHEIRO` e sessão aberta → `cash_movements` tipo `VENDA` (valor = total, não o recebido).
8. Audit log. Commit.

**Alterar venda** (`idempotencyKey`): só `CONFIRMADA` e do dia? **Decisão:** permitir até 24h e apenas se não houver estorno parcial; senão `VENDA_NAO_ALTERAVEL`. Executa em transação única: estorna **todos** os itens atuais (devolve lotes/movimentos + estoque), apaga itens? **Decisão:** mantém histórico — insere `sale_returns` negativos? Não: para alteração, gravar `stock_movements` tipo `ESTORNO` + `sale_items` antigos em `sale_returns` com motivo `ALTERACAO`, e substituir itens por novos (delete/insert) com novo subtotal/total. Atualiza financeiro/caixa se valor mudou (movimento de ajuste). Idempotência retorna estado final.

**Cancelar/estornar** (`idempotencyKey`): só `CONFIRMADA`/`ESTORNO_PARCIAL`. Devolve **quantidade remanescente** (`quantidade - quantidade_estornada`) aos lotes, grava movimentos `ESTORNO`, atualiza `produtos.estoque_atual`, `status='CANCELADA'`, `sale_returns` (motivo), cancela `finance_entries` a receber (`status='CANCELADA'`), registra `cash_movements` `ESTORNO` (se dinheiro) na sessão **atual** com referência à venda, audit.
**Estorno parcial** (`estornarItens`): por item/qty ≤ remanescente; atualiza `quantidade_estornada`; `status='ESTORNO_PARCIAL'`; devolve valor proporcional; não cancela venda inteira. Repetir com nova key é permitido até esgotar remanescente; tentar estornar além → `ESTORNO_EXCEDE_QUANTIDADE`.

### 7.2 Regras FEFO
- Consome lotes do produto com `quantidade_atual > 0` ordenados por `validade IS NULL, validade ASC, recebido_em ASC`.
- Produto `UN` sem lotes → baixa direta no `estoque_atual` (lote NULL no movimento). Produto com lotes → obrigatório baixar por lote; divergência → `LOTE_INCONSISTENTE` (não corrigir silenciosamente).
- Quantidade em G por lote em gramas.

## 8. Contrato IPC (tipado em `src/shared/ipc-contract.ts`)
```ts
type Result<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string; details?: unknown } };
type ErrorCode =
 | 'VALIDACAO' | 'NAO_ENCONTRADO' | 'ESTOQUE_INSUFICIENTE' | 'VENDA_NAO_ALTERAVEL'
 | 'ESTORNO_EXCEDE_QUANTIDADE' | 'CAIXA_FECHADO' | 'CONFLITO' | 'DB' | 'INTERNO';
```
Canais mínimos (todos `invoke/handle`):
- PDV: `pdv:buscarProduto` (código/nome), `pdv:produtosFavoritos`, `pdv:confirmarVenda`, `pdv:alterarVenda`, `pdv:cancelarVenda`, `pdv:estornarItens`, `pdv:ultimasVendas`, `pdv:alertasResumo`, `pdv:sessaoAtual`, `pdv:abrirCaixa`, `pdv:fecharCaixa`, `pdv:movimentoCaixa`.
- Gestão: `gestao:produtos:listar|salvar|desativar`, `gestao:lotes:listar|criar|ajustar`, `gestao:estoque:entrada|movimentos`, `gestao:financeiro:listar|salvar|quitar`, `gestao:outbox:listar|reenviar|configurar`, `gestao:alertas:listar`, `gestao:config:ler|salvar`, `gestao:backup:criar`.
- Evento main→renderer: `event:data-changed` `{ entities: string[] }`.
- Validação de payload no main: função `parseX(input): X` que lança `VALIDACAO` (sem `as` cego). Rejeitar strings gigantes, números não finitos, arrays > 500 itens.

## 9. Transações: checklist de escrita (todas obrigatórias)
| Operação | Tabelas na MESMA transação |
|---|---|
| Entrada de estoque | `product_batches` upsert, `stock_movements`, `products.estoque_atual`, `audit_log`, `whatsapp_outbox` |
| Confirmar venda | `counters`, `sales`, `sale_items`, `product_batches` (consumo), `stock_movements`, `products.estoque_atual`, `finance_entries`, `cash_movements`, `audit_log` |
| Alterar venda | acima + `sale_returns` (motivo ALTERACAO) |
| Cancelar / estorno | `sale_returns`, `sale_items.quantidade_estornada`, `stock_movements`, `product_batches`, `products.estoque_atual`, `sales.status`, `finance_entries`, `cash_movements`, `audit_log` |
| Financeiro | `finance_entries` (+ `cash_movements` se dinheiro), `audit_log` |
| Outbox claim/envio | `whatsapp_outbox`, `audit_log` |

## 10. Testes (obrigatórios, DB real)
`vitest` + arquivo SQLite temporário por teste (`:memory:` proibido para testes de migração; usar temp + WAL):
1. **Migração**: banco vazio → `user_version` final; rodar 2× não reaplica; `foreign_key_check` limpo.
2. **Rollback**: injetar erro no meio de `confirmarVenda` (ex.: lote corrompido) → nenhuma venda, nenhum movimento, estoque intacto.
3. **Idempotência**: confirmar venda 2× com mesma key → 1 venda, mesmo número, `replayed=true`, estoque debitado 1×.
4. **Numeração**: N confirmações → `V-YYYYMMDD-0001..N`, sem furos; venda cancelada não libera número.
5. **Granel vs unidade**: 250 g a R$ 39,90/kg → `round(250*3990/1000)=998` centavos (R$ 9,98); 3 UN a R$ 2,50 → 750 centavos. Soma/desconto/troco conferem em centavos.
6. **FEFO**: lotes vencendo 10/20/30 → venda consome o de 10 primeiro; lote vencido é consumido? **Decisão: venda bloqueia lote vencido (`LOTE_VENCIDO`) e avança para o próximo**.
7. **Estorno parcial**: devolver 2 de 3 UN → estoque +2, status `ESTORNO_PARCIAL`, valor devolvido correto; segunda devolução de 2 → erro `ESTORNO_EXCEDE_QUANTIDADE`; depois 1 → `CANCELADA`? **Decisão:** quando `quantidade_estornada == quantidade` em TODOS os itens → `CANCELADA`.
8. **Cancelamento**: dinheiro em sessão aberta gera `cash_movements ESTORNO`; `FIADO` cancela a conta a receber; sem sessão aberta → `CAIXA_FECHADO` apenas para dinheiro (venda PIX/cartão cancela sem caixa).
9. **Alterar venda**: 2 itens → 1 item; estoque do removido volta; total novo correto; idempotência.
10. **Concorrência**: duas chamadas `confirmarVenda` distintas disparadas em sequência imediata mantêm invariantes (`SUM(stock_movements) == estoque_atual`).
11. **Outbox**: mesma `dedupe_key` 2× → 1 linha.

Comando: `npm run test` (vitest run, cobertura mínima de `src/main/services/**` 80% linhas/branches). Proibido `skip`/`todo` em testes de regra.

## 11. Critérios de Aceite
1. `emporio.sqlite` criado em `userData`; WAL ativo; `foreign_keys=ON`.
2. Nenhum `localStorage` no app (`grep -r "localStorage" src/` = 0).
3. 100% das escritas em `withTransaction`; teste de lint custom (`npm run lint:transactions`) varre `src/main` e falha se achar `.run(`/`.exec(` de escrita fora de wrapper — implementar via AST simples (`ts-morph`) ou allowlist explícita.
4. Todos os testes da seção 10 verdes, sem `skip`.
5. `tsc --noEmit` strict limpo no core; IPC 100% tipado; zero `any` novo.
6. Backup automático gera arquivo válido (`PRAGMA integrity_check` = ok no restaurado).

## 12. Fora de Escopo
Sync multi-dispositivo, criptografia em repouso (avaliar depois com SQLCipher), migração automática dos dados de demonstração do localStorage (apenas script opcional `scripts/import-legacy.ts` para lojas reais).
