export const toolHelp = Object.freeze({
  select: {
    purpose: "Seleciona objetos para mover, redimensionar, girar ou ajustar propriedades.",
    use: "Clique em um objeto; arraste para mover. Shift + clique adiciona à seleção. Arraste em uma área vazia para selecionar por região. Use Ctrl+Z e Ctrl+Shift+Z para desfazer e refazer.",
    settings: "Área totalmente contida altera a seleção por área. Ações de copiar, colar e agrupar estão disponíveis para objetos compatíveis.",
    layer: "Pode selecionar objetos visíveis em várias camadas; não redireciona a camada ativa.",
    troubleshooting: "Objetos em camadas ocultas ou bloqueadas não são selecionáveis. Objetos bloqueados podem ser selecionados, mas não movidos ou editados."
  },
  pan: {
    purpose: "Move a câmera pelo mapa sem alterar objetos.",
    use: "Arraste o mapa. Também é possível segurar Espaço e arrastar ou usar o botão do meio do mouse.",
    settings: "O zoom pode ser ajustado com a roda sobre o mapa ou pelos controles de zoom.",
    layer: "Não cria nem edita objetos; funciona em qualquer camada.",
    troubleshooting: "Se um arrasto estiver editando um objeto, escolha Câmera ou segure Espaço antes de arrastar."
  },
  draw: {
    purpose: "Desenha traços vetoriais que podem ser editados e apagados localmente.",
    use: "Clique e arraste no mapa para criar um traço.",
    settings: "Cor e tamanho do traço são escolhidos nos controles de desenho. Os traços interpolam posições em movimentos rápidos do ponteiro.",
    layer: "Camadas de desenho livre.",
    troubleshooting: "Camada bloqueada ou oculta não pode receber traços. Escolha uma camada de desenho livre visível e desbloqueada."
  },
  road: {
    purpose: "Cria estradas vetoriais suaves e exportáveis.",
    use: "Clique para inserir âncoras; Enter ou clique duplo conclui. Depois, selecione a curva para arrastar âncoras e tangentes. Escape cancela a criação.",
    settings: "Largura, opacidade, tintura, textura procedural ou asset local, escala, rotação e aparência da borda controlam a faixa. Intensidade zero remove a borda; os ajustes de extensão, opacidade, irregularidade e suavidade ficam em Aparência da borda. As alças Bézier alteram a curva sem rasterização destrutiva.",
    layer: "Desenho livre; respeita visibilidade e bloqueio da camada.",
    troubleshooting: "Use ao menos dois pontos distintos. Padrões procedurais continuam disponíveis se uma textura externa não puder ser carregada."
  },
  river: {
    purpose: "Cria cursos d'água vetoriais com curvas suaves e margens configuráveis; um contorno fechado forma um lago preenchido.",
    use: "Clique para inserir âncoras; Enter ou clique duplo conclui. Depois, selecione a curva para arrastar âncoras e tangentes. Escape cancela a criação.",
    settings: "Largura, opacidade, tintura, textura procedural ou asset local, escala, rotação e aparência da borda são editáveis no painel de Caminhos. A intensidade zero remove a borda; extensão, opacidade, irregularidade e suavidade podem ser ajustadas separadamente. As alças Bézier ajustam o traçado sem rasterização destrutiva.",
    layer: "Desenho livre; respeita visibilidade e bloqueio da camada.",
    troubleshooting: "Use ao menos dois pontos distintos. A linha de construção não aparece na água; feche os pontos inicial e final para preencher um lago."
  },
  line: {
    purpose: "Cria uma linha visual ou um segmento de parede.",
    use: "Escolha o tipo em Criar e arraste entre os pontos inicial e final.",
    settings: "Linha visual usa cor e tamanho do desenho. Segmento de parede usa espessura e bloqueios padrão da parede.",
    layer: "Linhas visuais: desenho livre. Segmentos de parede: paredes e oclusão.",
    troubleshooting: "Ao mudar entre linha e parede, a camada é reavaliada; se não houver camada compatível editável, nenhuma linha será criada."
  },
  polygon: {
    purpose: "Cria um polígono preenchido.",
    use: "Clique para inserir vértices; clique no primeiro ponto, clique duplo ou Enter conclui. Escape cancela.",
    settings: "Cor e textura controlam o preenchimento visual. Use a ferramenta Paredes para linhas, curvas, caminhos poligonais e perímetros fechados.",
    layer: "Desenho livre.",
    troubleshooting: "Polígonos auto-intersectados são recusados. Para criar uma sequência de paredes, escolha a ferramenta Paredes."
  },
  terrain: {
    purpose: "Pinta terreno com strokes editáveis ou cria uma região poligonal.",
    use: "Use Pincel e arraste, ou escolha Polígono, clique para inserir vértices e conclua com Enter ou clique duplo.",
    settings: "Modo de pincel, cor-base, tamanho, opacidade, suavidade, irregularidade, textura, escala, rotação e deslocamentos aparecem nos controles de pintura. A cor-base recolore o padrão procedural preservando seus detalhes tonais; texturas importadas mantêm suas próprias cores. Use “Usar padrão procedural” para voltar ao padrão do pincel.",
    layer: "Pincel: plano de fundo, com desenho livre como alternativa. Polígono: desenho livre. O apagamento de pintura afeta somente terreno da camada ativa.",
    troubleshooting: "Textura importada deve ser escolhida na biblioteca. A ferramenta troca para uma camada compatível visível e desbloqueada."
  },
  erase: {
    purpose: "Remove um objeto ou apaga trechos de traços vetoriais e terreno.",
    use: "Clique em um objeto para removê-lo; arraste sobre traços ou terreno para apagar apenas os trechos atingidos.",
    settings: "Ajuste o tamanho em pixels do mapa pelo slider ou pelo campo numérico e escolha o formato circular ou quadrado. A prévia acompanha o zoom, mas o tamanho permanece em unidades do documento. Apagar pintura na ferramenta Terreno continua usando o formato redondo do pincel de terreno.",
    layer: "Pode atingir objetos em várias camadas visíveis, mas respeita bloqueios. Não redireciona a camada ativa.",
    troubleshooting: "Objetos ou camadas bloqueados não são alterados. Use a lista de camadas para desbloqueá-los."
  },
  wall: {
    purpose: "Desenha uma parede que pode bloquear a luz.",
    use: "Escolha Linha, Curva de Bézier ou Caminho poligonal e defina o trajeto. No modo poligonal, clique para inserir vértices; use Enter, clique duplo ou clique no primeiro ponto para concluir.",
    settings: "Defina espessura, cor estrutural e material procedural ou asset repetível. Escala, orientação, deslocamento e fechamento ficam disponíveis durante a criação e nas propriedades. Assets decorativos devem permanecer imagens independentes.",
    layer: "Paredes e oclusão.",
    troubleshooting: "Selecione a parede para mover âncoras e ajustar alças Bézier. O preparo de texturas preserva a transparência e o arquivo original; portas e janelas alinhadas podem abrir trechos da parede."
  },
  door: {
    purpose: "Cria uma abertura de porta que pode interromper a oclusão da parede.",
    use: "Arraste para desenhar a porta sobre a parede. Na ferramenta Selecionar, clique nela para alternar aberta/fechada.",
    settings: "Estado, espessura e bloqueio de luz estão nas propriedades.",
    layer: "Paredes e oclusão.",
    troubleshooting: "A porta precisa estar alinhada e próxima da parede para ser encaixada. O estado aberto remove seus bloqueios de luz."
  },
  window: {
    purpose: "Cria uma janela que pode controlar a passagem de luz.",
    use: "Arraste para desenhar a janela. Selecione-a para alterar estado e propriedades.",
    settings: "Abertura, espessura, bloqueios e passagem de luz são configurados nas propriedades.",
    layer: "Paredes e oclusão.",
    troubleshooting: "A janela deve ficar alinhada e próxima à parede para encaixar. Confira a opção de passagem de luz."
  },
  light: {
    purpose: "Adiciona uma fonte de luz radial com oclusão geométrica.",
    use: "Clique no mapa para posicionar uma luz; selecione-a para mover ou editar suas propriedades.",
    settings: "Alcance, cor, intensidade e ativação são editados nas propriedades da luz. Ao inserir a primeira fonte, o modo global é ativado automaticamente; em projetos existentes com o modo desligado, use o botão de ativação no painel Mapa.",
    layer: "Iluminação dinâmica.",
    troubleshooting: "Confira se a camada de iluminação está visível, se a fonte está ativa e se há intensidade acima de zero. Paredes ou objetos configurados para bloquear luz limitam o alcance visível."
  },
  lightRegion: {
    purpose: "Desenha uma região poligonal de iluminação local.",
    use: "Clique para inserir vértices; clique duplo ou Enter conclui e Escape cancela.",
    settings: "Intensidade, cor, suavidade e escuridão podem ser ajustadas nas propriedades da região.",
    layer: "Iluminação dinâmica.",
    troubleshooting: "A região respeita bloqueadores de luz. Confirme se a camada de iluminação está visível e desbloqueada."
  },
  stamp: {
    purpose: "Insere instâncias independentes com o carimbo tradicional ou distribui vários assets com um pincel.",
    use: "No modo Carimbo tradicional, escolha um token e clique. No modo Distribuir, selecione assets na biblioteca, pinte uma área e confirme a prévia; Escape cancela o gesto ou descarta a prévia.",
    settings: "O modo tradicional mantém escala, rotação, opacidade e variações. A distribuição oferece tamanho/densidade, escala, rotação, opacidade, espaçamento, probabilidade por asset, seed reproduzível e prevenção de sobreposição; cada gesto é uma operação de histórico.",
    layer: "Imagens e tokens.",
    troubleshooting: "Importe e selecione um asset antes de carimbar ou um ou mais assets para distribuir. A operação requer uma camada de imagens visível e desbloqueada; o limite do gesto ou do projeto cancela a inclusão inteira."
  },
  text: {
    purpose: "Cria anotações de texto editáveis que também aparecem na exportação.",
    use: "Clique no mapa ou use Novo texto; confirme a janela de texto para criar a anotação.",
    settings: "Na janela, configure conteúdo, fonte local, tamanho, largura, cor, alinhamento, linha de base, negrito, itálico e quebra.",
    layer: "Camada Texto. A ferramenta redireciona para uma camada visível e desbloqueada compatível.",
    troubleshooting: "A fonte escolhida é local ao sistema. Mostre/desbloqueie uma camada Texto ou crie outra camada compatível."
  }
});

export function getToolHelp(tool) {
  const help = toolHelp[tool];
  if (!help) return null;
  return {
    ...help,
    undo: tool === "pan"
      ? "Mover a câmera e ajustar o zoom não alteram o mapa e não entram no histórico."
      : "Alterações no mapa registradas no histórico podem ser desfeitas com Ctrl+Z e refeitas com Ctrl+Shift+Z."
  };
}
