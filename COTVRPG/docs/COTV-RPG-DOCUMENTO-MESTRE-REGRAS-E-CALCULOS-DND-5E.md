# COTV RPG — Documento Mestre de Regras, Fórmulas e Automação

**Versão do documento:** 1.0  
**Sistema-base:** Dungeons & Dragons 5ª edição (5e), regras clássicas de 2014  
**Uso:** Referência central para planejamento, modelagem de dados, implementação, testes e futuras automações da ficha, mesa, chat e ferramentas de campanha.

> Este documento é uma especificação de trabalho para o COTV RPG. Ele não é uma reprodução integral dos livros de D&D. Reúne fórmulas e regras-base, descreve dependências e define como o aplicativo deve lidar com cálculos, exceções, regras opcionais, overrides manuais e conteúdo que depende de uma característica específica. Quando uma regra depender de texto de classe, subclasse, magia, talento, item ou decisão do Mestre, isso deve ser configurado como dado/regra individual, e não inventado pelo motor genérico.

---

## 0. Escopo, versão e princípios

### 0.1 Versão de regras adotada

A base deste documento é **D&D 5e 2014** (5e clássica), com referência aberta principal ao SRD 5.1 e às Basic Rules 2014. Não misturar automaticamente com as revisões de 2024 (frequentemente chamadas 5.5/2024), One D&D ou regras de outros sistemas.

Se uma campanha optar por regras opcionais, erratas, suplementos, conteúdo de terceiros ou house rules, registrar a opção e sua fonte/versão. A opção pode ser ligada/desligada por campanha ou personagem, quando fizer sentido.

### 0.2 Objetivos do motor

- Centralizar cálculos; evitar fórmulas duplicadas em componentes visuais.
- Automatizar cálculos sempre que a regra e os dados forem conhecidos.
- Preservar edição manual sem obrigar o usuário a alternar um “modo automático/manual” global.
- Mostrar como um valor foi calculado, com dados, modificadores, fontes e resultado.
- Permitir ajustes, exceções, bônus temporários e regras personalizadas.
- Fazer valores derivados reagirem às alterações dos dados que os alimentam.
- Não aplicar efeitos irreversíveis (dano, cura, gasto de recurso, slots, descanso, condição) sem uma ação explícita do jogador/Mestre, exceto quando uma regra e a ação executada definirem claramente o comportamento.
- Manter o motor independente da UI, chat, Canvas/mapa, SignalR e persistência.
- Suportar mais de um personagem, campanhas, templates e futuramente multiclasse.

### 0.3 Classificação de regras

Todo cálculo/regra deve receber uma classificação:

- **BASE_2014:** regra padrão do sistema-base.
- **OPTIONAL_2014:** regra opcional/variante explicitamente identificada.
- **CLASS_FEATURE:** depende de classe/subclasse/característica.
- **SPELL_RULE:** depende da magia individual.
- **ITEM_RULE:** depende do equipamento/item.
- **FEAT_RULE:** depende de talento.
- **CAMPAIGN_HOUSE_RULE:** regra da campanha/Mestre.
- **CUSTOM:** regra personalizada criada no COTV.
- **UNCONFIRMED:** ainda não validada; não implementar como oficial.

Não fazer um cálculo baseado em regra não confirmada silenciosamente. Exibir aviso de regra pendente ou pedir configuração.

### 0.4 Terminologia

- **Score/Atributo:** valor numérico do atributo (STR, DEX, CON, INT, WIS, CHA).
- **Modifier/Modificador:** valor derivado do atributo.
- **PB:** bônus de proficiência (Proficiency Bonus).
- **DC/CD:** dificuldade ou Classe de Dificuldade.
- **Override:** valor manual que substitui temporariamente ou persistentemente um valor calculado.
- **Derived value:** valor derivado por fórmula.
- **Roll/rolagem:** resultado de dados e modificadores.
- **Resource/recurso:** quantidade com máximo, atual, tipo e regra de recuperação.
- **Effect/efeito:** bônus, penalidade, condição, duração, gatilho ou modificador ativo.

---
## 1. Atributos

### 1.1 Atributos primários

| Sigla | Nome | Usos mais comuns |
|---|---|---|
| STR | Força | Ataques corpo a corpo, carga, levantar/empurrar/arrastar, saltos |
| DEX | Destreza | Iniciativa, ataques à distância, CA, furtividade, acrobacia, prestidigitação |
| CON | Constituição | PV, salvaguardas de concentração, resistência física |
| INT | Inteligência | Arcana, História, Investigação, Natureza, Religião, conjuração de certas classes |
| WIS | Sabedoria | Percepção, intuição, medicina, sobrevivência, conjuração de certas classes |
| CHA | Carisma | Persuasão, atuação, intimidação, enganação, conjuração de certas classes |

### 1.2 Modificador de atributo

Fórmula geral para score de 1–30:

`modificador = floor((score - 10) / 2)`

| Score | Mod | Score | Mod | Score | Mod |
|---:|---:|---:|---:|---:|---:|
| 1 | -5 | 10–11 | +0 | 20–21 | +5 |
| 2–3 | -4 | 12–13 | +1 | 22–23 | +6 |
| 4–5 | -3 | 14–15 | +2 | 24–25 | +7 |
| 6–7 | -2 | 16–17 | +3 | 26–27 | +8 |
| 8–9 | -1 | 18–19 | +4 | 28–29 | +9 |
| 30 | +10 | | | | |

Valores acima de 20 ou até 30 são principalmente relevantes para criaturas/efeitos específicos. Personagens normalmente têm limites conforme as regras e conteúdo aplicado.

### 1.3 Atributo com alterações

Guardar separadamente:
- valor-base;
- aumentos permanentes;
- bônus/penalidades temporários;
- valor efetivo;
- modifier efetivo;
- fonte e duração de cada alteração.

Não somar bônus sem verificar se a regra altera score, modifier, limita score ou substitui um valor.

### 1.4 Teste de atributo

`d20 + modificador do atributo + modificadores aplicáveis`

O Mestre determina CD. A aplicação compara o total à CD; sucesso quando total ≥ CD, salvo regra que determine outra comparação.

---
## 2. Proficiência e bônus

### 2.1 Bônus de proficiência (PB)

| Nível de personagem | PB |
|---|---:|
| 1–4 | +2 |
| 5–8 | +3 |
| 9–12 | +4 |
| 13–16 | +5 |
| 17–20 | +6 |

Fórmula por nível: `PB = 2 + floor((nível - 1) / 4)` (para níveis 1–20).

PB não é somado duas vezes à mesma jogada. Fontes que duplicam PB normalmente são tratadas como **expertise** conforme regra específica.

