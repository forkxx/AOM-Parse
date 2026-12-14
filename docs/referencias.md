# Referências e créditos

## Parsers de AoM Retold

| Projeto | Linguagem | Observações |
| --- | --- | --- |
| [jerkeeler/restoration](https://github.com/jerkeeler/restoration) | Go | O parser mais completo e mantido (usado pelo aomstats.io). Licença MIT. CLI com `parse`, `playback` e `rename`. Documentação interna excelente sobre o formato e sobre como depurar quebras de patch. |
| [erin-fitzpatric/next-aom-gg](https://github.com/erin-fitzpatric/next-aom-gg) (`src/server/recParser`) | TypeScript | Parser do aom.gg, escrito pelo Logg-y. |
| [Logg-y/retoldrecprocessor](https://github.com/Logg-y/retoldrecprocessor) | Python | Prova de conceito original que inspirou os dois acima. |

## Parsers de outros jogos (inspiração de produto e API)

| Projeto | Jogo | O que copiar |
| --- | --- | --- |
| [PBug90/w3gjs](https://github.com/PBug90/w3gjs) | Warcraft 3 | API de parser em TypeScript com eventos, modelo de "ações" e estatísticas de hotkeys |
| [wc3stats.com](https://wc3stats.com) | Warcraft 3 | Experiência de upload e página de replay |
| [aoc-mgz](https://github.com/happyleavesaoc/aoc-mgz) | AoE2 | Estrutura de pacote e tratamento de várias versões do jogo |

## APIs

- [LibreMatch wiki: endpoints da Relic Link](https://librematch.github.io/wiki/)
- [aomstats.io/api](https://aomstats.io/api)

## Licenças

O restoration é MIT. Se portarmos trechos dele para TypeScript, o aviso de copyright original precisa acompanhar o código portado (arquivo `NOTICE` ou cabeçalho do arquivo). A licença do próprio AOM Parse ainda não foi escolhida (veja o [roadmap](roadmap.md#questões-em-aberto)).
