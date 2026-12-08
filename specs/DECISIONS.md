# DECISIONS — Registro de decisões (append-only)

> **Regra:** este arquivo é **append-only**. Cada decisão nova é adicionada no
> final, com data, Spec e autor. Nunca edite nem remova entradas anteriores.
> Mudança de contrato (tipos/schema/IPC) exige uma entrada nova aqui.

---

## 2026-12-08 — Spec 02 (core SQLite) — Agente: Spec 02

### D-001 — Migration v2 aditiva (sem editar a v1)
- **Decisão:** adicionar `migration v2` em `src/main/db/migrations.ts` com
  `idempotency_keys (escopo, chave, entidade_id, criado_em)`,
  `sale_item_batches (sale_item_id, batch_id, quantidade)`,
  `sale_items.substituido` e `sale_returns.batch_id`.
- **Motivo:** a migration v1 já foi aplicada em bancos reais; editar DDL
  aplicado quebra a integridade.(spec 02 §5 — "nunca editar migration já aplicada")
- **Impacto:** `user_version` final = 2.

### D-002 — `withTransaction` reverte quando o callback devolve falha
- **Decisão:** `withTransaction` faz `ROLLBACK` quando o callback retorna um
  `Result` com `ok: false` (além do `ROLLBACK` em exceção). Transação aninhada
  é proibida (`database.inTransaction` → erro).
- **Motivo:** validações que falham no meio da operação não podem deixar
  estado parcial (spec 02 §10 item 2 — rollback).

### D-003 — IDs de domínio com `crypto.randomUUID()`
- **Decisão:** produtos, lotes, vendas, itens, sessões de caixa, lançamentos
  financeiros e movimentos de caixa usam `crypto.randomUUID()` (não
  `Date.now()`).
- **Motivo:** `Date.now()` pode colidir em operações rápidas; IDs de domínio
  são expostos ao renderer (spec 02 §2).

### D-004 — "Dia da loja" no horário local (UTC-3), não UTC
- **Decisão:** numeração de venda (`V-YYYYMMDD-0001`) e dedupe diário de
  alertas usam `src/lib/data-local.ts` (`hojeLocalISO`, `hojeLocalCompacto`,
  `diasAte`, `ehDataISO`).
- **Motivo:** perto da meia-noite UTC o "dia" da loja viraria antes da meia-noite
  local, quebrando a sequência e o dedupe.

### D-005 — FEFO: produtos sem lotes baixam do estoque materializado
- **Decisão:** produto **sem** lotes (estoque inicial / UN) tem baixa direta no
  `products.estoque_atual`. Produto **com** lotes exige baixa por lote; se a
  soma dos lotes divergir do estoque materializado → `LOTE_INCONSISTENTE`;
  se só houver saldo em lote vencido → `LOTE_VENCIDO`.
- **Motivo:** spec 02 §7.2 (produto com lotes → obrigatório baixar por lote;
  divergência nunca é corrigida silenciosamente) e §10 item 6 (lote vencido
  bloqueia a venda).

### D-006 — Devolução de estoque na ordem inversa da alocação
- **Decisão:** o estorno devolve a quantidade ao lote consumido de forma
  reversível (último lote alocado primeiro), usando `sale_item_batches`.
  Nenhum lote pode ultrapassar `quantidade_inicial`.
- **Motivo:** garante que o estoque por lote volte exatamente à alocação
  original, sem inventar saldo em outro lote.

### D-007 — Dinheiro: venda não exige caixa aberto; cancelamento exige
- **Decisão:** `confirmarVenda`/`alterarVenda` em `DINHEIRO` funcionam sem
  sessão de caixa aberta (o movimento `cash_movements` só é criado se houver
  sessão `ABERTO`). Já `cancelarVenda`/`estornarItens` de uma venda em
  `DINHEIRO` **sem** sessão aberta retornam `CAIXA_FECHADO` (sem efeitos).
