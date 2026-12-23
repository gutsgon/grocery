# Changelog

As mudanças relevantes do Empório PDV são registradas aqui. O projeto adota o formato [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e versionamento [SemVer](https://semver.org/lang/pt-BR/).

## [Unreleased]

### Added
- Documentação organizada pelos quatro quadrantes Diátaxis.
- Capturas de referência das telas do PDV e da Gestão em `docs/assets/`.
- Recurso de áudio do leitor Android para sinalizar o reconhecimento de um novo código de barras.
- Suporte do parser a EAN-13 válido cujo PLU ocupa os seis primeiros dígitos, preservando o layout legado com prefixo `2`.

### Changed
- Pareamento do leitor Android restrito ao fluxo por QR Code; a interface não oferece entrada manual de IP, porta ou PIN.
- Fluxo do scanner móvel mantém a leitura disponível durante a identificação/entrada manual da gramatura e preserva os dados da etiqueta em caso de recusa do PDV.
- Documentação de instalação, build e operação atualizada para os comandos e nomes de artefatos presentes no projeto.

### Security
- Documentação reforça que o bridge móvel usa HTTP na LAN e deve ser utilizado somente em rede privada confiável.

> Esta seção descreve alterações presentes na árvore de trabalho revisada. Uma versão numerada só deve ser criada quando os artefatos correspondentes forem testados e publicados como GitHub Release.