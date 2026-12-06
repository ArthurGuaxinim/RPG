# Benchmark geométrico

## Ambiente

- Node.js v22.23.4;
- Windows x64;
- execução síncrona;
- três repetições;
- mediana registrada.

## Cenários

| Cenário | Segmentos | Raios |
|---|---:|---:|
| Pequeno | 100 | 9.216 |
| Médio | 1.000 | 9.216 |
| Grande | 10.000 | 96 |

## Resultados registrados

| Cenário | Direto mediano | Índice mediano |
|---|---:|---:|
| Pequeno | 106,3 ms | 33,6 ms |
| Médio | 7.435,4 ms | 165,7 ms |
| Grande | 8.051,9 ms | 50,6 ms |

Os resultados são medições sintéticas deste ambiente. Não são garantia de FPS, latência física, uso de GPU ou desempenho universal.

O cenário médio/médio foi bem mais lento que o pequeno e o índice mostrou vantagem clara nos cenários executados. O cenário grande usa uma única origem para evitar tempo impraticável no método direto; não representa uma carga real de múltiplos jogadores/luzes.

## Interpretação

O índice é recomendado como opção otimizada em coleções grandes, mas o método sem índice permanece obrigatório como referência e fallback.