- **Motivo:** spec 02 §7.1 item 7 ("se forma DINHEIRO **e sessão aberta** →
  `cash_movements`") e §10 item 8 ("sem sessão aberta → `CAIXA_FECHADO` apenas
  para dinheiro").

### D-008 — Alteração de venda mantém histórico
- **Decisão:** os itens substituídos são mantidos com `sale_items.substituido = 1`
  e `quantidade_estornada = quantidade`; os novos itens são inseridos com
  `substituido = 0`. `listSaleItems` devolve só os itens atuais;
  `listSaleItemsHistorico` devolve todos.
- **Motivo:** spec 02 §7.1 ("mantém histórico") + integridade das chaves
  estrangeiras de `sale_returns`.

### D-009 — Backup real com `db.backup()` e retenção de 14
- **Decisão:** `src/main/db/backup.ts` usa `db.backup(destino)` (API de backup
  do SQLite), destino `userData/backups/emporio-YYYYMMDD-HHmmss.sqlite`,
  retenção de 14 arquivos, backup automático no boot (um por dia).
- **Motivo:** spec 02 §4 — nunca copiar o arquivo com `fs.copyFile` com WAL
  ativo. Os handlers legados `export-db-file`/`import-db-file` (que gravavam
  JSON com extensão `.sqlite`) foram removidos.

### D-010 — Lint custom de transações (`npm run lint:transactions`)
- **Decisão:** `scripts/lint-transactions.mjs` usa a AST do TypeScript para
  garantir que nenhuma escrita (`stmt.run`/`stmt.exec`) fique fora de
  `withTransaction` (helpers que recebem o handle `d`/`db` só valem se todas
  as chamadas estiverem dentro de transação). Rodar em `npm run check`.
- **Motivo:** spec 02 §11.3 (100% das escritas em `withTransaction`).

### D-011 — Validação de payload explícita na fronteira IPC
- **Decisão:** `src/main/ipc-validators.ts` valida todo payload `unknown`
  (tipos, limites de string, inteiros, arrays ≤ 500, datas `YYYY-MM-DD`) e
  lança `PayloadInvalidoError`, convertido em `Result` com code `VALIDACAO`.
  Nenhum `as any` em código de produção.
- **Motivo:** spec 02 §8 ("função `parseX(input): X` … sem `as` cego").

### D-012 — Contrato IPC congelado em `src/ipc-contract.ts`
- **Decisão:** o contrato passa a listar **todos** os canais implementados
  (PDV + Gestão), com request/response tipados, e é a base para as Specs
  03/04/05. `src/main/ipc.ts` registra os handlers com as mesmas chaves.
- **Motivo:** spec 00 §4.2 — contratos congelados antes das frentes paralelas.

---

## 2026-12-08 — Spec 03 (PDV granel/alterar/estornar) — Agente: Spec 03

### D-013 — Renderer envia só `{productId, quantidade, tipoVenda}` na venda
- **Decisão:** `PDVConfirmarVendaReq.itens` e `PDVAlterarVendaReq.itens` passam a
  usar o tipo `PDVItemVenda` (`productId`, `quantidade`, `tipoVenda`) — o
  renderer **não** envia preço, custo nem total. A camada IPC resolve o
  produto no catálogo e o serviço do core recalcula tudo (D-005/D-007 mantidas).
  O request ganha o campo opcional `totalEsperadoCentavos`: se o valor
  recalculado pelo servidor diferir em mais de 1 centavo, a operação é recusada
  com `VALIDACAO`.
- **Motivo:** spec 03 §3 ("servidor recalcula tudo; renderer só envia
  `{productId, quantidade, tipo}`" e "divergência > 1 centavo → `VALIDACAO`").
  Toleração de 1 centavo absorve o arredondamento de granel.
- **Impacto:** muda o contrato IPC de `confirmarVenda`/`alterarVenda` (itens).
  Specs 04/05 devem consumir `PDVItemVenda`.

### D-014 — Chave de idempotência derivada da assinatura do carrinho
- **Decisão:** a chave de idempotência da tentativa é gerada sob demanda a
  partir da assinatura do carrinho (`productId:tipo:quantidade` de cada linha +
  id da venda em edição). Enquanto o carrinho não muda, a chave é a mesma:
  F2 repetido/duplo clique devolve a **mesma** venda (replay no servidor);
  corrigir o carrinho gera uma chave nova (nova tentativa = nova venda).
- **Motivo:** spec 03 §6 caso 2 ("idempotência visível na UI: botão desabilita
  e key é reutilizada").

### D-015 — Atalhos globais funcionam com foco em campo de texto
- **Decisão:** com o foco no campo de busca, `F2`/`F4`/`F9`/`F3`/`Ctrl+G`
  continuam ativos; apenas `+`/`−` são bloqueados (digitariam caracteres no
  campo). Com modal aberto, só `Esc` age. Radios/checkboxes **não** são
  considerados "campo de texto".
- **Motivo:** spec 03 §4 e §6 caso 7 — o fluxo só de teclado exige F2
  confirmando logo após digitar o produto (o foco volta à busca por padrão).

### D-016 — Entrada Electron em CommonScript (`.cjs`)
- **Decisão:** `electron/main.js` → `electron/main.cjs` e
  `electron/preload.js` → `electron/preload.cjs`; o bundle do main passa a
  `dist-electron/main.cjs` e `better-sqlite3` fica **external** no esbuild
  (módulo nativo nunca é empacotado).
- **Motivo:** o `package.json` declara `"type": "module"`, então arquivos `.js`
  eram carregados como ESM e o `require` do main/preload quebrava — o app não
  subia. Preload com `sandbox: true` é sempre CommonJS no Electron.

### D-017 — `setComponent` recebe função (lazy initializer) no shell do renderer
- **Decisão:** em `src/main.tsx`, o shell da janela usa
  `setComponent(() => mod.AppGestao ?? mod.AppPDV ?? null)`.
- **Motivo:** um componente React é uma função; passada direto ao setter, o
  React a tratava como inicializador lazy do estado e a chamava fora do ciclo
  de render (hooks inválidos — erro React #311, tela em branco).
