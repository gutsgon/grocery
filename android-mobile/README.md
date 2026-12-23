# Empório Mobile — leitor Android

Aplicativo Android nativo que lê etiquetas de balança e encaminha o código de barras, o PLU e a gramatura ao Empório PDV pela rede local.

## Requisitos

- Android 8.0 (API 26) ou superior.
- Celular e computador conectados à mesma rede Wi-Fi/LAN privada.
- Empório PDV aberto no computador.
- Permissão de câmera concedida ao aplicativo.

## Pareamento exclusivo por QR Code

1. No PDV, abra **Conectar leitor móvel** e selecione **Iniciar pareamento**.
2. O PDV exibe QR Code(s) correspondentes às interfaces IPv4 privadas disponíveis.
3. No Android, toque em **Escanear QR Code para conectar** e permita o acesso à câmera.
4. Aponte a câmera do celular para um dos QR Codes exibidos pelo PDV.
5. Após o pareamento, o aplicativo inicia a sessão e apresenta a tela do leitor. A câmera de leitura de etiquetas é iniciada pela ação **Iniciar scanner**.

Não há configuração manual de IP, porta ou PIN na interface do aplicativo. O QR Code contém o endereço local e um código temporário de uso único; ele expira em cinco minutos. Se expirar, gere um novo pareamento no PDV.

## Modos de leitura

- **Unidade (UNIT):** lê o código de barras e envia uma unidade; o produto precisa estar cadastrado como vendido por unidade.
- **Peso (WEIGHT):** lê o código/PLU e procura o campo `PESO` no OCR. Valores com unidade `g` ou `kg` são convertidos para gramas. Se o OCR não identificar uma gramatura válida, o operador pode informar as gramas manualmente ou cancelar a leitura.

No modo peso, o envio exige gramatura inteira positiva. O aplicativo não calcula peso a partir de preço total, preço por quilo ou dígitos monetários da etiqueta. O PDV valida produto, modo, quantidade e estoque antes de adicionar o item ao carrinho; isso não finaliza a venda.

O leitor emite o áudio `scanner_beep.mp3` quando reconhece um novo código de barras. A reprodução é limitada a uma vez por novo código, não a cada frame de câmera.

## Build de desenvolvimento

Na raiz do repositório:

```powershell
cd android-mobile
.\gradlew.bat assembleDebug
```

APK gerado:

`android-mobile/app/build/outputs/apk/debug/app-debug.apk`

Para build limpo:

```powershell
.\gradlew.bat clean assembleDebug
```

## Desenvolvimento

- Kotlin nativo.
- CameraX para preview e análise de frames.
- ML Kit Barcode Scanning para leitura de códigos.
- ML Kit Text Recognition (Latin) para OCR.
- Comunicação HTTP com o serviço local do processo principal Electron.

## Segurança e limitações

O bridge aceita conexões da rede privada local, usa QR Code temporário de uso único, token aleatório, expiração, limites de tentativas e heartbeat. O estado conectado depende de heartbeat recente, não apenas de token válido.

O transporte atual é HTTP, sem TLS. Não utilize em Wi-Fi público ou rede compartilhada não confiável. O QR Code não torna o tráfego criptografado.

A compilação do APK não substitui a validação em aparelho físico. Câmera, foco, iluminação, reconhecimento OCR, rede Wi-Fi e regras do Firewall do Windows devem ser testados no ambiente de uso.