### 2.2 Estados de proficiência

Cada proficiência (perícia, salvaguarda, arma, ferramenta, idioma ou categoria aplicável) deve ter estado:
- não proficiente;
- proficiente;
- expertise (PB dobrado);
- outra regra de bônus (configurável e identificada).

Cálculo padrão:
- Não proficiente: `0 PB`.
- Proficiente: `PB`.
- Expertise: `2 × PB`.
- Se regra específica permite triplicar PB: `3 × PB`, somente com essa fonte explícita.

Não somar PB normal e PB dobrado como se fossem duas proficiências; expertise substitui o PB daquela contribuição por 2×PB.

### 2.3 Bônus de proficiência aplicado

`contribuição de proficiência = PB × multiplicador de proficiência`

`total de teste = d20 + atributo + contribuição PB + outros modificadores`

---
## 3. Perícias (Skills)

### 3.1 Lista de perícias e atributos padrão

| Perícia | Atributo padrão |
|---|---|
| Acrobacia (Acrobatics) | DEX |
| Adestrar Animais (Animal Handling) | WIS |
| Arcanismo (Arcana) | INT |
| Atletismo (Athletics) | STR |
| Atuação (Performance) | CHA |
| Enganação (Deception) | CHA |
| Furtividade (Stealth) | DEX |
| História (History) | INT |
| Intuição (Insight) | WIS |
| Intimidação (Intimidation) | CHA |
| Investigação (Investigation) | INT |
| Medicina (Medicine) | WIS |
| Natureza (Nature) | INT |
| Percepção (Perception) | WIS |
| Persuasão (Persuasion) | CHA |
| Prestidigitação (Sleight of Hand) | DEX |
| Religião (Religion) | INT |
| Sobrevivência (Survival) | WIS |

### 3.2 Fórmula de perícia

`d20 + modifier do atributo associado + PB aplicável + modificadores situacionais`

Estados de proficiência: sem proficiência, proficiente, expertise, modificador customizado. O atributo associado deve ser configurável pelo Mestre para testes atípicos (ex.: Força (Intimidação)), sem criar outra perícia.

### 3.3 Testes passivos

`passivo = 10 + modificador total do teste`

- Vantagem: +5 ao passivo.
- Desvantagem: -5 ao passivo.
- Se possuir ambas, regra geral cancela uma à outra.

Aplicação típica: Percepção Passiva, mas não limitada a ela. Não inventar valores passivos para perícias que não estejam sendo usadas como passivo.

### 3.4 Perícias personalizadas

Permitir perícia personalizada com:
- nome;
- atributo associado;
- proficiência/expertise;
- bônus ou penalidade;
- passivo opcional;
- descrição;
- visibilidade (jogador/Mestre);
- regra/fonte;
- rolagem configurável.

---
## 4. Salvaguardas (Saving Throws)

### 4.1 Fórmula

`d20 + modifier do atributo + PB se proficiente + modificadores`

Se expertise, multiplicador de PB de acordo com a regra que concedeu. Não assumir expertise em salvaguardas.

### 4.2 Salvaguardas padrão

STR, DEX, CON, INT, WIS, CHA. Cada uma possui status de proficiência individual, normalmente concedido por classe, mas pode vir de outras fontes.

### 4.3 Salvaguarda contra efeito

- Identificar atributo exigido pelo efeito.
- Rolagem total.
- Comparar à CD.
- Registrar sucesso/falha.
- Aplicar o efeito previsto (evitar automatizar consequências sem descrição da regra).

### 4.4 Salvaguardas de morte

Ao estar com 0 PV e iniciar turno conforme regras, realizar d20:
- 10 ou mais: sucesso;
- 9 ou menos: falha;
- 3 sucessos: estabiliza;
- 3 falhas: morre;
- natural 1: conta como duas falhas;
- natural 20: recupera 1 PV.

Sucessos e falhas não precisam ser consecutivos. Reset/limpeza dos marcadores deve ocorrer conforme estado e regras, e ser rastreável. Dano recebido com 0 PV causa falha; crítico pode causar duas falhas. Dano igual ou superior ao máximo de PV pode provocar morte instantânea conforme regra de dano massivo. O aplicativo precisa distinguir resultado natural, quantidade de sucessos/falhas, estabilizado, morto e efeitos de dano subsequente.

---
## 5. Vantagem, desvantagem, rerrolagens e dados adicionais

### 5.1 Vantagem/desvantagem

- Vantagem: rolar 2d20 e escolher o maior.
- Desvantagem: rolar 2d20 e escolher o menor.
- Se ambas presentes: regra padrão cancela, rola 1d20.
- Não acumulam por padrão: várias fontes de vantagem ainda resultam em 2d20; idem desvantagem.

### 5.2 Resultado natural

Guardar o valor bruto de cada dado separadamente do total modificado. Natural 20/1 possuem regras especiais em ataque; não generalizar automaticamente para todos os testes.

### 5.3 Re-rolagem / substituição / dados extra

O Roll Engine deve suportar efeitos declarativos:
- rerrolar um dado (com condições como mínimo, máximo ou escolha);
- usar resultado alternativo;
- adicionar/remover dados;
- escolher maior/menor entre dados;
- trocar dado por valor fixo;
- aplicar dados adicionais em crítico;
- permitir escolha do jogador.

Não implementar texto de características como uma fórmula genérica. Cada efeito precisa de descrição, gatilho, limites, fonte e testes.

---
## 6. Iniciativa

### 6.1 Cálculo padrão

`iniciativa = d20 + modifier de DEX + modificadores aplicáveis`

A ficha pode exibir um bônus fixo de iniciativa, mas ao rolar deve mostrar o d20, DEX, bônus/penalidades e total. Vantagem/desvantagem, rerrolagem e bônus especiais são suportados se uma fonte os conceder.

### 6.2 Iniciativa passiva / fixa

Se um efeito ou configuração da campanha substituir a rolagem por valor fixo, manter o tipo de iniciativa e a fonte. Não confundir o bônus fixo com o total de uma rolagem.

---
## 7. Ataques

### 7.1 Ataque com arma corpo a corpo

Normalmente: `d20 + STR modifier + PB (se proficiente) + outros modificadores`.

### 7.2 Ataque à distância

Normalmente: `d20 + DEX modifier + PB (se proficiente) + outros modificadores`.

### 7.3 Armas finesse

Permitem escolher STR ou DEX. A escolha deve ficar associada ao ataque, e não deduzida sem opção.

### 7.4 Armas arremessadas

Usam o atributo conforme propriedade e regra da arma; armas corpo a corpo arremessadas normalmente mantêm STR, salvo finesse ou regra específica. O sistema deve ler propriedades da arma.

