# Spec 04 — Alertas de Validade (7 dias padrão + override) e Fila WhatsApp Offline-First

**Status:** Pronta para implementação · **Depende de:** Spec 02 (tabelas `whatsapp_outbox`, `product_batches`, settings) · **Branch/worktree:** `wt-alertas-whats` (`feature/04-alertas-outbox`)

## 1. Objetivo
Alertar o dono sobre **estoque baixo** e **lote vencendo** (padrão D-7, override por produto), com notificação interna offline e envio por WhatsApp **enfileirado** quando houver rede, sem duplicar mensagens e sem bloquear a operação do caixa.

## 2. Regra de Validade (normativa)
- Janela efetiva por lote/produto: `product.alerta_validade_dias` se não nulo, senão `settings.alerta_validade_dias_padrao` (**default 7**).
- Alerta dispara quando `validade <= hoje + janela` **e** `validade >= hoje` (vencido não gera "vence em"; gera alerta próprio "VENCIDO" na UI) **e** `quantidade_atual > 0`.
- 1 alerta por `(produto, lote)` por dia → `dedupe_key = 'VALIDADE:' || product_id || ':' || batch_id || ':' || YYYY-MM-DD` (data local da loja, não UTC para evitar alerta duplicado à noite).
- Estoque baixo: `estoque_atual <= COALESCE(estoque_minimo, settings.estoque_baixo_padrao)` e `ativo=1`; `dedupe_key = 'ESTOQUE:' || product_id || ':' || YYYY-MM-DD`.
- Reavaliação: no boot, a cada 15 min (main), após entrada/venda/estorno, e ao salvar produto/config. Geração roda em transação (`INSERT OR IGNORE` no outbox + `audit_log`).
- Limiar e janela são configuráveis na Gestão (por produto: campo `alerta_validade_dias` vazio = padrão; 0 = sem alerta).

## 3. UI
- **Badge no PDV**: contagem (estoque baixo + validade) clicável → abre Gestão em `#/alertas`.
- **Tela Alertas (Gestão)**: 2 blocos — "Vencendo (D‑N)" com dias restantes, lote, qty, e "Estoque baixo" com qty/min. Ações: "Resolver" (marca como visto/ajuste), "Enviar WhatsApp".
- Notificações internas: banner não intrusivo no PDV ("3 lotes vencem em 7 dias"), nunca modal bloqueante durante venda.
- Acessibilidade: cores + ícone + texto (nunca só cor), fonte ≥ 16px.

## 4. Fila `whatsapp_outbox` (offline-first)
Estados: `PENDENTE → ENVIANDO → ENVIADO | FALHA (backoff) | CANCELADO`.
- Enfileirar é **transacional** e **sempre local**; nunca depende de rede. `dedupe_key UNIQUE`.
- **Claim atômico** no main: `UPDATE whatsapp_outbox SET status='ENVIANDO', tentativas=tentativas+1, atualizado_em=? WHERE id=(SELECT id FROM whatsapp_outbox WHERE status='PENDENTE' AND (proxima_tentativa_em IS NULL OR proxima_tentativa_em<=?) ORDER BY criado_em LIMIT 1) RETURNING *`. Worker único (não paralelizar o mesmo item).
- Conectividade: checagem no main (`net.isOnline()` / DNS probe curto com timeout 2 s para `graph.facebook.com`), com cache de 10 s; renderer não decide envio.
- Worker roda a cada 30 s e no evento `online`; ao voltar rede, processa backlog FIFO.
- Backoff exponencial: 30 s, 2 min, 10 min, 1 h (máx. 5 tentativas) → `FALHA` (mantém para reenvio manual) após 5; `ultimo_erro` sanitizado (sem token).
- **Provider v1** (interface `WhatsAppProvider { enviar(msg): Promise<void> }`):
  - `CloudApiProvider`: WhatsApp Cloud API (Meta) via `fetch` no main, token em `settings` **nunca** logado, `phone_number_id` + template/mensagem. Timeout 10 s.
  - `ManualProvider` (default quando não configurado): não envia sozinho; gera link `https://wa.me/<numero>?text=...` e a UI oferece "Abrir WhatsApp" — mas o item permanece `PENDENTE` até confirmação manual ("Marcar como enviado"). **Proibido** fingir `ENVIADO` sem envio real/confirmação.
- Payload da mensagem (PT-BR, curto): `"Empório: Lote {lote} de {produto} vence em {N} dia(s) ({dd/mm}). Restam {qty} {unidade}."` / `"Estoque baixo: {produto} — {qty} {unidade} (mín. {min})."`.
- Telefone: `settings.whatsapp_numero` (E.164, validado `+55...`). `whatsapp_ativo=0` → enfileira? **Decisão: não enfileira** (evita lixo); alertas internos continuam.

## 5. Privacidade e Segurança
- Token da Cloud API armazenado no SQLite local (arquivo do usuário); não vai para logs, UI mascarada (`••••`), IPC nunca retorna token (só `configurado: boolean`).
- Sem telefone de clientes no outbox além do número da loja.

## 6. Testes (obrigatórios)
1. **Vencimento**: lote vence em 7 dias, default 7 → alerta; em 8 dias → não; override produto 3 → em 5 dias alerta.
2. **Fronteira**: hoje, D-0 e vencido; `quantidade_atual=0` não alerta; `validade NULL` não alerta.
3. **Dedupe**: rodar geração 2× no mesmo dia → 1 outbox por chave; dia seguinte → novo.
4. **Offline**: gerar alerta com rede desligada (provider stub que lança) → `PENDENTE`/`FALHA`, nada perdido; religar → worker envia e marca `ENVIADO` (stub).
5. **Backoff**: falhas sucessivas respeitam `proxima_tentativa_em`; 5 falhas → `FALHA`.
6. **Claim concorrente**: dois workers → item enviado 1×.
7. **Cloud API**: mock HTTP 200/429/500; token nunca em `console`/erro exposto (asserção no teste).
8. **Regressão**: venda não é bloqueada se o worker de WhatsApp falhar.

## 7. Critérios de Aceite
- Alerta interno aparece ≤ 1 min após entrada de lote vencendo; nada depende de internet.
- Fila sobrevive a reinício do app (persistida); ao abrir online, backlog é enviado em ordem.
- Nenhum envio duplicado por clique repetido/reinício (dedupe + claim).
- Config de dias global e por produto editável e aplicada (teste E2E na Gestão).
