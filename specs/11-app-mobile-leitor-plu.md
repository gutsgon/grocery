# Spec 11 - Aplicativo Android para leitura de etiquetas a granel

**Status:** parser dos layouts observados, consulta por PLU, ponte LAN, pareamento por QR, heartbeat ping/pong autenticado, confirmacao de entrega ao renderer do PDV e aplicativo Android implementados. Validacao desktop (220 testes), TypeScript, lint transacional, build Vite/Electron, lint Android e APK debug aprovados. Teste fisico entre celular e PDV em Wi-Fi real e endurecimento de seguranca ainda pendentes.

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

## 7. Pareamento por QR Code (requisito aprovado em 2026-12-19)

- No PDV, ao iniciar o leitor móvel, exibir QR Code por endereço IPv4 privado disponível, contendo somente versão do protocolo, URL HTTP local do bridge e código temporário de pareamento.
- O QR não contém token de sessão nem credencial persistente. O token aleatório de 256 bits continua sendo emitido exclusivamente pelo endpoint de pareamento após validar o código de seis dígitos.
- No Android, a tela inicial oferece leitura do QR de conexão. O leitor de QR deve operar em modo separado do leitor de etiquetas para não confundir QR de conexão com códigos de produto.
- Ao reconhecer o QR, validar versão, esquema HTTP, IPv4 privado, porta válida e código de seis dígitos; então executar o mesmo fluxo /pair já existente.
- Manter campos manuais de IP/porta e código como alternativa de contingência.
- Se houver múltiplas interfaces IPv4 privadas, exibir um QR por endereço para permitir escolher a rede correta.
- O QR herda o prazo de expiração e uso único do código temporário existente. Não ampliar TTL nem persistir token em disco.
- Testar geração/estrutura do payload, validação de QR malformado e integração do pareamento sem regressão do parser de etiquetas.

## 8. Interface Android — identidade visual Empório Natural (aprovado em 2026-12-19)

- Aplicar identidade botânica/natural: verde-escuro, verde-folha, fundo creme claro, cartões brancos e contraste legível; evitar aparência monocromática/cinza.
- Corrigir conteúdo superior cortado/sobreposto em diferentes alturas e densidades de tela, respeitando insets da barra de status e navegação.
- Tela inicial rolável, título/subtítulo quebrando linhas, campos sem truncamento horizontal e botões com estados habilitado/desabilitado visualmente distintos.
- Destacar conexão por QR como ação primária e manter conexão manual secundária.
- Aplicar o mesmo padrão visual à tela de QR e ao leitor da câmera, mantendo controles legíveis e acessíveis.
- Validar build/lint e conferir layout em resoluções/densidades distintas; não afirmar validação visual física sem aparelho.

## 9. Pendências técnicas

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


## 10. Revisão do fluxo de captura e OCR (2026-12-19)

### Problemas observados
- Evidência `release/tela-emporio-quebrada-2.jpeg`: área de preview preta ocupa quase toda a tela, controles inferiores ficam próximos/sobrepostos à navegação do Android e a tela de resultado não oferece descarte claro.
- Após o pareamento, a câmera é iniciada automaticamente e permanece ativa até a leitura ser concluída.
- A captura atual congela o primeiro texto OCR não vazio, mesmo que não contenha o campo PESO; o envio exige texto OCR bruto e pode ser habilitado sem gramatura validada.
- A resposta do PDV depende de encontrar exatamente um peso com unidade explícita no texto bruto. Um OCR parcial ou misturado com outros campos é recusado, sem opção de correção manual no celular.