### 7.5 Ataques mágicos

`d20 + atributo de conjuração + PB + modificadores aplicáveis`

### 7.6 Ataques desarmados

A regra-base normalmente usa STR para ataque e dano; dano base padrão é 1 + STR, salvo características, itens ou efeitos que substituam.

### 7.7 Comparação com CA

- Total ≥ CA: acerto.
- Total < CA: erro.
- Natural 20 em ataque: acerto crítico.
- Natural 1 em ataque: erro automático.
- Outras regras podem modificar resultados.

O chat deve revelar: dados, dados escolhidos (se houver vantagem), modificador de atributo, PB, bônus adicionais, total, alvo/CA se conhecido e resultado. Não expor informação oculta do Mestre.

---
## 8. Dano, crítico, resistências e cura

### 8.1 Dano-base

Arma ou magia define dados de dano e tipos. `dado(s) + modificadores definidos pela fonte`. Não presumir que todo dano inclui atributo; cada ataque deve indicar se inclui STR/DEX, atributo mágico, bônus fixo ou outro.

### 8.2 Dano crítico

Regra padrão: dobrar os dados de dano do ataque crítico, não simplesmente o total numérico final. Dados adicionais associados ao ataque e características podem possuir regras próprias; registrar separadamente.

### 8.3 Resistência, vulnerabilidade, imunidade

- Resistência: reduzir dano do tipo correspondente à metade, arredondando para baixo, segundo regra.
- Vulnerabilidade: dobrar dano do tipo correspondente.
- Imunidade: dano daquele tipo é zero.
- Quando mais de uma resistência/vulnerabilidade/interação estiver presente, aplicar regras oficiais para combinações; não multiplicar/reduzir arbitrariamente. Resistência e vulnerabilidade simultâneas ao mesmo dano normalmente se cancelam.
- Dano de vários tipos deve ser calculado separadamente para cada tipo antes da aplicação, se a regra exigir.

### 8.4 PV e dano recebido

Aplicar na sequência correta: cálculo do dano, modificações por tipo/efeito, PV temporários, PV normais, condição 0 PV, morte instantânea quando aplicável. A UI deve permitir preview/confirmar dano e, se permitido, aplicar diretamente.

### 8.5 Cura

`dados de cura + modificadores previstos pela fonte`.
PV atuais após cura: não ultrapassar PV máximos normalmente. Exibir cura bruta, modificadores, cura efetiva e excesso descartado. PV temporários não são cura e seguem regras próprias.

### 8.6 PV máximos

- Nível 1: máximo do dado de vida da classe + CON.
- Níveis seguintes: dado de vida rolado ou valor fixo previsto + CON por nível.
- Mínimo de 1 PV ganho por nível.
- Constituição retroativa: alteração de modifier ajusta PV máximos como se o modifier atual valesse desde o nível 1; recalcular diferença por nível, não alterar PV atuais sem regra/decisão apropriada.
- Outros bônus: classes, talentos, itens, características e efeitos, cada um registrado.

### 8.7 PV atuais

São estado mutável, não mera fórmula. Acompanhar dano, cura, alterações manuais, máximo, evento e origem. Limitar curas normalmente ao máximo.

### 8.8 PV temporários

- Não somam com PV temporários novos por regra normal: jogador escolhe qual valor manter.
- Absorvem dano antes dos PV normais.
- Não são PV máximos nem cura.
- Não recuperam personagem inconsciente com 0 PV.
- Registrar origem, quantidade, data/duração se aplicável.

---
## 9. Classe de Armadura (CA)

### 9.1 Fórmulas-base

| Tipo | CA |
|---|---|
| Sem armadura | `10 + DEX` |
| Armadura leve | `valor da armadura + DEX` |
| Armadura média | `valor da armadura + min(DEX, +2)`; se DEX negativa, aplicar conforme regra de armadura |
| Armadura pesada | valor fixo da armadura; normalmente não soma DEX |
| Escudo | bônus do escudo, se equipado e usado |

Algumas características, itens e estilos de defesa definem fórmula alternativa (ex.: defesa sem armadura). Fórmulas alternativas não se somam: escolher a aplicável, depois somar modificadores permitidos.

### 9.2 CA final

`CA base selecionada + escudo permitido + modificadores/efeitos aplicáveis`

Mostrar breakdown: tipo de armadura, DEX aplicada/capada, escudo, bônus, penalidades e override.

### 9.3 Equipamento e proficiência

- Verificar proficiência com armadura.
- Penalidades/restrições de uso de armadura dependem das regras e da classe.
- Não inferir automaticamente proficiência de item apenas porque está equipado.

---
## 10. Deslocamento, movimento e exploração

### 10.1 Velocidades

Guardar velocidades base e tipos separados: caminhada, escalada, natação, voo e outras. A velocidade pode ser alterada por raça/espécie, classe, item, efeito, condição ou ambiente.

### 10.2 Modificadores

Terreno difícil normalmente consome movimento dobrado. Outras condições e efeitos podem reduzir, aumentar, negar ou substituir movimento. Não somar efeitos sem regra de stacking.

### 10.3 Movimento durante turno

Acompanhar movimento disponível, movimento consumido, movimento restante e escala/unidade de mapa. Permitir dividir movimento antes/depois de ações. Movimento no mapa é um recurso da sessão; ficha pode fornecer valores e conversões, mas o sistema de mesa deve aplicar regras de grid/escala da campanha.

### 10.4 Saltos

Salto longo com corrida (10 pés antes): distância em pés igual a STR score. Sem corrida: metade.

Salto alto com corrida (10 pés antes): altura em pés igual a 3 + STR modifier. Sem corrida: metade.

Saltos podem consumir movimento disponível. Situação, obstáculos e decisões do Mestre podem modificar.

### 10.5 Viagem e marcha forçada

Preparar suporte futuro para ritmo de viagem (rápido/normal/lento), distância por tempo, marcha forçada após tempo de viagem e salvaguardas/exaustão conforme regra. Não automatizar exaustão sem acompanhar tempo, ritmo, pausa e decisão contextual.

---
## 11. Capacidade de carga e equipamento

### 11.1 Capacidade padrão (2014)

- Carga: `STR × 15 lb`.
- Empurrar/arrastar/levantar: `STR × 30 lb`.
- Para criaturas acima de Médio, capacidade pode ser multiplicada conforme tamanho; para Minúsculo, regra de capacidade reduzida.

### 11.2 Encumbrance variante

Regra opcional; se ativada:
- acima de `STR × 5 lb`: sobrecarregado, velocidade reduzida em 10 pés;
- acima de `STR × 10 lb`: muito sobrecarregado, velocidade reduzida em 20 pés e desvantagem nos testes, ataques e salvaguardas de STR, DEX e CON.

