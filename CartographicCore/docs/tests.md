# Testes do CartographicCore

## Comando

```powershell
Set-Location <raiz-do-repositorio>\CartographicCore
npm test
```

## Cobertura automatizada

- coleção vazia e segmentos degenerados;
- interseções, paralelismo, colinearidade e origem sobre parede;
- raio mais próximo e limite de distância;
- polígono de visibilidade em cenário vazio, parede, canto, recinto e obstáculos múltiplos;
- equivalência entre consulta direta e índice angular;
- fallback do índice ao atingir os limites;
- limite, invalidação e estatísticas do cache;
- entradas geométricas inválidas;
- normalização angular negativa e com múltiplas voltas;
- assinatura legada consumida pelo adaptador ATLAS;
- sincronização byte a byte dos módulos espelhados no ATLAS.

## Limite das verificações

Os testes automatizados não substituem smoke tests visuais no navegador. O build do COTV e a suíte de navegador do ATLAS precisam ser executados no ambiente de desenvolvimento. Não registrar resultados como aprovados sem executar os comandos correspondentes.
