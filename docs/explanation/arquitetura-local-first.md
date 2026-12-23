# Por que o Empório PDV é local-first

O Empório PDV foi estruturado para que a operação principal da loja dependa de um aplicativo desktop e de um banco SQLite local, não de uma conta remota ou serviço em nuvem para cada venda.

## Benefícios operacionais

- O caixa e a gestão usam dados persistidos localmente.
- O aplicativo mantém a responsabilidade pelas regras de domínio e pela integridade do banco.
- O celular funciona como periférico de leitura: captura barcode e peso e encaminha os dados ao PDV pela rede local.
- Atualizar os arquivos instalados não deve exigir mover o banco junto com o executável.

## Consequências e responsabilidades

Local-first não significa ausência de riscos. O computador da loja é responsável por proteger o banco e manter backups. Atualizações devem ser testadas e o diretório `userData` não deve ser apagado durante manutenção rotineira.

A comunicação Android-desktop ocorre na LAN. Como o transporte atual é HTTP sem TLS, a rede precisa ser privada e confiável. O pareamento temporário e o heartbeat ajudam a controlar sessão e disponibilidade, mas não criptografam o tráfego.

## Separação de responsabilidades

A interface apresenta ações e estado; o processo principal valida operações e executa transações; o SQLite mantém os dados; o aplicativo Android captura leituras, mas não manipula o banco. Essa separação reduz o risco de o cliente móvel alterar diretamente preço, estoque ou cadastro.