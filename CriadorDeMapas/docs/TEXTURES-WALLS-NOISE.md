# Texturas, paredes e ruídos

Este documento descreve o comportamento do renderer Canvas 2D atual. A implementação experimental PixiJS não substitui esses caminhos de renderização.

## Preparo compartilhado de texturas

`src/texture-patterns.js` é usado pelos caminhos compartilhados de padrões procedurais e assets do renderer (`src/renderer.js`), incluindo preenchimentos de terreno e polígonos, caminhos/rios/estradas, ruídos e materiais de paredes. O preparo não modifica a imagem importada e é reutilizado por um cache LRU limitado a 16 MiB.

- Imagens opacas pequenas são espelhadas deterministicamente em um tile 2×2. Texturas médias podem ser estendidas em um único eixo. Faixas curtas nos limites externos e internos são misturadas para reduzir emendas e alinhamentos repetidos, sem deformar a proporção.
- Texturas com qualquer pixel parcialmente transparente mantêm as dimensões e a máscara alfa originais. A mistura altera apenas a cor RGB das bordas. Isso evita que o espelhamento mova ou preencha vazios transparentes; portanto, esses assets mantêm o período original e podem repetir detalhes com mais frequência.
- Fontes acima de 2 milhões de pixels, ou que não caibam no limite de dimensões/saída, são usadas sem canvas preparado. O limite impede alocações grandes; para essas fontes a repetição original não recebe a preparação de bordas.
- O cache mantém a mesma preparação entre renderizações e oferece invalidação por asset e limpeza completa. Não usa números aleatórios, não altera os arquivos importados e não exige conexão externa.

A mistura reduz transições abruptas, mas não consegue tornar qualquer imagem semanticamente contínua. Texturas com bordas muito distintas, transparência irregular ou detalhes grandes podem continuar revelando a repetição; para esses casos, uma imagem originalmente preparada para mosaico continua sendo a melhor fonte.

No cache regional do terreno, strokes com opacidade reduzida são compostos com o fundo sólido somente quando isso preserva a ordem e a composição da camada. Em fundos texturizados ou em camadas que não podem ser pré-compostas com segurança, o renderer desenha os strokes vetorialmente para evitar a perda de precisão de alfa causada por uma imagem intermediária.

## Paredes curvas texturizadas

`src/wall-geometry.js` transforma linhas e curvas Bézier em amostras de centerline e calcula uma malha de quads com normais, limite de miter e comprimento acumulado. `src/renderer.js` usa uma superfície estrutural única como máscara, aplica o material com um pattern compartilhado e orienta cada quad pela tangente local. A fase longitudinal usa a distância acumulada, em vez de reiniciar a textura em cada segmento. A composição entre a malha texturizada e a máscara estrutural é feita em coordenadas de pixel, sem reaplicar a transformação mundo/canvas; isso mantém a mesma fase e posição quando a exportação renderiza tiles isolados. A margem de exportação inclui metade da espessura projetada da parede mais 3 pixels para não cortar o corpo junto às fronteiras dos tiles. Perímetros fechados compartilham a geometria das junções, e caminhos abertos estendem o material até a área coberta pelas pontas estruturais.

O caminho é compatível com paredes abertas/fechadas, linhas, curvas e polígonos, e preserva os campos existentes do projeto. Ainda não há ajuste da fase para fazer o último pixel de um perímetro fechado coincidir com o primeiro quando o comprimento total não é múltiplo do período da textura. Curvas muito apertadas também continuam limitadas pela largura da parede e pelo limite geométrico de miter.

A sequência de pontos é configurada na ferramenta **Parede**, em **Caminho poligonal**; a ferramenta **Polígono** permanece voltada às regiões preenchidas. A caixa **Fechar percurso** é mantida na ferramenta Parede.

## Ruídos offline

Os quatro padrões locais em `wwwroot/assets/noise/` são PNGs periódicos de 512×512 gerados offline por `tools/scripts/generate-noise-patterns.ps1` com PowerShell e `System.Drawing`. O gerador usa sementes fixas, ruído de lattice interpolado em múltiplas escalas, campos celulares e combinações anisotrópicas para os tipos de água, erosão, grão de terreno e nuvem. As bordas são periódicas; o manifesto especifica escala e intensidade padrão. Não há API remota, download nem dependência adicional.

