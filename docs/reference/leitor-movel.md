# Referência do leitor móvel

## Fluxo de pareamento

O processo principal inicia um bridge HTTP em uma porta local e gera payloads QR contendo versão do protocolo, URL local e código temporário. O Android lê o QR, valida o formato/endereço IPv4 privado e envia o código ao endpoint de pareamento. O código expira em cinco minutos e é de uso único. O token resultante fica em memória no Android e no processo principal.

A interface oferece somente pareamento por QR Code; não há entrada manual de IP, porta ou PIN.

## Estado da conexão

O Android envia heartbeat autenticado com ping/pong. O PDV diferencia servidor local ativo, sessão pareada e celular conectado. A indicação conectado depende de heartbeat válido recente; token ainda válido não prova que o celular está alcançável.

## Modos

| Modo | Dado enviado | Regra do produto |
|---|---|---|
| `UNIT` | Código de barras | Produto ativo vendido por unidade; quantidade 1. |
| `WEIGHT` | Código/PLU e gramatura em gramas | Produto compatível com venda a granel; gramas inteiras positivas. |

O OCR procura peso associado a unidade explícita `g` ou `kg`. Não se calcula peso a partir de valores monetários. A entrada manual de gramas é alternativa quando o OCR não reconhece o campo PESO.

## Parser de etiqueta

O parser atual reconhece:

- Código numérico de 12 dígitos: PLU nos seis primeiros dígitos.
- EAN-13 com dígito verificador válido e prefixo `2`: PLU nos seis dígitos seguintes ao prefixo.
- EAN-13 válido sem prefixo `2`: PLU nos seis primeiros dígitos.

O PLU é mantido como texto para preservar zeros à esquerda. O payload monetário não é utilizado para estimar peso.

## Ciclo da leitura

1. Android detecta barcode e, no modo peso, aguarda gramatura OCR ou entrada manual.
2. Android envia a leitura autenticada ao bridge.
3. O bridge valida sessão, formato, duplicidade e pendência.
4. O renderer do PDV recebe e valida o produto, o modo e o estoque.
5. A leitura é adicionada ao carrinho conforme as regras do modo; isso não finaliza a venda.
6. O Android consulta o estado/resultado antes de liberar a próxima captura.

## Limites de segurança

O bridge é restrito a endereços IPv4 privados/loopback, utiliza código de pareamento temporário, token de sessão, expiração, rate limit e controle de duplicidade. O transporte é HTTP sem TLS. Use apenas em rede privada confiável e não encaminhe a porta para a internet.