# Parear o leitor Android por QR Code

Este guia conecta o aplicativo Android ao Empório PDV sem digitação manual de endereço, porta ou PIN.

## Antes de começar

- Abra o Empório PDV no computador.
- Conecte o computador e o celular à mesma rede Wi-Fi/LAN privada.
- Instale e abra o Empório Mobile no celular.

## Pareamento

1. No PDV, abra o painel **Conectar leitor móvel**.
2. Clique em **Iniciar pareamento**.
3. Aguarde os QR Codes serem exibidos. Se houver mais de uma interface de rede privada, escolha o QR Code da rede compartilhada com o celular.
4. No Android, toque em **Escanear QR Code para conectar**.
5. Conceda permissão de câmera, se solicitada, e aponte para o QR Code do PDV.
6. Aguarde a confirmação da conexão. O painel do PDV deve indicar o celular conectado e respondendo ao heartbeat.

O QR Code é temporário, de uso único e expira em cinco minutos. Se não funcionar ou expirar, gere um novo pareamento no PDV e repita a leitura.

## Ler uma etiqueta

1. Escolha o modo **Unidade** ou **Peso** no aplicativo.
2. Toque em **Iniciar scanner** e enquadre uma etiqueta.
3. No modo peso, confira a gramatura reconhecida; se necessário, informe as gramas manualmente.
4. Envie a leitura e confira o resultado no PDV.
5. Depois que a leitura for processada ou cancelada, faça a próxima captura.

O modo Unidade envia uma unidade de um produto cadastrado como UN. O modo Peso exige PLU/produto compatível e gramas inteiras positivas. O item é adicionado ao carrinho, mas a venda só é finalizada pelo operador no caixa.

## Se não conectar

- Confirme que os dois dispositivos estão na mesma rede privada.
- Gere um QR Code novo; não reutilize um código expirado.
- Se o Windows solicitar permissão do Firewall, permita o aplicativo somente em redes privadas.
- Consulte [Diagnosticar problemas](diagnosticar-problemas.md).