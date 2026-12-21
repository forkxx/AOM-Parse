# Parâmetros que mais diferem entre contas e os que quase todos têm (20/12/2026)

Pedido do Max: olhar todas as contas que já temos e estimar em quais parâmetros da impressão digital as contas mais
diferem entre si e quais são comuns à maior parte.

## Como foi medido

- **Contas:** as 3.598 contas comparáveis do banco (3 partidas ou mais, mediana de 8, 40.748 partidas no total), pelo
  índice de comportamento do cálculo diário de 19/12 (`/history/behavior`, baixado uma vez). Cada conta entra com a
  impressão digital agregada (`aggregateFingerprints`), já com o desconto por deus.
- **Quanto as contas diferem (espalhamento), no banco:**
  - medidas de um número só: faixa do 10º ao 90º percentil, coeficiente de dispersão dos quartis
    (QCD = (Q3 − Q1) / (Q3 + Q1); 0 = todo mundo igual, 1 = muito espalhado) e a parcela de contas "perto da mediana"
    (diferença relativa até 0,2, ou seja, de ~0,67× a ~1,5× a mediana);
  - distribuições (teclas, tipos de comando, intervalos): divergência de Jensen-Shannon média entre pares de contas
    (0 = iguais, 1 = nada em comum).
- **Quanto a diferença é da pessoa e não da partida (AUC), nos replays:** chance de duas partidas de contas diferentes
  ficarem mais longe uma da outra do que duas partidas da mesma conta, por parâmetro. 0,5 = acaso (o valor muda de
  partida para partida tanto quanto de pessoa para pessoa), 1,0 = separa sempre. Isso precisa de partidas separadas da
  mesma conta, que o índice do banco não tem, então vem dos 59 replays da pasta do projeto (97 contas, 47 com 2 ou mais
  partidas; margem de uns ±0,05).

Um parâmetro só ajuda a distinguir contas quando tem as duas coisas: espalhamento alto **e** AUC alta. Espalhamento alto
com AUC perto de 0,5 é ruído da partida (lutas, mapa, tamanho do exército).

## A primeira divisão: quem usa grupos de controle

**37% das contas do banco nunca fazem Ctrl+N**, e 39% nunca mandam ordem por grupo. Quem usa tem eAPM mediano de 44;
quem não usa, de 28. Os 59 replays da pasta são de jogadores mais fortes (eAPM mediano de 64, só 16% sem Ctrl+N), por
isso os parâmetros de grupos parecem valer para quase todos ali. No banco, valem para cerca de 63% das contas.

Para os outros 37%, os parâmetros mais fortes simplesmente não existem, e a nota depende de ritmo, abertura e cliques,
que separam bem menos (AUC 0,60 a 0,70).

## Onde as contas mais diferem (e é da pessoa)

| Parâmetro | Bloco | Espalhamento no banco | AUC |
| --- | --- | --- | --- |
| Grupos chamados por tecla (só de quem gravou) | Seleção | JSD 0,37 (1.790 contas) | **0,86** |
| Grupo que recebe as ordens | Uso dos grupos | JSD 0,36 | **0,85** |
| Teclas do Ctrl+N nos 5 primeiros minutos | Grupos | JSD 0,42 | **0,85** |
| Tecla × o que vai no grupo (1 entidade ou várias) | Grupos | JSD 0,54 | **0,82** |
| Segundo do primeiro Ctrl+N | Grupos | QCD 0,95 (3 s a 13 min; só 8% perto da mediana) | **0,82** |
| Teclas do Ctrl+N (partida inteira) | Grupos | JSD 0,37 | 0,79 |
| Intervalo entre ações | Ritmo | JSD 0,08 | 0,70 |
| eAPM de 0 a 8 min e de 8 a 16 min | Ritmo | QCD 0,35 a 0,38 (13 a 71) | 0,69 |
| Ctrl+N por minuto | Grupos | QCD 1,00 (0 a 1,4; 37% em zero) | 0,68 |
| Trocas de seleção por min (só de quem gravou) | Seleção | QCD 0,30 (15 a 50) | 0,68 |
| Sequências de dois comandos | Mix | JSD 0,13 | 0,68 |
| Fração das ordens dadas via grupo | Uso dos grupos | QCD 1,00 (0% a 34%) | 0,67 |
| Grupos chamados por min (só de quem gravou) | Seleção | QCD 1,00 (0 a 8,8) | 0,66 |
| Refaz o grupo na mesma tecla | Grupos | QCD 0,59 | 0,65 |
| 1ª pesquisa | Abertura | QCD 0,24 (1:53 a 6:32) | 0,65 |

O que separa as pessoas é, de longe, **o jeito de usar os grupos de controle**: quais teclas, o que vai em cada uma, a
rotina dos primeiros minutos, quando faz o primeiro Ctrl+N e quanto manda ordens pelo grupo. Depois vem o ritmo (eAPM
por fase e o intervalo entre ações). Isso bate com o estudo dos perfis de pesos ([perfis-de-pesos.md](perfis-de-pesos.md)),
em que os blocos de grupos e de uso dos grupos foram os mais fortes.

