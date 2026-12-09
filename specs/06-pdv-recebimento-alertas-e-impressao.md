# Spec 06 — PDV: recebimento, alertas por unidade, comprovante e integração de pagamento

**Status:** Implementada no código, aguardando validação do instalador/hardware; integração com terminal PagBank depende de modalidade compatível com Windows · **Base:** Spec 01–05 · **Branch:** `feature/05-financeiro-ux`

## 1. Objetivo

Corrigir o fechamento de venda e a operação diária do Emporio antes de gerar o próximo instalador: alertas de estoque com unidade correta (UN/G), recebimento explícito e confiável, navegação estável na Gestão e comprovante de venda adequado para impressão térmica/entrega ao cliente.

## 2. Alertas de estoque por unidade

- Produto UN: estoque mínimo e quantidade exibidos em unidades.
- Produto G: estoque mínimo e quantidade exibidos em gramas, com formatação amigável (g/kg).
- Cancelamento e estorno parcial oferecem escolha explícita de devolver os itens ao estoque ou manter a baixa; a escolha é auditada e não altera o valor financeiro a devolver.
- O valor salvo em `estoque_minimo` continua inteiro e representa a unidade-base do produto: unidades para UN e gramas para G.
- Mensagem do alerta e WhatsApp devem usar a mesma unidade correta.
- Não converter silenciosamente o mínimo já cadastrado. A interface deve indicar claramente a unidade ao editar/criar o produto.
- Testes: alerta G com saldo abaixo do mínimo, mínimo e saldo exibidos em g/kg; alerta UN continua exibindo un; texto WhatsApp usa unidade correta.

## 3. Recebimento e fechamento de venda

- Modal de peso do PDV limita a entrada digitada e pelo teclado virtual a 10 caracteres.
- Venda em dinheiro exige valor recebido explícito, numérico e maior ou igual ao total. Campo vazio, inválido ou abaixo do total bloqueia a confirmação na UI e no serviço de vendas.
- Digitação deve aceitar texto livre pt-BR sem reformatar o valor a cada tecla. Ex.: digitar `1` e depois `5` resulta em R$ 15,00; formatar para moeda apenas ao sair do campo.
- O valor real recebido é gravado em centavos e o troco é calculado no serviço.
- PIX e cartão, após confirmação do pagamento, registram o valor efetivamente aprovado; sem integração de terminal, a confirmação do operador registra o total como recebido.
- FIADO registra recebido igual a zero e cria a conta a receber pelo valor total.
- Testes: vazio bloqueia, valor menor bloqueia, R$ 15 digitado sequencialmente não vira R$ 0,15, dinheiro com troco grava recebido/troco, PIX/cartão registram total, fiado registra zero e conta a receber.

## 4. Estabilidade de navegação na Gestão

- Regressão: cadastrar e editar produto, salvar, navegar por todos os módulos da sidebar e voltar ao Catálogo sem tela branca, erro de renderização ou perda de navegação.
- Ações de formulário não podem executar duas vezes por clique/submit.
- Erros de carregamento de um módulo não podem desmontar a aplicação inteira; apresentar mensagem no módulo afetado.
- Cobertura E2E com cadastro, edição, navegação para Alertas/Financeiro/Relatórios e retorno ao Catálogo.

## 5. Comprovante por venda e impressão térmica

- Cada venda confirmada deve ter comprovante individual com número, data/hora, itens, quantidades, valores, total, forma de pagamento, recebido e troco quando aplicável.
- Impressão deve suportar largura térmica 58 mm e 80 mm, respeitar a impressora selecionada no Windows e evitar cortar itens/total.
- Deve ser possível reabrir/emitir o comprovante de uma venda já concluída, não apenas no modal imediatamente após fechar a venda.
- A cópia entregue ao cliente é comprovante não fiscal. Emissão de NFC-e/NF-e exige integração fiscal específica e fica fora desta spec.
- Testes automatizados verificam conteúdo e CSS de impressão; teste físico em impressora 58/80 mm é obrigatório antes de declarar homologado.

## 6. Integração com terminal de pagamento

- Equipamento identificado: PagBank Moderninha Pro 2, modelo SP930 (confirmado pela etiqueta e pela lista oficial de modelos PagBank).
- O modelo possui impressora integrada, mas isso não significa que o PDV Electron no computador consiga comandar a impressão ou o pagamento diretamente.
- A documentação consultada descreve PlugPag para Windows em Moderninha Pro, mas não confirma suporte à Moderninha Pro 2/SP930 em Windows. O PagBank documenta TEF para automação comercial, sujeito a contratação/avaliação do estabelecimento.
- Próxima validação: consultar o PagBank sobre TEF Windows compatível com Moderninha Pro 2 SP930 ou alternativa oficial para integrar um PDV Windows. Não implementar Bluetooth/USB por tentativa nem registrar pagamento como aprovado sem retorno oficial.
- A integração não pode ser presumida por marca genérica: identificar adquirente, modelo e modalidade (POS Android, SmartPOS, pinpad/TEF ligado ao PC).
- Antes de implementar, documentar SDK/API oficial, fluxo de autorização/cancelamento/estorno, estados pendentes, timeout, idempotência e reconciliação.
- O PDV só registra cartão/PIX como recebido após resposta aprovada do provedor. Timeout/recusa não pode confirmar a venda nem baixar estoque.
- O valor aprovado retornado pelo terminal preenche o campo recebido e é persistido na venda.
- Nunca armazenar PAN completo, CVV, senha ou dados sensíveis de cartão.
- Se o terminal não disponibilizar integração oficial compatível com Windows/Electron, oferecer fluxo manual assistido, sem simular aprovação.

## 7. Critérios de aceite antes do novo instalador

1. Alertas G e UN exibem mínimo e saldo na unidade correta.
2. Não existe caminho de UI ou serviço que confirme venda em dinheiro sem recebido explícito.
3. Digitação do recebido é fluida e coberta por E2E.
4. Navegação Gestão após cadastro/edição de produto permanece estável.
5. Comprovante individual imprime com layout 58/80 mm e pode ser reemitido.
6. Integração PagBank só é considerada concluída após confirmação da modalidade/SDK/TEF compatível com Windows e teste real da Moderninha Pro 2 SP930; até lá, permanece pendente e documentada.
7. `npm run check`, `npm run test:e2e` e build Electron aprovados; teste manual de hardware registrado separadamente.

## 8. Estado da implementação

- **Concluído:** alerta de estoque UN/G com mínimo e saldo na unidade correta; modal de peso limitado a 10 caracteres; validação de recebido para dinheiro no renderer e serviço; FIADO grava zero recebido; digitação livre sem máscara intrusiva; correção de submissão duplicada no cadastro/edição de produto; E2E de navegação da Gestão; comprovante individual reimprimível pela lista F4; seleção de layout térmico 58/80 mm; nome inicial do estabelecimento via `SHOP_NAME` com padrão `Empório Nature`.
- **Pendente de integração:** PagBank Moderninha Pro 2 SP930 identificada; falta confirmação do PagBank sobre modalidade/SDK/TEF compatível com Windows e acesso/homologação. Não há integração implementada.
- **Pendente de teste físico:** imprimir em impressora térmica real de 58 ou 80 mm e validar largura, cortes, avanço e guilhotina.
- **Limite fiscal:** o comprovante atual é não fiscal; NFC-e/NF-e não está implementada nesta entrega.
