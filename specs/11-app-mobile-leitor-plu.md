# Spec 11 - Aplicativo Android para leitura de etiquetas a granel

**Status:** parser dos dois layouts observados, consulta por PLU, ponte LAN, prévia no PDV e aplicativo Android implementados. Validação desktop (211 testes), build Vite, bundle Electron, lint Android e APK debug aprovados. Teste físico e endurecimento de segurança ainda pendentes.

## 1. Objetivo

Permitir que um celular Android capture uma etiqueta impressa pela balança Toledo Prix IV/I / Prix 4 Uno, leia o código de barras para identificar o PLU e use OCR para reconhecer diretamente o peso impresso. O resultado é enviado ao Empório PDV no computador para conferência e inclusão no carrinho.

**Regra obrigatória:** a gramatura vem exclusivamente do campo de peso impresso, reconhecido por OCR. É proibido calcular ou estimar o peso a partir do preço total, preço por kg ou qualquer valor monetário.

## 2. Formatos de código observados

Há dois layouts confirmados por etiquetas fornecidas pelo usuário:

**Layout A — 12 dígitos (etiqueta SUCUPIRA):**
- Código impresso: `061900004688`.
- Os seis primeiros dígitos são o PLU: `061900`.
- Os seis dígitos restantes (`004688`) são o campo de preço codificado pela balança. O valor deve ser mantido opaco nesta versão: a regra de escala decimal ainda não foi confirmada.
- A etiqueta exibe peso `0,036 kg` (36 g), preço/kg R$ 129,99 e total R$ 4,68. O peso vem exclusivamente do OCR do campo PESO.

**Layout B — EAN-13 legado (etiqueta FARINHA DA FELICIDADE):**
- Código lido: `2066200005601`.
- O primeiro dígito é o prefixo de formato `2`; os seis seguintes são o PLU `066200`.
- Extrair o PLU dos caracteres de índice 1 a 6, preservando zeros à esquerda.

Regras comuns:
- O PLU permanece string em todas as camadas.
- O campo monetário nunca é usado para inferir peso ou substituir o preço/kg cadastrado no PDV.
- O app aceita os formatos de código de barras correspondentes (UPC-A/EAN-13 e Code 128 numérico de 12 dígitos) e recusa outros comprimentos/formas não reconhecidos.
- Não generalizar a posição dos campos para outras configurações sem novas etiquetas de amostra.

## 3. Fluxo funcional

1. O operador inicia no PDV a conexão do leitor móvel.
2. O PDV apresenta pareamento temporário e instruções para conectar o Android na mesma rede local.
3. O Android captura a etiqueta com a câmera.
4. O leitor decodifica o código de barras e o OCR identifica o peso impresso e sua unidade.
5. O app apresenta a leitura reconhecida para conferência e envia PLU, peso normalizado em gramas e identificador único da leitura.
6. O processo principal do Electron valida sessão, payload, limites, duplicidade e resolve o PLU no SQLite local.
7. O PDV apresenta uma prévia com produto, PLU, peso, preço/kg cadastrado e total calculado pelo próprio PDV.
8. O operador confirma ou cancela. Cancelar não altera o carrinho.
9. Após confirmação, o item é adicionado como quantidade inteira em gramas. A venda concluída baixa exatamente essa quantidade do estoque.

## 4. Dados e regras de domínio

- O catálogo local é a fonte de verdade para produto, status, unidade e preço.
- O PLU identifica produto; não define preço nem quantidade.
- O produto encontrado deve estar ativo e ter tipo de venda G.
- O peso deve ser um inteiro positivo em gramas, derivado do texto de peso e unidade impressos.
- Formatos candidatos para OCR: `0,112 kg`, `0.112 kg` e `112 g`. A aceitação final depende de testes com etiquetas reais.
- OCR deve localizar o campo de peso e evitar confusão com preço/kg, total, data, hora, validade e lote. Não escolher simplesmente o primeiro número encontrado.
- Ausência de unidade, leitura ambígua, confiança insuficiente ou valor fora dos limites deve gerar nova captura/erro; nunca estimar o peso.
- A amostra FARINHA DA FELICIDADE mostra peso `0,112 kg` (112 g), preço/kg R$ 49,99 e total R$ 5,60. A amostra SUCUPIRA mostra peso `0,036 kg` (36 g), preço/kg R$ 129,99 e total R$ 4,68.
- O preço final é calculado pelas regras atuais do PDV usando o preço/kg cadastrado. Nenhum trecho monetário do código de barras ou da etiqueta será usado para inferir gramas.
- PLU deve permanecer como string em todas as camadas, inclusive transporte, banco e UI.

