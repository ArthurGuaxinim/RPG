# Ferramentas locais de desenvolvimento

O ATLAS continua sendo uma aplicação estática/offline e não depende de Node.js nem de Python para abrir, editar, salvar ou exportar mapas.

## Node.js

- Runtime portátil: `tools/node/node.exe`
- Versão fixada: Node.js `22.23.4` LTS, Windows x64
- Distribuição: arquivo oficial `node-v22.23.4-win-x64.zip` do projeto Node.js
- SHA-256 verificado antes da extração: `cbc74b5e0982c9dbb41525fd8fb5dcd32fbee237863f7829072f4639a1ce5f20`
- Instalação: somente dentro de `tools/node/`; PATH do sistema e configurações globais não foram alterados.
- Dependências npm do projeto: nenhuma.

No PowerShell, a partir da raiz do projeto:

```powershell
& ".\tools\node\node.exe" --version
& ".\tools\scripts\check-js.cmd"
```

O script localiza o runtime relativamente à própria pasta e executa `node --check` em todos os módulos JavaScript de `wwwroot/src/`. A suíte funcional permanece no navegador: abra `wwwroot/tests.html` pelo servidor local de desenvolvimento já utilizado pelo projeto.

## Python

Python não foi instalado nem baixado. A sondagem encontrou apenas o alias `python.exe` da Microsoft Store, que não executa um interpretador, e nenhum launcher `py` ou instalação local reutilizável. Não há dependências Python no projeto: a inspeção de PNG e os testes de pixels necessários usam APIs Canvas do próprio navegador, e a validação JavaScript é coberta pelo runtime Node portátil. Assim, adicionar outro runtime, ambiente virtual e cadeia de instalação não traz benefício suficiente para justificar esses artefatos.

## Reproduzir e atualizar

O Node portátil deve ser substituído somente por uma versão LTS escolhida explicitamente. Antes de extrair uma distribuição oficial, compare o SHA-256 do arquivo com a listagem oficial de checksums da mesma versão. Não adicione dependências npm ou Python sem uma necessidade do projeto; mantenha qualquer dependência de desenvolvimento dentro do repositório e separada do runtime da aplicação.
