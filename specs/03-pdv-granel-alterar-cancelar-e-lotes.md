# Spec 03 — PDV de Balcão: Granel (G) × Unidade (UN), Alterar e Cancelar/Estornar

**Status:** Pronta para implementação · **Depende de:** Spec 01 (janela PDV) + Spec 02 (core transacional) · **Branch/worktree:** `wt-pdv-lotes` (`feature/03-pdv-granel`)

## 1. Objetivo
Entregar a janela **Caixa** usável por atendente leigo: bipar/digitar, escolher UN ou pesar G, ver subtotal em tempo real, confirmar, alterar e estornar — com integridade total (Spec 02) e sem calculadora.

## 2. UX / Layout (normativo)
- Tela única, 2 colunas em ≥ 1280px: **esquerda** busca + grade de produtos (cards grandes); **direita** carrinho fixo (~40%).
- **Fonte base ≥ 18px**; total ≥ 40px; números tabulares (`font-variant-numeric: tabular-nums`); contraste WCAG AA (≥ 4.5:1); alvos ≥ 44×44px.
- Barra superior: nome do empório, sessão de caixa (aberta/fechada), badge **Alertas** (baixo estoque + validade), relógio, botão "Gestão (Ctrl+G)".
- Fluxo de item:
  1. Campo único com autofocus permanente (USB wedge): Enter → busca por `codigo_barras` exato; se não achar, busca por nome (lista de até 8 sugestões navegáveis por teclado).
  2. Item G: ao adicionar, abre **entrada de gramas** em destaque (teclado numérico grande na tela + campo), com atalhos `+100g −100g`, `+500g`; subtotal = `round(g × preço_kg / 1000)` **exibido imediatamente**; permitir decimais? **Não** — gramas inteiras (precisão 1 g). Alternativa: campo aceita "0,250" kg → converte para 250 g (parse pt-BR).
  3. Item UN: `+`/`−` e campo de quantidade editável (inteiro); Enter adiciona.
  4. Preço nunca editável na venda (evita fraude); desconto apenas no total (campo R$ ou % com limite configurável — **v1: desconto em R$, sem senha**).
- Carrinho: linha com nome, qty (g ou un), preço unitário/kg, total da linha, remover; rodapé: subtotal, desconto, **TOTAL** gigante, forma de pagamento (Dinheiro/PIX/Cartão/Fiado), campo "Recebido" (Dinheiro) com troco calculado, botão **Confirmar Venda (F2)**.
- Após confirmar: abre `CupomModal` (imprimir ou fechar); carrinho limpo; foco volta ao campo de busca; toast "Venda V-... confirmada".
- **Alterar venda (F4)**: abre busca de venda por número (ou lista das últimas 20); carrega itens no carrinho em modo "edição"; ao salvar, chama `pdv:alterarVenda` (transação da Spec 02); mostra diff de total ("De R$ X para R$ Y").
- **Cancelar/Estornar (F9)**: busca venda do dia, lista itens com `quantidade_restante_estornavel`, permite selecionar total/parcial e motivo (obrigatório, select + observação); permite escolher explicitamente se os itens estornados voltam ao estoque (padrão: sim) ou permanecem baixados; o retorno financeiro é registrado independentemente dessa escolha; chama `pdv:cancelarVenda` ou `pdv:estornarItens`.
- Erros exibidos em banner legível (nunca `alert()` nativo): `ESTOQUE_INSUFICIENTE` mostra "Tem 320 g do lote X, venc. 12/09" etc.

## 3. Regras de Venda no PDV
- **Servidor recalcula** tudo; renderer só envia `{productId, quantidade, tipo}`. Se total divergir > 1 centavo → `VALIDACAO` (proteção contra estado velho de preço).
- Item G sem lote disponível suficiente → erro com sugestão de quantidade disponível.
- Produto `ativo=0` ou `estoque_atual=0` → bloquear com mensagem clara.
- Fiado exige nome do cliente (telefone opcional) → gera conta a receber (Spec 05).
- Dinheiro exige sessão de caixa aberta; se fechada, oferecer "Abrir caixa" inline (abertura com valor).
- Cupom: cabeçalho da loja, data/hora pt-BR, itens com "0,250 kg × R$ 39,90/kg", total, forma de pagamento, troco, rodapé. Sem GST/CNPJ fake — CNPJ opcional configurado.

## 4. Atalhos
`F2` confirmar · `F4` alterar · `F9` estornar · `F3` foco busca · `Esc` fecha modal · `Ctrl+G` abre Gestão · `+`/`-` na linha selecionada. Nenhum atalho deve disparar ação com modal aberto.

## 5. Lotes no PDV
- Consumo FEFO definido na Spec 02; UI **não** deixa escolher lote (automático).
- Se o produto tem lotes vencidos e o próximo válido não cobre a qty → erro; nunca vender vencido.
- Exibir na busca do produto: "disp. 1,250 kg · lote mais próximo vence 12/09" (tooltip/card secundário).

## 6. Testes (obrigatórios)
**Unit/integração** (core, já cobertos na 02) + **E2E Playwright + Electron**:
1. Vender 250 g de granel + 2 UN: total correto, cupom mostra unidades certas, estoque baixou 250 g/2 un.
2. Duplo clique/F2 repetido em Confirmar: 1 venda (idempotência visível na UI: botão desabilita e key é reutilizada).
3. Alterar venda de 2 itens para 1: estoque do removido volta, total atualiza, venda continua `CONFIRMADA` com histórico.
4. Estorno parcial 1 de 3 UN → status `ESTORNO_PARCIAL` e valor devolvido; tentar estornar 3 de novo → erro amigável.
5. Cancelamento de venda em dinheiro com caixa aberto → movimento de estorno visível no caixa.
6. Bipar código inexistente → sugestões, sem crash.
7. Teclado: fluxo completo sem mouse; foco nunca perdido.

## 7. Critérios de Aceite
- Operador completa venda de 1 item em ≤ 3 ações após bipar (qty → confirmar → imprimir/fechar).
- Zero cálculo manual de gramas; nenhum valor float aparece na UI (só `R$` formatado e g/kg).
- Nenhum caminho de UI cria venda/estorno sem passar pelo IPC transacional.
- Testes E2E verdes no CI local (`npm run test:e2e`).