## 5. Arquitetura e segurança

- App Android separado, Kotlin nativo com CameraX, ML Kit Barcode Scanning e ML Kit Text Recognition.
- Serviço de integração dentro do processo principal Electron. Android nunca acessa SQLite nem endpoints genéricos de gestão.
- Comunicação HTTP na LAN privada (implementação inicial), com pareamento iniciado explicitamente no PDV e confirmado no celular. O serviço aceita apenas endereços IPv4 privados/loopback.
- Código de pareamento aleatório de seis dígitos, uso único, expiração de cinco minutos, limite por IP e limite global de tentativas.
- Após parear, token aleatório de 256 bits, mantido apenas em memória, com expiração de oito horas e revogação ao desconectar.
- Protocolo versionado, schema estrito, limite de payload, rate limit, UUID por leitura, uma leitura pendente por vez e proteção contra replay.
- Não confiar em IP fixo: o PDV lista os IPv4 privados disponíveis e usa porta dinâmica. Descoberta automática não faz parte da primeira versão.
- O Firewall do Windows pode exigir autorização de entrada em rede privada. Não criar regra para redes públicas.
- **Limitação de segurança conhecida:** o transporte inicial não usa TLS; credenciais e payload podem ser interceptados por outro dispositivo na mesma rede. A versão atual deve ser usada somente em rede privada confiável. HTTPS com validação/pinning de certificado é pendência antes de distribuição ampla.
- O processo principal resolve PLU e preço no banco. O renderer recebe apenas os dados necessários à prévia e usa o fluxo de carrinho existente.
- Fotos ficam no dispositivo apenas durante a leitura; não enviar nem persistir imagem por padrão.

## 6. Critérios de aceite

1. Leitor extrai `066200` do EAN-13 `2066200005601` e `061900` dos primeiros seis dígitos de `061900004688`, sem remover zeros à esquerda.
2. Código inválido, PLU desconhecido, produto inativo ou não vendido por peso é recusado.
3. OCR lê o peso impresso corretamente em amostras reais variadas, sem usar preço para inferência.
4. A prévia exibe produto, PLU, gramas e preço calculado pelo catálogo.
5. Cancelar não altera o carrinho; confirmar adiciona a quantidade exata em gramas.
6. A finalização da venda baixa do estoque exatamente as gramas confirmadas, sem conversão duplicada.
7. Reenvio/replay não causa inclusão duplicada.
8. Dispositivo não pareado, token expirado/revogado, payload inválido e excesso de requisições são recusados.
9. Perda e retorno de conexão não causam perda ou duplicidade silenciosa.
10. Testes unitários, integração, E2E e build Android passam; teste de câmera/OCR deve ser executado em aparelho Android real.
11. Nenhuma alteração no Financeiro, WhatsApp ou PagBank.

## 7. Pendências técnicas

- Coletar pelo menos três etiquetas adicionais, incluindo outro PLU e pesos diferentes, para confirmar prefixo/posição do PLU e leitura OCR em diferentes configurações.
- Definir limites físicos de peso e critérios de confiança OCR com base nas etiquetas reais.
- Substituir HTTP por HTTPS com validação/pinning de certificado antes de distribuição ampla.
- Validar foco, iluminação, OCR, conexão Wi-Fi, Firewall do Windows e confirmação/cancelamento em aparelho Android real.
- Validar o ciclo completo no PDV instalado e conferir o saldo físico após venda de teste.

## 8. Fora de escopo

- Calcular peso a partir de preço total ou preço/kg.
- Acesso do celular ao banco SQLite.
- Alteração remota de produto, preço, estoque, lote ou configuração da balança.
- Integração direta USB/Bluetooth com a balança.
- PagBank, WhatsApp, Financeiro e iOS.
