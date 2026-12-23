# Empório PDV

Aplicativo desktop para operação de um empório de produtos naturais, com frente de caixa (PDV), gestão de catálogo e estoque, lotes e validade, relatórios e integração opcional com um leitor Android. Interface em português brasileiro e valores em reais.

## Visão geral

- **PDV:** venda de produtos por unidade ou por peso, leitura de código de barras e integração com o leitor móvel.
- **Gestão:** cadastro de produtos e marcas, entradas e saídas de estoque, lotes, validade, alertas, histórico e módulos administrativos.
- **Dados locais:** banco SQLite em arquivo no perfil de dados do aplicativo; o celular não acessa o banco.
- **Desktop:** Electron, React, TypeScript e Vite.
- **Android:** aplicativo nativo Kotlin, CameraX e ML Kit para código de barras e OCR.

## Telas

| PDV | Gestão | Produtos |
|---|---|---|
| ![Frente de caixa](docs/assets/01-pdv.png) | ![Painel de gestão](docs/assets/02-gestao-dashboard.png) | ![Produtos](docs/assets/03-gestao-produtos.png) |

| Lotes | Estoque | Alertas |
|---|---|---|
| ![Lotes e validade](docs/assets/04-gestao-lotes.png) | ![Estoque](docs/assets/05-gestao-estoque.png) | ![Alertas](docs/assets/06-gestao-alertas.png) |

| Fila | Financeiro | Configurações |
|---|---|---|
| ![Fila](docs/assets/07-gestao-fila.png) | ![Financeiro](docs/assets/08-gestao-financeiro.png) | ![Configurações](docs/assets/09-gestao-config.png) |

## Começar

Consulte [Tutorial de desenvolvimento local](docs/tutorials/desenvolvimento-local.md) para preparar o ambiente, instalar dependências e executar o sistema.

Para gerar os instaladores, consulte [Builds para Windows e Android](docs/how-to/gerar-builds.md). Para conectar o leitor móvel, siga [Parear o Android por QR Code](docs/how-to/parear-leitor-qr.md).

## Documentação

A documentação está organizada segundo o framework Diátaxis:

- **Tutoriais:** [Desenvolvimento local](docs/tutorials/desenvolvimento-local.md).
- **Guias práticos:** [Gerar builds](docs/how-to/gerar-builds.md), [parear o leitor por QR Code](docs/how-to/parear-leitor-qr.md), [diagnosticar problemas](docs/how-to/diagnosticar-problemas.md).
- **Referência:** [Arquitetura](docs/reference/arquitetura.md), [configuração e comandos](docs/reference/configuracao.md), [leitor móvel e protocolo](docs/reference/leitor-movel.md).
- **Explicações:** [Arquitetura local-first e dados](docs/explanation/arquitetura-local-first.md), [estoque e lotes](docs/explanation/estoque-e-lotes.md).
- [Aplicativo Android](android-mobile/README.md).
- [Histórico de alterações](CHANGELOG.md).

## Requisitos principais

- Windows 10/11 para gerar o instalador desktop e executar o aplicativo desktop.
- Node.js LTS e npm.
- Visual Studio 2022 Build Tools com workload **Desenvolvimento para desktop com C++** e Windows SDK para compilar módulos nativos do Electron, incluindo `better-sqlite3`.
- JDK compatível com o Gradle do projeto e Android SDK para compilar o aplicativo Android.

## Comandos rápidos

```powershell
npm ci
npm run dev
```

Verificações e build:

```powershell
npm run check
npm run test:e2e
npm run electron:build
```

Build Android (PowerShell):

```powershell
cd android-mobile
.\gradlew.bat assembleDebug
```

## Dados e instalação

O banco SQLite é mantido no diretório de dados do usuário do Electron, separado dos arquivos instalados do aplicativo. Uma atualização normal do instalador substitui os arquivos da aplicação, sem ter como destino a pasta de dados. Ainda assim, mantenha backups regulares antes de atualizar versões em uso.

Instalações novas não devem receber produtos fictícios. Dados de demonstração são destinados exclusivamente a desenvolvimento/testes e dependem de configuração explícita.

O nome inicial do estabelecimento pode ser definido por `SHOP_NAME`; sem valor, o padrão é `Empório Nature`.

## Segurança e limites

A integração móvel opera na rede local e usa pareamento temporário por QR Code, token de sessão e heartbeat. O transporte HTTP local não fornece criptografia TLS; utilize apenas uma rede privada confiável. O Android não acessa diretamente o SQLite nem altera o cadastro ou o estoque sem passar pela validação do PDV.

## Contribuição

Antes de alterar regras de negócio, consulte as especificações em `specs/` e os testes próximos ao código. Execute `npm run check` e, quando a mudança afetar fluxos desktop, `npm run test:e2e`. Não inclua `.env`, dados reais de clientes, capturas temporárias, builds ou pacotes de teste no código-fonte.