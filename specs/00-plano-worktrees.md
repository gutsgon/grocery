# Plano de Execução — Specs & Git Worktrees

## 1. Estado do repositório
- Baseline criado: commit `c1aa2f8` na branch `main` (código original + `.gitignore`).
- `specs/` adicionada depois do baseline (commit `docs: specs 01-05 + plano`).
- **Sem `node_modules`** e **bun lock** legado: padronizar npm; `npm ci`/`npm install` no primeiro worktree que rodar build.
- Sem CI; testes passam a rodar localmente (`npm run test`, `npm run test:e2e`).

## 2. Grafo de dependências
```
Spec 01 (poda/PT-BR/2 janelas) ─┬─> base de UI
Spec 02 (SQLite/transações) ────┴─> BASE OBRIGATÓRIA ─┬─> 03 PDV granel
                                                     ├─> 04 Alertas/Outbox
                                                     └─> 05 Financeiro/UX
```
- **02 mergeado em `main` antes** de 03/04/05 começarem implementação real (contratos de tipos, schema e IPC congelados).
- 01 pode rodar em paralelo com 02, mas o wiring final de IPC depende de 02. Ordem de merge: `01` → `02` → (`03`,`04`,`05` em qualquer ordem, rebase em `main`).

## 3. Worktrees / branches
| Worktree | Branch | Escopo | Base |
|---|---|---|---|
| `../wt-poda-shells` | `feature/01-poda-shells` | Spec 01: remoções, PT-BR, formatBRL, 2 janelas, segurança Electron/CSP | `main` |
| `../wt-sqlite-core` | `feature/02-sqlite-core` | Spec 02: better-sqlite3, migrations, withTransaction, serviços, IPC, testes | `main` |
| `../wt-pdv-lotes` | `feature/03-pdv-granel` | Spec 03: PDV, gramas/UN, alterar/estornar, cupom | `main` **após 02** |
| `../wt-alertas-whats` | `feature/04-alertas-outbox` | Spec 04: alertas D-7/override, outbox, worker WhatsApp | `main` **após 02** |
| `../wt-financeiro-ui` | `feature/05-financeiro-ux` | Spec 05: 4 cards, contas a pagar/receber, acessibilidade | `main` **após 02** |

Criação:
```powershell
git worktree add ..\wt-poda-shells     -b feature/01-poda-shells main
git worktree add ..\wt-sqlite-core     -b feature/02-sqlite-core main
# após merge de 01+02 em main:
git worktree add ..\wt-pdv-lotes       -b feature/03-pdv-granel main
git worktree add ..\wt-alertas-whats   -b feature/04-alertas-outbox main
git worktree add ..\wt-financeiro-ui   -b feature/05-financeiro-ux main
```

## 4. Regras de integração (para todos os agentes)
1. **Não editar specs** sem registrar decisão em `specs/DECISIONS.md` (append-only, com data/agente).
2. **Contratos congelados**: `src/shared/ipc-contract.ts`, `src/shared/domain.ts`, DDL em `src/main/db/migrations.ts`. Mudança = PR pequeno na `main` primeiro, depois rebase.
3. Cada worktree: commits atômicos (Conventional Commits), `npm run lint` + `npm run test` verdes antes de push/merge.
4. Sem `--no-verify`, sem pular testes, sem flags de bypass (proibido por regra global).
5. Merge com `--no-ff`; resolver conflitos no worktree de origem, nunca na `main` de outro agente.
6. UI: nada de `any`, nada de `alert()`/`confirm()` nativos, tudo via `Result<T>` e toasts acessíveis.

## 5. Divisão de trabalho por agente (quando paralelizar)
- **Agente A (01)** — shell/poda/PT-BR; entrega `src/lib/format.ts`, janelas, menu, remoções.
- **Agente B (02)** — core SQLite; dono de `src/main/db/**`, `src/main/services/**`, `src/shared/**`, testes vitest. **Gate para os demais.**
- **Agente C (03)** — PDV; consome IPC de B; entrega `src/renderer/pdv/**` + E2E.
- **Agente D (04)** — alertas/outbox; entrega `src/main/services/alertas.ts|outbox.ts` + worker + tela de alertas.
- **Agente E (05)** — financeiro/UX; entrega dashboard/cards/contas + acessibilidade.

## 6. Sequência recomendada (curta)
1. Fechar 01 + 02 (specs já escritas) → implementar e mergear.
2. Congelar contratos e gerar `specs/DECISIONS.md` inicial.
3. Abrir 03/04/05 em paralelo (worktrees) com contrato congelado.
4. Rodada final de E2E integrada + build NSIS + smoke manual no PDV real.

## 7. Definition of Done global
- `tsc --noEmit` strict limpo; zero `any` implícito em código novo.
- `npm run test` (unit/integração, DB real) e `npm run test:e2e` verdes.
- `grep` de proibições = 0 (`localStorage`, `₹`, UPI, GST, `skipTests`, `bypass*`, `Math.random` em regra de negócio).
- App abre na janela PDV, vende granel e unidade, altera/estorna, alerta D-7, fila WhatsApp offline, financeiro com 4 cards — tudo em PT-BR/R$.