### 11.3 Inventário

Cada item: nome, quantidade, peso unitário, peso total, equipado, categoria, propriedade, origem, valor, descrição, efeito mecânico e stackability.

`peso total = soma(quantidade × peso unitário)`.

Itens equipados podem contribuir para CA, ataque, dano, resistência, proficiências, atributos, movimento, recursos e outros cálculos. Os efeitos devem ser dados estruturados e rastreáveis.

---
## 12. Moedas e economia

### 12.1 Moedas e conversão

| Moeda | Equivalente em PO |
|---|---:|
| PC (cobre) | 0,01 PO |
| PP (prata) | 0,1 PO |
| PE (electrum) | 0,5 PO |
| PO (ouro) | 1 PO |
| PL (platina) | 10 PO |

Conversões: 10 PC = 1 PP; 10 PP = 1 PO; 2 PE = 1 PO; 10 PO = 1 PL; 100 PC = 1 PO; 50 PP = 1 PL.

### 12.2 Valor equivalente

`total em PO = PO + PP/10 + PE/2 + PC/100 + PL×10`.

Manter quantidades de moedas originais; conversão para valor equivalente não deve trocar moedas automaticamente. Futuro suporte: transações, compra, venda, desconto, transferência, divisão entre personagens e histórico.

---
## 13. Dados de Vida e descansos

### 13.1 Hit Dice por classe

Cada classe tem tipo de dado de vida (d6/d8/d10/d12 conforme classe). Multiclasse deve armazenar dados por classe, não apenas um tipo geral.

### 13.2 Dados de vida totais e disponíveis

`dados disponíveis = total - gastos`.

No descanso curto, jogador escolhe dados a gastar, um por vez ou em grupo. Para cada dado: rolar Hit Die + CON; recuperação mínima 0; aplicar cura sem exceder PV máximo. Permitir gastar mais dados depois de ver o resultado, de acordo com regra.

### 13.3 Descanso longo (2014)

Recupera PV perdidos conforme regra padrão e recupera dados de vida gastos em quantidade igual a metade do total de dados, arredondada para baixo, mínimo de 1. Não exceder total. Slot e recursos recuperam segundo classe/característica; configurar individualmente.

### 13.4 Descansos

Não aplicar efeitos por um simples clique de descanso sem uma confirmação da ação. Preparar resumo de recuperação, exibir recursos afetados, e permitir confirmação do jogador/Mestre. Respeitar regras da campanha e características.

---
## 14. Testes de morte, estabilização e morte instantânea

### 14.1 Death Saving Throw

D20 puro, sem atributo/proficiência normalmente:
- 10+ sucesso;
- 9- falha;
- natural 1 = duas falhas;
- natural 20 = recupera 1 PV;
- 3 sucessos = estabilizado;
- 3 falhas = morto.

Sucessos/falhas persistem entre rolagens até reset conforme regra. Se tomar dano com 0 PV, falha; crítico pode contar duas falhas. Dano massivo quando a quantidade de dano restante após chegar a 0 alcança o máximo de PV pode matar instantaneamente, conforme regra.

### 14.2 Estado do personagem

Modelar estados: consciente, inconsciente, 0 PV, estabilizado, morte, e outros estados que sejam consequência de regras/efeitos. Não conflitar condição de morte com estado de sessão ou desconexão.

---
## 15. Magias e conjuração

### 15.1 Atributo de conjuração

Definido por classe ou recurso. Não inferir automaticamente se o personagem possui classes distintas. Atributos clássicos por classe incluem INT, WIS ou CHA, conforme classe e características.

### 15.2 CD de magia

`CD = 8 + PB + modificador do atributo de conjuração + modificadores aplicáveis`

### 15.3 Ataque mágico

`ataque mágico = d20 + PB + modificador de conjuração + modificadores aplicáveis`

### 15.4 Dados de magia

Uma magia define dados, tipo de dano/cura, targets, área, salvaguarda, nível e escalonamento. Não presumir fórmula universal para dano de magia. A ficha deve suportar:
- ataque mágico;
- salvaguarda do alvo;
- dano ou cura;
- dano por turno;
- vários alvos;
- área de efeito;
- escalonamento por slot;
- duração;
- concentração;
- condições;
- efeitos sem rolagem.

### 15.5 Slots

Slots totais por nível derivam de classe, nível e regra de conjuração, não fórmula única. Separar slots totais, usados, disponíveis, tipo de sistema de magia, recuperações e fontes.

### 15.6 Magias conhecidas/preparadas

Representar regras de aprendizado/preparação individual por classe, incluindo limites, lista de magias, trocas permitidas e requisito de descanso. Não usar um único contador universal para todas as classes.

### 15.7 Upcasting

A magia pode possuir dados de escalonamento (por nível de slot ou níveis acima do base), e outras alterações. Configurar por magia. Ao escolher slot, mostrar fórmula e dados resultantes antes de rolar.

### 15.8 Componentes, ritual e armadura

V/S/M, materiais com custo ou consumo, foco, ritual e tempo. Personagem precisa ser proficiente com armadura usada para conjurar conforme regra-base. Verificar requisito e exibir alerta, sem bloquear a ação se a regra/campanha permitir override.

### 15.9 Concentração

Ao receber dano enquanto concentra:
`CD = max(10, floor(dano recebido / 2))`.
Realizar salvaguarda de CON: `d20 + CON + proficiência se aplicável + outros modificadores`. Normalmente não adiciona proficiência sem fonte. Cada fonte de dano pode exigir teste separado. Perda de concentração por incapacitação/morte e outra magia de concentração conforme regras. Registrar qual magia está concentrada, início, duração e eventos.

---
## 16. Progressão, XP, nível e multiclasse

### 16.1 XP (progressão padrão 2014)

| Nível | XP acumulado | PB |
|---:|---:|---:|
| 1 | 0 | +2 |
| 2 | 300 | +2 |
| 3 | 900 | +2 |
| 4 | 2.700 | +2 |
| 5 | 6.500 | +3 |
| 6 | 14.000 | +3 |
| 7 | 23.000 | +3 |
| 8 | 34.000 | +3 |
| 9 | 48.000 | +4 |
| 10 | 64.000 | +4 |
| 11 | 85.000 | +4 |
| 12 | 100.000 | +4 |
| 13 | 120.000 | +5 |
| 14 | 140.000 | +5 |
| 15 | 165.000 | +5 |
| 16 | 195.000 | +5 |
| 17 | 225.000 | +6 |
| 18 | 265.000 | +6 |
| 19 | 305.000 | +6 |
| 20 | 355.000 | +6 |

