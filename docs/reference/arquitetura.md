# Referência de arquitetura

## Componentes

| Camada | Tecnologia/responsabilidade |
|---|---|
| Interface desktop | React, TypeScript, Vite e Tailwind CSS. |
| Runtime desktop | Electron; cria janelas PDV e Gestão e expõe operações mínimas pelo preload. |
| Processo principal | Serviços de domínio, persistência SQLite e IPC tipado. |
| Persistência | SQLite local via `better-sqlite3`; operações transacionais no processo principal. |
| Leitor móvel | Android nativo em Kotlin, CameraX e ML Kit. |
| Bridge móvel | Servidor HTTP restrito à LAN no processo principal; autenticação de sessão e heartbeat. |

## Limites de confiança

- O renderer não abre diretamente o arquivo SQLite.
- O preload expõe somente os canais necessários, com isolamento de contexto e sem `nodeIntegration`.
- O processo principal valida comandos e calcula valores/saldos com base nos dados persistidos.
- O Android envia identificadores e dados de leitura; não recebe acesso direto ao banco.
- O bridge móvel não deve ser exposto à internet. O transporte HTTP local não oferece TLS.

## Janelas

O mesmo aplicativo Electron apresenta a frente de caixa e a área de Gestão em janelas/rotas separadas. O ponto de entrada identifica o contexto da janela por parâmetro de URL.

## Persistência e transações

O banco SQLite reside no `userData` do Electron. Escritas de estoque e vendas devem manter invariantes transacionais e idempotência quando chamadas puderem ser repetidas. Consulte as especificações em `specs/` para regras detalhadas e critérios de aceite.

## Estrutura relevante

```text
src/
  main/             Processo principal, domínio, SQLite e bridge móvel
  windows/          Interfaces PDV e Gestão
  lib/              Utilitários compartilhados
  ipc-contract.ts   Contratos tipados renderer/processo principal
electron/           Inicialização e preload
android-mobile/     Aplicativo Kotlin
specs/              Especificações e decisões do produto
docs/               Documentação Diátaxis
```