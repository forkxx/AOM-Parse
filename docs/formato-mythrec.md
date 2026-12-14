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
       └─ Log de comandos            SEM compressão, logo depois do stream zlib; lotes por tick (20/s)
```

Todos os inteiros são **little-endian**. Strings são **UTF-16 LE**, com um `uint16` de quantidade de caracteres seguido de 2 bytes de preenchimento.

## Camada 1: envelope e compressão

| Bytes iniciais | Significado |
| --- | --- |
| `1f 8b` | gzip (o arquivo é `.mythrec.gz`). Descompacte e continue. |
| `07 00 00 00 52 47` | Envelope "RG" (todos os replays de teste). O bloco `l33t` aparece no byte 273. |

- `u32` no byte 23: número de lotes de comandos (ticks). Duração = ticks / 20 segundos.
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

Tipos com tamanho conhecido mas **conteúdo ainda não decodificado**: 18, 39, 55, 73, 78. Um tipo desconhecido faz o restoration falhar; o nosso parser deve **registrar o comando como desconhecido e seguir**, sempre que o tamanho puder ser determinado.

### Pontos de atenção para hotkeys

- **`changeControlGroup` (37)**: o jogo emite **um evento por unidade** ao mudar um grupo (remove todas e adiciona de novo). Agrupar esses eventos por tick reconstrói a ação "Ctrl+N" do jogador.
- **Seleção no lote (`entryType & 128`)**: a lista de unidades selecionadas permite detectar trocas de seleção, que é a base para inferir "selecionar grupo N" (veja [hotkeys.md](hotkeys.md)).
- **`autoqueue` (66), `prequeueTech` (72), `prebuyGodPower` (75)**: refletem recursos de interface do Retold que mudam a forma de jogar e precisam ser separados de ações manuais.

## Compatibilidade entre patches

Os patches do jogo mudam tamanhos de comandos com frequência. O restoration adota a política de **suportar só o build atual**, com comentários datados de cada mudança, e usar versões antigas do parser para replays antigos. Para nós, que vamos analisar o histórico de um jogador, isso é um problema real: precisamos **ler o número do build no replay** (string do tipo `AoMRT_s.exe 452295 //stream/Athens/...`) e escolher a tabela de layouts certa. Veja [arquitetura.md](arquitetura.md#versionamento-por-build).

## Ferramentas úteis para engenharia reversa

- Diferença entre um replay "base" e um replay em que se faz uma única ação nova (o método usado pelo restoration para descobrir comandos).
- Busca por strings conhecidas em UTF-16 LE dentro dos dados descompactados.
- Os scripts `tools/decompress_inner.py` e `tools/trace_command_stream.py` do restoration.
