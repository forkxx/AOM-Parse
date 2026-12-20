# Parâmetros que mais diferem entre contas e os que quase todos têm (20/12/2026)

Pedido do Max: olhar todas as contas que já temos e estimar em quais parâmetros da impressão digital as contas mais
diferem entre si e quais são comuns à maior parte.

## Como foi medido

- **Amostra desta versão:** os 59 replays da pasta do projeto (240 jogadores, 97 contas, 47 delas com 2 ou mais
  partidas). O banco inteiro (~3.600 contas comparáveis) fica para quando a cota de leitura do D1 voltar: o índice de
  comportamento (`/history/behavior`) é a fonte, e o mesmo script roda em cima dele (veja "Como repetir").
- **Valor por conta:** a impressão digital agregada (`aggregateFingerprints`), com o desconto por deus do parser.
- **Quanto as contas diferem (espalhamento):**
  - medidas de um número só: faixa do 10º ao 90º percentil, coeficiente de dispersão dos quartis
    (QCD = (Q3 − Q1) / (Q3 + Q1); 0 = todo mundo igual, 1 = muito espalhado) e a parcela de contas "perto da mediana"
    (diferença relativa até 0,2, ou seja, de ~0,67× a ~1,5× a mediana);
  - distribuições (teclas, tipos de comando, intervalos): divergência de Jensen-Shannon média entre pares de contas
    (0 = iguais, 1 = nada em comum).
- **Quanto a diferença é da pessoa e não da partida (AUC):** chance de duas partidas de contas diferentes ficarem mais
  longe uma da outra do que duas partidas da mesma conta, medida por parâmetro. 0,5 = acaso (o valor muda de partida
  para partida tanto quanto de pessoa para pessoa), 1,0 = separa sempre.

Um parâmetro só ajuda a distinguir contas quando tem as duas coisas: espalhamento alto **e** AUC alta. Espalhamento alto
com AUC perto de 0,5 é ruído da partida (lutas, mapa, tamanho do exército).

## Onde as contas mais diferem (e é da pessoa)

| Parâmetro | Bloco | Espalhamento | AUC |
| --- | --- | --- | --- |
| Grupos chamados por tecla (só de quem gravou) | Seleção | JSD 0,32 | **0,86** |
| Grupo que recebe as ordens | Uso dos grupos | JSD 0,43 | **0,85** |
| Teclas do Ctrl+N nos 5 primeiros minutos | Grupos | JSD 0,44 | **0,85** |
| Tecla × o que vai no grupo (1 entidade ou várias) | Grupos | JSD 0,56 | **0,82** |
| Segundo do primeiro Ctrl+N | Grupos | QCD 0,95 (0 s a 198 s) | **0,82** |
| Teclas do Ctrl+N (partida inteira) | Grupos | JSD 0,42 | 0,79 |
| Intervalo entre ações | Ritmo | JSD 0,07 | 0,70 |
| eAPM de 0 a 8 min e de 8 a 16 min | Ritmo | QCD 0,18 a 0,21 (32 a 95) | 0,69 |
| Ctrl+N por minuto | Grupos | QCD 0,82 (0 a 4,5) | 0,68 |
| Trocas de seleção por min (só de quem gravou) | Seleção | QCD 0,31 (27 a 95) | 0,68 |
| Sequências de dois comandos | Mix | JSD 0,13 | 0,68 |
| Fração das ordens dadas via grupo | Uso dos grupos | QCD 0,59 (0% a 54%) | 0,67 |
| Grupos chamados por min (só de quem gravou) | Seleção | QCD 0,82 (0,1 a 42) | 0,66 |
| Refaz o grupo na mesma tecla | Grupos | QCD 0,20 | 0,65 |
| 1ª pesquisa | Abertura | QCD 0,24 | 0,65 |

O que separa as pessoas é, de longe, **o jeito de usar os grupos de controle**: quais teclas, o que vai em cada uma, a
rotina dos primeiros minutos, quando faz o primeiro Ctrl+N e quanto manda ordens pelo grupo. Depois vem o ritmo (eAPM
por fase e o intervalo entre ações). Isso bate com o estudo dos perfis de pesos ([perfis-de-pesos.md](perfis-de-pesos.md)),
em que os blocos de grupos e de uso dos grupos foram os mais fortes.

## Variam muito, mas por causa da partida (não ajudam)