XP pode ser configurado como modo de progressão ou nível pode ser alterado manualmente por Mestre. XP não deve automaticamente conceder escolhas de nível, ASI, talentos ou características sem fluxo de confirmação.

### 16.2 ASI/Feats

Quando um recurso de classe permitir, jogador escolhe uma opção permitida. Alterações de atributos devem atualizar dependências. Talentos são dados e efeitos individuais; não assumir que todos aumentam atributo ou PB.

### 16.3 Multiclasse

Preparar estrutura com níveis por classe, total de níveis, PB baseado no nível total, Hit Dice por classe, recursos e proficiências. Slots combinados de spellcasting seguem a tabela de multiclass spellcaster e exceções (como Pact Magic) em vez de fórmula simples. Implementação futura deve ter tabela/regra oficial específica e testes.

---
## 17. Recursos, características, talentos e efeitos

### 17.1 Estrutura genérica de recurso

Cada recurso deve suportar:
- ID estável;
- nome;
- descrição;
- total/máximo;
- atual/disponível;
- quantidade gasta;
- unidade (uso, carga, ponto etc.);
- regra de recuperação;
- gatilho (descanso curto, longo, turno, dia, evento, manual);
- reset/recuperação parcial;
- rolagem opcional;
- fórmula/ação opcional;
- duração/condição;
- fonte (classe, subclasse, magia, item, talento, custom);
- edição manual;
- histórico de consumo/recuperação;
- visibilidade.

### 17.2 Características, talentos, traços

Uma característica pode ser texto puro ou efeito mecânico. Não tentar inferir fórmula a partir de descrição em linguagem natural. Para automação, registrar efeito estruturado: tipo, alvo, gatilho, condição, modificador, duração, limite, ação de ativação, recuperação e fonte.

### 17.3 Condições e status

A ficha precisa suportar condições padrão de 5e 2014 (cego, encantado, surdo, assustado, agarrado, incapacitado, invisível, paralisado, petrificado, envenenado, caído, contido, atordoado, inconsciente e exaustão), com efeitos descritos. Condições não são sempre valores numéricos: podem restringir ação, movimento, visão, ataques ou estados. Exaustão 2014 possui seis níveis cumulativos e não deve usar a escala 2024.

### 17.4 Efeitos temporários

Suporte futuro a duração por turnos/rodadas/minutos, contagem de turnos, fonte, stack rules, concentração e expiração. Efeito expirar não deve ser confundido com recurso gasto ou item removido.

---
## 18. Rolagens universais e chat

### 18.1 Modelo de rolagem

Cada evento de rolagem deve possuir dados estruturados:
- ID e horário;
- jogador/personagem;
- campanha;
- tipo de rolagem;
- expressão dos dados (ex.: 2d20, 1d8+3);
- valores individuais dos dados;
- dados selecionados/descartados;
- atributo;
- modificador de atributo;
- PB e multiplicador;
- bônus/penalidades por fonte;
- vantagem/desvantagem;
- resultado total;
- DC/CA alvo, quando conhecido;
- sucesso/falha/acerto/crítico;
- dano/cura, tipo e resultado;
- aplicação de efeitos;
- referência da regra;
- detalhes públicos e privados.

### 18.2 Expressões de dados

Parser futuro deve suportar `NdM`, soma/subtração, bônus, múltiplos grupos, dados adicionais, escolha de dados, rerrolagem e condições, sem avaliar texto arbitrário/código. Validar limite de dados e faces para impedir abuso.

### 18.3 Exibição no chat

Mostrar resultado legível; ao passar mouse/abrir detalhe, explicar a composição completa: dados rolados, cada face, dados descartados, atributo, PB, bônus, penalidades, total, alvo e resultado. No chat da campanha, respeitar visibilidade (público, Mestre, jogador específico) e não revelar DC, bônus oculto ou conteúdo secreto sem permissão.

### 18.4 Rolagens customizadas

Permitir rolagem personalizada, salvando expressão, nome, descrição, modificadores, fontes, regras e visibilidade. A mesma Roll Engine deve ser usada por atributos, perícias, ataques, magias, recursos e ações de campanha.

---
## 19. Descansos e recuperação de recursos

Recuperação precisa ser por recurso e regra, não um reset geral.

Configuração possível:
- nunca recupera automaticamente;
- descanso curto;
- descanso longo;
- início/fim do turno;
- início/fim de combate;
- tempo definido (minutos/horas/dias);
- evento específico;
- manual;
- regra customizada.

Descanso curto e longo devem apresentar resumo antes de aplicar: PV, Hit Dice, slots, recursos, condições, efeitos e itens afetados. Permitir confirmação, recusa e ajustes. Respeitar regras individuais de classe e características.

---
## 20. Cálculos de exploração, ambiente e situações especiais

### 20.1 Dano ambiental

Suportar dano por tipos e regras configuráveis (queda, fogo, frio, ácido, afogamento, sufocamento, armadilhas, perigos etc.). Cada fonte determina dados, tipo, salvaguarda, resistência, sucesso, dano, duração e aplicação. Não criar fórmula genérica sem fonte.

### 20.2 Queda

D&D 5e 2014: regra padrão de dano de queda é 1d6 por cada 10 pés caídos, máximo 20d6, e a criatura termina prone/caída salvo exceção. Implementar com conversão de altura, teto e overrides da campanha. Verificar regras adicionais antes de aplicar automaticamente.

### 20.3 Visibilidade, obscurecimento e percepção

Suportar efeitos de visão e ambiente: obscurecimento leve/pesado, luz, visão no escuro, sentidos especiais, cobertura e regras específicas. Não calcular Percepção somente com número se situação de visão/audição afetar o teste.

### 20.4 Viagem

Preparar cálculo de ritmo, tempo e distância, marchas forçadas, descanso, exaustão e consumo de recursos. Aplicar exaustão por regra/tempo registrado e confirmação quando o resultado depender de decisão do Mestre.

---
## 21. Dependências: mapa de valores

