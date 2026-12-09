# Spec 05 — Financeiro Simples + UX Acessível da Janela Gestão

**Status:** Implementada e validada localmente · **Depende de:** Spec 02 (finance_entries, vendas, caixa, estoque) + Spec 01 (janelas PDV/Gestão) · **Branch/worktree:** `wt-financeiro-ui` (`feature/05-financeiro-ux`)

## 1. Objetivo
Dar ao dono uma visão de 5 segundos sobre o dinheiro do empório e permitir lançar/baixar contas — com a mesma base SQLite, sem planilha e sem jargão contábil.

## 2. Dashboard Financeiro (tela inicial da Gestão)
**4 cards grandes no topo** (fonte ≥ 28px no valor, rótulo ≥ 14px):
| Card | Fonte de dados |
|---|---|
| **Vendas (hoje)** | `SUM(sales.total_centavos)` status `CONFIRMADA` com `date(criado_em)=hoje` (local) |
| **A Receber** | `SUM(finance_entries.valor_centavos)` tipo `RECEBER`, status `ABERTA` (inclui fiado vencido/a vencer) |
| **A Pagar** | `SUM(...)` tipo `PAGAR`, status `ABERTA` (inclui despesas lançadas) |
| **Saldo Previsto** | `Vendas` (ou saldo em caixa?) definição: `saldo_previsto = a_receber - a_pagar` **+** saldo atual de caixa (abertura + entradas − sangrias − troco?) — **Decisão:** `saldo_previsto = (a_receber − a_pagar) + caixa_atual`, com legenda "inclui caixa". Exibir também `caixa_atual` em subtexto. |
- Abaixo: 3 blocos — **Próximas movimentações** (7 dias, ordenado por vencimento, com "hoje/amanhã/atrasado"), **Contas a pagar**, **Contas a receber** (tabelas simples: descrição, contraparte, vencimento, valor, status, ação Quitar).
- Atrasadas em vermelho + ícone; nunca só cor. Vazio = estado explicativo ("Nenhuma conta a pagar — lance em + Nova conta").
- Ação "Quitar" em modal: valor (default total, permite parcial? **v1: total**), forma (Dinheiro/PIX/Cartão), data; se dinheiro → `cash_movements` correspondente; idempotente (key no clique).
- Lançar conta: tipo (Pagar/Receber), descrição, contraparte, valor R$, vencimento, observação.
- Despesas: reaproveitar `ExpenseManagementView` adaptado → cria `finance_entries` tipo `PAGAR` (sem tabela separada de despesas; categoria vira campo `descricao`/tag). **Decisão:** manter `categoria` como coluna TEXT opcional em `finance_entries` (migration 2) para relatórios — ou descartar v1 e usar descrição. **Adotar:** adicionar `categoria TEXT` na DDL da 02 antes do merge (merge ordenado: 02 primeiro).

## 3. UX / Acessibilidade (normativo)
- Fonte base ≥ 16px em toda a Gestão; títulos ≥ 20px; valores monetários ≥ 24px nos cards.
- Sidebar enxuta: **Dashboard**, **Catálogo**, **Lotes & Validade**, **Entrada**, **Alertas**, **Financeiro** (contas), **Configurações**. Sem submenu profundo.
- Todo formulário: label visível (não só placeholder), erro textual junto ao campo, foco no primeiro inválido, `Enter` salva, `Esc` fecha.
- Tabelas: cabeçalho fixo, scroll horizontal apenas dentro do contêiner, linha clicável ≥ 44px, ações com texto (não só ícone).
- Navegação por teclado 100% possível; foco visível (`focus-visible` ring ≥ 2px); `aria-live` para toasts; `aria-label` em ícones/botões.
- Confirmações destrutivas (cancelar conta, desativar produto) em modal com texto explícito do efeito.
- Responsivo até 1024px (janela mínima); sem overflow horizontal na página.
- Paleta: verde/terracota sobre neutro claro; contraste AA; dark mode **fora do escopo v1** (remover classes `dark:` mortas ou deixar inertes).

