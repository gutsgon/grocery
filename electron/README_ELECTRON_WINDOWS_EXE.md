# Build do instalador Windows

Este documento foi consolidado na documentação principal para evitar instruções antigas ou conflitantes.

Consulte:

- [Tutorial de desenvolvimento local](../docs/tutorials/desenvolvimento-local.md)
- [Gerar builds desktop e Android](../docs/how-to/gerar-builds.md)
- [Configuração e comandos](../docs/reference/configuracao.md)

O comando atual do instalador Windows é `npm run electron:build`. Não execute `npm install` para recriar dependências individualmente: use `npm ci` para respeitar o `package-lock.json`.