### Requisitos aprovados
1. Após parear, abrir uma tela de operação sem iniciar a câmera. Mostrar ação primária **Iniciar scanner**.
2. Ao iniciar, pedir permissão se necessário e só então vincular Preview + ImageAnalysis. Mostrar controle de overlay para **Parar scanner**; parar deve desassociar os casos de uso da câmera, liberar o preview e manter a sessão pareada.
3. Ao obter código de barras, preservar o código e continuar tentando reconhecer o peso. A captura só deve ser considerada pronta quando o peso for validado automaticamente ou corrigido pelo operador.
4. Mostrar revisão editável do peso em gramas e o PLU/código identificado. O operador pode corrigir a gramatura, tentar nova leitura ou cancelar/descartar sem enviar nada ao PDV.
5. Enviar ao PDV código + texto OCR + peso em gramas revisado. O processo principal deve validar tipo, inteiro positivo e limites configurados, continuar resolvendo o PLU pelo código de barras e não aceitar preço como fonte de peso. A prévia no PDV permanece obrigatória.
6. Se o OCR não encontrar peso inequívoco, manter o código lido e oferecer entrada manual de gramas; nunca preencher peso por estimativa ou por valor monetário.
7. Após envio, bloquear duplicidade até a decisão do PDV. Em erro/recusa, oferecer explicitamente tentar novamente, editar ou descartar; não abrir câmera automaticamente.
8. Após confirmação/cancelamento no PDV, retornar à tela inativa com botão **Iniciar scanner**. Não manter câmera em segundo plano.
9. Corrigir layout para telas pequenas: remover qualquer barra/título duplicado ou sobreposto, aplicar insets de status/navegação uma única vez, limitar altura do preview e permitir rolagem dos controles; botão inferior nunca pode ficar atrás da barra de navegação.
10. Melhorar OCR por etapas mensuráveis: normalização do texto, seleção de linhas candidatas por rótulo PESO e unidade, preservação das linhas/caixas do ML Kit, e processamento de orientação/recorte sem comprometer o barcode. Não considerar texto aleatório como peso.

### Base de validação de etiquetas
- Criar conjunto de amostras de teste versionado com imagens fornecidas/ autorizadas pelo operador e anotações de PLU, peso verdadeiro, orientação e layout; remover dados pessoais que eventualmente apareçam.
- Cobrir etiqueta reta, inclinada, girada, parcialmente fora do quadro, diferentes distâncias, iluminação e reflexo. Incluir exemplos negativos com preço/kg, total, validade e hora.
- Usar imagens reais para testes de regressão e transformações sintéticas controladas (rotação, perspectiva, brilho/contraste e blur leve) para ampliar cobertura. Não afirmar que o modelo ML Kit foi treinado: nesta etapa será calibrado o pipeline e a validação determinística; treinamento de modelo próprio só será avaliado com dataset suficiente e métricas.
- Registrar para cada amostra o peso esperado e medir taxa de leitura correta, falso positivo e necessidade de correção manual. Nenhuma amostra pode aceitar peso extraído de campo monetário.

### Critérios de aceite adicionais
- Parear não liga a câmera; iniciar liga; parar desliga; voltar/reabrir telas não deixa câmera ativa.
- Ação de parar fica acessível sobre o preview; cancelar/descartar leitura impede qualquer POST /scan e limpa o estado pendente.
- Peso validado e peso corrigido manualmente chegam ao PDV como gramas inteiras e são exibidos corretamente na prévia.
- Texto OCR sem peso, com dois pesos candidatos ou somente preços nunca produz uma gramatura automática.
- Regressão automatizada para todas as amostras anotadas e para os formatos de código de barras já suportados.
- Teste físico em Android real é obrigatório para câmera, insets, rotação, foco e transferência ao PDV.

### Fora de escopo desta revisão
- Treinar/ajustar pesos internos do ML Kit, que não expõe treinamento customizado no app.
- Inferir gramas pelo total, preço/kg ou últimos dígitos do código.
- Upload automático de fotos de etiquetas; a coleta de amostras é explícita e local.


#### Amostras iniciais recebidas em `release/etiquetas` (2026-12-19)

As 12 fotografias recebidas representam três etiquetas físicas, com múltiplas capturas/ângulos por etiqueta (não contar fotos repetidas como amostras independentes):

| Grupo | Produto impresso | PLU (6 primeiros dígitos do código) | Peso esperado | Observações de captura |
|---|---|---:|---:|---|
| A | Farinha de berinjela | `005500` | 516 g (`0,516 kg`) | Vistas inclinadas, rotação, distância e foco variável. Código visível `005500015439`. |
| B | Granola | `005400` | 66 g (`0,066 kg`) | Vista quase frontal, vista inclinada e captura parcialmente encoberta. Código visível `005400003031`. |
| C | Requeijão | `008500` | 1.418 g (`1,418 kg`) | Vista frontal, inclinada e girada; código visível `008500042542`. |

