# Atlas — Etapa 5.6

## Entrega e validação visual

A barra inferior agora usa uma faixa adaptativa mais compacta e teclas de atalho com menos espaçamento. Os atalhos continuam completos; o aviso de armazenamento local permanece visível em telas desktop largas e compactas.

| Viewport | Barra antes | Barra depois | Altura do mapa depois | Ganho |
|---|---:|---:|---:|---|
| 1.440 × 900 | 29 px | 23 px | 775 px | 6 px devolvidos ao mapa (redução de cerca de 21% na barra) |
| 900 × 700 | 29 px | 24,4 px | 573,6 px | 4,6 px devolvidos; aviso local mantido visível |

A regra anterior para larguras menores que 900 px escondia o aviso de armazenamento. A faixa atual mantém os atalhos e o aviso em linhas compactas; os textos e indicadores das teclas não ficam cortados nas medidas verificadas. As linhas do grid são atribuídas explicitamente ao painel opcional de progresso para que seu estado oculto não expanda o rodapé nem ocupe a área do mapa. O Canvas 2D continua sendo o renderizador de referência.

## Camada exclusiva de texto

O texto continua representado pelo objeto existente `type: "text"`, com posição, dimensões, rotação, opacidade, conteúdo, família e tamanho da fonte, cor, alinhamento, linha de base, negrito, itálico e quebra de linha. O sistema de camadas e a ordem global são reutilizados; não foi criado um subsistema paralelo nem alterada a versão do formato do projeto.

- Novos projetos criam uma camada `text` entre desenho e assets. Camadas `drawing` não aceitam mais textos.
- A política central da ferramenta prefere `text`, redireciona a partir de camadas incompatíveis e recusa camadas ocultas ou bloqueadas. O aviso de camada incompatível oferece a criação de outra camada textual quando necessário.
- Edição, seleção, movimentação, duplicação, exclusão, visibilidade, opacidade, ordem, bloqueio, histórico, JSON e exportação PNG continuam usando os mecanismos compartilhados de objetos e camadas.
- Projetos antigos sem camada textual recebem uma nova camada logo após cada camada de desenho que contenha textos. Os objetos são transferidos preservando IDs, posição, transformação, estilo e opacidade. A nova camada herda visibilidade, bloqueio e opacidade da origem. Projetos sem textos antigos também recebem a camada vazia obrigatória. A versão do projeto continua 1.
- Ao abrir, importar ou iniciar um projeto antigo, a aplicação informa quantas anotações foram migradas. Para um projeto salvo, o salvamento automático normal é agendado após a migração.
- A migração preserva a ordem global em relação às demais camadas e herda visibilidade/opacidade/bloqueio. Como o modelo anterior permitia intercalar textos e desenhos dentro da mesma camada, não é possível preservar essa ordem interna exata ao separar os tipos; a camada textual fica logo acima da camada de desenho de origem. Se um texto antigo se sobrepunha a objetos posteriores na mesma camada, a composição pode mudar. Essa limitação é anunciada e documentada, não se promete migração visualmente idêntica.

Os testes de regressão de modelo/política cobrem redirecionamento, recusa de camada bloqueada/oculta, possibilidade de criar camada quando não existe uma disponível, migração legada, ordem, estado da camada, salvar/reabrir, histórico e rejeição de mover texto para uma camada de desenho. O teste de exportação PNG existente verifica a presença de texto na camada dedicada. Na interface, a ferramenta redirecionou de `Desenho livre` para `Texto` e criou uma anotação; bloquear essa camada impediu a edição e apresentou a ação `Criar camada compatível`.

## Geometria vetorial e avaliação de SVG

### Três capacidades distintas

- **Geometria vetorial no modelo:** já existe para vários objetos. Pontos, dimensões, transformações, espessuras, estilos, atributos do texto e IDs das camadas são armazenados como dados editáveis, não como imagem achatada.
- **Camadas vetoriais de edição:** desenho, terreno/background, texto e oclusão armazenam objetos geométricos editáveis. Assets são rasterizados; iluminação e névoa possuem configurações/regiões geométricas, mas seus efeitos finais são compostos graficamente.
- **Exportação vetorial:** não decorre automaticamente das duas capacidades anteriores. PNG é atualmente a única exportação visual completa; renderiza o mapa inteiro independentemente de pan/zoom, usando mosaicos limitados.

### Inventário de exportabilidade

