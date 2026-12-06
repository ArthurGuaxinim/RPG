# ATLAS — Relatório do que falta desenvolver

**Data:** 08/11/2026  
**Estado:** desenvolvimento pausado a pedido do usuário. Este relatório registra pendências; não inicia novas implementações.

## Estado validado

- Ferramenta 6, incluindo os incrementos 6.1 a 6.4, aprovada para o escopo local documentado.
- A substituição da 6.4 altera referências de imagem (`assetId`) e textura (`fillAssetId`) somente no mapa aberto, com prévia de metadados, confirmação, Undo/Redo e autosave. Não altera outros projetos ou prefabs, não apaga o asset original e não transfere metadados.
- `tools/scripts/check-js.cmd` passou.
- A suíte `/tests.html` concluiu **175/175**, sem falhas.
- O smoke visível verificou seleção e prévia de destino, confirmação da substituição, Undo/Redo, autosave e reabertura. Os dados temporários foram removidos; o IndexedDB isolado ficou com zero projetos, assets e metadados.
- O servidor local temporário de teste foi encerrado.

## Pendências

### 1. Ferramenta 7 — andares e camadas semânticas

**Estado:** não implementada. O gate de dependência foi atendido com a aprovação da Ferramenta 6.

Antes de alterar o modelo, falta fechar a proposta de arquitetura e migração compatível com projetos v3. A proposta registrada é preliminar: separar classificação semântica da ordem global de desenho, sem adicionar uma segunda ordem de composição.

O desenvolvimento futuro precisa especificar e validar:

- andar ativo e associação de camadas a andares ou a escopo compartilhado;
- criar, renomear, duplicar, mover e excluir andares/camadas;
- seleção, visibilidade e referências inferiores não editáveis;
- preservação das seis camadas lógicas, da ordem global de desenho, de Undo/Redo, autosave e persistência;
- exportação por andar e isolamento de iluminação/oclusão;
- migração e reabertura de projetos v3 sem perda de dados.

Manter Canvas 2D; não introduzir 3D nem antecipar alterações ao modelo antes de aprovar a proposta e os critérios.

### 2. Rasterização de caminhos livres — etapa 7.4.0.4

Falta concluir a validação ponta a ponta do gesto real no editor, incluindo histórico, salvar/reabrir e exportação PNG. O incremento não deve ser considerado aprovado apenas pelos testes sintéticos existentes.

### 3. Perfil atual de rios e estradas com ruído

Falta coletar perfil pareado no fluxo atual, separando:

- primeiro render;
- pan/zoom;
- preview.

Não repetir benchmarks históricos sem necessidade. Qualquer otimização deve ser justificada por evidência atual.

### 4. Diferenças RGB — etapa 7.4.0.3

Continuam pendentes uma decisão de tolerância para as diferenças residuais e a validação visual manual correspondente. Esta pendência não bloqueia os trabalhos independentes acima.

## Fora do escopo atual

- Compatibilidade com VTT e transferência online não foram implementadas nem prometidas.
- A Ferramenta 6 não oferece substituição global em outros projetos ou prefabs; a limitação foi aceita para a aprovação do incremento 6.4.

## Próximo passo registrado

Quando o desenvolvimento for retomado, finalizar e revisar a proposta de arquitetura/migração da Ferramenta 7 antes de modificar o modelo. As validações independentes do renderer permanecem trilhas separadas.
