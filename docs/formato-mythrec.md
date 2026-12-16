# Formato `.mythrec` (Age of Mythology: Retold)

O formato **não tem documentação oficial**. Tudo aqui vem de engenharia reversa feita pela comunidade, principalmente o [restoration](https://github.com/jerkeeler/restoration) (Go, versão `v0.6.0` em dezembro de 2026) e o parser do [aom.gg](https://github.com/erin-fitzpatric/next-aom-gg) (TypeScript, baseado no protótipo em Python do Logg-y). Este documento resume esse conhecimento para orientar o nosso parser. Onde algo é incerto, está marcado como **(incerto)**.

## Visão geral

Estrutura confirmada nos replays de teste (build 608707, dezembro de 2026):

```
[ gzip opcional ]                    arquivos baixados de serviços costumam vir como .mythrec.gz
  └─ envelope "RG"                   u32 7, "RG", u32 @23 = número de ticks, token "sv" + u32
       ├─ [ bloco "l33t" ]           "l33t" + u32 (tamanho descompactado) + stream zlib
       │    └─ Cabeçalho (nó BG)     árvore de nós (token de 2 letras + tamanho uint32)
       │         ├─ FH               string do build, ex. "AoMRT_s.exe 608707 //stream/Athens/stable"
       │         ├─ MP/ST            "profile keys": jogadores, deuses, mapa, semente, opções
       │         ├─ GM/GD            tabelas XMB (civs, techtree, proto, powers) que traduzem IDs em nomes
       │         └─ J1               snapshot do estado do jogo no tick 0 (terreno TN, entidades Z1)
       ├─ 37 bytes                   u32 31 + 33 zeros (separador)
       ├─ Log de comandos            SEM compressão, logo depois do stream zlib; lotes por tick (20/s)
       └─ Tabela de sincronia        ~140 KB no fim do arquivo: etiquetas de depuração do motor (veja abaixo)
```

Mapa completo do arquivo e cobertura do parser: veja [Auditoria de dez/2026](#auditoria-de-dez2026-20-ciclos).

Todos os inteiros são **little-endian**. Strings são **UTF-16 LE**, com um `uint16` de quantidade de caracteres seguido de 2 bytes de preenchimento.

## Camada 1: envelope e compressão

| Bytes iniciais | Significado |
| --- | --- |
| `1f 8b` | gzip (o arquivo é `.mythrec.gz`). Descompacte e continue. |
| `07 00 00 00 52 47` | Envelope "RG" (todos os replays de teste). O bloco `l33t` aparece no byte 273. |

- `u32` no byte 23: número de lotes de comandos (ticks). Duração = ticks / 20 segundos.
- `u32` no byte 27: offset do **fim do log de comandos** (início da tabela de sincronia). Confirmado nos 3 replays.
- `u8` no byte 36: **jogador que gravou o replay** (ponto de vista). Bate com o nó `BG/SM` e com o dono dos arquivos de teste.
- Bytes 46 e 154: duas listas `u32 25` + 25 × `u32` (nível de cada categoria de sincronia e checksums do estado inicial).
- `sv` + `u32` (tamanho do bloco + 4) + `u32` (tamanho do bloco l33t, do "l33t" até o fim do zlib).
- Token `sv` seguido de `u32`: referência perto do fim do stream zlib. O primeiro lote de comandos começa 19 bytes antes do primeiro rodapé `19 00 00 00` depois dessa posição (método do restoration, confirmado nos 4 replays de teste).
- O stream zlib **não vai até o fim do arquivo**. O `DecompressionStream` do navegador rejeita isso ("trailing junk"), por isso o parser usa o [fflate](https://github.com/101arrowz/fflate), que para no fim do stream.
- O `uint32` depois de `l33t` é o tamanho descompactado (confirmado).

## Profile keys (MP/ST)

`int32` com o número de chaves e, para cada chave: string (nome), `int32` (tipo) e o valor. Tipos: 1 e 2 = `int32`, 3 = estado de sync (8 bytes), 4 = `int16`, 6 = bool, 10 = string. Chaves úteis: `gamemapname`, `gamerandomseed`, `gameplayerNname`, `gameplayerNciv` (deus maior), `gameplayerNteamid`, `gameplayerNcolor` e `gameplayerNrlinkid`, que é o **id do perfil no aomstats.io**.

Deuses confirmados pelo nome dos arquivos de teste: 6 Set, 8 Odin, 14 Fuxi, 18 Tsukuyomi, 23 Quetzalcoatl.

## Camada 2: árvore do cabeçalho

Cada nó é:

```
token   2 bytes ASCII (A-Z, a-z, 0-9), por exemplo "BG", "GM", "PL"
length  uint32 com o tamanho do conteúdo
payload length bytes
```

- O nó raiz é `BG`.
- Só alguns tokens têm filhos: `BG`, `J1`, `PL`, `BP`, `MP`, `GM`, `GD`. Os demais são folhas.
- Os filhos não ficam necessariamente colados: o restoration varre até 50 bytes procurando o próximo par de letras válido.
- O token `kL`, que aparece logo depois de `BG/GM/GD`, é ignorado porque quebra a leitura (**incerto: significado desconhecido**). O nó `BG/GM/GD/uI` também é tratado como especial.

Caminhos relevantes:

| Caminho | Conteúdo |
| --- | --- |
| `BG/GM/GD` | Arquivos XMB embutidos (tabelas de dados do jogo da partida) |
| `BG/MP/ST` | Metadados da partida ("profile keys": jogadores, mapa, semente, opções) |
| `BG/J1/PL` | Dados por jogador |
| `BG/J1/TN` | Terreno: grupos de textura, grade de tiles, água, mapa de altura |
| `BG/J1/Z1` | Todas as entidades no início da partida (id, dono, posição, proto) |

O pacote [`@aom-parse/parser`](../packages/parser) já implementa o envelope, a descompressão, a árvore do cabeçalho, o build e as profile keys. Observação: dentro de `J1` a varredura de tokens encontra muitos "nós" de 4 bytes que provavelmente são falsos positivos **(incerto)**.

## Camada 3: XMB

XMB é XML em formato binário. Os replays carregam suas próprias tabelas (civilizações, árvore de tecnologias, unidades/protos, poderes). Isso é ótimo para nós: **os IDs numéricos dos comandos podem ser traduzidos usando as tabelas do próprio replay**, o que reduz a dependência de dados externos por patch.

## Camada 4: log de comandos

O jogo roda a **20 ticks por segundo**. O log fica **fora** do bloco compactado e é uma sequência de **lotes** (command lists), um por tick:

```
entryType   uint32 (máscara de bits: 1, 32, 64, 128)
...         bytes de controle
numItems    uint8 (se entryType & 32) ou uint32 (se entryType & 64)
comandos    numItems comandos
seleção     se entryType & 128: uint8 n + n * uint32 (ids de unidades selecionadas)
rodapé      começa com 0x19 00 00 00, tamanho variável
entryIdx    uint32, índice sequencial do lote (tempo = entryIdx / 20 segundos)
```

Cada comando tem um cabeçalho comum:

- tipo do comando (1 byte, no offset +1);
- id do jogador (até 12);
- lista de unidades de origem (`uint32` cada);
- lista de vetores de origem (`float32 x, y, z`, `(-1,-1,-1)` significa "sem posição");
- bytes de pré-argumento;
- payload específico do tipo.

### Tipos de comando conhecidos

Lista do restoration `v0.6.0`:

| ID | Nome | ID | Nome |
| --- | --- | --- | --- |
| 0 | task (mover, atacar, coletar) | 35 | autoScoutEvent |
| 1 | research | 37 | changeControlGroup |
| 2 | train | 38 | repair |
| 3 | build | 41 | taunt |
| 4 | setGatherPoint | 44 | cheat |
| 7 | delete | 45 | cancelQueuedItem |
| 9 | stop | 48 | setFormation |
| 12 | useProtoPower (poder divino / habilidade) | 53 | startUnitTransform |
| 13 | marketBuySell | 66 | autoqueue |
| 14 | ungarrison | 67 | toggleAutoUnitAbility |
| 16 | resign | 68 | timeShift |
| 19 | tribute | 69 | buildWallConnector |
| 23 | finishUnitTransform | 71 | seekShelter |
| 25 | setUnitStance | 72 | prequeueTech |
| 26 | changeDiplomacy | 75 | prebuyGodPower |
| 34 | townBell | | |

Tipos com tamanho conhecido mas **conteúdo ainda não decodificado**: 39, 55, 73, 78. O 18 foi deduzido na calibração de dez/2026 (veja abaixo). Um tipo desconhecido faz o restoration falhar; o nosso parser deve **registrar o comando como desconhecido e seguir**, sempre que o tamanho puder ser determinado.

### Pontos de atenção para hotkeys

- **`changeControlGroup` (37)**: o jogo emite **um evento por unidade** ao mudar um grupo (remove todas e adiciona de novo). Agrupar esses eventos por tick reconstrói a ação "Ctrl+N" do jogador.
- **Seleção no lote (`entryType & 128`)**: a lista de unidades selecionadas permite detectar trocas de seleção, que é a base para inferir "selecionar grupo N" (veja [hotkeys.md](hotkeys.md)).
- **`autoqueue` (66), `prequeueTech` (72), `prebuyGodPower` (75)**: refletem recursos de interface do Retold que mudam a forma de jogar e precisam ser separados de ações manuais.

## Compatibilidade entre patches

Os patches do jogo mudam tamanhos de comandos com frequência. O restoration adota a política de **suportar só o build atual**, com comentários datados de cada mudança, e usar versões antigas do parser para replays antigos. Para nós, que vamos analisar o histórico de um jogador, isso é um problema real: precisamos **ler o número do build no replay** (string do tipo `AoMRT_s.exe 452295 //stream/Athens/...`) e escolher a tabela de layouts certa. Veja [arquitetura.md](arquitetura.md#versionamento-por-build).

### Tabela de layouts por build

O parser lê o número do build em `BG/FH` e aplica `LAYOUT_CHANGES` (`commands.ts`). Diferente do restoration, que só lê o
build atual, um replay antigo é lido com os tamanhos do seu build.

| Build | Mudança | Como foi confirmado |
| --- | --- | --- |
| < 601511 (até abril/2026) | `prequeueTech` (72) tem 13 bytes de payload (8 × 0xff, id da tecnologia, u8 1) em vez de 16 | 16 replays 3v3 do Afim nos builds 592914 e 595758: com 16 bytes, a leitura parava entre 1% e 80% da partida; com 13, os 16 leem até o fim, terminam em `commandLogEnd` e as tecnologias resolvem nomes (ex. `ClassicalAgeUllr`) |
| < 601511 | o catálogo de unidades fica em `GD/gd` ("proto") e não em `GD/mU` | já tratado em `parseXmbMap` |
| < 534149 (até o começo de 2025) | `finishUnitTransform` (23) tem 14 bytes em vez de 18, `seekShelter` (71) 8 em vez de 12 e a provocação (41) 41 em vez de 45 | partidas 13502805 e 13615044 (build 523280) e 8767171/11316372 (505309/512899) com os tamanhos antigos; 7 partidas dos builds 534149, 537250 e 553002 com os novos. O 41 acompanha o 71 como no restoration (inferido: nenhum replay antigo de teste tem provocação) |
| < 502628 (2024) | `setGatherPoint` (4) tem 28 bytes em vez de 32 | partida 5778306 (build 490745) com 28; 8223430 (502628) já com 32 |

O resto do formato (lotes, checksums, tabela de sincronia, snapshot) é igual nesses builds. Fixture:
`fixtures/kii-afim-3v3-build595758.mythrec`.

### Envelopes antigos

O primeiro `u32` do arquivo é a versão do envelope:

| Versão | Builds | Diferença |
| --- | --- | --- |
| 7 | 564659 em diante | formato descrito acima |
| 6 | 523280 a 559086 (2025) | o rodapé de cada lote tem 8 bytes depois do byte `1` (no 7, só depois do `0`). Sem isso a leitura parava no 1º lote com "índice de lote fora de ordem: 0, esperava 1" |
| 5 | até 512899 (2024) | o arquivo inteiro (depois do gzip) é um bloco `l33t`. Dentro dele: o envelope sem `"RG"` + `u32 21` (257 bytes; jogador que gravou em `@30`), o nó `BG` em 257 e o log de comandos logo depois do cabeçalho, até o fim dos dados. O número de lotes não é gravado (`ticks` = 0). Sem isso, 'Esperado nó raiz "BG", encontrado ""' |

Algumas partidas de 2025 (ex.: 15485018, 15606637, 15887058) vêm da World's Edge como um arquivo de 24 bytes (gzip de 4 bytes
sem sentido): não há replay. O parser avisa "Arquivo vazio ou corrompido na fonte".

Fixtures: `fixtures/oasis-3v3-build523280-envelope6.mythrec.gz`, `fixtures/alfheim-3v3-build534149-envelope6.mythrec.gz` e `fixtures/marsh-1v1-build490745-envelope5.mythrec.gz`
(baixados da World's Edge em dez/2026).

Nos replays antigos também apareceram tipos que não existiam nos de dezembro: garrison (18), tribute (19), townBell (34),
autoScoutEvent (35), timeShift (68), seekShelter (71), 73 (payload só com o prefixo) e 55, um comando do jogador com um
ponto no mapa, provavelmente o sinalizador para aliados (inferido).

## Ferramentas úteis para engenharia reversa

- Diferença entre um replay "base" e um replay em que se faz uma única ação nova (o método usado pelo restoration para descobrir comandos).
- Busca por strings conhecidas em UTF-16 LE dentro dos dados descompactados.
- Os scripts `tools/decompress_inner.py` e `tools/trace_command_stream.py` do restoration.

## Auditoria de dez/2026 (20 ciclos)

Vinte ciclos de leitura byte a byte dos 3 replays de teste (build 608707), comparando cada campo entre comandos, lotes e
partidas. O script [`replay-audit.mts`](../packages/parser/scripts/replay-audit.mts) mede a cobertura
(`npx tsx packages/parser/scripts/replay-audit.mts`), e [`test/audit.test.ts`](../packages/parser/test/audit.test.ts) trava os
achados.

### Cobertura antes e depois

| Medida (tundra, 4,6 MB) | Antes | Depois |
| --- | --- | --- |
| Bytes do arquivo com significado conhecido | ~68% (zlib e estrutura do log) | 99,9% (sobram 36 bytes constantes do envelope, o separador de 37 bytes e o último `u32`) |
| Checksums de sincronia (28,8% do arquivo) | pulados como "rodapé" | lidos por tick e categoria |
| Tabela do fim do arquivo (3,2%) | não se sabia que existia | lida inteira (1.277 a 1.360 etiquetas) |
| Cabeçalho descompactado (23 MB) | 55,6% decodificado | 56,4% decodificado + 23,9% com estrutura conhecida |
| Payload dos comandos | 9 campos lidos | 92% dos bytes com significado, todos os 21 tipos que aparecem nos testes com leitura campo a campo |

### Diário dos ciclos

1. **Mapa do arquivo**: o `u32 @27` do envelope é o fim do log; depois dele há ~140 KB que ninguém lia.
2. **Tabela de sincronia do fim**: `u32 25` + 25 níveis, `u32 N` e N etiquetas `{texto, arquivo-fonte, índice<<16 | linha, categoria, tipo do valor}` + `u32` final. São pontos de verificação do motor (ex. `getRand()` em `syncmacros.h`). Ver `trailer.ts`.
3. **Envelope**: jogador que gravou (`@36`), tamanho do bloco l33t (depois de `sv`), níveis e checksums iniciais. 36 bytes seguem constantes e sem significado.
4. **Rodapé dos lotes**: `u8 n + n bytes` (sempre 0), `u8 1`, `u32 25` e **25 checksums de sincronia por tick**. As categorias foram nomeadas pelos arquivos-fonte das etiquetas (0 aleatoriedade, 1 recursos, 7 tecnologias, 8 comandos, 10 movimento, 17 projéteis, 20 poderes divinos...). Categorias 12, 15, 23 e 24 nunca mudam.
5. **Cabeça dos lotes**: o campo depois de `entryType` é um ajuste de tempo em ms (int8 se `entryType & 1`). Quase sempre 0; a soma da partida dá 50 nos 3 replays. Valores fora de zero parecem compensação de atraso da rede (inferido).
6. **Seleção (`entryType & 128`)**: só grava a seleção de **quem gravou** (~97% dos ids são unidades dele; o resto são unidades inimigas ou da natureza clicadas para inspecionar). Métricas de seleção só valem para o dono do replay.
7. **Cabeçalho dos comandos**: `u8 1, u32 tipo, u8 tipo, u32 jogador, 8 × 0xff, u32 3, u32 1, u32 jogador, u32 sourceKind`. `sourceKind` 0 = a lista traz unidades; 3 = comando do jogador (poder divino, muralha, mercado, desistência, provocação) e a lista traz o próprio jogador ou os destinatários. Ungarrison (14) tem 12 bytes a mais: o int32 do meio é o **proto da unidade a desguarnecer** (ex. `VillagerEgyptian`).
8. **Pré-argumentos**: bit 1 do primeiro byte = Shift (enfileirado), bit 0 = clique no chão. O último byte só passa de 0 quando a mesma seleção repete a ordem em até ~1 s (contagem de cliques repetidos, inferido).
9. **task (0)**: `-1, -1, alvo, 0, posição do alvo, alcance (1.0), -1, -1, -1`. Alvo -1 = clique no chão (o ponto fica nos vetores do comando).
10. **train (2)**: a quantidade é sempre 1 e o **Shift+clique gera 5 comandos no mesmo lote**. O restoration (e o nosso resumo até aqui) lia o byte seguinte ao payload como quantidade; esse byte é o tamanho da seleção do lote, o que inflava contagens (Fire Archer de 32 para 59 em oasis). Corrigido em `summary.ts`.
11. **build (3)** e **setGatherPoint (4)**: posição, alvo e o id da construção. Os ids 0, 1 e 2 são os centros urbanos iniciais.
12. **useProtoPower (12)**: ponto 1 e 2, alvo e poder; em poderes divinos `units` = [jogador] e o int32 @8 é -1.
13. **Demais tipos**: grupo de controle (`u8 adiciona`, `u8 grupo 0..9`), muralha (proto `WallConnector`, ponto e **vetor de direção unitário**), portão (`finishUnitTransform` → `WallGate`), mercado (recurso 2 = comida, quantidade negativa = venda), formação (0 linha, 1 caixa, 2 espalhada), provocação (número + destinatários), autoqueue, prequeueTech, cancelamento (id do item da fila), postura, habilidade automática (liga/desliga), desistência (jogador). Ver `details.ts` e `PAYLOAD_FIELDS` em `audit.ts`.
14. **Ids de entidade**: 18 bits de índice do slot + geração nos bits altos (`262189 = 1 << 18 | 45`).
15. **Profile keys não usadas**: id único da partida (`gameguid`, igual a `gamesessionguid`), id PlayFab de cada conta (`gameplayerNpfentity`), lista de civs, deus aleatório, retrato, personalidade de IA, velocidade, titãs, pausa restrita, trava de times, eras inicial/final, CRC do mapa e o estado de sync (8 bytes). Ver `settings.ts`.
16. **Nós pequenos de BG**: `SR` = 6 estados do gerador aleatório (o último é a semente), `SM @4` = quem gravou, `SH` = deus de cada jogador, `TR` = gatilhos do mapa (tundra traz o script de neve `trRenderSnow`), `CM` = 50 floats da câmera inicial.
17. **Idioma de quem gravou**: o nome do jogador 0 no snapshot vem traduzido ("Mãe Natureza" = português) e o grupo de gatilhos aparece como "Não agrupado".
18. **Snapshot do mapa (J1/Z1, J1/TN)**: 127 × 127 tiles de 2 m, todas as entidades iniciais com posição (centros urbanos = posição inicial de cada jogador, minas, caça, relíquias, assentamentos, árvores).
19. **Jogadores no snapshot (J1/PL/BP)**: nome, civ, **poder divino inicial** (P9, ex. `GreatHunt` para Odin) e o pacote HD (P2 @20, bate com `assetpack`). P2 @24 guarda um float que se repete para a mesma conta nos 3 replays (Nexus = 2,953) e muda entre contas: pode ser um identificador estável da conta ou de configuração, a confirmar com mais replays.
20. **Medidor de cobertura** (`auditReplay`) e testes de regressão para tudo acima.

### O que continua desconhecido

- Envelope: `u32 21 @6`, `u32 1 @18`, `u32 24 @31` e bytes fixos ao redor (36 bytes, iguais nos 3 replays).
- O separador de 37 bytes entre o zlib e o log e o último `u32` do arquivo (não é CRC32 do arquivo nem do log).
- Payload: alcance em task (sempre 1.0), rotação em build (sempre -1), float ±1 e int32 @8 em useProtoPower, os 33 bytes finais de taunt, o int32 de repair (12).
- Tipos sem ocorrência nos testes (prebuyGodPower 75 e os opacos 39, 55, 78; o 73 apareceu uma vez sem dar para decodificar): só o tamanho é conhecido; o campo de prebuyGodPower em `details.ts` é hipótese. Tributo, cheat, timeShift, seekShelter e o 18 foram lidos na calibração (abaixo).
- Cabeçalho: `J1/KB` (2,2 MB), `J1/W1..W9` (1,6 MB), `J1/TM` (0,7 MB), as grades do terreno (formato conhecido pelo restoration, não lido aqui), o resto de `J1/PL` e ~100 nós pequenos de `J1` (4 bytes cada).
- A "versão" `GT`, `R3` e `MM`.

## Calibração de dez/2026 (21 replays, 1v1 a 3v3)

Os 21 replays do Max (20 do build 608707 e 1 do 606844, de 2 a 6 jogadores, lobbies ranqueados e personalizados) foram todos lidos sem erro. O que eles ensinaram:

- **`PL/BP/P2 @24` é o id do perfil Relic**, não um float: 1077740313 (Nexus) lido como float dá 2,9533. É da conta, não do PC. Agora `SnapshotPlayer.profileId`.
- **`J1/RN` (linha de geração do mapa)**: duas strings, o nome do mapa e `0/<mapa>.xs/<semente>/<n>/` seguido de `<time>/<civ>/<cor>` para cada jogador (time base 1). É o **time real** da partida: em lobbies sem trava de times o `gameplayerNteamid` vem -1 para todos (3v3 de oasis e yellow river, 1v1 de elysium). Ver `mapscript.ts`; `ReplayPlayer.team` usa o RN quando o lobby grava -1.
- **Vagas vazias**: lobbies personalizados gravam "Player 7..12" ou "Jogador 3..12" com `gameplayerNid = -1`. Não são jogadores e saem da lista.
- **Idioma de quem gravou**: português, inglês, espanhol, italiano e francês apareceram ("Madre Natura", "Mère Nature"...). O idioma é de quem gravou, então muda de replay para replay da mesma partida.
- **Partida reiniciada**: um 3v3 de yellow river tem só 60 lotes (3 s) e 12 desistências. Lê normal; o Smurf Detector ignora jogadores com menos de 3 min ou 100 ações.
- **Tributo (19), visto na segunda rodada (14 tributos em dois 4v4):** o jogador que manda está no cabeçalho em `@6`, como nos outros tipos; o restoration lia `@7` e dava sempre 0. Payload: `-1, -1, recurso, destinatário, quantidade (float), taxa (float), u8 1`. Os destinatários são sempre do time de quem manda, e a taxa é 20% da quantidade (0 depois da tecnologia que tira a taxa). Recursos: 0 ouro, 1 madeira, 2 comida.
- **Comandos vistos pela primeira vez:**

| Tipo | Nome | Payload e lista de unidades |
| --- | --- | --- |
| 18 | garrison (inferido) | unidades + int32 @8 = id de uma construção do próprio jogador (0..11 são as construções iniciais, como o centro urbano). Aparece logo depois de desguarnecer |
| 34 | townBell | sem payload; `units` traz o id do centro urbano |
| 35 | autoScoutEvent | `-1, n, -1`, um evento por batedor (n = 1, 2, 3), com o ponto no vetor |
| 44 | cheat | `-1, -1, código, argumento` (100/2 e 100/4 no único replay com cheats; significado incerto) |
| 68 | timeShift | construção atlante em `units`, destino no vetor; payload fixo `0, 0, -1.0, -1.0, 0, 0` |
| 71 | seekShelter | aldeões em `units`; payload `-1, -1, 0` |
| 73 | ? | 1 ocorrência: uma unidade, payload `-1, -1`, pré-argumento com 5. Continua opaco |
