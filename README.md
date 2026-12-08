# Empório — PDV e Gestão Local-First

Sistema desktop para empório de produtos naturais, chás, temperos e itens unitários, em **PT-BR** e **BRL (R$)**.

## Arquitetura

- **Electron + React + TypeScript + Vite + Tailwind CSS**
- **Duas janelas a partir do mesmo `.exe`:**
  - **PDV (`?window=pdv`)** — abre direto na venda rápida, fonte grande, poucos cliques.
  - **Gestão (`?window=gestao`)** — catálogo, lotes/validade, entrada de estoque, alertas, financeiro, configurações.
- **Banco:** SQLite real em arquivo local (implementado na Spec 02), acessado exclusivamente pelo Main Process via IPC tipado.
- **Segurança:** `contextIsolation`, `nodeIntegration: false`, `sandbox`, `webSecurity: true`, CSP.

## Scripts

| Script | Descrição |
|---|---|
| `npm run dev` | Vite dev server (porta 3000) |
| `npm run build` | Build de produção (Vite) |
| `npm run electron:dev` | Electron em modo desenvolvimento |
| `npm run electron:build` | Build Vite + empacotamento NSIS (electron-builder) |
| `npm run lint` | `tsc --noEmit` com `strict: true` |

## Estrutura

```
src/
  lib/           format.ts (BRL), result.ts, units.ts (UN/G)
  ipc-contract.ts| Contrato tipado de IPC (main <-> renderer)
  main.tsx       Entry point: detecta ?window=pdv|gestao
  types.ts       Tipos de domínio (centavos, gramas, PT-BR)
  windows/
    pdv/AppPDV.tsx       Janela Caixa (shell)
    gestao/AppGestao.tsx Janela Gestão (shell)
electron/
  main.js        Duas janelas, segurança, IPC
  preload.js     ContextBridge (canais mínimos)
```

## Roadmap (specs)

- `specs/01-poda-ptbr-e-duas-janelas.md` — ✅ concluída (esta entrega)
- `specs/02-sqlite-transacoes-e-idempotencia.md` — SQLite real, transações, idempotência
- `specs/03-pdv-granel-alterar-cancelar-e-lotes.md` — PDV, gramas/UN, alterar/estornar
- `specs/04-alertas-7dias-whatsapp-outbox.md` — Validade D-7 + override, fila WhatsApp
- `specs/05-financeiro-simples-e-ux-acessivel.md` — 4 cards, contas a pagar/receber, UX