| Valor alterado | Dependências comuns |
|---|---|
| STR | Atletismo, ataque/dano de armas STR, carga, levantar/empurrar/arrastar, salto, custom checks |
| DEX | CA, iniciativa, ataques à distância, finesse quando escolhida, perícias DEX, passivos relacionados |
| CON | PV máximos por nível, salvaguardas CON, concentração, custom checks |
| INT | Perícias INT, ataque/CD de classes que usam INT, custom checks |
| WIS | Perícias WIS, percepção passiva, ataque/CD de classes que usam WIS, custom checks |
| CHA | Perícias CHA, ataque/CD de classes que usam CHA, custom checks |
| PB | ataques proficientes, perícias, salvaguardas, ataques mágicos, CDs, recursos que usam PB, escala de classe |
| Nível total | PB, XP, recursos, características, progressão, hit dice e slots conforme classes |
| Classe/nível por classe | hit dice, proficiências, recursos, spellcasting, ataques/features, slots e características |
| Armadura/equipamento | CA, bônus, penalidades, velocidade, proficiência/restrições, peso, ataques e efeitos |
| Condição | ataques, salvaguardas, testes, velocidade, ações, concentração, sentidos e outros conforme descrição |
| Efeito temporário | somente valores/ações definidos no efeito, com duração, stacking e fonte |
| Magia/slot escolhido | slot gasto, escalonamento, dados, alcance, alvo, duração, efeito e recursos |
| PV/estado | inconsciente, morte, estabilização, testes de morte, recursos ou condições relacionados |
| Recursos | disponíveis, ações habilitadas, recuperações, usos de característica e rolagens |
| Inventário/peso | carga, sobrecarga, velocidade, CA/ataques se itens/equipamento alterarem |

Este mapa é orientativo. Dependências exatas devem vir da regra/fonte aplicada.

---
## 22. Overrides manuais e coexistência com cálculo automático

### 22.1 Princípio

Não criar um modo geral “automático ou manual”. Cada valor pode ser calculado e, se necessário, receber override manual.

### 22.2 Modelo sugerido para valor derivado

- `baseValue`
- `computedValue`
- `overrideValue` (nullable)
- `effectiveValue` (override quando presente, senão computed)
- `overrideReason` (opcional)
- `overrideSource` (manual, Mestre, house rule, item etc.)
- `calculationBreakdown`
- `lastCalculatedAt` ou identificador de revisão de dados (quando útil)

### 22.3 Regras de override

- Override não destrói os dados-base nem o resultado calculado.
- UI mostra claramente valor manual aplicado e opção para limpar override/retornar ao cálculo.
- Ao mudar dados de base, atualizar computedValue mesmo quando override está ativo.
- Aplicar overrides em valor final ou etapa específica conforme regra; definir isso explicitamente.
- Overrides podem ser temporários, persistentes, campanha ou personagem, com escopo definido.
- Nunca aplicar duas vezes o mesmo bônus.
- Não confundir editar a ficha (score base) com sobrescrever um derivado (ex.: CA manual).

---
## 23. Engine e arquitetura sugeridas

### 23.1 Módulos independentes

1. **Character Data/Schema:** atributos, classe, nível, raça/espécie, proficiências, itens, magias, recursos.
2. **Rule Registry:** versão 2014, variantes, house rules, regras por campanha, fontes.
3. **Modifier Engine:** coleta e resolve bônus, penalidades, stacking, condições, efeitos.
4. **Roll Engine:** dados, vantagem, desvantagem, rerrolagens, dados extra, seleção.
5. **Ability/Skill Engine:** atributos, perícias, salvaguardas, passivos.
6. **Combat Engine:** ataques, acerto, crítico, dano, resistências, cura, PV, condições.
7. **Spell Engine:** ataque/CD, slot, upcasting, alvo, efeito, duração, concentração.
8. **Resource Engine:** usos, consumo, recuperação, descansos.
9. **Progression Engine:** XP, nível, PB, classe, multiclasse, escolha de level-up.
10. **Equipment Engine:** equipamento, CA, peso, ataques, efeitos.
11. **Movement/Exploration Engine:** velocidades, movimento, carga, salto, viagem, ambiente.
12. **Presentation/Breakdown:** exibe os dados e fontes sem executar regras.

### 23.2 Requisitos técnicos

- Funções determinísticas para cálculos que não dependem de rolagem.
- Aleatoriedade isolada, testável e com possibilidade de mock em testes.
- UI React não contém fórmulas de regras.
- Engine recebe dados e retorna resultado estruturado; não salva por conta própria.
- Persistência/eventos separados da execução da regra.
- Usar identificadores estáveis de efeito, item, recurso, magia e regra.
- Evitar recomputação desnecessária; dependências explícitas e cache somente quando seguro.
- Versionar o schema da ficha e migrações de dados.
- Garantir que dados de personagens antigos não sejam perdidos ao adicionar campos.
- Evitar lógica duplicada entre ficha, chat, sessão e mapa.

---
## 24. Contrato de resultado de cálculo

Todos os cálculos devem devolver uma estrutura semelhante (conceitual, não código definitivo):

- `calculationId`
- `ruleVersion`
- `calculationType`
- `formula`
- `diceRolls[]`
- `selectedDice[]`
- `discardedDice[]`
- `baseValue`
- `attributeContribution`
- `proficiencyContribution`
- `otherModifiers[]` (valor, nome, origem, condição, duração)
- `total`
- `targetNumber` (opcional)
- `outcome` (success/failure/hit/miss/critical/etc.)
- `effects[]` (propostos ou aplicados)
- `manualOverride`
- `warnings[]`
- `visibility`

Não mostrar apenas o resultado final quando o usuário precisar entender a rolagem. A ficha e o chat devem consumir o mesmo resultado estruturado.

---
## 25. Automação com confirmação e segurança de dados

### 25.1 Ações de estado

Separar rolar de aplicar. Exemplo: rolar dano pode gerar resultado; aplicar dano ao alvo é uma ação separada ou um fluxo de confirmação, exceto se o jogador tiver escolhido explicitamente uma ação de aplicação automática.

### 25.2 Permissões

- Jogador: edita dados autorizados da própria ficha, realiza rolagens e aplica recursos conforme permissões da campanha.
- Mestre: pode ver/editar dados de campanha e fichas conforme permissões; alterar valores, efeitos e regras de campanha.
- Dados secretos: não revelar DC, notas privadas, rolagens secretas, características ocultas ou resultados do Mestre para jogadores sem permissão.
- Rolagens no chat devem obedecer visibilidade selecionada.

### 25.3 Log

Registrar ações importantes: gasto de slot, recurso, dados de vida, descanso, dano, cura, condição, alteração manual e override. Histórico deve indicar quem, quando, personagem, valor anterior, valor novo e motivo/fonte quando disponível.

---
## 26. Testes e critérios de aceitação do futuro motor

### 26.1 Testes unitários matemáticos

