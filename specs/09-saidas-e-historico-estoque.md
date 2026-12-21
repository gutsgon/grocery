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

## Complemento de UX — pesquisa e seleção assistida

1. A pesquisa de produto deve ser um combobox funcional: filtrar por nome (sem distinção de acentos) e código de barras, exibir opções logo abaixo, permitir seleção por clique e navegação por setas + Enter. Digitar uma nova consulta limpa a seleção anterior para impedir que um produto diferente do texto pesquisado permaneça selecionado.
2. A seleção manual do lote deve oferecer a mesma interação por teclado e mouse, com pesquisa por código completo/parcial e validade em formatos ISO (AAAA-MM-DD) e brasileiro (DD/MM/AAAA).
3. A lista de lotes deve informar código, saldo disponível com unidade e validade. A busca e os filtros nunca podem ampliar o conjunto de lotes elegíveis definido pelas regras de vencimento desta spec.
4. A seleção manual deve oferecer filtros de validade por data inicial e final, inclusivos. Preencher apenas uma das datas filtra a partir dela/até ela; preencher ambas define o intervalo. Datas inválidas ou intervalo invertido devem ser bloqueados pelo próprio controle.
5. A confirmação e as validações no processo principal continuam sendo a autoridade final; a pesquisa no renderer é apenas uma ajuda de seleção e não altera regras de estoque.

### Critérios de aceite complementares
- E2E: pesquisar produto por nome sem acento e selecionar com Enter; pesquisar por código de barras e selecionar por clique.
- E2E: pesquisar lote por código parcial/completo e pela validade em DD/MM/AAAA/AAAA-MM-DD.
- E2E: filtrar lote por data exata e intervalo, verificar que os resultados fora do período não aparecem.
- E2E: alternar o motivo entre vencimento e demais motivos e confirmar que a pesquisa nunca permite selecionar lote inelegível.


## Aditivo — edição de saídas no histórico e ações do catálogo (19/12/2026)

### Catálogo
- Manter ações de edição acessíveis na linha de cada produto.
- A remoção padrão é lógica (desativar), nunca apagar fisicamente produtos que possuam vendas, lotes ou movimentos vinculados; preservar referências históricas e permitir consultar inativos.
- Tornar explícito na interface o motivo da remoção lógica e permitir reativar um produto inativo.

### Editar saída no histórico
- Oferecer edição apenas para movimentos negativos de saída manual registrados como AJUSTE/PERDA e identificáveis como baixa de estoque; nunca permitir editar entradas, vendas, estornos ou movimentações de venda.
- Campos editáveis: motivo, produto, quantidade inteira na unidade-base do produto (unidades/gramas), observação e lote quando o produto exigir lote.
- A alteração deve ocorrer em transação única: devolver a quantidade anterior ao produto/lote original, validar o novo produto/lote e aplicar a nova baixa; atualizar o registro original mantendo o mesmo ID/data e gravar auditoria com valores anteriores/novos e ator.
- Se o novo saldo não comportar a alteração, rejeitar integralmente sem modificar estoque nem histórico.
- Se houver lotes, respeitar saldo real do lote, produto, validade e consistência entre soma dos lotes e estoque materializado. Alterar produto implica selecionar lote compatível; não converter automaticamente lote entre produtos.
- Exibir observação separada do motivo na listagem e no formulário. Dados antigos sem observação devem continuar legíveis.
- Edições de movimentos que foram divididos em múltiplos lotes devem ser feitas por movimento individual, com alocação preservada; a UI deve deixar claro o lote de cada linha.
- Testes devem provar rollback, consistência do ledger, saldo dos lotes, restrição a movimentos elegíveis e trilha de auditoria.