Os campos de preço/kg e total aparecem nas mesmas etiquetas e devem ser tratados como negativos para extração de peso. Os códigos de barras devem ser testados separadamente do OCR, preservando zeros à esquerda. As fotos são um conjunto inicial pequeno (3 etiquetas únicas); não representam ainda uma taxa estatística de acerto nem autorizam afirmar que o OCR foi treinado.


### Evidência adicional — fotografia com cinco etiquetas (19/12/2026)

Foi adicionada a fotografia `release/etiquetas/etiquetas-com-5-produtos-difentes.jepg.jpeg`, contendo cinco etiquetas distintas na mesma cena. A leitura visual manual de referência é:

| Produto | PLU | Código de barras impresso | Peso de referência |
|---|---:|---:|---:|
| Farinha de berinjela | `005500` | `005500015439` | 516 g (`0,516 kg`) |
| Granola | `005400` | `005400003031` | 66 g (`0,066 kg`) |
| Sucupira | `061900` | `061900004688` | 36 g (`0,036 kg`) |
| Chips de macaxeira | `007500` | `007500000804` | 8 g (`0,008 kg`) |
| Requeijão | `008500` | `008500042542` | 1.418 g (`1,418 kg`) |

Os cinco rótulos estão em posições e inclinações diferentes dentro de uma única imagem. Essa fotografia deve entrar como cenário de teste multi-etiqueta: o pipeline deve localizar/recortar cada etiqueta separadamente e não misturar PLU, peso, preço/kg, total ou validade entre vizinhas. A leitura do código de barras continua sendo a referência principal para identificar o produto; o peso deve ser extraído do campo explicitamente rotulado como PESO e convertido para gramas. O valor de 8 g dos Chips de macaxeira é pequeno e deve ser mantido como tal, sem arredondamento para zero ou confusão com o preço total.

Esta imagem amplia a diversidade visual, mas representa somente cinco etiquetas numa fotografia e não constitui evidência estatística de taxa de acerto. Registrar como caso de regressão, preservando a imagem original e anotando individualmente cada etiqueta.


### Implementação do fluxo revisado (19/12/2026)

- Tela do leitor agora usa rolagem e preview com altura limitada, evitando que os controles fiquem fora da área visível.
- Pareamento não inicia a câmera de leitura. O operador inicia e pausa o scanner por botão; a câmera é desvinculada do lifecycle ao parar ou capturar.
- Ao detectar o código de barras, a captura pausa e mantém o PLU/código. O OCR é filtrado pela região espacial próxima ao código de barras para reduzir a associação de texto de etiquetas vizinhas na mesma cena.
- A gramatura é apresentada em campo editável em gramas. Quando o OCR não reconhece o peso, o código de barras permanece disponível e o operador pode preencher manualmente.
- O envio inclui `weightGrams` explícito; a ponte valida inteiro positivo até 1.000.000 g. Para clientes antigos sem esse campo, continua disponível o parser OCR anterior.
- A ação Cancelar leitura descarta a captura local sem enviar ao PDV. Após envio/decisão, o scanner permanece parado até nova ação do operador.
- Testes automatizados cobrem os cinco PLUs e pesos da nova foto, incluindo 8 g, e a gramatura manual quando o OCR não encontra peso.
- Limitação: a associação espacial usa as caixas de texto/código fornecidas pelo ML Kit, não um modelo treinado. O enquadramento deve privilegiar uma etiqueta por captura; o teste físico com as etiquetas reais ainda é necessário para validar distâncias/ângulos no aparelho.


## 12. Conexão viva e confirmação de entrega ao PDV (19/12/2026)

