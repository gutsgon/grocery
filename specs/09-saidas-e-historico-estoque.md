# Spec 09 — Saídas e histórico de movimentações de estoque

**Branch/worktree:** `feature/06-lotes-multiplos` / `wt-lotes-multiplos`
**Base funcional:** ledger `stock_movements`, lotes e entrada multi-produto da Spec 08.

## Objetivo
Permitir registrar retiradas de estoque sem editar o saldo diretamente, com motivo, lote, quantidade, responsável e trilha de auditoria. O módulo Financeiro e integrações externas ficam fora de escopo.

## Regras de negócio
1. Toda saída reduz `products.estoque_atual` e, quando aplicável, `product_batches.quantidade_atual` dentro de uma única transação.
2. Quantidades são inteiros positivos na entrada do comando; o ledger grava a saída como quantidade negativa.
3. Modos:
   - `AUTOMATICO`: selecionar lotes elegíveis por FEFO (validade mais próxima primeiro; sem validade por último).
   - `MANUAL`: permitir selecionar explicitamente o lote de origem.
4. Motivos obrigatórios: `CONSUMO_INTERNO`, `PERDA`, `AVARIA`, `VENCIMENTO`, `OUTROS`; observação opcional, obrigatória quando motivo `OUTROS`.
5. Para `VENCIMENTO`, somente lotes vencidos podem ser baixados; modo automático seleciona apenas vencidos e modo manual exige lote vencido.
6. Para os demais motivos, o modo automático prioriza lotes ainda válidos e não consome lotes vencidos. O modo manual pode selecionar lote específico, mas não pode selecionar lote vencido; para isso existe o motivo `VENCIMENTO`.
7. Produtos com lotes (e todos os produtos G) precisam baixar por lote. Produtos UN legados sem lotes podem baixar diretamente do saldo.
8. Saída nunca pode deixar saldo do produto ou do lote negativo. Divergência entre soma dos lotes e saldo materializado retorna `LOTE_INCONSISTENTE`, sem correção silenciosa.
9. Idempotência é obrigatória para impedir baixa duplicada por repetição de IPC.
10. Cada operação grava movimento e auditoria com responsável, motivo, modo, lote(s), quantidade(s), observação e horário.
11. O sistema monitora validade e mantém alertas; alertar ou sugerir baixa não altera estoque automaticamente. Toda baixa exige confirmação explícita do operador.
12. Histórico de movimentações deve mostrar produto, tipo, quantidade com unidade correta, motivo, lote, data/hora e responsável quando disponível.

## Interface
- Nova tela “Movimentações de Estoque”, separada da “Entrada de Estoque”.
- Formulário de saída com produto, quantidade, motivo, modo automático/manual, lote quando manual e observação.
- Histórico recente com filtros por produto e tipo, sem alterar dados históricos.
- Confirmação antes de registrar uma saída.
- Atualização dos dados de estoque/lotes/alertas após sucesso.

## Segurança e integridade
- Renderer envia apenas IDs, quantidade, modo, motivo, observação, chave idempotente e ator; preço e saldo nunca vêm do renderer.
- Main valida todos os campos e recalcula saldos no banco dentro de BEGIN IMMEDIATE.
- Nenhuma edição ou exclusão física de movimentos; correções futuras devem ser novas movimentações compensatórias.
- Não executar baixas automáticas em background.

## Critérios de aceite
- Testes para FEFO, seleção manual, vencimento, falta de estoque, lote inválido, unidades UN/G, rollback e idempotência.
- Histórico identifica o responsável nas novas saídas.
- UI permite registrar consumo interno, perda, avaria, vencimento e outros.
- `npm run check`, `npm run test:e2e` e `npm run electron:build` devem concluir sem suprimir falhas.

## Fora de escopo
- Qualquer alteração no Financeiro.
- PagBank/Moderninha, balança/OCR, EasyGestor ou outras integrações externas.
- Alterações no WhatsApp.
- Baixas automáticas sem confirmação humana.