| Conteúdo | Representação atual | Candidato em SVG | Limitação de fidelidade / alternativa |
|---|---|---|---|
| Textos e anotações | Strings e atributos de fonte/estilo editáveis | `<text>` com transformações | Canvas e SVG podem diferir em shaping, linha de base, quebra de linha e fallback de fonte. As fontes são locais ao sistema; incorporá-las pode ser indisponível ou não permitido. Portabilidade exata exige rasterização ou fontes vetoriais com licença adequada. |
| Linhas, polilinhas, polígonos e pinceladas livres | Pontos/segmentos, estilos e transformações | `<path>`, `<polygon>` e `stroke` | Geometria sólida de borda dura é boa candidata. Pontos do pincel são geometria determinística, mas terminais, junções e antialiasing podem variar. |
| Paredes, portas e janelas | Segmentos geométricos e estado | Paths com traços e estilos tracejados | Cor/estado das aberturas são simples. As aberturas são calculadas por recorte geométrico; para fidelidade, seria necessário exportar os segmentos de parede resultantes, não apenas a linha original. |
| Terreno e strokes | Caminhos/pontos editáveis e parâmetros do pincel | Paths para traços sólidos de borda dura | Preenchimentos com padrões/texturas, desfoque do Canvas, bordas suaves e sobreposição dependem da composição Canvas; esses casos devem ser rasterizados. |
| Grades quadrada e hexagonal | Segmentos de linha gerados | Paths vetoriais | Boa candidata. Espessura, recorte e antialiasing ainda podem diferir entre Canvas e leitores SVG. |
| Alças de seleção, cursores e marcadores de ferramenta | Decorações de edição desenhadas no Canvas | Não são conteúdo do mapa | Excluir da exportação, como no caminho PNG sem elementos de edição. |
| Assets e objetos preenchidos com assets | Dados PNG incorporados, inclusive SVG/GIF importados previamente rasterizados | `<image>` raster inline com `data:` | Portátil quando incorporado, mas não vetorizado. Referências externas não são aceitáveis. Base64 aumenta o tamanho binário em cerca de um terço. |
| Padrões procedurais | Tiles/padrões pequenos gerados no Canvas | Padrão SVG ou tile raster incorporado | Recriar o padrão em SVG duplicaria a lógica e arriscaria divergência; incorporar o tile já gerado é a opção híbrida mais segura. |
| Gradientes de luz, tintura dia/noite, sombras projetadas e oclusão | Gradientes, polígonos de raios, composição `multiply`/`lighter` e desfoque Canvas | Gradientes, recortes, modos de mistura e filtros SVG são parcialmente possíveis | Suporte e ordem dos filtros/modos variam. Rasterizar luzes e sombras é a opção de maior fidelidade ao renderizador de referência. |
| Névoa automática/manual | Polígonos de região, máscaras RLE, pinceladas e redesenho de cena | Máscaras e clip paths para alguns casos | Máscaras em tiles e redesenho da cena sob a máscara não são uma simples sobreposição. Rasterizar a composição com névoa é mais seguro até haver serializer validado. |
| Transparência e opacidade de camada | Alfa por objeto e camada, com ordem global | `opacity` e grupos SVG | Opacidade em grupos isolados pode diferir da composição individual do Canvas; é preciso comparar pixels para validar equivalência. |
| Dimensões do mapa | Coordenadas inteiras em pixels CSS | `width`, `height` e `viewBox` do SVG | Dimensões pequenas e médias são naturais. Mapas enormes pressionam leitores, filtros, tamanho do XML, imagens incorporadas e editores, mesmo com paths compactos. |

### Alternativas e decisão

| Alternativa | Benefício | Custo e risco | Decisão |
|---|---|---|---|
| Manter o modelo e criar exportação SVG híbrida completa | Texto e geometria simples continuam selecionáveis em editores vetoriais; imagens incorporadas mantêm portabilidade | Esforço médio/alto (aproximadamente 1–3 semanas de engenharia para exportador completo e suíte de comparação). Exige ordem, objetos incompatíveis, recortes, fontes, modos de composição, névoa, texturas, mapas grandes e SVG seguro. Um PNG do mapa inteiro dentro do SVG seria portátil, mas não seria uma exportação vetorial significativa. | Adiar: não foi demonstrado um ponto de divisão que preserve a fidelidade sem alterar a composição do renderer. |
| Explicitar capacidades vetoriais nas camadas atuais | Esclarece o que é editável sem alterar dados do projeto | Baixo esforço, mas não adiciona exportação visual | A camada de texto agora é explícita. As geometrias existentes já identificam os demais objetos editáveis; evitar flags redundantes no schema de camadas. |
| Criar categoria genérica de camada vetorial | Poderia servir a novos caminhos e formas | Alto custo de compatibilidade: ferramentas, políticas, validação, histórico, interface, adaptador Pixi e migração teriam de diferenciar capacidade vetorial de tipo de objeto. Não resolve efeitos rasterizados. | Não criar nesta etapa; o modelo já armazena a geometria relevante. |
| Reestruturar modelo/renderer para SVG por objeto ou dupla renderização | Poderia unificar apresentação e exportação | Custo muito alto e amplo risco de regressão em Canvas, névoa, iluminação, undo e persistência | Não justificado por demanda observada ou fluxo de trabalho medido. |

Não foi criado nem entregue um protótipo de exportador SVG. Portanto, não há SVG gerado para comparação pixel a pixel com PNG, e este relatório não afirma que tal comparação ocorreu. O inventário é uma avaliação do modelo e do renderer. Um próximo experimento útil seria um serializer descartável de um cenário restrito (texto simples, paths de cor sólida e imagem incorporada), seguido de comparação do SVG rasterizado em navegadores/leitores suportados. Só então se deve definir o escopo de um exportador híbrido. PNG continua sendo a referência visual completa e de qualidade.