| Parâmetro | Espalhamento | AUC |
| --- | --- | --- |
| Unidades deletadas por min | QCD 1,00 (40% nunca deletam) | 0,49 |
| Troca de postura / de formação por min | QCD 1,00 (64% a 66% nunca usam) | 0,51 / 0,54 |
| Treino em rajada | QCD 1,00 (53% nunca) | 0,53 |
| Construções com Shift | QCD 0,36 (4% a 60%) | 0,53 |
| Ordens com Shift | QCD 0,28 (4% a 19%) | 0,54 |
| Tirar da fila por min | QCD 0,82 (22% nunca) | 0,55 |
| Pré-fila e fila automática por min | QCD 0,36 a 0,41 | 0,57 / 0,58 |
| 1ª construção | QCD 0,62 (4 s a 53 s) | 0,60 |

As medidas de Shift e filas, que formam o perfil **Macro**, espalham bastante entre contas, mas a mesma conta muda
quase tanto de uma partida para outra. Por isso o Macro separou menos no estudo dos perfis.

## O que quase todas as contas têm em comum

| Parâmetro | Valor típico | Quão comum |
| --- | --- | --- |
| Tipos de comando | mover/atacar/coletar = 65% dos comandos | é o mais usado em 99% das contas; JSD média só 0,06 |
| Clique no chão | 65% das ordens (52% a 72%) | 99% das contas perto da mediana |
| Ordem repetida em até 2 s | 58% (46% a 68%) | 94% perto da mediana |
| Passagem para a Clássica | ~3 min 12 s (2:30 a 3:40) | 94% perto da mediana |
| Passagem para a Heroica / Mítica | ~10 min / ~15 min | 96% / 97% perto da mediana |
| Unidades por clique de fila | 1 | praticamente todas |
| Ordem de parar | nunca | 95% das contas |
| Ordens para 1 unidade | 43% (32% a 59%) | 88% perto da mediana |
| Unidades por ordem | ~2,8 (2 a 3,8) | 85% perto da mediana |
| Intervalo entre ações | a faixa mais comum é ≤0,25 s | em 80% das contas; JSD média 0,07 |
| eAPM médio | 64 (34 a 89) | 76% perto da mediana |
| Grupo principal | tecla 1 | 86% usam Ctrl+1 e para 56% é a tecla principal; 2 vem depois (68%), 3 (42%); 9 e 0 quase ninguém |

Esses parâmetros descrevem "como o AoM se joga", não a pessoa. Dois jogadores coincidirem neles quase não diz nada.
Mesmo os comuns que têm AUC razoável (eAPM, ordem repetida) só ajudam quando o valor foge da faixa típica.

## O que isso sugere para o perfil "Combinado"

- Os parâmetros de grupos de controle e de uso dos grupos devem continuar com o maior peso. O **primeiro Ctrl+N** hoje
  vale meio peso, mas sozinho separou tanto quanto as teclas (AUC 0,82): é candidato a peso cheio.
- Dentro de "Shift e filas", Ordens com Shift, Construções com Shift e Treino em rajada ficaram no acaso (0,53 a 0,54)
  nesta amostra: é o bloco com mais espaço para perder peso.
- Coincidir na tecla 1 ou 2 vale pouco (quase todo mundo usa); coincidir em teclas raras (4 a 0) e no que vai em cada
  uma vale muito. A semelhança de cosseno já dá menos peso ao que todos fazem, mas uma ponderação pela raridade da
  tecla (como o IDF de busca de texto) poderia ser testada.

## Limites

- 97 contas e 47 com mais de uma partida: as AUCs por parâmetro têm margem de uns ±0,05. A ordem geral (grupos > ritmo >
  abertura > filas) é a mesma do estudo dos perfis, com outra forma de medir.
- As medidas "só de quem gravou" vêm de 24 a 27 contas.
- O espalhamento entre ~3.600 contas do banco deve ser recalculado com o índice de comportamento; a AUC precisa de
  partidas separadas da mesma conta, então continua vindo dos replays.

## Como repetir

Scripts na pasta do projeto em `analise-parametros-contas/bancada`:

1. Monte `/tmp/bench/prints.json` com a bancada dos perfis de pesos (`auditoria-perfis-de-pesos/bancada/extract.mts`).
2. Na raiz do aom-parse: `npx tsx <bancada>/ana.mts` (só replays) ou `npx tsx <bancada>/ana.mts behavior.json saida.json`
   (espalhamento do banco a partir de `/history/behavior`, AUC dos replays).
