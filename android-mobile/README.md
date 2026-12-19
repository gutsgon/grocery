# Empório Mobile Reader (Android)

Aplicativo Android nativo para capturar etiquetas da balança e encaminhar o código de barras reconhecido (EAN-13, UPC-A ou Code 128 numérico de 12 dígitos) e o texto OCR ao Empório PDV pela rede local.

## Requisitos

- Android 8.0 (API 26) ou superior.
- Computador e celular na mesma rede Wi-Fi/LAN.
- Empório PDV aberto no computador.
- Permissão de câmera concedida ao aplicativo.

## Build

Na raiz deste diretório:

```powershell
.\gradlew.bat --no-daemon assembleDebug
```

APK de depuração:

`app/build/outputs/apk/debug/app-debug.apk`

## Pareamento e uso

1. Abra o Empório PDV no computador.
2. Clique em **Conectar leitor móvel** e em **Iniciar pareamento**.
3. No Android, informe um dos endereços IPv4 privados e a porta mostrados pelo PDV, no formato `IP:PORTA`.
4. Digite o código temporário de seis dígitos exibido no PDV.
5. Conceda permissão à câmera.
6. Enquadre a etiqueta até o aplicativo reconhecer o código de barras e o texto.
7. Toque em **Enviar leitura ao PDV**.
8. No computador, confira produto, PLU, peso e preço calculado. Confirme ou cancele.
9. O Android libera a próxima captura depois que o PDV concluir a decisão.

O código de pareamento expira em cinco minutos e só pode ser usado uma vez. O token emitido após o pareamento fica apenas em memória no celular e no processo principal do PDV, expira em oito horas e é revogado ao desconectar o serviço.

## Regras importantes

- O EAN de referência `2066200005601` é interpretado como prefixo `2` + PLU `066200` (seis caracteres). O PLU é sempre texto, preservando zeros à esquerda.
- O servidor do PDV valida o EAN-13 e resolve o PLU no catálogo local.
- O peso é extraído exclusivamente do texto OCR acompanhado de unidade `g` ou `kg`.
- Preço total, preço/kg e valores monetários nunca são usados para estimar a gramatura.
- O Android não acessa o SQLite e não altera diretamente estoque, preço ou cadastro.
- Uma leitura fica pendente até confirmação/cancelamento no PDV; reenvios e leituras concorrentes são recusados.

## Segurança e limitações atuais

- O serviço do computador aceita conexões apenas de endereços IPv4 privados/loopback, usa pareamento de uso único, token aleatório de 256 bits, expiração, rate limit, payload limitado e proteção contra replay.
- O transporte atual é HTTP restrito à rede local, sem TLS. Use somente em uma rede privada confiável; não use em Wi-Fi público ou rede compartilhada não confiável. A proteção contra interceptação por outro dispositivo na mesma rede ainda precisa ser reforçada antes de uma distribuição ampla.
- O Windows pode exibir um aviso de Firewall na primeira conexão. Se necessário, permita acesso apenas em redes privadas; não crie regra para redes públicas.
- A compilação do APK não substitui o teste em aparelho físico. Câmera, foco, iluminação, legibilidade das etiquetas e comportamento real da rede ainda precisam ser validados no dispositivo que será usado no Empório.

## Desenvolvimento

- Kotlin nativo.
- CameraX para preview/análise de frames.
- ML Kit Barcode Scanning (EAN-13).
- ML Kit Text Recognition (Latin).
- Comunicação HTTP nativa com o serviço temporário do processo principal Electron.
