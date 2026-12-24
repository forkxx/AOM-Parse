# Smurf Detector: pesquisa e auditoria do algoritmo

Este documento junta três coisas: o que a pesquisa (acadêmica e da comunidade) diz sobre como identificar smurfs e contas da mesma pessoa, os 20 ciclos de auditoria feitos no algoritmo de comparação do AOM Parse em dezembro de 2026 e a [calibração com 21 replays reais](#calibração-com-21-replays-reais-dez2026), com contas conhecidas da mesma pessoa.

## Resumo

- **Desde 22/12/2026** a nota do perfil Padrão soma a [constância](#constância-e-chance-corrigida-22122026) à média dos hábitos, e a chance mostrada é estimada no banco inteiro. Os números de antes dessa data são da nota antiga.
- A pesquisa aponta as **hotkeys** (quais teclas de grupo o jogador usa e para quê) como o sinal mais forte para reconhecer um jogador pelos replays, seguidas de **APM/ritmo**, **sequências de ações** e **ordem de construção**. Em StarCraft II, as hotkeys dos **primeiros minutos** já bastam para reconhecer jogadores profissionais.
- Fora do replay, os sinais clássicos de smurf são: **derrotas muito curtas** (desistir cedo para derrubar o rating), **horários de jogo** parecidos e contas que **nunca jogam ao mesmo tempo**.
- Depois dos 20 ciclos, no teste mais difícil (metades de partida, sem contar o deus escolhido), a separação entre "mesma pessoa" e "pessoas diferentes" foi de **AUC 0,87 para 1,00** e **d' de 1,71 para 4,39**. Nas partidas inteiras, a folga entre o par menos parecido da mesma pessoa e o par mais parecido de pessoas diferentes foi de **0,05 para 0,14**.
- **Calibração com 36 replays reais (63 contas, 1v1 a 4v4):** replay contra replay, **AUC 0,923** (era 1,00 nos 3 replays da auditoria, otimista). Os dois pares confirmados de contas da mesma pessoa deram **84%** (Oyarzabal e Phantom) e **75%** (Zapata), acima de 1.888 dos 1.889 pares de pessoas diferentes (o mais alto: 72%). Os limiares subiram para **70%** ("muito parecido") e **60%** ("parecido em parte").
- **Terceira rodada (40 replays):** a conta de treino da Cafeína deu **68%**, mútua mas abaixo de 70%: um smurf real pode cair em "parecido em parte". O Klaus tem uma conta só.
- **Limite importante:** só três pares de contas da mesma pessoa estão confirmados nos dados. A nota é um indício, não uma prova. A seção [Dados para calibrar](#dados-para-calibrar) diz o que ajudaria.

## O que a pesquisa diz

| Fonte | O que mediu | Resultado | O que aproveitamos |
| --- | --- | --- | --- |
| [Kaytoue et al., "Finding duplicate labels in behavioral data" (StarCraft II)](https://arxiv.org/abs/1508.00801) ([slides](https://dtai.cs.kuleuven.be/events/MLSA15/slides/session3_talk2_mehdi.pdf)) | 30 contagens de hotkeys (teclas 0–9 × atribuir/remover/selecionar) nos primeiros τ segundos, mais facção e APM; procura "aliases" (a mesma pessoa em contas diferentes) | ROC AUC perto de 100% em 955 partidas de 171 profissionais; "os usuários são reconhecíveis nos primeiros minutos" | Teclas do Ctrl+N, papel de cada tecla e rotina de abertura (ciclos 4, 7 e 14) |
| [Liu, Ballinger e Louis, "Player Identification from RTS Game Replays" (SC2)](https://www.cse.unr.edu/~simingl/papers/publish/CATA2013%20Player%20Identification%20from%20RTS%20Game%20Replays.pdf) e a [versão de 2014](https://www.cse.unr.edu/~sushil/pubs/newestPapers/2014/wcci/PlayerIdentificationBuilderOrder.pdf) | 230 características: produção por fatia de 3 min, momento da primeira produção de cada coisa, APM | 41 jogadores: ~75% de acerto com APM e ~43% sem APM | APM é forte; ordem de construção ajuda (ainda depende dos nomes das unidades, veja "Próximos passos") |
| [Ferramenta de identificação por hotkeys (vroMAD + sc2reader, TeamLiquid)](https://tl.net/forum/starcraft-2/429661-player-identification-tool-vromadsc2reader) | Perfil de hotkeys por jogador, similaridade de cosseno contra uma base de replays | Sem taxa formal; o autor considera forte um nome que domina o topo com similaridade ≥ 0,96 | Cosseno nas distribuições de teclas (ciclo 12) e o "ranking contra todos" da tela |
| [orc_brain (warcraft3.info)](https://warcraft3.info/orc_brain) | Rede neural simples com mix de ações, APM, grupos de controle atribuídos e usados, raça | 95% de acerto no primeiro palpite, numa base de ~2.000 jogadores; recomenda tratar partidas curtas como "pista, não prova" | Os mesmos grupos de métricas e a mesma ressalva |
| [Automatic Player Identification in Dota 2](https://arxiv.org/abs/2008.12401v1) | Movimento do mouse, estatísticas da partida e estratégia | 95% para decidir se duas partidas são da mesma pessoa | Combinar fontes diferentes aumenta o acerto |
| [Impressões digitais de comportamento em CS2](https://windowsforum.com/news/cs2-behavioral-fingerprints-could-link-smurf-accounts-from-match-demos.447630/) | Mouse e teclado em demos | Relatos de 98% a 100%, ainda sem auditoria; teclado e mouse pouco correlacionados (0,11) | Sinais independentes somam; contas compartilhadas quebram o método |
| ["You Are Not My Teammate" (LoL, arXiv 2608.09132)](https://arxiv.org/abs/2608.09132v1) | Mudança entre o comportamento histórico e o recente da mesma conta | Impressões da mesma conta são distinguíveis das de outras | Ideia futura: detectar conta vendida/compartilhada (a mesma conta mudando de "dono") |
| [Detecção de "rating droppers" em AoE2 (fórum oficial)](https://forums.ageofempires.com/t/automated-detection-of-rating-droppers-demonstrated-on-real-data/281933) | Partidas de até 6 min perdidas: > 75% das curtas perdidas e > 20% de partidas curtas | O grupo marcado ganhava ~72% das partidas longas | Coluna "Derrotas curtas" (ciclo 16) |

Ressalvas da própria pesquisa: as taxas altas são em profissionais com muitos replays; jogadores com poucas partidas são mais difíceis; e quem joga com a mesma build do momento fica parecido sem ser a mesma pessoa.

## O que dá para comparar no AoM Retold

### No replay (medido ou inferido)

| Sinal | Como | Nível |
| --- | --- | --- |
| Teclas do Ctrl+N e com que frequência | Comando 37 traz a tecla e se adiciona/remove | medido |
| Papel de cada tecla (construção vs. exército) | Tamanho do grupo no Ctrl+N (1 entidade vs. várias) | medido |
| Rotina de abertura | Teclas do Ctrl+N nos 5 primeiros minutos, momento do 1º Ctrl+N, ações no 1º minuto, 1ª pesquisa | medido |
| Qual grupo recebe as ordens | Ordens dadas às unidades de um grupo salvo (Jaccard ≥ 0,6) | inferido |
| Ritmo | eAPM, intervalo entre ações, formato da curva de APM | medido |
| Mix e sequências de comandos | Proporção de cada tipo e pares de comandos seguidos | medido |
| Shift e filas | Bit de Shift no comando, fila automática, pré-fila, treino em rajada | medido / inferido |
| Cliques | Ordem repetida em até 2 s, pontos de encontro por construção; tamanho da seleção e clique no chão só informativos | medido / inferido |
| Deus escolhido | Cabeçalho do replay | cabeçalho |

O replay **não** grava: tecla apertada (se o jogador remapeou, não sabemos), câmera e cliques que não viram comando. A seleção só é gravada para **quem gravou o replay**; só dele dá para deduzir quando chamou um grupo (veja a [calibração](#calibração-com-21-replays-reais-dez2026)).

### Conexão e configuração (cabeçalho do replay)

O replay **não grava ping** (o campo `gamelatency` vem 0), nem IP ou hardware (`gameregion` e `gamelanguage` vêm vazios). O **idioma do jogo de quem gravou** sai do nome traduzido da natureza no estado inicial ("Mãe Natureza" = português). Grava:

| Campo | O que é | Uso |
| --- | --- | --- |
| `gameplayfabpartyaddress` | Endereço do relay do PlayFab Party, com a região do Azure (ex.: `brazilsouth`, `southcentralus`, `northcentralus` nos 3 replays de teste) | Região do servidor da partida. É escolhida para os dois jogadores, então só diz algo na distribuição de muitas partidas; comparamos a região mais frequente quando cada conta tem 3 ou mais |
| `gameplayerNassetpack` | Pacote de texturas HD instalado | Marca da instalação: o mesmo PC tende a repetir |
| `gameplayerNallowmilitaryautotrain` | Opção "treino militar automático" | Preferência do jogador |
| `gameplayerNgamepad` | Joga com controle | Marca do dispositivo |
| `gameplayerNpfentity` | Id da conta no PlayFab | É da conta, não da pessoa: não liga contas diferentes |
| `J1/PL/BP/P2 @24` | O id do perfil Relic (o mesmo do aomstats). A auditoria lia como float ("2,953 do Nexus") | É da conta, não do PC: as duas contas do Zapata têm valores diferentes |
| Idioma do jogo (snapshot) | Só de quem gravou o replay | Coluna "Idioma do jogo": nos 21 replays apareceram português, inglês, espanhol, italiano e francês |

A [API da Relic](https://librematch.github.io/wiki/rlink/community/leaderboard/getrecentmatchhistory.html), que alimenta o aomstats, também não tem ping nem servidor, mas tem por perfil `country` (país), `leaderboardregion_id` e a plataforma (Steam ou Xbox, pelo prefixo do nome). Se o aomstats repassar o país, a tela mostra.

Tudo isso aparece no bloco "Conexão e configuração" do detalhe do par e **não entra na nota**.

### No histórico do aomstats

| Sinal | Leitura |
| --- | --- |
| Partidas ao mesmo tempo | A mesma pessoa não joga duas partidas de uma vez: indício **contra** (ou de conta compartilhada) |
| Partidas juntas | As duas contas na mesma partida: às vezes o smurf joga contra a própria conta |
| Horário de jogo | Cosseno da distribuição pelas 24 horas (com pelo menos 5 partidas em cada conta) |
| Derrotas curtas | Fração de partidas de até 6 min perdidas; alerta se passar de 20% e a conta ganhar mais de 60% das longas |

Esses sinais aparecem na tela, mas **não entram na nota**, porque vêm de outra fonte e não deu para medir o peso deles com dados reais daqui.

## Como o algoritmo foi testado

A bancada fica em [`packages/parser/scripts/smurf-audit.mts`](../packages/parser/scripts/smurf-audit.mts) (`npx tsx packages/parser/scripts/smurf-audit.mts <rótulo>`). Ela usa os 3 replays de teste, onde o Nexus aparece nas três partidas, e mede:

- **Partidas inteiras:** 3 pares "mesma pessoa" (Nexus × Nexus) contra 12 pares de pessoas diferentes.
- **Metades de partida:** cada jogador partido em 1ª e 2ª metade (12 amostras). Mais difícil, porque compara começo com fim de jogo.
- **Sem deuses:** as mesmas contas sem o grupo "deuses", porque o Nexus sempre joga de Fuxi e isso facilitaria demais.
- **6 primeiros minutos** e **deixa-um-fora** (perfil com 2 partidas do Nexus contra a 3ª).

As medidas: **AUC** (chance de um par "mesma pessoa" ter nota maior que um par de pessoas diferentes), **d'** (distância entre as duas distribuições em desvios-padrão), **margem** (pior par da mesma pessoa menos melhor par de pessoas diferentes) e **vizinho mais próximo** (o mais parecido com cada amostra do Nexus, fora da mesma partida, é outro Nexus?).

## Os 20 ciclos

Números do teste mais difícil (metades, sem deuses) e da margem nas partidas inteiras sem deuses.

| Ciclo | Mudança | Metades: AUC / d' | Inteiras: margem | Decisão |
| --- | --- | --- | --- | --- |
| 1 | Linha de base | 0,868 / 1,71 | 0,053 | — |
| 2 | Dado ausente de um lado só (um usa grupos, o outro nunca) passa a contar como diferença, em vez de ser ignorado | 0,889 / 1,90 | 0,079 | mantido |
| 3 | "Uso dos grupos": sobreposição (Jaccard ≥ 0,6) em vez de igualdade exata, porque unidades mortas continuam no grupo | 0,913 / 2,08 | 0,079 | mantido |
| 4 | Nova: papel de cada tecla (grupo de 1 entidade vs. várias) | 0,917 / 2,18 | 0,076 | mantido |
| 5 | Ações no 1º minuto e 1ª pesquisa só valem quando o trecho começa no início (eram 0 em recortes e geravam ruído) | 0,965 / 2,62 | 0,076 | mantido |
| 6 | Tamanho da seleção, ordens para 1 unidade e clique no chão (dependem do exército e das lutas; ficaram abaixo do acaso) passam a só informativos | 0,981 / 2,94 | 0,114 | mantido |
| 7 | Nova: rotina de abertura (teclas do Ctrl+N nos 5 primeiros min, 1º Ctrl+N). Peso 1 baixou a margem; peso 0,5 | 0,988 / 2,95 | 0,104 | mantido (peso 0,5) |
| 8 | Nova: pares de comandos seguidos (n-gramas) | 0,986 / 2,94 | 0,104 | mantido (separa melhor que o mix simples) |
| 9 | Linha de base da população (z-score por métrica) | 0,988 / 2,98 | 0,157 | revisto no 17 |
| 10 | Ritmo: intervalo entre ações peso 2, curva de APM peso 0,5 | 0,991 / 3,09 | 0,166 | mantido |
| 11 | Intervalos em 14 faixas finas | 0,988 / 2,94 | 0,170 | **revertido** (ruído) |
| 12 | Cosseno em tudo: 1,000 / 3,74, mas margem 0,133. Híbrido (cosseno só nas teclas) | 0,993 / 3,43 | 0,179 | mantido o híbrido |
| 13 | "Shift e filas" de peso 2 para 1 (diferença média de só 0,06). Último ajuste de peso, para não decorar 3 replays | 0,997 / 3,66 | 0,183 | mantido |
| 14 | Novo teste: só os 6 primeiros minutos | AUC 1,000 / d' 8,5 | 0,239 | confirma a pesquisa |
| 15 | Perfil pondera cada replay pela duração (teto de 20 min; < 3 min vale 0,2). Novo teste deixa-um-fora | — | — | mantido |
| 16 | Indícios do histórico do aomstats (simultâneas, juntas, horários, derrotas curtas) | — | — | mantido (fora da nota) |
| 17 | Revisão do ciclo 9: a normalização amplificava métricas de pouca variação. Sem ela | 1,000 / 4,39 | 0,143 | linha de base **removida** |
| 18 | Limiares recalibrados: "muito parecido" ≥ 65%, "parecido em parte" ≥ 56% | — | — | mantido |
| 19 | Tela: métricas só informativas marcadas, bloco do histórico, coluna "Derrotas curtas", textos | — | — | mantido |
| 20 | Testes automáticos novos (deixa-um-fora e 6 primeiros minutos); 25 testes passando | — | — | mantido |

### Estado final

| Teste | Mesma pessoa | Pessoas diferentes |
| --- | --- | --- |
| Partidas inteiras, com deuses | 73% a 80% | 32% a 53% |
| Perfil com 2 partidas vs. a 3ª | 77% a 82% | no máximo 40% |
| Metades de partida, sem deuses | sempre acima (AUC 1,0) | no máximo 55% |
| 6 primeiros minutos, sem deuses | sempre acima | margem de 22 pontos |

As métricas que mais separaram, nos dois testes: teclas do Ctrl+N, papel de cada tecla, grupo que recebe as ordens, rotina de abertura e intervalo entre ações (AUC ≥ 0,97). As mais fracas: fila automática, pré-fila e as três de seleção que viraram só informativas.

## Calibração com 21 replays reais (dez/2026)

Max mandou 21 replays do build 608707 (e um do 606844) com a informação de quem tem mais de uma conta: Klaus, Cafeína e Zapata. A bancada é [`scripts/smurf-calibrate.mts`](../packages/parser/scripts/smurf-calibrate.mts) (`npx tsx packages/parser/scripts/smurf-calibrate.mts <pasta> [rótulos.json]`), com os rótulos em [`scripts/smurf-labels.json`](../packages/parser/scripts/smurf-labels.json). Toda conta fora dos rótulos conta como uma pessoa diferente, o que é uma suposição: se houver outro smurf escondido na amostra, os números de "pessoas diferentes" pioram um pouco.

### Quem é quem

| Pessoa | Contas nos replays | Como foi identificado |
| --- | --- | --- |
| Zapata | `Zapata_BR` (1 replay) e `GDM_Zapata` (4) | Id de perfil diferente. O replay do Zapata_BR tem como mais parecidos as 3 partidas do GDM_Zapata (82%, 76%, 67%). Conta contra conta: 75%, o par mais alto entre 630 |
| Cafeína | `Cafeína` (6) e `Davi tadala treino` (4) | A conta de treino veio na terceira rodada. Na primeira, sem ela, a candidata era `トレンボロン` (55%, abaixo do limiar); o Max confirmou que não é. Conta contra conta: 68,2%, o mais parecido de cada um, mas abaixo de 70%: fica em "parecido em parte" |
| Oyarzabal | `Oyarzabal` (6) e `Phantom` (8) | Confirmado pelo Max na segunda rodada. Conta contra conta: 83,7%, o mais parecido de cada um. As duas contas nunca aparecem na mesma partida |
| Klaus | `iamklaus` (10) | Só uma conta nos replays (o Max confirmou). Serve de controle: ninguém passa de 55% com ele, então o detector não "inventou" uma segunda conta |

### Resultado

| Teste | Antes (pesos da auditoria) | Depois |
| --- | --- | --- |
| Replay × replay, partidas diferentes: AUC / d' | 0,892 / 1,75 | **0,895 / 1,77** |
| Contas diferentes da mesma pessoa (Zapata, 4 pares de replays) contra pessoas diferentes: AUC | 0,994 | **0,995** |
| Deixa-um-fora: o replay guardado é o mais parecido com o resto da conta | 32 de 44 | 32 de 44 |
| Conta × conta, pessoas diferentes (629 pares): média / p95 / máximo | 45% / 60% / 69% | **44% / 59% / 69%** |
| Zapata_BR × GDM_Zapata | 75,0% | **74,9%** |

Por grupo (replay × replay): grupos de controle 0,88, uso dos grupos 0,85, mix 0,75, ritmo 0,74, Shift e filas 0,74, ordens e cliques 0,74, abertura 0,61 e deuses 0,61. A curva de APM ficou no acaso de novo (0,50) e virou só informativa. O novo grupo **Seleção** (só de quem gravou) deu 0,97, mas em só 7 pares da mesma pessoa.

Os erros do deixa-um-fora contam uma história útil:
- **Cafeína em Olympus (3v3)**: eAPM 24 e nenhum Ctrl+N, contra 43 a 75 e teclas 1 e 2 nas outras 5 partidas. Ficou em 54º. Na mesma partida a トレンボロン, no time dela, também teve APM baixo. Isso combina com uma pessoa jogando duas contas ao mesmo tempo, mas é só uma hipótese.
- **Helena_Troia, Balerion e Snowledge**: duas partidas de 3v3 no mesmo dia, com papéis diferentes no time. Em partida de equipe o jogador muda de função, e a impressão digital muda junto.

### O que mudou no código

1. **Seleção de quem gravou (novo grupo, peso 2):** o lote do replay traz a seleção só do jogador que gravou. Dela saem três métricas: trocas de seleção por minuto (Klaus 73 a 75, Zapata 40 a 47), grupos chamados por minuto (seleção igual a um grupo salvo sem Ctrl+N: Klaus 17 a 20, Zapata 3 a 4) e quais grupos ele chama. Só entram quando as **duas** contas gravaram replays; para os outros jogadores ficam vazias e não contam.
2. **"Seleção e cliques" virou "Ordens e cliques":** essas métricas usam a lista de unidades de cada comando, que existe para todos os jogadores. Nada mais lia a seleção de quem não gravou.
3. **Curva de APM:** peso 0,5 → 0 (AUC 0,52 e 0,50 nas duas medições).
4. **Limiares:** "muito parecido" de 65% para **70%** (nenhum par de pessoas diferentes chegou lá) e "parecido em parte" de 56% para **60%** (95% dos pares de pessoas diferentes ficaram abaixo).
5. **Conexão e configuração:** nova linha "Idioma do jogo", só com os replays que a própria conta gravou.
6. Os pesos dos outros grupos ficaram como estavam: mudar abertura, deuses, mix ou grupos de controle moveu o AUC em no máximo 0,005, menos do que o ruído de uma amostra deste tamanho.

### Segunda rodada: 36 replays e o par Oyarzabal / Phantom

Max mandou mais 15 replays (um 16º era cópia idêntica de outro) e confirmou que **Oyarzabal** e **Phantom** são a mesma pessoa. Entraram 1v1, 3v3 e 4v4, e os primeiros tributos.

| Teste | 21 replays | 36 replays |
| --- | --- | --- |
| Replay × replay: AUC / d' | 0,895 / 1,77 | **0,923 / 2,08** |
| Contas diferentes da mesma pessoa contra pessoas diferentes (AUC) | 0,995 (4 pares) | **0,958** (52 pares) |
| Deixa-um-fora | 32 de 44 | 47 de 76 |
| Conta × conta, pessoas diferentes: média / p95 / p99 / máximo | 44% / 59% / 65% / 69% | **42% / 58% / 63% / 72%** |
| Oyarzabal × Phantom | — | **83,7%** (o mais parecido de cada um; o 2º do Phantom fica em 69%) |
| Zapata_BR × GDM_Zapata | 74,9% | 74,9% |

**O erro que os 4v4 mostraram:** antes da correção, o par de pessoas diferentes mais parecido chegou a **84%** (Charley × ticpon3), empatado com o par verdadeiro. Os 10 pares mais altos eram todos de jogadores que **nunca usam Ctrl+N** (metade dos jogadores de 4v4). "0 Ctrl+N por minuto" dos dois lados dava 100% nos dois grupos de maior peso. Agora, quando nenhum dos dois usa grupos, esses grupos entram com a parecença típica de pessoas diferentes (43%, `MISSING_GROUP_PRIOR`). O máximo de pessoas diferentes caiu de 84% para 72%, e os pares verdadeiros não mudaram.

Por grupo (replay × replay): grupos de controle 0,93, uso dos grupos 0,88, mix 0,78, ritmo 0,79, Shift e filas 0,69, ordens e cliques 0,73, abertura 0,59, deuses 0,65 e **seleção 0,96** (agora em 26 pares da mesma pessoa, contra 7 antes). A curva de APM deu 0,62 desta vez; segue só informativa.

Os limiares ficaram em 70% e 60%: um par de pessoas diferentes (EzZ × Matew52, 72%) passa de 70%, mas subir para 75% deixaria o par do Zapata de fora.

### Terceira rodada: 40 replays e a conta de treino da Cafeína

| Teste | 36 replays | 40 replays |
| --- | --- | --- |
| Replay × replay: AUC / d' | 0,923 / 2,08 | **0,913 / 1,99** |
| Contas diferentes da mesma pessoa contra pessoas diferentes (AUC) | 0,958 (52 pares) | **0,917** (76 pares) |
| Deixa-um-fora | 47 de 76 | 50 de 84 |
| Conta × conta, pessoas diferentes: média / p95 / p99 / máximo | 42% / 58% / 63% / 72% | 42% / 58% / 63% / 72% |
| Cafeína × Davi tadala treino | — | **68,2%** (o mais parecido de cada um; o 2º do treino é o GDM_Zapata, com 67,4%) |

O par da Cafeína é o mais difícil dos três: a margem para o segundo colocado é de menos de 1 ponto. A partida de Olympus (eAPM 24, nenhum Ctrl+N) puxa o perfil dela para baixo.

**Pares mútuos** (cada conta é a mais parecida da outra), a regra que a tela usa para "muito parecido": os três pares verdadeiros são mútuos (84%, 75% e 68%), mas também há 11 pares mútuos de pessoas diferentes, de 72% para baixo (EzZ × Matew52 72%, Dexito × ErrowAOM 70%, ᚼᛅᚾᛅᛏᚱ × YoSoyCharlex 69%, 洪荒耗神 × Nexus 68%...). Baixar o limiar para 68% traria a Cafeína junto com três falsos positivos; por isso ele fica em 70%. A maioria dos falsos é de contas com 1 replay só: com mais replays por conta, a nota fica mais estável.

### Quarta rodada: Balerion / CaOK_Caraxes e as contas do Klaus

Dois pares novos, confirmados pelo Max:

- **Balerion (1073749531) e CaOK_Caraxes (1075561301)** são a mesma pessoa. O Balerion aparece em 3 dos 40 replays locais (2 válidos); o Caraxes em nenhum.
- **O relatório salvo `t6re2ab4wuu2`** (Smurf Detector com Nexus/Fallen 1077740313, iamklaus 1076507196 e as contas 1077683099, 1077142731, 1074147347 e 1076718610, 20 partidas por conta) confirma que são todas do Klaus. Ali o par mais parecido foi Fallen × IamKlaus com 85%, e os 15 pares das seis contas ficaram em "indícios fortes".

Os dois pares foram testados no site, com as impressões digitais guardadas no banco (versão 3 do parser, com as medidas por fase, filas, grupos, abertura e cliques):

| Par | Partidas válidas | Nota | Mútuo | Constância da própria conta |
| --- | --- | --- | --- | --- |
| Balerion × CaOK_Caraxes | 19 + 16 | **85%** | sim (entre 71 jogadores) | 61% |
| Fallen × IamKlaus | 19 + 20 | **85%** | sim (entre 168 jogadores) | 64% |

Nos dois casos todos os grupos bateram: grupos de controle 88% e 99% (tecla principal 1 com 84% e 83%; tecla 8 com 51% e 59%), ritmo 93% e 92%, uso dos grupos 92% e 98%, seleção 89% e 83%. O idioma (inglês ×13 e ×12), o pacote HD e o país também batem no par Balerion / Caraxes, e o horário em que jogam é 97% parecido.

Na bancada local (40 replays, rótulos novos em `scripts/smurf-labels.json`):

| Teste | 3ª rodada | 4ª rodada |
| --- | --- | --- |
| Replay × replay: AUC / d' | 0,907 / 1,96 | 0,884 / 1,79 |
| Contas diferentes da mesma pessoa contra pessoas diferentes (AUC) | 0,917 | 0,853 |
| Conta × conta, pessoas diferentes: média / p95 / máximo | 42% / 58% / 69% | 40% / 56% / 69% |
| iamklaus × Nexus | (contado como pessoas diferentes) | **54%** |
| Balerion | — | o 2º mais parecido do Zapata_BR (61%); sem o Caraxes na amostra |

A queda do AUC vem só do par iamklaus × Nexus: o Nexus tem 2 replays válidos na amostra local e fica em 54% com o iamklaus, enquanto com 19 e 20 partidas do banco o mesmo dono dá 85%. É a lição desta rodada: **com 1 ou 2 replays a nota oscila demais**; a partir de uns 12 por conta ela estabiliza. A tela agora diz isso em "Como ler o resultado".

Os limiares ficam onde estão (70% para "indícios fortes" com par mútuo, 60% para "moderados"): os cinco pares confirmados com bastante partidas ficaram entre 65% e 85%, os dois novos bem acima de 70%, e nenhum dos 2.076 pares de pessoas diferentes passou de 69%. Os pesos também ficam: nada nos pares novos pede outra distribuição, e mexer neles com dois pares a mais seria decorar a amostra.

### O que a amostra pequena não permite dizer

- A taxa de acerto real: com cinco pares confirmados (65% a 85%), ainda são pontos soltos, não uma distribuição. Um deles fica abaixo do limiar de "indícios fortes".
- Se o grupo "Seleção" é tão bom quanto parece (26 pares, quase todos do Klaus, do Phantom e do Oyarzabal).
- Se 70% é o limiar certo. Ele foi escolhido acima do máximo de 629 pares, mas com mais contas algum par de pessoas diferentes vai passar.

## Medidas novas da versão 3 do parser (dez/2026)

Todas vêm de comandos que o replay grava. A calibração usou os 27 replays do projeto (102 impressões digitais de jogadores com mais de 5 minutos, 77 pares da mesma conta em partidas diferentes e 4.859 pares de contas diferentes). AUC = chance de um par da mesma conta ficar mais parecido que um par de contas diferentes (0,5 = acaso).

| Medida | Grupo | AUC | Peso |
| --- | --- | --- | --- |
| eAPM no início (0 a 8 min) | Ritmo | 0,72 | 1 |
| eAPM no meio (8 a 16 min) | Ritmo | 0,68 | 1 |
| eAPM no fim (16 min ou mais) | Ritmo | 0,64 | 0,5 |
| Refaz o grupo na mesma tecla | Grupos de controle | 0,69 | 1 |
| Passagem para a Clássica | Abertura | 0,63 | 1 |
| Passagem para a Heroica | Abertura | 0,58 | 0,5 |
| Unidades por clique de fila (inferido) | Shift e filas | 0,61 | 1 |
| Itens tirados da fila, passagem para a Mítica, 1ª construção | | 0,52 a 0,56 | 0 (só informam) |
| Postura, formação, unidades deletadas, ordem de parar | Ordens e cliques | 0,42 a 0,52 | 0 (só informam) |

Com elas, a nota só de comportamento separou do mesmo jeito (AUC 0,948 contra 0,953 antes), com menos falsos alarmes: os pares de contas diferentes com 70% ou mais caíram de 41 para 23 (de 4.859), e os pares da mesma conta com 60% ou mais foram de 68 para 62 (de 77). O que o replay não grava não entrou: o tipo de unidade guardada em cada grupo (o replay só tem os ids das entidades) e as teclas apertadas.

O coletor reprocessa todas as partidas guardadas com o parser novo (versão 3, 100 por execução), e o cálculo diário publica também a impressão digital completa de cada conta (`/history/behavior`), que o Smurf Detector com uma conta só usa para achar as 25 contas mais parecidas com a análise ao vivo (um botão abre até 50; filtro por mesmo país ou outros países, pelo país do perfil no ranking do aomstats).

## Dados para calibrar

Esta sessão não conseguiu baixar replays do aomstats (a rede do ambiente bloqueia o site e o proxy). Para transformar a nota em uma probabilidade confiável:

1. **20 a 30 contas diferentes com 5 replays cada** (100 a 150 replays, do build atual), de níveis variados. Isso dá a distribuição de "pessoas diferentes" de verdade e permite ajustar os pesos sem decorar.
2. **5 a 10 pares conhecidos de conta principal + smurf** (jogadores que assumem a smurf publicamente, ou contas de streamers), com 5 replays em cada conta. É o teste que importa: smurfs jogam contra adversários mais fracos, e isso pode mudar ritmo e APM.
3. **Alguns jogadores com dois deuses diferentes**, para medir o quanto a impressão digital muda com a civilização.

## Próximos passos

- Ler as tabelas XMB do replay para ter nomes de unidades e tecnologias: com elas entram a **ordem de construção** e **o que vai em cada grupo** (ex.: centro da cidade sempre no 8), que a pesquisa aponta como fortes.
- Banco de impressões digitais para responder "com quem esta conta mais se parece" sem precisar informar os suspeitos, como o orc_brain.
- Detectar mudança de dono da mesma conta (conta vendida ou compartilhada), comparando partidas antigas com recentes.

## Auditoria de 20/12/2026: 20 ciclos com 59 replays

Mais 20 ciclos, agora com os 59 replays do projeto (207 jogadores, 88 contas) e a nota completa do site. O relatório
completo ficou no projeto ("Jogadores parecidos: 20 ciclos de análise"); a bancada é a de `smurf-calibrate.mts` mais os
scripts da pasta `auditoria-parecidos-20-ciclos/bancada` do projeto.

O que mais enganava a nota era o contexto da partida, não os pesos:

| Achado | Número |
| --- | --- |
| 1x1 contra equipe | a mesma pessoa cai de 0,64 para 0,56; Clássica 0,55 no mesmo modo e 0,26 entre modos |
| Deus diferente | a mesma pessoa perde até 17 pontos só por trocar de deus |
| Conta com 1 replay | a própria conta em 1º em 56% dos sorteios (92% com 3); 12 dos 16 pares mútuos falsos |
| Desconto por deus da calibração semanal | top-1 das metades de 94% para 85%: a mediana por deus mistura o deus com o nível de quem o joga |
| Só os primeiros 10 minutos | contas diferentes da mesma pessoa de 0,867 para 0,882 |
| Ajustes de peso (eventos, valor de grupo ausente, cosseno, pesos aprendidos) | menos de 0,01 de AUC |

O que mudou:

1. **Desconto por deus desligado** na calibração semanal (`collector/src/calibrate.ts`).
2. **Trecho dos 10 primeiros minutos** (`ReplayFingerprint.early`, versão 6 do parser, que reprocessa as partidas): a
   nota final é 70% partida inteira + 30% primeiros minutos (`mixEarly`), quando os dois perfis têm o trecho.
3. **Medidas que mudam com o modo** (eras, 1ª pesquisa, fila automática, Ctrl+N por minuto, construções com Shift) usam
   as médias do modo em comum (`alignModes`). Sem modo em comum ficam as da conta inteira: tirá-las piorou a lista.
4. **"Indícios fortes" exige 3 partidas em cada conta**, e o veredito mostra a folga para o 2º mais parecido.
5. `smurf-calibrate.mts` passou a usar `fingerprintReplay`: antes ela não via as eras e media outra nota.

| Teste (59 replays) | Antes | Depois |
| --- | --- | --- |
| Replay × replay: AUC | 0,907 | 0,912 |
| Contas diferentes da mesma pessoa: AUC | 0,867 | 0,878 |
| Metades: a outra metade em 1º | 94% | 94% |
| Conta × conta: par de pessoas diferentes mais alto | 75% | 69% |
| Pares de pessoas diferentes com 70% ou mais | 2 | 0 |
| Pares reais (Cafeína, Zapata, Klaus, Phantom/Oyarzabal) | 65%, 73%, 71%, 83% | 68%, 71%, 71%, 83%, todos em 1º |

## Perfis de pesos (20/12/2026)

A % pode ser calculada com 5 perfis de pesos (Padrão, Teclado, Mãos, Macro e Conta nova), escolhidos no site. O estudo
de 10 ciclos que definiu os pesos está em [perfis-de-pesos.md](perfis-de-pesos.md).

## Constância e chance corrigida (22/12/2026)

Outra auditoria de 20 ciclos, desta vez com o banco: 2.043 contas com 3 ou mais partidas, todas comparadas com todas (1,8 milhão de pares depois de tirar quem jogou junto).

**O problema.** A nota somava parecenças ("a eAPM dos dois é parecida?") sem perguntar se aquilo é raro nem se a própria conta mantém o hábito. E a chance vinha de uma curva ajustada em metades da mesma conta contra adversários, meio a meio: fácil demais. Ela dizia "chance alta" para pares que, no banco, quase nunca são da mesma pessoa.

**A constância** (`packages/parser/src/constancy.ts`). Cada partida vira 272 medidas, projetadas em 80 dimensões aprendidas com o banco, onde a variação entre partidas da mesma conta vale 1. Da média de cada conta sai o log da razão "mesma pessoa ÷ pessoas diferentes" (PLDA, a conta usada para reconhecer vozes). Ele é somado a 50 × a média dos hábitos e levado de volta para 0 a 100%. O modelo é aprendido sem rótulos: as contas conhecidas da mesma pessoa ficam fora do treino. Partidas com eAPM acima de 300 não entram.

| No banco | Nota antiga | Com constância |
| --- | --- | --- |
| Pares da mesma pessoa entre os 100 de nota mais alta (estimado) | 59% | 93% |
| Idem, entre os 200 | 37% | 60% |
| Outra metade da mesma conta em 1º lugar | 80% | 95% |
| Contas conhecidas da mesma pessoa em 1º lugar | 51% | 63% |
| Pares do banco com 70% ou mais | 204 (36% certos) | 119 (90% certos) |
| Pares do banco com 60% ou mais | 10.478 | 989 |

Como a precisão foi estimada: pelo país das contas, que não entra na nota. Pares ao acaso são do mesmo país em 12,3% das vezes; quanto mais acima disso, mais pares são da mesma pessoa. Limites: o ganho nas contas conhecidas (de 51% para 63%) ainda pode ser sorte, porque são poucas pessoas (intervalo de −3 a +19 pontos); a linha das metades usa contas que também entraram no treino (com metade das contas fora dele, 95% também); e um país com muitos amigos treinando junto infla a estimativa.

**Um par confirmado depois.** Em 22/12/2026, com a nota nova já pronta, Max confirmou Mosca_ e Fly_DoubleAgent (30 e 13 partidas). O par deu 79% na nota antiga e 80% na nova, cada conta em 1º lugar na lista da outra. No treino do modelo as duas contavam como pessoas diferentes.

**Mais replays das contas confirmadas (22/12/2026).** Baixamos da World's Edge 892 partidas das 18 contas de 7 pessoas (21 pares); elas ficam só na bancada, não no banco. Com todas as partidas ou com as 60 mais recentes, os 21 pares passaram de 70%, e em 41 das 42 buscas a outra conta ficou acima de todas as contas de outras pessoas (eram 40 com 30 partidas). Nenhum par de pessoas confirmadas diferentes chegou a 60%.

| Partidas por conta | Nota mais baixa entre os 21 pares |
| --- | --- |
| 30 mais recentes | 73% |
| 60 mais recentes | 78% |
| Todas | 81% |

Por isso o cálculo diário passou a usar 60. Também testamos mudar o modelo (a incerteza `FLOOR` de 0,02 a 0,6, e a variação entre contas da mesma pessoa, medida deixando uma pessoa de fora): nada ganhou de forma clara, então ele ficou como estava. Cuidado: parte desses pares foi confirmada porque a ferramenta apontou, o que deixa o acerto um pouco otimista.

No mesmo dia Max confirmou duas das contas que a nota tinha apontado: Zapata e Zapata_PE são do Zapata. Com 8 e 3 partidas elas davam de 71% a 76% com as outras duas contas dele; com mais 120 replays, os 6 pares do Zapata ficaram de 79% a 82% (60 partidas por conta). Agora são 20 contas de 7 pessoas e 26 pares, todos acima de 70%.

As únicas contas de fora que passaram de 70% deram 70% ou mais com as duas contas da mesma pessoa. Estão em `naoConfirmados` (`smurf-labels.json`), à espera de confirmação.

**A chance** (`samePersonChance`) é `0,95 ÷ (1 + e^(−0,38 × (soma − 57)))`, ajustada a essas estimativas: perto de 0 até 60%, 47% em 70%, 93% ou mais a partir de 80%. Vale para um par qualquer do banco; se já existe outro motivo para desconfiar, a chance real é maior. Só aparece no Padrão.

**O que não mudou.** Os outros perfis de pesos continuam só com a soma dos hábitos. O Combinado recebe a constância pela parte do Padrão.

**Treinar de novo.** O modelo é fixo (`constancyModel.ts`, gerado por `packages/parser/scripts/constancy-train.py`). Vale repetir o treino quando o parser mudar alguma das medidas da lista em `constancy.ts` ou quando o banco crescer muito.

## Parâmetros revistos (24/12/2026)

Mais 20 ciclos, agora só sobre os parâmetros da comparação: 42 mil partidas de 3.466 contas. O modelo foi ajustado com 1.674 contas, as escolhas foram feitas em 300 e o resultado foi conferido em 330 que não entraram em nada. As contas confirmadas ficaram fora do ajuste. Exceção: a escala final de três medidas (`stretched`) foi escolhida olhando também parte das 330.

| Mudança | Por quê |
| --- | --- |
| Cada medida conta no máximo 1,75 desvio na constância (era 4) | Uma partida estranha puxava a média da conta |
| 120 dimensões na constância (eram 80) | Hábitos raros ficavam de fora |
| Partida vale ações ÷ (ações + 100) na constância | Partida com poucas ações diz menos |
| Tipos de comando, sequências e intervalo entre ações com a escala esticada | Duas pessoas quaisquer já davam de 67% a 76% nelas |
| Pesos dos blocos: mix 1 → 4, ritmo 2 → 3, filas 1 → 2, uso dos grupos 2 → 1 | Reconhecimento da mesma conta, medida por medida |
| Clique no chão entra na nota; treino em rajada e unidades por clique de fila saem; fila automática com meio peso | Idem |

| Contas que o ajuste não viu (330) | Antes | Agora |
| --- | --- | --- |
| Outra parte da conta em 1º lugar, 1 partida de cada lado | 64% | 68% |
| Idem, 3 partidas | 92% | 95% |
| Idem, com deuses diferentes | 92% | 95% |
| Reconhecida com 1 alarme falso em mil, 1 partida | 55% | 62% |
| Idem, 3 partidas | 91% | 95% |
| Idem, com deuses diferentes | 89% | 94% |

Com 1 alarme falso em 10 mil o resultado é misto: sobe com 1 e 3 partidas e cai de 50% para 46% com deuses diferentes. Nas contas confirmadas não há diferença clara com 5 partidas ou mais: já ficavam quase sempre em 1º. Elas são só 7 pessoas.

**O que não ajudou:** descontar o deus, a duração ou o tamanho do time; juntar a curva de APM; normalizar pela lista de contas mais parecidas; e usar a configuração do PC (texturas, treino automático, controle), que melhora o reconhecimento da mesma conta mas não o de contas diferentes da mesma pessoa. Pôr os 10 primeiros minutos na constância deu resultado misto, e só metade das partidas do banco tem esse trecho: vale repetir quando a coleta terminar de relê-las.

**Troca de modelo.** O índice do banco só ganha as 120 dimensões no cálculo diário seguinte. Até lá, `isCurrentConstancy` percebe que são modelos diferentes, e a comparação com o banco usa só a soma dos hábitos.

## As 7 contas do Balerion (24/12/2026)

Max confirmou mais cinco contas do Balerion/Caraxes: 手紙を手放す, CaOK_Medeiros, Dreaming Tree, SoltaACartaJadinho e Piroca Roxa. Nenhuma tinha entrado no treino do modelo nem na escolha dos parâmetros. Agora são 25 contas de 7 pessoas e 46 pares (`smurf-labels.json`). Nos históricos das 7 contas não há partida em comum nem partidas ao mesmo tempo.

**O que elas mostraram.** Cada conta já ficava à frente de todas as 1.327 outras do banco de teste, mas 10 dos 21 pares davam de 64% a 70%, com chance baixa. As contas foram jogadas em épocas diferentes, e a constância tratava os hábitos como mais fixos do que são.

**Ajuste.** `FLOOR`, a incerteza que não some com mais partidas, passou de 0,1 para 0,2. A escala da nota e a curva da chance foram refeitas para 60% e 70% quererem dizer o mesmo no banco.

| Medida | Antes | Agora |
| --- | --- | --- |
| Nota mais baixa entre os 21 pares do Balerion | 64% | 67% |
| Pares do Balerion com 70% ou mais | 11 de 21 | 14 de 21 |
| Pares confirmados acima de 1 alarme falso em 10 mil, 60 partidas (média por pessoa) | 99,3% | 100% |
| Idem, 10 partidas por conta | 92% | 97% |
| Contas fora do treino (630), outra metade reconhecida com 1 alarme falso em 10 mil | 78% | 75% |
| Idem, 1 alarme falso em mil | 99,5% | 99,5% |

**O que não entrou:** dar mais peso à soma dos hábitos (50 para 100) ajudava os pares confirmados, mas piorava o reconhecimento com 1 partida (de 58% para 54%). `FLOOR` de 0,3 ou mais não trouxe ganho claro sobre 0,2. Cuidado: o ajuste foi escolhido com os mesmos pares da tabela, e só 7 pessoas estão confirmadas.
