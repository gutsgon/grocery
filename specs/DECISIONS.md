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

---

## 2026-12-08 — Spec 04 (Alertas de validade + fila WhatsApp) — Agente: Spec 04

### D-018 — Navegação da Gestão por hash e rota inicial na query
- **Decisão:** a janela Gestão navega por hash (`#/alertas`, `#/fila`,
  `#/config`, …). A rota inicial chega na query do `loadFile`
  (`?window=gestao&rota=alertas`) e, se a janela já estiver aberta, o main
  envia o evento `event:navegar` (`{ rota }`).
- **Motivo:** spec 04 §3 — "badge no PDV … clicável → abre Gestão em
  `#/alertas`". A query garante a tela certa já no primeiro paint (sem
  depender da corrida entre o evento e o mount do React).

### D-019 — O override por produto SUBSTITUI a janela global
- **Decisão:** a janela efetiva de validade é
  `products.alerta_validade_dias` quando o campo existe, senão
  `settings.alerta_validade_dias_padrao` (7). `0` = sem alerta de validade
  para o produto. Um override **maior** que o padrão amplia a janela; um
  override **menor** restringe (ex.: override 3 → só alerta a 3 dias).
- **Motivo:** spec 04 §2, marcado como **normativo** ("Janela efetiva por
  lote/produto: `product.alerta_validade_dias` se não nulo, senão …").
  O texto de §6.1 ("override produto 3 → em 5 dias alerta") contradiz a
  §2; prevalece a seção declarada normativa — o override que restringe é
  justamente o que dá sentido ao campo.
  Teste correspondente: `alertas-spec04.test.ts` → "override do produto
  substitui o default (3 dias)".

### D-020 — Provider WhatsApp manual por padrão, com confirmação explícita
- **Decisão:** sem token da Cloud API, o provider é `MANUAL`: o worker
  **não** consome a fila (o item segue `PENDENTE`), a tela oferece "Abrir
  WhatsApp" (link `wa.me`) e o dono confirma com "Marcar como enviado".
  Nenhum item vira `ENVIADO` sem envio real.
- **Motivo:** spec 04 §4 — "Proibido fingir `ENVIADO` sem envio real".

### D-021 — O token da Cloud API nunca sai do main
- **Decisão:** o token fica em `settings.whatsapp_token` (SQLite local). O
  IPC devolve apenas `tokenConfigurado: boolean`; a tela mostra `••••` e
  campo vazio = manter o token atual. Erros do provider são sanitizados
  (só código HTTP + motivo genérico, máx. 500 chars, sem stack e sem token).
- **Motivo:** spec 04 §5.

### D-022 — Lote vencido não enfileira WhatsApp
- **Decisão:** o lote já vencido aparece como alerta interno
  `VALIDIDADE_VENCIDA` (badge + tela de Alertas), mas **não** gera mensagem
  na fila: o `whatsapp_outbox.tipo` só aceita `ESTOQUE_BAIXO|VALIDADE` e não
  há template de mensagem para "vencido".
- **Motivo:** spec 04 §2 (vencido gera alerta próprio) + §4 (payload da
  mensagem só existe para "vence em" e "estoque baixo").

### D-023 — Backoff: PENDENTE entre tentativas, FALHA na 5ª
- **Decisão:** falhas intermediárias devolvem o item para `PENDENTE` com
  `proxima_tentativa_em` = 30 s → 2 min → 10 min → 1 h. Na 5ª tentativa o
  item fica em `FALHA` com `proxima_tentativa_em = null` (aguarda reenvio
  manual por `gestao:outbox:reenviar`).
- **Motivo:** spec 04 §4 — "backoff exponencial … (máx. 5 tentativas) →
  `FALHA` (mantém para reenvio manual)".

### D-024 — `settings.whatsapp_numero` é compartilhado
- **Decisão:** o telefone do WhatsApp tem uma única origem
  (`settings.whatsapp_numero`); salvar a configuração geral sem informar o
  telefone **preserva** o valor atual.
- **Motivo:** a spec 04 §5 fala em um único telefone da loja; duas colunas
  duplicadas divergiriam silenciosamente.

### D-025 — Resolução de alerta registrada pela dedupe key do dia
- **Decisão:** `alert_resolutions (dedupe_key PRIMARY KEY, criado_em)`.
  "Resolver" grava a chave do alerta do dia; a listagem marca `resolvido`
  quando existe registro com a mesma chave. `AJUSTAR_ESTOQUE` registra a
  resolução e dá entrada de estoque na **mesma** transação.
- **Motivo:** spec 04 §3 ("Resolver" — marca como visto/ajuste) e a
  idempotência: repetir a resolução não causa efeito colateral.

### D-026 — Alertas internos são gerados mesmo com o WhatsApp desligado
- **Decisão:** `whatsapp_ativo = 0` apenas impede o **enfileiramento**; os
  alertas internos (badge do PDV, faixa não intrusiva e tela de Alertas)
  continuam sendo gerados normalmente.
- **Motivo:** spec 04 §4 — "`whatsapp_ativo=0` → enfileira? **Decisão: não
  enfileira** (evita lixo); alertas internos continuam".

---

## 2026-12-09 — Spec 05 (Financeiro simples + UX acessível da Gestão) — Agente: Spec 05

### D-027 — Saldo previsto = (a receber − a pagar) + caixa atual
- **Decisão:** o card "Saldo Previsto" soma as contas abertas (a receber
  menos a pagar) **mais** o saldo da sessão de caixa aberta. A sub-legenda do
  card mostra "inclui caixa: R$ X" com o valor do caixa isolado.
- **Motivo:** spec 05 §2 — "**Decisão:** `saldo_previsto = (a_receber −
  a_pagar) + caixa_atual`, com legenda 'inclui caixa'. Exibir também
  `caixa_atual` em subtexto".

### D-028 — "Vendas (hoje)" e vencimentos usam o dia LOCAL
- **Decisão:** o card "Vendas (hoje)" filtra com
  `date(criado_em, 'localtime') = hojeLocalISO()`; "próximas movimentações"
  (7 dias) também compara no dia local. O banco continua gravando o
  instante em ISO-8601 UTC — a conversão acontece só na consulta.
- **Motivo:** spec 05 §2 ("com `date(criado_em)=hoje` (local)") e §6.3
  ("timezone local"). Sem o `localtime`, uma venda das 21h em São Paulo
  (UTC-3) cairia no dia seguinte e o card viraria errado.

### D-029 — Venda FIADO vira conta a receber (e não despesa)
- **Decisão:** ao confirmar uma venda com `formaPagamento = 'FIADO'`, a
  venda grava `sale_items.descricao = "Venda <n>"`,
  `sale_items.contraparte = clienteNome` e
  `sale_items.categoria = "Venda fiada"` e cria uma `finance_entries` do
  tipo `RECEBER` ligada à venda. Cancelar a venda cancela a conta; não há
  tabela de despesas separada (a `categoria` vira coluna TEXT opcional em
  `finance_entries`).
- **Motivo:** spec 05 §4 ("Venda `FIADO` cria `RECEBER` automaticamente
  (Spec 02); cancelamento da venda cancela a conta") e §2 (decisão sobre
  `categoria`).

### D-030 — Foco inicial do modal e `Enter` que salva
- **Decisão:** o `Modal` dá prioridade ao elemento com `[data-foco-inicial]`
  (quando existe) sobre o primeiro focável — o foco inicial do modal de
  conta é o campo Descrição, o do modal de produto é o campo Nome. O botão
  "Salvar conta"/"Salvar produto" usa `type="submit"` +
  `form="form-conta"`/`form="form-produto"`, de modo que `Enter` em
  qualquer campo do formulário dispara a validação e o salvamento.
- **Motivo:** spec 05 §3 — "Todo formulário: label visível …, foco no
  primeiro inválido, `Enter` salva, `Esc` fecha".

### D-031 — `Esc` fecha o modal e os avisos usam `aria-live`
- **Decisão:** o `Modal` (componente compartilhado) trata `Esc` para fechar,
  em fase de captura, e devolve o foco ao elemento que o abriu. A Gestão
  usa o `ToastArea` (já existente, `aria-live="polite"`) para os avisos de
  sucesso — nada de `alert()`/`confirm()` nativos.
- **Motivo:** spec 05 §3 — "`Esc` fecha", "`aria-live` para toasts" e
  "Confirmações destrutivas … em modal".

### D-032 — `input[type=date]` em pt-BR digita DDMMAAAA
- **Decisão:** nos testes E2E o campo de data recebe os dígitos na ordem
  `DDMMAAAA` (é a ordem dos segmentos do input date no locale pt-BR do
  Chromium). O valor no DOM continua sendo `YYYY-MM-DD`.
- **Motivo:** o E2E da Spec 05 (fluxo só de teclado) digita a data
  diretamente; digitar `AAAA-MM-DD` no input segmentado não funciona.

### D-033 — axe-core é injetado via CDP nos testes E2E
- **Decisão:** o `axe-core` é avaliado pelo debugger do CDP
  (`Runtime.evaluate`) dentro da página Electron, em vez do builder
  `newPage()` do `@axe-core/playwright` (o Electron não permite abrir uma
  nova página pelo contexto) e em vez de `<script>` inline (a CSP do app
  bloqueia).
- **Motivo:** spec 05 §6.5 — "axe-core no Playwright, zero violações
  críticas". A injeção por CDP contorna as duas restrições sem afrouxar a
  CSP do app.

### D-034 — A paleta terracota vive no `@theme` do Tailwind
- **Decisão:** as cores da paleta verde/terracota sobre neutro claro são
  declaradas no `@theme` de `src/index.css` (ex.: `bg-terracotta-100`), e
  `src/main.tsx` importa `./index.css`.
- **Motivo:** spec 05 §3 — "Paleta: verde/terracota sobre neutro claro;
  contraste AA". Sem o import do CSS, o build de produção saía **sem
  nenhum estilo** (o bundle JS era gerado, mas o `index.css` não entrava
  no `dist`).

### D-035 — Busca do catálogo sem acento, no SQL
- **Decisão:** a pesquisa do Catálogo compara a coluna `nome` com os
  diacríticos removidos por `replace` aninhado no SQLite (o SQLite não tem
  `unaccent`) e também casa com o código de barras. Filtros disponíveis:
  texto, categoria, situação (ativo/inativo/todos) e estoque baixo.
- **Motivo:** o dono digita "cafe" e precisa achar "Café"; o filtro é
  server-side (SQL parametrizado), sem trazer o catálogo inteiro ao renderer.

### D-036 — Relatórios: somente vendas CONFIRMADA e janela fixa de dias
- **Decisão:** "Vendas por dia", "Top 10 produtos" e "Vendas por forma de
  pagamento" consideram **apenas** vendas com `status = 'CONFIRMADA'` (a
  janela é a mesma: `dias` dias terminando hoje, no dia local). `porDia`
  devolve **exatamente `dias` linhas** — os dias sem venda entram com
  zero, para o gráfico não ter buracos. `topProdutos` ignora itens
  substituídos (`sale_items.substituido = 1`) e `porFormaPagamento`
  devolve sempre as 4 formas (`DINHEIRO`, `PIX`, `CARTAO`, `FIADO`), com
  zeros quando não houve venda.
- **Motivo:** spec 05 §5 ("vendas por dia (7/30 dias), top 10 produtos,
  vendas por forma de pagamento") e §6.1 ("somas apenas `CONFIRMADA`").
  As barras são CSS simples e **sempre** exibem o valor em texto ao lado.


## 2026-12-09 — Spec 05 (Catálogo + entrada de estoque) — Agente: Implementação

### D-037 — Estoque só muda por entrada/saída registrada no ledger
- **Decisão:** editar um produto não altera `estoque_atual`. Produto UN sem lotes pode receber entrada direta; produto com lotes e todo produto G devem endereçar a entrada a um lote. Para G, lote novo exige validade ou o código explícito `SEM-VALIDADE`. Produto G não pode ser criado com estoque inicial positivo sem lote.
- **Motivo:** Spec 02 §2, §7.2 e §10 — o ledger `stock_movements` é a fonte da verdade, estoque materializado é atualizado na mesma transação e G é controlado por gramas/lotes. Evita saldo G sem lote, que não poderia ser baixado de forma FEFO consistente.
- **Decisão complementar:** o custo digitado ao criar lote é convertido de BRL para centavos; custo de lote existente permanece inalterado ao receber mais quantidade. Após sucesso, o formulário limpa a quantidade para reduzir duplicidade operacional. Ajustes de estoque de alerta para produto G sem lote conhecido criam um lote explícito `SEM-VALIDADE`, para que o saldo continue baixável pelo FEFO.

## 2026-12-09 — Spec 06 (PDV, recebimento, alertas e comprovantes)

### D-038 — Unidade de estoque é determinada pelo tipo de venda
- **Decisão:** `estoque_minimo` é armazenado em unidade-base: unidades para UN e gramas para G. Alertas, telas e mensagens devem exibir quantidade atual e mínimo com a unidade do produto.
- **Motivo:** o estoque G já é armazenado em gramas inteiras; apresentar o mínimo sem unidade ou como "un" causa interpretação incorreta.

### D-039 — Recebido representa o dinheiro realmente recebido
- **Decisão:** dinheiro exige recebido explícito >= total; PIX/cartão registram o valor aprovado (no fluxo manual atual, o operador confirma o total recebido); FIADO registra zero e cria conta a receber.
- **Motivo:** o campo não pode ser preenchido implicitamente como total quando vazio, nem registrar fiado como dinheiro recebido.

### D-040 — Comprovante térmico não substitui documento fiscal
- **Decisão:** comprovante por venda com impressão 58/80 mm é não fiscal. NFC-e/NF-e exige integração fiscal separada.
- **Motivo:** evitar que o sistema apresente recibo interno como nota fiscal válida.

### D-041 — Terminal de pagamento depende do modelo e adquirente
- **Decisão:** nenhuma integração será implementada por suposição. Antes, identificar marca/adquirente, modelo e modalidade do terminal; integrar somente por SDK/API oficial e confirmar venda apenas após aprovação.
- **Motivo:** fluxo de POS Android, SmartPOS e TEF/pinpad de PC são diferentes e incompatíveis entre si sem integração específica.


## 2026-12-19 — Spec 10 (Marcas, PLU e identificação de produtos)

### D-042 — Barcode compartilhado só dentro da mesma marca
- **Decisão:** um código de barras pode estar associado a vários produtos da mesma marca (ou todos sem marca), mas não pode ser compartilhado entre marcas diferentes. A regra é garantida por triggers SQLite, não apenas pela UI.
- **Motivo:** permitir variantes/pesos identificados pela mesma etiqueta sem misturar catálogos de marcas distintas.

### D-043 — PLU opcional e exclusivo para produtos G
- **Decisão:** PLU é opcional nesta etapa, aceita somente dígitos até 20 caracteres, é único quando informado e só pode pertencer a produto vendido por peso (`G`).
- **Motivo:** preparar o cadastro para a leitura pelo futuro aplicativo móvel sem exigir que todo item a granel já tenha PLU cadastrado.

### D-044 — Escolha explícita no PDV para barcode com múltiplos resultados
- **Decisão:** lookup exato de barcode retorna todas as correspondências ativas. Um resultado é adicionado normalmente; múltiplos resultados abrem seletor com nome, marca, unidade e preço. Cancelar não altera o carrinho.
- **Motivo:** impedir que a leitura selecione automaticamente variante/gramatura incorreta.

### D-045 — Migration v4 reconstrói products com foreign keys temporariamente desligadas
- **Decisão:** a v4 reconstrói a tabela `products` para remover o UNIQUE global legado de `codigo_barras`, mantendo todas as colunas e IDs existentes. O executor desliga `foreign_keys` fora da transação, aplica a migration, reativa a verificação e executa `foreign_key_check` antes de continuar.
- **Motivo:** SQLite não permite remover diretamente a restrição UNIQUE inline já aplicada; a reconstrução permite manter os mesmos IDs referenciados por lotes, vendas e movimentos, sem editar migrations anteriores.
