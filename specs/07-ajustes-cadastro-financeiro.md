# Spec 07 — Ajustes de cadastro e financeiro

## Escopo aprovado

### Cadastro de produtos
- Nome, código de barras e preço de venda são obrigatórios e devem exibir asterisco no label.
- Código de barras deve ser validado como não vazio e manter a validação de unicidade já existente.
- Estoque mínimo é obrigatório e deve ser inteiro maior ou igual a 1, na unidade-base do produto: unidades para UN e gramas para G.
- Estoque inicial pode permanecer zero, pois cadastro sem mercadoria disponível é válido e o estoque pode ser recebido depois pela rotina de entrada/ledger.
- Estoque/custo/alerta de validade opcionais continuam como hoje, salvo regra acima para estoque mínimo.
- A criação de categorias deve ser acessível no próprio cadastro, sem nova seção de navegação. Nome obrigatório, sem duplicatas (case-insensitive após trim), persistido no banco e imediatamente selecionável.

### Dashboard e financeiro
- Dashboard mantém os quatro indicadores financeiros e a seção de próximas movimentações.
- Remover as duas tabelas de contas a pagar/receber do Dashboard; a gestão detalhada dessas contas fica exclusivamente em Financeiro.
- Financeiro mantém filtros Em aberto, Quitadas e Todas, sem tela branca ou erro ao alternar filtros. Todas deve incluir os status registrados.

### Integrações fora do escopo desta entrega
- WhatsApp permanece exatamente no provider/configuração atual. Evolution API fica adiada até existir servidor disponível.
- Moderninha Pro 2 / SP930 não recebe implementação especulativa. A integração depende de confirmação de compatibilidade e protocolo oficial; não simular aprovação de pagamento.

## Critérios de aceite
- Validação visual e no processo principal impede salvar produto sem nome, código de barras, preço ou estoque mínimo >= 1.
- Os labels dos quatro campos obrigatórios exibem asterisco e acessibilidade adequada.
- Categoria criada no modal persiste após recarregar e pode ser usada em produto e filtro.
- Dashboard não exibe tabelas duplicadas de contas; mantém cards e próximas movimentações.
- Alternar repetidamente os três filtros do Financeiro mantém a tela renderizada e os dados coerentes.
- Testes unitários, E2E, typecheck e build passam sem ignorar falhas.
- Nenhuma migration já aplicada é alterada; nova migration versionada se for realmente necessária.