### Problemas identificados
- O estado `paired` representa apenas a existência de um token ainda válido; não prova que o Android está ativo ou alcançável.
- A interface do PDV usa o estado do servidor local (`running`) como texto de conexão, podendo mostrar conectado mesmo após o celular perder a rede ou encerrar o app.
- O endpoint de envio responde `202 accepted` quando o bridge valida e emite o evento, mas não existe confirmação explícita de que o renderer do PDV recebeu a leitura.
- A consulta de estado da leitura informa apenas se ela continua pendente; não diferencia recebimento pelo servidor de recebimento efetivo pela interface do caixa.

### Requisitos obrigatórios
1. Após o pareamento, o Android inicia heartbeat autenticado periódico, independente do executor usado para envio e consulta de leituras. Intervalo alvo de 3–5 segundos.
2. O heartbeat usa desafio/identificador de ping e resposta `pong` correspondente. Resposta HTTP bem-sucedida sem o `pong` esperado não mantém a conexão como ativa.
3. O bridge registra o último heartbeat válido. O PDV considera o dispositivo conectado somente enquanto esse registro estiver dentro de uma janela curta (máximo 12 segundos); token válido e servidor ativo são estados distintos.
4. O Android exibe estado conectado, reconectando/sem resposta e desconectado. Ao perder heartbeat, deve avisar sem descartar silenciosamente o token ou a leitura pendente. Ao voltar a responder, deve recuperar o estado automaticamente.
5. O endpoint `/scan` continua validando e aceitando uma única leitura pendente por vez. A resposta `202` significa apenas aceita pelo serviço, não recebida pelo renderer.
6. Quando o renderer do PDV recebe o evento `event:mobile-scan`, ele confirma ao processo principal o `scanId`. O bridge expõe `receivedByPdv` em `/scan-status` somente após essa confirmação.
7. O Android distingue: envio aceito pelo serviço, recebimento confirmado pelo PDV e decisão final (confirmada/adicionada ou cancelada/expirada). Não informar sucesso final antes da confirmação correspondente.
8. Se o serviço aceitar a leitura, mas o renderer não confirmar recebimento dentro do prazo de diagnóstico, o Android informa que não houve confirmação do caixa e permite consultar novamente; não reenviar automaticamente a mesma leitura nem criar duplicidade.
9. Ao confirmar ou cancelar no PDV, a pendência é liberada e o Android recebe o estado final por consulta autenticada. Uma falha de rede transitória não deve transformar uma leitura já recebida em uma nova leitura.
10. A interface do PDV exibe separadamente serviço local ativo, celular pareado e celular conectado por heartbeat, com horário/estado atualizado. Fechar o painel não interrompe heartbeat nem polling de status.

### Critérios de aceite
- Desligar Wi-Fi ou encerrar o app Android faz o PDV deixar de indicar celular conectado dentro de 12 segundos, mesmo que o token ainda não tenha expirado.
- Restaurar a rede/app faz o heartbeat recuperar o estado conectado sem novo QR, desde que o token permaneça válido.
- Um ping com token inválido ou resposta sem identificador `pong` correto não atualiza `lastHeartbeatAt`.
- Enviar uma etiqueta gera prévia no PDV e o Android só mostra “recebida pelo PDV” depois da confirmação do renderer.
- Confirmar a leitura adiciona exatamente uma linha/quantidade ao carrinho; cancelar não altera o carrinho; repetir consultas de status não duplica a leitura.
- Testes automatizados cobrem heartbeat autenticado, token expirado, timeout de heartbeat, confirmação de recebimento, pendência e resolução/cancelamento.
- Validar o ciclo completo em rede Wi-Fi real entre Android e PDV; testes automatizados de loopback não substituem esse teste físico.

### Fora de escopo
- Descoberta automática de dispositivos fora da LAN privada.
- Sincronização pela internet ou nuvem.
- Persistência do token de sessão Android em disco.
- Alterações no Financeiro, WhatsApp ou PagBank.


## 13. Modos de leitura e inclus?o autom?tica no carrinho (19/12/2026)

