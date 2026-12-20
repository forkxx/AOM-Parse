# AOM Parse

Analisador de replays de **Age of Mythology: Retold** (`.mythrec`) focado na **estrutura de comandos** de cada jogador: o que foi feito, quando, com quais unidades e, principalmente, **como** foi feito (atalhos, grupos de controle, filas, ritmo de ações). A ideia é oferecer para AoM Retold o que o [w3gjs](https://github.com/PBug90/w3gjs) e o [wc3stats](https://wc3stats.com) oferecem para Warcraft 3.

> Status: o parser já descompacta o replay, lê o cabeçalho e **decodifica o log de comandos**. O site tem a aba **SMURF DETECTOR**, que compara os hábitos de contas diferentes. Veja o [roadmap](docs/roadmap.md).

## O que o projeto vai fazer

1. **Receber replays** de duas formas:
   - upload manual de um ou mais arquivos `.mythrec` (ou `.mythrec.gz`) direto no site;
   - um **perfil** do [aomstats.io](https://aomstats.io) ou do [aom.gg](https://aom.gg): o sistema junta as partidas das duas fontes (aomstats e World's Edge, a API oficial que o aom.gg usa), lê os replays mais recentes e monta o perfil do jogador (heatmap de hotkeys, hábitos de comando e cartão em PNG nos formatos stories, 1:1 e 16:9).
2. **Decodificar todos os comandos** de cada replay (treinar, construir, pesquisar, mover, atacar, poderes divinos, grupos de controle, filas, etc.), com tempo de jogo, jogador e unidades selecionadas.
3. **Analisar o uso de atalhos (hotkeys)**: grupos de controle, frequência de troca de seleção, comandos emitidos sem selecionar a construção, enfileiramento em lote, ações por minuto efetivas (eAPM) e padrões por jogador.
4. **Comparar replays** do mesmo jogador ao longo do tempo e contra outros jogadores.

## Uma ressalva importante sobre hotkeys

O replay de AoM Retold **não grava teclas pressionadas**. Como em quase todo RTS com simulação em lockstep, ele grava os **comandos de jogo** que chegam à simulação. Uma hotkey só aparece no replay pelo efeito que ela causa (por exemplo, um comando `changeControlGroup` ou um `train` emitido para uma construção). Por isso, a análise de hotkeys é feita por **inferência**, e o projeto vai deixar claro, para cada métrica, o que é medido diretamente e o que é estimado. Os detalhes estão em [docs/hotkeys.md](docs/hotkeys.md).

## Documentação

| Documento | Conteúdo |
| --- | --- |
| [docs/arquitetura.md](docs/arquitetura.md) | Stack escolhida, módulos, fluxo de dados e trade-offs |
| [docs/formato-mythrec.md](docs/formato-mythrec.md) | O que se sabe publicamente sobre o formato `.mythrec` |
| [docs/hotkeys.md](docs/hotkeys.md) | O que dá e o que não dá para medir sobre hotkeys, e como inferir |
| [docs/fontes-de-dados.md](docs/fontes-de-dados.md) | Upload manual, AOM Stats e API da Relic/World's Edge |
| [docs/historico.md](docs/historico.md) | Banco próprio com a impressão digital dos jogadores, para o Smurf Detector funcionar depois dos patches |
| [docs/analise-pelo-banco.md](docs/analise-pelo-banco.md) | Smurf Detector contra o banco inteiro: busca no banco por padrão, links opcionais e upload como bônus |
| [docs/perfis-de-pesos.md](docs/perfis-de-pesos.md) | Os 5 perfis de pesos da % do Smurf Detector e o estudo de 10 ciclos |
| [docs/parametros-entre-contas.md](docs/parametros-entre-contas.md) | Em que parâmetros as contas mais diferem entre si e quais quase todas têm em comum |
| [docs/regiao-pelo-servidor.md](docs/regiao-pelo-servidor.md) | Região estimada pelo servidor das partidas × país dos outros jogadores, comparada com a bandeira |
| [docs/roadmap.md](docs/roadmap.md) | Fases do projeto e questões em aberto |
| [docs/referencias.md](docs/referencias.md) | Projetos da comunidade e créditos |

## Estrutura do repositório

```
apps/web/          Site (Vite + React + TypeScript), roda 100% no navegador
packages/parser/   Parser em TypeScript (@aom-parse/parser), roda no navegador e no Node
docs/              Documentação do projeto
```

## Rodando localmente

Requisitos: Node.js 20 ou mais recente.

```bash
npm install
npm test            # testes do parser
npm run dev         # site em http://localhost:5173
npm run build       # build de produção do parser e do site
```

## Créditos

O conhecimento sobre o formato `.mythrec` vem do trabalho da comunidade, principalmente do [restoration](https://github.com/jerkeeler/restoration) (Go, licença MIT, usado pelo aomstats.io) e do trabalho do Logg-y para o [aom.gg](https://github.com/erin-fitzpatric/next-aom-gg). Veja [docs/referencias.md](docs/referencias.md).

AOM Parse é um projeto de fãs e não tem relação com a Microsoft, World's Edge ou Forgotten Empires.