Para regenerar os mesmos arquivos no Windows:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\scripts\generate-noise-patterns.ps1
```

O valor de 512×512 aumenta a resolução de amostragem, enquanto as oitavas e distribuições de frequência adicionam detalhe. A escala e intensidade continuam controláveis por ferramenta. Ruídos e texturas transparentes têm finalidades diferentes: os ruídos são imagens opacas e periódicas; a máscara alfa dos assets importados é preservada pelo helper compartilhado.

## Interface e compatibilidade

As regras de `wwwroot/styles.css` limitam a largura dos controles e do conteúdo do painel direito e mantêm a rolagem vertical. Os modos poligonais de parede continuam disponíveis na ferramenta Parede; nenhum dado legado de geometria é removido durante abertura ou salvamento.

## Validação registrada

- `tools/scripts/check-js.cmd`: sintaxe dos módulos JavaScript.
- `/tests.html`: 121/121 testes automatizados passaram, incluindo a comparação da parede Bézier texturizada entre renderização integral e exportação por tiles, a estimativa de margem para paredes espessas, texturas transparentes e o ajuste de composição do cache de terreno.
- Smoke test do painel Polígono em viewports de 1280, 1024, 820 e 600 px: nenhum descendente ultrapassou os limites do painel; a rolagem vertical permaneceu disponível. A opção de sequência de paredes não apareceu no painel Polígono; Parede manteve Linha, Curva de Bézier, Caminho poligonal e Fechar percurso.

A medição do painel não implica que todo o editor caiba horizontalmente nesses viewports: o documento ainda reporta largura excedente em 1280, 1024 e 600 px, causada por áreas externas ao painel (barra superior/área de trabalho). Não foi feita comparação A/B de desempenho com um baseline histórico nem uma comparação visual lado a lado com os prints mencionados pelo usuário, que não estavam disponíveis nesta sessão.

## Auditoria de costuras e qualidade (01/11/2026)

A fixture com material opaco uniforme reproduziu linhas internas na malha: a cobertura antialiasada de triângulos clipados independentes deixava alpha parcial na diagonal compartilhada. O preenchimento agora estende cada clip em 0,75 pixel de dispositivo; a superfície estrutural única continua limitando a extensão, sem mudar o contorno externo nem remover a geometria. Uma regressão verifica pixels internos de paredes Bézier, poligonais e fechadas; a regressão de material transparente e PNG em bandas também passou. Isso confirma a remoção de costuras nas fixtures, não uma aprovação manual de todas as junções, texturas e estados de iluminação.

A comparação histórica dos ruídos permanece inconclusiva: o arquivo local `atlas-original-20261020.zip` não contém os PNGs anteriores. A documentação disponível registra padrões antigos de 256 × 256 e os atuais de 512 × 512, mas não permite identificar se a percepção mudou por escala, intensidade, composição, renderer ou pela imagem gerada. O gerador e os assets atuais não foram alterados; nenhuma restauração de qualidade é alegada. A instrumentação e o benchmark de readback de ruído estão descritos em [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md).

Validação corrente: `tools/scripts/check-js.cmd` passou; `/tests.html` passou **141/141**, sem falhas, skips ou pendências. A suíte cobre cache de ruído por pixels, invalidação, LRU e exportação, além das regressões de paredes já descritas. Não foi feita comparação visual com os PNGs históricos ausentes.

## Continuação da auditoria visual (01/11/2026)

O patch de junção opaca usa agora o mapeamento de textura do quad terminal da parede representativa, incluindo a escala, rotação e offsets usados pela malha. A regressão confirma igualdade nos pixels internos do ramo (42/42) e uma diferença máxima de um canal nos sete pixels da borda antialiasada. A silhueta e a geometria de `blocksLight` não foram alteradas. Junções com opacidade de parede/camada diferente de 1 continuam sem patch; quando as paredes têm materiais distintos, o patch usa o material da parede representativa desenhada por último. Isso não garante continuidade visual para combinações arbitrárias de transparência/material.

Revisão visual focada no Chromium: reto texturizado, L opaca, T com larguras diferentes, cruzamento com fases/materiais distintos, L translúcida e parede fechada. Não se viu novamente o losango opaco; o cenário translúcido continua sem o patch por projeto. Isso não substitui a matriz completa de Bézier/polígonos, texturas/fases, portas/janelas, nós compartilhados, undo/redo, iluminação e exportação.

Reconstrução independente das fórmulas do gerador reproduziu exatamente a luminância dos quatro PNGs atuais (512 × 512, 0 diferenças em 262.144 pixels por asset). Uma comparação controlada na mesma forma de terreno mostrou alternativas de baixa/intermediária/alta frequência, multiescala, contraste e intensidade com a composição atual. A multiescala reproduzida coincidiu com o asset; sem referência histórica ou aprovação artística, nenhuma variante foi selecionada e os arquivos continuam inalterados. A aparência anterior não foi recuperada.

Na continuação, `tools/scripts/check-js.cmd` passou e `/tests.html` passou **144/144**. O benchmark rápido usa 2 aquecimentos e 8 amostras; seus p95 são grosseiros e a matriz completa de zoom ainda está pendente. Os números atuais e os limites restantes estão em [RENDERER-PERFORMANCE.md](./RENDERER-PERFORMANCE.md) e [RENDERER-AUDIT-2026-11.md](./RENDERER-AUDIT-2026-11.md).
