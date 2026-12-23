# Gerar os instaladores desktop e Android

Este guia descreve como compilar os artefatos de distribuição a partir do código-fonte.

## Instalador Windows (x64)

### Pré-requisitos

Siga o [tutorial de desenvolvimento local](../tutorials/desenvolvimento-local.md), incluindo o workload C++ e o Windows SDK necessários ao `better-sqlite3`.

### Build

Na raiz do repositório:

```powershell
npm ci
npm run check
npm run test:e2e
npm run electron:build
```

O `electron-builder` utiliza a configuração de `package.json`. O destino atual é NSIS para Windows x64, com artefato `Emporio Setup.exe` na pasta `release/`.

### Conteúdo da distribuição

Publique o instalador e, quando aplicável, os metadados/arquivos auxiliares produzidos pelo electron-builder como assets de uma GitHub Release. Não versione a pasta `release/` no histórico normal do código.

## APK Android

Na raiz do repositório:

```powershell
cd android-mobile
.\gradlew.bat clean assembleDebug
```

O APK debug é criado em `app/build/outputs/apk/debug/app-debug.apk`. Para distribuição pública, configure assinatura de release e credenciais de assinatura fora do repositório; não publique um APK debug como se fosse uma build de produção.

## Antes de publicar

- Execute os testes e builds relevantes e registre os resultados.
- Teste o instalador em uma instalação limpa e em uma atualização, preservando o banco do usuário.
- Teste o APK em aparelho Android real, incluindo pareamento QR, os modos UNIT/WEIGHT e comunicação com o PDV.
- Confirme arquitetura, versão, hash e notas da release.
- Não inclua banco de dados real, `.env`, ZIPs de teste ou capturas internas nos assets públicos.
## Builds multiplataforma

Para gerar instaladores Windows, Linux e macOS pelo GitHub Actions, consulte [builds multiplataforma](builds-multiplataforma.md).