### Modos dispon?veis no Android
- **Unidade + gramas:** ler c?digo de etiqueta de balan?a, resolver o PLU e reconhecer o campo PESO em g/kg. Quando houver exatamente um peso v?lido e inequ?voco, preencher a gramatura e enviar automaticamente; n?o exigir digita??o nem toque extra.
- Se o c?digo for lido, mas o peso estiver ausente, amb?guo ou inv?lido, parar a captura e manter o c?digo. Nesse caso, permitir informar gramas manualmente e enviar, ou cancelar/descartar para capturar novamente. Nunca inferir peso a partir de pre?o ou de outros n?meros.
- **Somente unidade:** ler c?digo EAN/UPC/Code 128 cadastrado e enviar imediatamente, sem OCR de peso e sem campo de gramas. Esse modo s? aceita produto ativo com tipoVenda=UN.
- O modo ? escolhido antes de iniciar o scanner e permanece selecionado entre capturas.

### Fluxo no PDV
- Ap?s valida??o do produto, modo e quantidade, a interface adiciona automaticamente o item ao carrinho, sem modal de confirma??o por etiqueta.
- Modo UNIT adiciona exatamente 1 unidade; modo WEIGHT adiciona a quantidade exata em gramas.
- Antes de adicionar, o renderer rel? o cadastro do produto, confirma que o tipo de venda corresponde ao modo e verifica o estoque dispon?vel considerando o carrinho atual.
- O PDV confirma recebimento ao bridge e resolve a leitura ap?s process?-la. O Android consulta o resultado e s? ent?o libera nova captura.
- C?digos de barras comuns s?o resolvidos por correspond?ncia exata; c?digo ausente ou associado a mais de um produto ? recusado, sem escolher produto arbitrariamente.
- A inclus?o autom?tica no carrinho n?o finaliza a venda: o operador continua respons?vel por conferir e concluir a compra normalmente.

### Crit?rios de aceite
1. Peso inequ?voco reconhecido pelo OCR preenche a gramatura e dispara o envio sem exigir digita??o ou toque no bot?o.
2. Peso n?o reconhecido mant?m o barcode e habilita envio apenas depois de gramas manuais v?lidas; cancelar descarta a captura.
3. Modo somente unidade envia apenas o barcode e adiciona 1 unidade de um produto UN.
4. Modo somente unidade n?o aceita produto vendido por gramas; modo gramas n?o aceita produto UN.
5. O PDV inclui automaticamente uma ?nica quantidade no carrinho, respeitando estoque e idempot?ncia.
6. Scanner n?o finaliza venda nem altera estoque persistido at? a finaliza??o normal da compra.
7. Testes automatizados cobrem os dois modos, produto inexistente, c?digo amb?guo, peso ausente e gramatura manual.
8. Teste f?sico em aparelho Android e PDV na mesma rede confirma foco, leitura, envio autom?tico e inclus?o no carrinho.


## 14. Valida??o do evento IPC para os dois modos (19/12/2026)

- O payload UNIT n?o cont?m weightGrams; sua aus?ncia ? esperada e n?o pode impedir a entrega do evento ao renderer.
- O payload WEIGHT exige weightGrams inteiro positivo.
- O renderer valida o modo, o tipo de venda do produto e a presen?a/aus?ncia de gramatura conforme o modo.
- Regress?o identificada: o filtro anterior exigia gramatura num?rica para todo evento, descartando leituras UNIT antes do processamento do carrinho.
- Crit?rio de aceite: leituras UNIT sem weightGrams e leituras WEIGHT com gramatura inteira positiva passam pelo filtro; payload incompat?vel ? recusado.
- O teste automatizado do bridge cobre a recep??o de leituras; o teste de ponta a ponta em Wi-Fi real continua necess?rio para comprovar a entrega entre dispositivos.

## Decisão posterior — pareamento exclusivamente por QR Code (2026-12-23)

A interface de operação foi simplificada para oferecer somente pareamento por QR Code. Não deve existir fluxo alternativo de digitação manual de endereço IP, porta ou PIN no Android, nem instrução para esse procedimento na interface do PDV. O payload continua contendo os dados temporários necessários para o pareamento, mas o operador apenas aponta a câmera do Android para o QR Code gerado pelo PDV. Se o QR expirar ou falhar, o operador gera um novo QR Code.

Esta decisão substitui os requisitos anteriores desta especificação que mantinham campos manuais como contingência. O transporte continua restrito à rede local e permanece HTTP sem TLS.