Criar testes para:
- score 1, 8, 9, 10, 11, 12, 20, 21, 30;
- PB em níveis 1, 4, 5, 8, 9, 12, 13, 16, 17, 20;
- proficiência 0×, 1×, 2× PB;
- cada perícia com atributo default e custom;
- salvaguardas proficientes/não proficientes;
- vantagem, desvantagem, ambas e fontes múltiplas;
- passivo +5/-5;
- ataque natural 1/20;
- crítico com dados dobrados;
- resistência/vulnerabilidade/imunidade;
- PV de nível 1 e níveis seguintes;
- ajuste retroativo CON;
- cura limitada ao máximo;
- PV temporários e dano;
- death saves natural 1, natural 20, 3 successes, 3 failures;
- concentração CD mínima 10 e dano elevado;
- CA por armadura, DEX capped e escudo;
- carga, variante de sobrecarga;
- saltos com e sem corrida;
- moedas e equivalências;
- recursos com diferentes recuperações;
- descanso curto/longo;
- slot/upcast com dados de magia de exemplo;
- multiclasse (quando implementado) e dados de vida separados.

### 26.2 Testes de integração

- Alterar atributo atualiza os derivados relevantes.
- Alterar nível atualiza PB e derivados sem apagar overrides.
- Equipar/remover item atualiza CA/ataque/carga e os derivados.
- Aplicar/expirar efeito atualiza somente cálculos afetados.
- Rolar no chat exibe breakdown igual à ficha.
- Reabrir ficha preserva dados, recursos, overrides, dados gastos e rolagens relevantes.
- Descanso mostra preview e recupera apenas o que configurado.
- Multijogador respeita permissões e estado compartilhado.

### 26.3 Testes de regressão COTV

Toda etapa de engine deve testar também: login, campanhas, membros, chat, SignalR, ficha, abas, recursos, magias, ataques, mapa, tokens, sidebar, janela flutuante, persistência e launcher. Não alterar ATLAS nesta trilha.

---
## 27. Ordem de implementação sugerida

Implementar por etapas pequenas, cada uma com testes e relatório:


### Fase A — Auditoria e modelagem
1. Auditar schema atual de ficha, ataques, magias, recursos, inventário, atributos, overrides e persistência.
2. Criar schema/formato de regra e modifier sem mudar a interface.
3. Definir fonte/versão por campanha e defaults.
4. Criar catálogo de dependências e teste de dados antigos.

### Fase B — Núcleo de cálculos
5. Atributos, modifiers, PB e nível.
6. Perícias, salvaguardas e passivos.
7. Roll Engine com d20, vantagem/desvantagem e breakdown.
8. Iniciativa e ataques básicos.

### Fase C — Combate e vida
9. Dano, crítico, tipos de dano, resistências, vulnerabilidades e imunidades.
10. CA, equipamento e escudo.
11. PV máximos/atuais/temporários, cura, dano, testes contra morte.
12. Dados de vida e descansos.

### Fase D — Magias
13. Atributo de conjuração, ataque mágico e CD.
14. Slots, spell lists, preparados/conhecidos e recursos.
15. Dados de dano/cura, upcasting, salvaguardas, duração e concentração.
16. efeitos de magia e automações por magia individual.

### Fase E — Progressão e conteúdo
17. XP, níveis, PB e fluxo de level-up.
18. Classes, subclasses, recursos, progressões e características.
19. Talentos, itens e efeitos.
20. Multiclasse e slots combinados.

### Fase F — Exploração e integração
21. Carga, inventário e moedas.
22. Deslocamento, terreno, salto, viagem e perigos.
23. Condições, exaustão e efeitos temporários.
24. Integração com mesa, mapa, chat, recursos e permissões.

**Não avançar automaticamente de fase.** Após cada fase, relatório de arquivos alterados, decisões, builds, testes, limitações e pendências para aprovação.

---
## 28. Catálogo de cálculos — checklist de cobertura

### Atributos e testes
- [ ] Score e modifier dos seis atributos
- [ ] Alterações temporárias/permanentes
- [ ] Testes de atributo
- [ ] Testes de perícia
- [ ] Testes personalizados
- [ ] Perícias default/custom
- [ ] Proficiente/expertise
- [ ] Salvaguardas
- [ ] Vantagem/desvantagem
- [ ] Passivos
- [ ] Iniciativa

### Combate
- [ ] Ataques corpo a corpo
- [ ] Ataques à distância
- [ ] Finesse e escolha de atributo
- [ ] Arremesso
- [ ] Ataques desarmados
- [ ] Ataques mágicos
- [ ] CA
- [ ] Acerto/erro/crítico
- [ ] Dados de dano
- [ ] Crítico
- [ ] Dano adicional
- [ ] Tipo de dano
- [ ] Resistência
- [ ] Vulnerabilidade
- [ ] Imunidade
- [ ] Cura
- [ ] PV máximos
- [ ] PV atuais
- [ ] PV temporários
- [ ] Dano massivo
- [ ] Testes contra morte
- [ ] Concentração
- [ ] Condições de combate
- [ ] Ações, ações bônus, reações, ataques de oportunidade

### Magias
- [ ] Atributo de conjuração
- [ ] CD
- [ ] Ataque mágico
- [ ] Slots por nível
- [ ] Slots usados/disponíveis
- [ ] Spellcasting e Pact Magic separados
- [ ] Magias conhecidas/preparadas
- [ ] Truques
- [ ] Upcast
- [ ] Dano
- [ ] Cura
- [ ] Salvaguarda de alvo
- [ ] Área e múltiplos alvos
- [ ] Duração
- [ ] Concentração
- [ ] Componentes V/S/M
- [ ] Material com custo/consumo
- [ ] Ritual
- [ ] Tempo de conjuração
- [ ] Alcance
- [ ] Efeitos por turno
- [ ] Condições aplicadas/removidas

### Personagem e progressão
- [ ] XP
- [ ] Nível
- [ ] PB
- [ ] Level-up
- [ ] ASI
- [ ] Talento
- [ ] Recursos de classe
- [ ] Recuperação de recursos
- [ ] Dados de vida por classe
- [ ] Multiclasse
- [ ] Características
- [ ] Expertise
- [ ] Proficiências
- [ ] Condições
- [ ] Exaustão

### Equipamento/exploração
- [ ] CA por armadura
- [ ] CA alternativa
- [ ] Escudo
- [ ] Proficiência com armadura
- [ ] Penalidades
- [ ] Ataques/efeitos de itens
- [ ] Peso
- [ ] Carga
- [ ] Sobrecarga opcional
- [ ] Empurrar/arrastar/levantar
- [ ] Deslocamentos por tipo
- [ ] Movimento restante
- [ ] Terreno difícil
- [ ] Saltos
- [ ] Ritmo de viagem
- [ ] Marcha forçada
- [ ] Dano ambiental
- [ ] Queda
- [ ] Moedas
- [ ] Compra/venda/transação

