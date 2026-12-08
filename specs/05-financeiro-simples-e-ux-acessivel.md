# Spec 05 — Financeiro Simples + UX Acessível da Janela Gestão

**Status:** Pronta para implementação · **Depende de:** Spec 02 (finance_entries, vendas, caixa) + Spec 01 (janela Gestão) · **Branch/worktree:** `wt-financeiro-ui` (`feature/05-financeiro-ux`)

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