## 4. Integração com Vendas/Caixa
- Venda `FIADO` cria `RECEBER` automaticamente (Spec 02); cancelamento da venda cancela a conta.
- Quitação de conta `RECEBER` vinculada a venda não altera `sales` (apenas financeiro); registrar `audit_log`.
- "Vendas (hoje)" = baseado em `sales`, não em contas; fiado conta como venda do dia e também como a receber (não somar duas vezes no saldo previsto — documentar na UI: "A receber não inclui vendas à vista").
- Caixa: saldo atual = `cash_sessions.abertura + SUM(cash_movements VENDA/SUPRIMENTO) − SUM(SANGRIA/ESTORNO)` da sessão aberta; sem sessão → `—`.

## 5. Relatórios mínimos (v1)
- Vendas por dia (7/30 dias), top 10 produtos, vendas por forma de pagamento. Sem GST/imposto. Export CSV opcional (não obrigatório no aceite).
- Sem gráficos complexos: barras CSS simples, acessíveis (valor textual sempre presente).

## 6. Testes (obrigatórios)
1. **Cards**: vendas do dia somam apenas `CONFIRMADA`; fiado entra em vendas e em a receber; cancelada não soma.
2. **A pagar/receber**: criar, quitar (total), cancelar; saldo previsto recalcula; idempotência do Quitar (duplo clique = 1 quitação).
3. **Vencimentos**: "próximas movimentações" ordena e marca atraso corretamente (timezone local).
4. **Integração**: venda fiado → conta criada; cancelar venda → conta cancelada; quitar conta não duplica movimento de caixa.
5. **Acessibilidade (E2E)**: navegação só teclado no fluxo lançar conta; labels associados; contraste verificado (axe-core no Playwright, zero violações críticas).
6. **Layout**: em 1024×600 nenhum overflow horizontal de página; cards legíveis.

## 7. Critérios de Aceite
- Dono entende a situação financeira em ≤ 5 s (4 cards + próximas movimentações).
- Nenhum texto em inglês, nenhuma moeda != BRL, nenhum GST/UPI.
- Fluxo "lançar conta → ver no card → quitar → some do a receber/pagar" completo e testado.
- E2E de acessibilidade sem violações críticas; teclado funcional.

## 8. Catálogo, lotes e entrada de estoque

- O estoque não pode ser alterado pela edição normal do cadastro. A edição altera apenas os dados cadastrais; toda alteração de saldo deve gerar movimento no ledger `stock_movements` e atualizar `products.estoque_atual` na mesma transação.
- Produto UN sem lotes pode receber entrada direta no estoque. Se já possui lotes, a entrada deve apontar para um lote existente ou criar um novo.
- Produto vendido por peso (G) sempre exige lote. Um lote novo precisa de validade ou usar o código explícito `SEM-VALIDADE`. Quantidades G são registradas em gramas inteiras.
- A entrada deve aceitar produto com estoque zero, atualizar o saldo, registrar movimento e auditoria, e ser idempotente.
- O custo informado para um lote novo é digitado em reais (pt-BR) e armazenado em centavos. O custo do lote existente não é alterado por uma entrada de reposição.
- Após uma entrada confirmada, o formulário limpa a quantidade e os campos do lote novo para reduzir o risco de registrar a mesma mercadoria novamente.

### Testes obrigatórios de estoque
1. Criar produto UN com estoque zero, registrar primeira entrada sem lote e confirmar saldo, ledger e movimento com `batch_id = null`.
2. Criar produto G com estoque zero, registrar entrada criando lote com validade e confirmar saldo do produto, quantidade do lote e custo em centavos.
3. Rejeitar entrada G sem lote e rejeitar cadastro G com estoque inicial positivo sem lote.
4. Repetir a mesma chave de idempotência não duplica entrada nem lote.
5. Produto com lotes deve receber entrada em lote pertencente ao próprio produto; lote de outro produto é rejeitado.
6. Após sucesso, o formulário não mantém a quantidade anterior preenchida.