## Variam muito, mas por causa da partida (não ajudam)

| Parâmetro | Espalhamento no banco | AUC |
| --- | --- | --- |
| Unidades deletadas por min | QCD 0,72 | 0,49 |
| Troca de postura / de formação por min | QCD 1,00 (62% a 64% nunca usam) | 0,51 / 0,54 |
| Treino em rajada | QCD 1,00 (41% nunca) | 0,53 |
| Construções com Shift | QCD 0,51 (4% a 68%) | 0,53 |
| Ordens com Shift | QCD 0,60 (0% a 21%) | 0,54 |
| Tirar da fila por min | QCD 0,61 | 0,55 |
| Pré-fila e fila automática por min | QCD 0,99 e 0,41 | 0,57 / 0,58 |
| 1ª construção | QCD 0,58 (6 s a 58 s) | 0,60 |

As medidas de Shift e filas, que formam o perfil **Macro**, espalham bastante entre contas, mas a mesma conta muda
quase tanto de uma partida para outra. Por isso o Macro separa menos que os outros perfis.

## O que quase todas as contas têm em comum

| Parâmetro | Valor típico no banco | Quão comum |
| --- | --- | --- |
| Tipos de comando | mover/atacar/coletar = 60% dos comandos | é o mais usado em 97% das contas; JSD média só 0,08 |
| Clique no chão | 61% das ordens (49% a 71%) | 96% das contas perto da mediana |
| Ordens para 1 unidade | 47% (37% a 60%) | 95% perto da mediana |
| Passagem para a Mítica / Heroica | ~18 min 30 s / ~11 min | 93% / 90% perto da mediana |
| Unidades por ordem | ~2,7 (2 a 3,7) | 89% perto da mediana |
| Passagem para a Clássica | ~3 min 22 s (2:12 a 4:38) | 83% perto da mediana |
| Ordem repetida em até 2 s | 50% (26% a 66%) | 81% perto da mediana |
| Ordem de parar | nunca | 80% das contas |
| Unidades por clique de fila | 1 | praticamente todas |
| Intervalo entre ações | a faixa mais comum é ≤0,25 s | em 66% das contas; JSD média 0,08 |
| Grupo principal (entre quem usa Ctrl+N) | tecla 1 | 91% usam Ctrl+1 e para 66% é a principal; depois 2 (69%) e 3 (47%). Só 16% usam as teclas 6 a 0 |

Esses parâmetros descrevem "como o AoM se joga", não a pessoa. Dois jogadores coincidirem neles quase não diz nada.
Mesmo os comuns que têm AUC razoável (ordem repetida, Clássica) só ajudam quando o valor foge da faixa típica.

## O que já virou ajuste nos perfis

As sugestões da primeira versão desta análise (59 replays) foram testadas na bancada dos perfis (ciclos 12 a 14 em
[perfis-de-pesos.md](perfis-de-pesos.md)):

- **Ficaram:** o primeiro Ctrl+N com peso cheio e as teclas de grupo pesadas pela raridade (os pares falsos com 60% ou
  mais caíram de 80 para 57 no Padrão).
- **Não ficaram:** Ctrl+N dos 5 primeiros minutos com peso cheio, menos peso para Shift e filas no Macro e o Combinado
  com pesos diferentes. Nenhum melhorou sem aumentar os pares falsos.

O banco reforça a raridade: entre as contas que usam Ctrl+N, a parte média de cada tecla é 54% na 1, 21% na 2, 11% na 3,
6% na 4, 4% na 5 e cerca de 1% em cada uma das teclas 6 a 0. As teclas 6 a 0 são ainda mais raras do que na bancada
(onde ficaram em até 5%), então uma tabela de raridade tirada do banco daria a elas um pouco mais de peso.

Para os 37% que não usam Ctrl+N, a nota se apoia em ritmo, abertura e cliques, que separam menos: entre duas contas
assim, uma nota alta merece mais cautela.

## Limites

- A AUC vem de 97 contas de jogadores acima da média do banco; para quem não usa grupos ela pode ser diferente.
- As medidas "só de quem gravou" aparecem em 2.993 contas do banco (por tecla, 1.790), mas a AUC delas vem de 24 a 27
  contas dos replays.
- O índice do banco é do cálculo de 19/12/2026.

## Como repetir

Scripts na pasta do projeto em `analise-parametros-contas/bancada`:

1. Monte `/tmp/bench/prints.json` com a bancada dos perfis de pesos (`auditoria-perfis-de-pesos/bancada/extract.mts`).
2. Baixe uma vez `/history/behavior?v=2` do Worker (uma leitura do índice; faça isso com a cota do D1 sobrando).
3. Na raiz do aom-parse: `npx tsx <bancada>/ana.mts behavior.json saida.json` (espalhamento do banco, AUC dos replays) ou
   `npx tsx <bancada>/ana.mts` (só os replays).
