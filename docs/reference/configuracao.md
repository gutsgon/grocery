# Referência de configuração e comandos

## Variáveis de ambiente

| Variável | Uso | Padrão |
|---|---|---|
| `SHOP_NAME` | Nome inicial do estabelecimento mostrado no PDV/comprovantes. | `Empório Nature` quando ausente ou vazio. |
| `EMPORIO_SEED_DEMO` | Habilita explicitamente dados demonstrativos em contextos de desenvolvimento/teste. | Desabilitado. |

Não armazene segredos em arquivos versionados. Arquivos `.env` e variantes são ignorados pelo Git.

## Scripts npm

| Comando | Finalidade |
|---|---|
| `npm ci` | Instala dependências conforme `package-lock.json`. |
| `npm run dev` | Inicia o servidor Vite. |
| `npm run electron:dev` | Executa o Electron em desenvolvimento. |
| `npm run lint` | Executa verificação TypeScript. |
| `npm run lint:transactions` | Verifica regras estáticas de transações. |
| `npm run test` | Executa testes unitários Vitest. |
| `npm run check` | Executa lint, lint de transações e testes unitários. |
| `npm run test:e2e` | Executa build necessário e testes Playwright. |
| `npm run electron:build` | Gera build desktop e instalador via electron-builder. |

## Comandos Android

Executar na pasta `android-mobile`:

| Comando | Finalidade |
|---|---|
| `./gradlew assembleDebug` | Gera APK de depuração. |
| `./gradlew clean assembleDebug` | Limpa saídas anteriores e gera APK debug. |

No Windows, use `gradlew.bat`.

## Saídas de build

- Desktop: `release/Emporio Setup.exe` (configuração atual do electron-builder, Windows x64).
- Android debug: `android-mobile/app/build/outputs/apk/debug/app-debug.apk`.

As saídas são artefatos locais e devem ser publicadas em GitHub Releases quando aprovadas, não adicionadas ao histórico de código-fonte.