### Dados, chat, efeitos e estado
- [ ] Parser seguro de expressão de dados
- [ ] Roll breakdown
- [ ] Dados descartados
- [ ] Dados adicionais
- [ ] Rerrolagem
- [ ] Resultado natural
- [ ] DC/CA e sucesso
- [ ] Rolagens públicas/privadas
- [ ] Histórico
- [ ] Recursos
- [ ] Descanso curto/longo
- [ ] Duração de efeitos
- [ ] Stacking
- [ ] Condições
- [ ] Overrides
- [ ] Fontes/regras
- [ ] Permissões

---
## 29. Pendências que exigem catálogo de conteúdo, não fórmula genérica

Estas áreas precisam ser levantadas individualmente antes de automatizar com precisão:
- Tabela completa de progressão de cada classe e subclasse.
- Cada característica de classe/subclasse, seus usos, gatilhos, recursos e recuperação.
- Todos os talentos e efeitos.
- Cada magia e seus dados, escalonamentos, alvos, áreas, condições e efeitos.
- Armas e propriedades, incluindo exceções.
- Armaduras, escudos e itens mágicos que alteram cálculos.
- Multiclasse e regras de slots combinados.
- Regras opcionais e variantes adotadas pela campanha.
- House rules do Mestre.

A fonte do conteúdo precisa ser compatível com os direitos de uso e com a versão da campanha. O SRD não contém todos os materiais publicados de D&D.

---
## 30. Diretrizes para implementação no COTV RPG

1. **Não começar por uma fórmula isolada dentro da UI.** Implementar a lógica no motor independente.
2. **Não presumir dados.** Se falta classe, atributo de conjuração, proficiência, arma, alvo, tipo de dano ou regra, pedir configuração ou indicar incompleto.
3. **Não sobrescrever manualmente valores-base.** Computed e override coexistem.
4. **Sempre fornecer breakdown.** A rolagem no chat e ficha deve explicar total.
5. **Automatizar com segurança.** Rolar é diferente de aplicar dano/gastar recurso/alterar condição.
6. **Persistência compatível.** Preservar fichas antigas e migração de schema.
7. **Testes primeiro.** Fórmulas com casos de fronteira e testes determinísticos.
8. **Versão de regra explícita.** 2014 clássico como padrão, regras alternativas identificadas.
9. **Multiplayer e permissões.** Estado compartilhado precisa de validação de servidor e autorização.
10. **Não mexer no ATLAS.** O editor de mapas permanece fora desta implementação. CartographicCore também permanece independente até autorização específica.
11. **Etapas curtas.** Uma etapa por vez, revisão do relatório e aprovação antes da próxima.
12. **Manter manual editável.** Usuário e Mestre podem ajustar valores, respeitando permissões e deixando claro o override.

---
## 31. Glossário de abreviações

| Abreviação | Significado |
|---|---|
| AC / CA | Armor Class / Classe de Armadura |
| PB | Proficiency Bonus / Bônus de Proficiência |
| DC / CD | Difficulty Class / Classe de Dificuldade |
| HP / PV | Hit Points / Pontos de Vida |
| HD | Hit Dice / Dados de Vida |
| ASI | Ability Score Improvement / Aumento de Atributo |
| STR | Força |
| DEX | Destreza |
| CON | Constituição |
| INT | Inteligência |
| WIS | Sabedoria |
| CHA | Carisma |
| XP | Experience Points / Pontos de Experiência |
| NPC | Personagem não jogador |
| DM/GM | Dungeon Master / Game Master / Mestre |
| RAW | Regras conforme escritas |
| RAI | Intenção das regras |
| SRD | System Reference Document |
| Override | Substituição manual de valor calculado |
| Upcast | Conjuração de magia em slot de nível superior ao básico |

---
## 32. Referências e fontes

**Fontes principais abertas usadas como referência de regras:**

- D&D Beyond — Basic Rules 2014, Using Ability Scores: https://www.dndbeyond.com/sources/dnd/basic-rules-2014/using-ability-scores
- D&D Beyond — Basic Rules 2014, Combat: https://www.dndbeyond.com/sources/dnd/basic-rules-2014/combat
- D&D Beyond — Basic Rules 2014, Classes: https://www.dndbeyond.com/sources/dnd/basic-rules-2014/classes
- D&D Beyond — Basic Rules 2014, Equipment: https://www.dndbeyond.com/sources/dnd/basic-rules-2014/equipment
- D&D Beyond — Basic Rules 2014, Adventuring: https://www.dndbeyond.com/sources/dnd/basic-rules-2014/adventuring
- D&D Beyond — Basic Rules 2014, Step-by-Step Characters: https://www.dndbeyond.com/sources/dnd/basic-rules-2014/step-by-step-characters
- Wizards of the Coast / D&D Beyond — SRD 5.1 (PDF): https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1.pdf

O SRD 5.1 está sob Creative Commons Attribution 4.0. Se conteúdo do SRD for incorporado ao projeto, incluir a atribuição exigida pela licença. O SRD não equivale ao conjunto completo de livros de D&D e não cobre todos os recursos, subclasses, talentos, magias, itens e opções publicados.

**Atribuição do SRD 5.1, caso conteúdo licenciado do SRD seja incorporado:**

> This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.

---
## 33. Registro de decisões futuras

Preencher e manter este quadro quando o desenvolvimento decidir algo que não está determinado pela regra-base:

| Decisão | Valor adotado | Campanha/global | Fonte/justificativa | Data |
|---|---|---|---|
| Versão principal | D&D 5e 2014 | Global (base) | — |
| Variante de carga | A definir / desativada inicialmente | Campanha | — |
| Progressão de nível | XP ou milestones | Campanha | — |
| Rolagem de HP ao subir nível | Rolagem ou valor fixo | Personagem/campanha | — |
| Multiclasse | Planejada, não implementada inicialmente | Global/campanha | — |
| House rules | Catalogar individualmente | Campanha | — |
| Overrides | Permitidos com breakdown | Ficha/campanha | — |
| Automação de aplicação | Confirmar antes de aplicar dano/cura/gasto, salvo fluxo explícito | Global | — |

---
## 34. Estado deste documento

Este documento deve ser tratado como **base de planejamento e referência**, não como autorização para implementar todos os itens de uma só vez.

A cada futura implementação:
1. Identificar o cálculo ou grupo de cálculos que será implementado.
2. Confirmar fórmula e versão de regra neste documento.
3. Registrar exceções, classe/magia/item e regra opcional.
4. Atualizar este documento somente após revisão e decisão explícita.
5. Implementar em etapa pequena.
6. Testar matemática, integração, persistência, UI e multiplayer.
7. Entregar relatório de alterações, testes, limitações e próximos passos.

**ATLAS e CartographicCore estão fora do escopo deste documento e não devem ser modificados durante a implementação dos sistemas de ficha do COTV RPG sem solicitação específica.**
