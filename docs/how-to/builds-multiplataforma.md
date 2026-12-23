# Builds desktop multiplataforma

O workflow .github/workflows/desktop-builds.yml valida o codigo e empacota o PDV em runners nativos do GitHub Actions.

## Artefatos

| Plataforma | Arquitetura | Formatos |
| --- | --- | --- |
| Windows | x64 | Instalador NSIS .exe |
| Linux | x64 | .AppImage e .deb |
| macOS | Apple Silicon (arm64) | .dmg |
| macOS | Intel (x64) | .dmg |

O modulo nativo better-sqlite3 e reconstruido pelo electron-builder para a versao do Electron e a plataforma de destino. Nao reutilize node_modules ou binarios nativos compilados em outro sistema operacional.

## Execucao

O workflow roda em pushes, pull requests e tambem pode ser iniciado manualmente em Settings > Actions > Desktop builds > Run workflow. Os pacotes de cada execucao ficam disponiveis como artifacts por 14 dias.

Para publicar uma GitHub Release, crie e envie uma tag no formato v* (por exemplo, v1.0.1). O job de publicacao reune os pacotes de todas as plataformas e gera as notas automaticamente. A publicacao nao acontece em pushes comuns nem em pull requests.

## Assinatura e distribuicao

- Windows: o instalador pode ser gerado sem assinatura, mas o SmartScreen pode exibir avisos. A assinatura Authenticode exige certificado e configuracao segura de secrets.
- macOS: o .dmg e empacotado sem Developer ID/notarizacao enquanto nao houver certificados e secrets Apple configurados. O Gatekeeper pode impedir a abertura ate que o app seja assinado e notarizado.
- Linux: os pacotes sao gerados sem assinatura de repositorio.

Nao armazene certificados, senhas, tokens ou arquivos .env no repositorio.
