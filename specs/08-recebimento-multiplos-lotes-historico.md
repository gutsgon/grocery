# Spec 06 - Recebimento multi-produto, lotes automaticos e historico de vendas

**Branch:** `feature/06-lotes-multiplos`
**Base:** `b56b0d2`

## Problemas observados
- A entrada de estoque aceitava apenas um produto por operacao e exigia que o operador digitasse o codigo do lote.
- A tela Lotes & Validade formatava todas as quantidades como gramas, inclusive produtos `UN`.
- O caixa oferecia historico recente e cancelamento/estorno apenas por atalhos F4/F9.

## Requisitos
1. Um recebimento aceita varios produtos; cada item tem quantidade inteira positiva, unidade coerente (`UN` ou `G`), custo opcional e validade aplicavel.
2. Um unico codigo e gerado automaticamente por recebimento no formato `LT-DDMMAAAA-NNNNNNNN`, usando dia/mes/ano local e sufixo numerico aleatorio. O codigo nao e editavel e deve ser globalmente unico; colisao e verificada e regenerada dentro da transacao.
3. Cada produto mantem seu proprio registro de lote, quantidade, unidade e validade, mas compartilha o codigo do recebimento. A tela Lotes & Validade exibe todos os produtos associados e a data/hora de criacao.
4. Quantidades podem ser informadas individualmente. Uma acao explicita aplica a mesma quantidade a todos os produtos selecionados, sem sobrescrever silenciosamente valores individuais.
5. A operacao e atomica e idempotente: falha em qualquer item nao deixa entradas parciais; repeticao com a mesma chave nao duplica estoque.
6. Produtos `UN` sao exibidos em `un`; produtos `G` em `g`. Nenhuma conversao entre unidades e feita.
7. O PDV tem acessos visiveis para historico e cancelamento/estorno, mantendo F4/F9. O historico mostra as ultimas 20 vendas com data/hora, valor e situacao; reimpressao e busca por codigo continuam disponiveis.
8. Cancelamento integral e estorno parcial mantem os fluxos transacionais existentes, exigem motivo e respeitam a opcao de devolver ou nao ao estoque.
9. A selecao de produtos na entrada de estoque permite pesquisa digitavel por nome ou codigo de barras e filtra a lista conforme o operador digita.

## Criterios de aceite
- Testes unitarios para formato de codigo, unicidade, transacao atomica e idempotencia.
- E2E para recebimento multi-produto, quantidades individuais e compartilhadas, unidade `UN`/`G`, validade e data/hora do lote.
- E2E para historico e cancelamento pelos novos controles visiveis; atalhos F4/F9 continuam funcionando.
- `npm run check`, `npm run test:e2e` e `npm run electron:build` sem suprimir falhas.

## Fora de escopo
- Integracao PagBank/Moderninha.
- Alterar regras de cancelamento financeiro ou retorno de estoque existentes.
- Alterar configuracao do WhatsApp.
