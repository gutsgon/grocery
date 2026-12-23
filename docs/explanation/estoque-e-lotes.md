# Como o estoque e os lotes se relacionam

O saldo do produto representa a quantidade disponível para operação, enquanto os lotes registram a origem e, quando aplicável, a validade das quantidades recebidas. As movimentações mantêm o histórico das entradas e saídas.

## Entradas

Uma entrada pode conter vários produtos. Cada item mantém sua quantidade e unidade (`UN` ou `G`), e os lotes relacionados compartilham o identificador do recebimento. A validade é registrada quando aplicável.

## Saídas

As baixas devem registrar motivo, quantidade, modo de seleção e lote(s) de origem quando aplicável. O modo automático usa FEFO para priorizar lotes elegíveis com vencimento mais próximo; o modo manual permite selecionar explicitamente a origem. Alertas de validade não baixam estoque sozinhos: a retirada exige ação explícita.

## Produtos a granel

Produtos vendidos por peso usam PLU e unidade de medida coerentes. A leitura móvel encaminha a gramatura em gramas; o PDV valida o cadastro e a disponibilidade e aplica a quantidade ao carrinho. A venda final continua sob responsabilidade do operador.

## Auditoria e integridade

Movimentações devem preservar motivo, lote, quantidade, data/hora e responsável quando disponível. Quantidades não podem ficar negativas e operações que alteram múltiplos registros devem ser transacionais e idempotentes quando aplicável. Para regras normativas e critérios de aceite, consulte `specs/08` a `specs/11`.