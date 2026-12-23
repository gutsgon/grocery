# Diagnosticar problemas comuns

## O Android não lê o QR Code

- Gere um novo pareamento no PDV; o QR Code expira em cinco minutos e só pode ser usado uma vez.
- Confirme a permissão de câmera e aumente a iluminação/estabilidade do enquadramento.
- Escolha o QR correspondente à interface de rede usada pelo celular.

## O PDV mostra o celular sem heartbeat

O token de sessão e o estado conectado são diferentes. O PDV só considera o celular conectado quando recebe heartbeat recente. Confirme que o aplicativo permanece aberto e que o Wi-Fi não mudou.

## O código de barras é lido, mas o peso não

No modo Peso, aguarde o OCR procurar o campo PESO com unidade `g` ou `kg`. Se não for reconhecido, digite a gramatura em gramas. Não use preço total, preço/kg ou outros campos monetários como peso. Se a etiqueta estiver desfocada, aproxime e melhore a iluminação.

## O PDV recusa a leitura

Leia a mensagem apresentada no Android e confira o cadastro do produto, o PLU, o tipo de venda (UN ou granel) e o estoque disponível. O app preserva os dados da captura em recusas recuperáveis para permitir correção ou cancelamento.

## O Windows bloqueia a conexão

Permita o Empório PDV no Firewall apenas para redes privadas. Não crie uma regra de acesso em redes públicas.

## Dados do aplicativo

O banco SQLite fica no diretório `userData` do Electron, fora da pasta de instalação. Antes de reinstalar ou investigar dados, identifique e faça backup desse diretório; não o apague como etapa genérica de solução de problemas.