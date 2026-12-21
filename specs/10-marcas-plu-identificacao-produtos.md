# Spec 10 — Marcas, PLU e identificação de produtos

## 1. Objetivo
Evoluir o cadastro e a identificação de produtos sem alterar o histórico de estoque, vendas ou dados existentes. Preparar o catálogo para leitura futura de PLU por aplicativo móvel, sem implementar nesta etapa o aplicativo nem sua comunicação.

## 2. Regras de negócio
- Produto pode ter marca cadastrada; marcas são entidades próprias, com nome normalizado e único sem distinção de caixa/acentos.
- Marca é opcional nesta etapa para não bloquear o cadastro legado nem obrigar classificação ainda não disponível.
- Um mesmo código de barras pode identificar mais de um produto somente quando todos os produtos associados tiverem a mesma marca (incluindo todos sem marca). É proibido compartilhar o mesmo código entre marcas diferentes.
- A restrição acima é aplicada no banco de dados, além da validação amigável no serviço, para proteger contra concorrência e qualquer caminho de escrita.
- Produto UN exige código de barras e não aceita PLU. Produto G exige PLU numérico de 1 a 6 dígitos, único no catálogo; código de barras é opcional. O PLU permanece como texto para preservar zeros à esquerda.
- Unidade-base permanece UN ou G; para G, estoque e quantidade continuam em gramas inteiras e preço continua por quilograma.
- O cadastro/edição deve permitir selecionar uma marca existente e criar marca simples sem sair do formulário.
- Produtos antigos recebem marca_id = NULL e plu = NULL, sem alteração de barcode, preço, saldo, lotes, movimentos ou vendas.

## 3. Identificação no PDV
- A leitura/digitação exata de código de barras deve consultar todos os produtos ativos que correspondam ao código.
- Se houver exatamente um resultado, adicioná-lo ao carrinho normalmente.
- Se houver mais de um resultado, não adicionar nenhum automaticamente: mostrar uma lista/modal com nome, marca, unidade e preço para escolha explícita do operador.
- Se houver zero resultados exatos, manter a busca por nome já existente.
- A busca exata por barcode deve ter precedência sobre sugestões por nome e não pode truncar as correspondências antes da decisão de múltiplos resultados.
- A escolha manual adiciona somente o produto selecionado; cancelar/fechar não adiciona nada.

## 4. Persistência e migração
- Criar migration v4 aditiva: tabela brands; colunas nullable products.marca_id e products.plu; índice parcial único para PLU não nulo; triggers de INSERT/UPDATE para impedir PLU em produto diferente de G e impedir o mesmo barcode em marcas diferentes.
- Não editar migrations v1-v3.
- A migration não deve reclassificar automaticamente produtos antigos nem tocar em dados de vendas/estoque.
- Índices e triggers devem aceitar múltiplos produtos com o mesmo barcode e mesma marca.

## 5. Contratos
- Tipos de produto passam a expor marcaId, marcaNome e plu.
- Adicionar canais IPC explícitos para listar/criar marcas.
- O salvamento de produto recebe marcaId? e plu?; todos os payloads são validados no main.
- O lookup de barcode retorna uma lista, nunca um único produto.

## 6. Critérios de aceite
1. Migration v4 aplicada em banco novo e banco legado v3 sem perda de dados.
2. Criar dois produtos com mesmo barcode e mesma marca é permitido.
3. Criar/editar produto com barcode já usado por outra marca é recusado com conflito claro.
4. Produto UN exige código de barras e não aceita PLU; produto G pode ser cadastrado sem código de barras, mas exige PLU numérico de 1 a 6 dígitos; PLU duplicado é recusado.
5. Produto G pode ter PLU e segue calculando preço por kg e estoque em gramas.
6. Marca pode ser criada e selecionada no cadastro/edição.
7. Leitura de barcode com um resultado adiciona esse produto.
8. Leitura com vários resultados abre seleção e não adiciona até escolha explícita.
9. Cancelar a seleção não altera o carrinho; escolher opção adiciona somente a opção selecionada.
10. Testes existentes de estoque, vendas, lotes e financeiro permanecem verdes.
11. Nenhum dado de produção é migrado manualmente ou removido durante desenvolvimento/testes.

## 7. Fora de escopo
- Aplicativo Android/iOS para leitura de PLU.
- Comunicação celular ↔ PDV, pareamento, rede local, QR code ou sincronização.
- OCR/visão computacional de etiqueta da balança.
- Alterações em Financeiro, WhatsApp ou integrações PagBank/balança.

## 8. Plano de testes
- Testes unitários da regra de marca/barcode, PLU e tipo de venda.
- Testes da migration e triggers.
- Testes IPC de listagem/criação de marcas e validação de payload.
- Testes de UI/fluxo PDV para zero, um e múltiplos resultados de barcode, escolha e cancelamento.
- Rodar npm run check, npm run test:e2e e build Electron antes de integrar.