## Regressão, estabilidade e desempenho

- Suíte no navegador: **53/53 testes passaram** na execução final, após as alterações na camada textual, política, persistência e fixture.
- Texto em projeto novo continua renderizado e exportado pelo caminho atual do Canvas 2D.
- A fixture de teste PixiJS possui uma camada `text` explícita e continua verificando composição; PixiJS permanece experimental e não suporta texto.
- Altura da barra e ajuste dos textos foram conferidos em 1.440 × 900 e 900 × 700. No viewport menor, o aviso de dados locais permanece visível, ao contrário da regra responsiva anterior.
- Não houve alteração de dependências, CDN, serviços, renderer padrão ou cache regional de viewport.
- Não foi executado novo benchmark de estresse de assets/luzes especificamente nesta etapa. O relatório prévio de [estabilidade de memória de assets](./ASSET-MEMORY-STABILITY.md) contém a evidência controlada disponível: um ciclo de expulsão/redescodificação do cache foi reproduzido e corrigido, mas o evento original “Out of Memory” não foi reproduzido. Os arquivos originais não estão disponíveis; portanto, o incidente não é declarado ativo nem resolvido.

## Limitações antes da Etapa 6

| Limitação | Classificação | Justificativa e condição |
|---|---|---|
| Limite lógico de mapas de 100.000 px por lado; PNG testado progressivamente até 8.200 px em uma dimensão | **Pode aguardar** | O máximo lógico não é um tamanho prático de exportação validado. Não usar mapas enormes como critério de aceite da Etapa 6 sem que essa funcionalidade esteja no escopo. |
| PNG sem cancelamento e sem gravação direta em arquivo via stream | **Pode aguardar** | A exportação usa mosaicos limitados e informa progresso; cancelamento e streaming precisam de projeto próprio de UX/armazenamento. Tratar como requisito se houver foco em exportações longas. |
| Aproximações 2D de iluminação, visibilidade, sombras e contornos alfa | **Decisão de produto** | Não foi demonstrado defeito geral; decidir conforme escopo de realismo/precisão, não como correção de estabilidade. |
| Ausência de grafo topológico completo de paredes | **Decisão de produto** | Aberturas alinhadas e bloqueadores derivados de segmentos atendem ao comportamento atual. Criar grafo apenas se ferramentas futuras exigirem conectividade/edição topológica. |
| Névoa automática com máscara em grade de 8 px | **Pode aguardar** | Compromisso conhecido de precisão; aumentar resolução exige medições visuais e de memória para mapas-alvo reais. |
| Terreno como strokes vetoriais, sem rasterização por tiles, com apagador binário | **Decisão de produto** | A abordagem atual preserva edição vetorial. Rasterização por tiles e apagamento translúcido devem ser orientados por requisito. |
| Incidente anterior de Out of Memory; entrada exata indisponível | **Necessária antes da Etapa 6**, se o escopo envolver trabalho de memória intensiva | O ciclo de churn do cache foi reproduzido e corrigido; ciclos controlados de importação/renderização passaram. Não declarar o evento original resolvido. Se a Etapa 6 aumentar assets, cache decodificado, dimensões ou concorrência de exportação, primeiro reproduzir um projeto pesado representativo no navegador-alvo e coletar evidência de processo. Isso não bloqueia, por si só, desenvolvimento de funcionalidades sem relação com memória. |
| Inserção de texto e assets depende de camadas editáveis compatíveis | **Pode aguardar** | A compatibilidade de texto foi corrigida: a ferramenta redireciona para `text`, recusa camadas ocultas/bloqueadas e oferece uma camada compatível. A inserção de assets já informa itens ignorados, sem forçá-los silenciosamente a uma camada incompatível. Verificar ferramentas novas como parte de seus próprios testes. |
| Interface orientada a desktop; sem colaboração em tempo real | **Decisão de produto** | Não é bloqueio técnico para edição local desktop. |
| Execução local e dependências locais, sem Internet | **Decisão de produto** | É uma restrição positiva, não uma deficiência técnica; preservar e não adicionar CDN ou serviços remotos obrigatórios na Etapa 6. |

## Recomendação de prontidão

**Liberar a Etapa 6 para desenvolvimento controlado, sem declarar a estabilidade geral de memória aprovada.** As mudanças desta etapa passaram na suíte do navegador e devolveram de 4,6 a 6 px à área do mapa nas medidas verificadas. Não alteraram armazenamento de assets, iluminação, névoa ou renderer padrão. Os testes controlados anteriores indicam que o mecanismo conhecido de churn do cache não oscila mais, mas o caso histórico exato de Out of Memory continua sem confirmação. Se a Etapa 6 tocar memória de importação, assets, renderização ou exportação, reproduzir um projeto pesado representativo no navegador-alvo antes de considerar esse trabalho pronto; nos demais casos, manter o incidente como risco acompanhado, sem presumir falha atual.
