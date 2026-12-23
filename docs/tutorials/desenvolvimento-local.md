# Preparar o ambiente e executar o Empório PDV

Este tutorial leva uma pessoa desenvolvedora de uma cópia limpa do repositório até a execução local do aplicativo em modo de desenvolvimento.

## Pré-requisitos

- Windows 10/11.
- Node.js LTS com npm.
- Visual Studio 2022 Build Tools com o workload **Desenvolvimento para desktop com C++** e Windows SDK. O projeto usa `better-sqlite3`, que possui módulo nativo.
- Git.

## 1. Obter o código e instalar dependências

Na pasta onde deseja manter o projeto:

```powershell
git clone <URL-DO-REPOSITORIO>
cd Grocery
npm ci
```

`npm ci` instala exatamente as dependências registradas no `package-lock.json`.

## 2. Executar o front-end e o Electron

```powershell
npm run dev
```

Para iniciar o Electron em desenvolvimento, use outro terminal:

```powershell
npm run electron:dev
```

## 3. Validar a instalação

```powershell
npm run check
npm run test:e2e
```

O primeiro comando executa verificação TypeScript, regras de transação e testes unitários. O segundo constrói a aplicação e executa os testes end-to-end do Playwright.

## 4. Banco de dados

O aplicativo desktop cria/usa o SQLite no diretório `userData` do Electron. Não procure o banco dentro da pasta do repositório. Preserve esse diretório ao investigar problemas e faça backup antes de qualquer operação de manutenção.

## Próximos passos

- [Gerar instaladores](../how-to/gerar-builds.md).
- [Arquitetura do projeto](../reference/arquitetura.md).
- [Configuração e comandos](../reference/configuracao.md).