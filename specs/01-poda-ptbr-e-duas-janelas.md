# Spec 01 — Poda, PT-BR/BRL e Arquitetura de 2 Janelas (Caixa + Gestão)

**Status:** Aprovada para implementação · **Depende de:** nada (primeira spec a executar) · **Bloqueia:** 03, 04, 05
**Branch/worktree sugerido:** `wt-poda-shells` (branch `feature/01-poda-shells`)

## 1. Objetivo
Reduzir o app atual (POS genérico indiano, 28+ telas, inglês, ₹, UPI) a duas janelas focadas, em PT-BR com `R$`, mantendo apenas o que serve ao empório de naturais/chás/temperos + unitários.

## 2. Escopo

### 2.1 Remover (arquivos inteiros)
| Arquivo/Pasta | Motivo |
|---|---|
| `src/services/paymentService.ts` | UPI/Índia, gateway simulado |
| `src/components/UPIPaymentModal.tsx` | UPI fora do escopo |
| `src/components/UpiSettingsSection.tsx` | Config UPI dentro de Settings |
| `src/components/BranchManagementView.tsx` | multi-filial fora do escopo |
| `src/components/EmployeeManagementView.tsx` | RH/ponto fora do escopo |
| `src/components/AttendanceView.tsx` | ponto/presença fora do escopo |
| `src/components/HealthMonitorView.tsx` | diagnóstico falso (strings fixas) |
| `src/components/SmartReorderView.tsx` | usa `Math.random()` p/ média de vendas |
| `src/components/InventoryIntelligenceView.tsx` | analytics supérfluo |
| `src/components/PriceHistoryView.tsx` | fora do escopo v1 |
| `src/components/BarcodeGeneratorView.tsx` + `LabelDesignerModal.tsx` | etiqueta/balança fora do escopo |
| `src/components/RecycleBinView.tsx` | lixeira mock, sem valor p/ empório |
| `src/components/PinLockModal.tsx` | lock de terminal fora do escopo |
| `src/components/FirstTimeSetupModal.tsx` | wizard em inglês; substituir por `SettingsModal` mínimo PT-BR |
| `src/components/GlobalSearchModal.tsx` | busca global fora do escopo v1 |
| `src/components/CameraScannerModal.tsx` | manter SOMENTE se `@zxing/browser` continuar como scanner alternativo; senão remover junto com `html5-qrcode` |
| `src/components/CustomerManagementView.tsx` / `SupplierManagementView.tsx` / `PurchaseOrderView.tsx` | fora do escopo v1 (reavaliar em fase 2); fornecedores voltam como campo texto no produto |
| `screenshots/`, `docs/` (docs em inglês), `metadata.json` | artefatos de demo |
| Dependências npm: `@google/genai`, `express`, `@types/express`, `dotenv`, `qrcode`, `@types/qrcode`, `motion`, `jsbarcode` (se etiqueta sair), `html5-qrcode` **ou** `@zxing/*` (manter apenas um scanner, se houver) | código/dead deps |

Também remover do `TabType` (`src/types.ts`) e do `Sidebar`: `branches`, `employees`, `attendance`, `health_monitor`, `smart_reorder`, `inventory_intel`, `price_history`, `barcodes`, `label_designer`, `recycle_bin`, `purchase_orders`, `customers`, `suppliers` (manter `customers` apenas se alguma venda futura exigir — v1: **remover**), `audit_logs` (manter? **decisão: remover** — `console.info` + tabela `audit_log` no SQLite basta), tabs mortas `calendar`, `reorder_engine`, `updates`.

`HeldBills` (`HeldBill`, `getHeldBills/saveHeldBill/deleteHeldBill` em `sqliteStorage.ts`) e o estado correspondente: **remover** (sem UI e sem reuso planejado).

### 2.2 Adaptar (manter estrutura, trocar idioma/moeda/regra)
- **100% PT-BR**: todos os rótulos, botões, placeholders, mensagens de erro/sucesso, títulos de janela (`<title>`), `lang="pt-BR"` no `index.html`.
- **Moeda**: `Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })` centralizado em `src/lib/format.ts` (`formatBRL(cents: number)`). Nenhum fallback `'₹'`; `currencySymbol` removido de `ShopSettings` — derivado de `pt-BR/BRL` sempre.
- **Datas**: `Intl.DateTimeFormat('pt-BR')` para exibição; ISO-8601 (UTC) no banco.
- `InvoiceModal` → `CupomModal`: cabeçalho do empório (nome, CNPJ, endereço), corpo em PT-BR, `R$`, rodapé "Obrigado pela preferência!".
- `CashRegisterView` → reaproveitar lógica de turno/sangria/suprimento/conferência; textos PT-BR; integrar estorno de venda (Spec 03).
- `IncomingStockView` → vira **Entrada de Mercadoria** com suporte a lote + validade (Spec 03/04).
- `ProductManagementView` → catálogo do Gestor (sem ₹, com `unidade_venda` UN|G, estoque mínimo, `alert_days` por produto).
- `DashboardView` / `ReportsView` → versão Gestor simplificada: 4 cards + contas (Spec 05) ou resumo do dia; remover GST, UPI, "Kirana/Indian" data, texto em inglês.
- `ExpenseManagementView` → manter como **Despesas** dentro do módulo Financeiro (Spec 05), textos PT-BR.
- Seeds (`INITIAL_SAMPLE_*`): substituir por seed mínimo PT-BR (categorias: Café, Chás, Temperos, Cereais & Grãos, Granel, Doces/Naturais) e **nenhum dado de demonstração em produção** (seed só quando `app.isPackaged === false` ou flag explícita de dev).
- `Sidebar`: reduzir a 2 grupos — sem sidebar global; navegação lateral por janela (ver 2.4).

