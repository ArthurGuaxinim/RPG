# Testes do núcleo

## Comando

```powershell
Set-Location D:\CartographicCore
D:\CriadorDeMapas\tools\node\node.exe --test test/*.test.js
```

## Resultado

Execução final: 11 testes aprovados, 0 falhas.

Casos:

- geometria vazia;
- segmento degenerado;
- interseção;
- raio mais próximo;
- segmentos paralelos/colineares;
- origem sobre parede;
- ambiente vazio;
- parede isolada;
- canto;
- recinto fechado;
- múltiplos obstáculos;
- equivalência direta/índice;
- fallback do índice;
- limites do cache;
- entradas inválidas;
- comparação direta com `D:\CriadorDeMapas\wwwroot\src\geometry.js`.

## Equivalência com ATLAS

O teste importou diretamente os módulos originais do ATLAS e comparou:

- `segmentIntersection`;
- `visibilityPolygon`;
- disponibilidade direta/índice.

O conjunto observado passou dentro da tolerância numérica usada por cada teste.

Nenhum módulo ATLAS foi alterado durante o teste.