### 2.3 Adicionar
- `src/main/` (novo, processo Main): bootstrap, criação das 2 janelas, registro de IPC, abertura do SQLite (Spec 02), menu mínimo (Arquivo → Sair; Ajuda → Sobre), single-instance lock (já existe — manter).
- `src/preload/` (preload único parametrizado por `additionalArguments` ou dois preloads: `preload-pdv.js`, `preload-gestao.js`) expondo APIs **tipadas e mínimas** (ver IPC em 2.5).
- `src/shared/ipc-contract.ts`: tipos compartilhados de canais IPC + payloads (importado por main e renderer).
- `src/lib/format.ts` (BRL/data), `src/lib/units.ts` (UN/G helpers), `src/lib/result.ts` (`Result<T> = {ok:true,data:T} | {ok:false,error:{code,message}}`).

### 2.4 Arquitetura de 2 Janelas (microprogramas)
- **Mesmo código-fonte, mesma `.exe`, 2 janelas** (não 2 apps):
  - **Empório Caixa (`PDV`)** — abre **direto** nesta janela ao iniciar. Foco único: vender. Sem navegação para cadastros. Layout: coluna única (itens + carrinho + total gigante), fonte base ≥ 18px, alvos de toque ≥ 44px, alto contraste, sem scroll horizontal, sem menus administrativos. Botões: `Confirmar Venda (F2)`, `Alterar Venda (F4)`, `Cancelar/Estornar (F9)`, indicador de alertas (badge com contagem; clique abre janela Gestão em `#/alertas`).
  - **Empório Gestão (`Gestão`)** — segunda janela, aberta pelo PDV (menu/ícone) ou pelo atalho `Ctrl+G`. Sidebar enxuta: **Catálogo**, **Lotes & Validade**, **Entrada de Estoque**, **Financeiro**, **Configurações**. Dashboard financeiro = tela inicial da janela (Spec 05).
- Comunicação entre janelas: apenas via **banco SQLite** (fonte única de verdade) + eventos `webContents.send('data:changed', {entity})` do main para invalidar queries no(s) renderer(s). Proibido estado compartilhado em memória entre janelas.
- Rotas no renderer via hash routing leve (`#/pdv`, `#/gestao/*`) sem react-router (manter deps mínimas) — ou `tab` state como hoje, um `App` por janela via query param (`?window=pdv|gestao`).

### 2.5 Segurança Electron (obrigatório)
- `contextIsolation: true`, `nodeIntegration: false`, **`sandbox: true`** (preload em CJS puro sem imports de node além de `electron` — se `sandbox:true` bloquear, usar `sandbox:false` documentado; meta: manter `true`), `webSecurity: true` (corrigir o `false` atual), `allowRunningInsecureContent: false`.
- CSP no `index.html`: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'`.
- **IPC**: canais explícitos e tipados em `shared/ipc-contract.ts` (ex.: `pdv:confirmarVenda`, `pdv:cancelarVenda`, `gestao:listarProdutos`...). Validação de payload no main (type guard / zod-lite manual). Nenhum canal genérico `db:query` exposto ao renderer. SQL **sempre** parametrizado.
- Nada de `remote`, nada de `eval`, nenhum segredo no bundle.

### 2.6 Empacotamento
- `package.json`: `build.appId: br.com.emporio.app`, `productName: "Empório"`, 2 atalhos não (1 exe, 2 janelas), `files: ["dist/**", "dist-electron/**"]`, `npm run dist` gera NSIS. Remover `release/README.md` obsoleto ou reescrever.
- Node 22 / npm 10 (bun.lock → **remover**; padronizar npm + `package-lock.json`).

## 3. Critérios de Aceite
1. `npm run build` e `npm run dist` passam; app abre direto na janela PDV com fonte grande e 3 ações de venda visíveis.
2. Nenhuma referência a UPI, GST, ₹, INR, Bangalore, “Grocery/Kirana”, `₹` no bundle (`grep -ri "upi\|gst\|₹\|INR" src/` = 0).
3. `tsc --noEmit` com `"strict": true` limpo; `noImplicitAny` sem supressões `any` novos.
4. Duas janelas funcionais com o mesmo `emporio.sqlite`; alterar produto na Gestão reflete no PDV após `data:changed`.
5. Nenhuma tela podada acessível por rota/menu/IPC.
6. `webSecurity:true`, CSP presente, IPC com validação de payload, zero SQL concatenado.

## 4. Fora de Escopo (v1)
NFC-e/SAT fiscal, balança serial, multi-loja, sincronização nuvem, delivery/iFood, emissão de boleto, PIX real (apenas registro manual de recebimento).
