# Análise de hotkeys

## O problema

O pedido central do projeto é saber **quais hotkeys o jogador usou**. O replay de AoM Retold, porém, é uma gravação de **comandos de simulação**, não de entrada de teclado ou mouse. Isso é igual ao Warcraft 3: o w3gjs também não vê teclas, ele vê ações. A diferença é que o WC3 grava algumas ações de interface explicitamente (por exemplo "atribuir grupo" e "selecionar grupo"), e no AoM Retold só uma parte disso aparece.

Por isso, cada métrica do AOM Parse vai ter um **nível de confiança**:

| Nível | Significado |
| --- | --- |
| **Direto** | O replay grava o evento. |
| **Inferido** | O evento é reconstruído a partir de padrões com alta confiança. |
| **Estimado** | Heurística estatística; útil para comparar jogadores, não como fato isolado. |

## O que dá para medir

| Métrica | Nível | Como |
| --- | --- | --- |
| Atribuição de grupo de controle (Ctrl+N) | Direto | Comando `changeControlGroup` (37), agrupando os eventos por unidade do mesmo tick |
| Composição de cada grupo ao longo do tempo | Direto | Mesmos eventos, acumulados |
| Selecionar grupo N (tecla N) | Inferido | Troca da seleção do lote para um conjunto igual a um grupo salvo |
| Seleção por clique/caixa vs. por grupo | Inferido | Seleção nova que não corresponde a nenhum grupo salvo |
| Treinar/pesquisar sem selecionar a construção | Inferido | Comando `train`/`research` cujas unidades de origem não estavam na seleção anterior (indício de hotkeys globais de construção, como "ir para o próximo templo") |
| Enfileiramento em lote (Shift+clique) | Inferido | Vários `train` iguais no mesmo tick |
| Uso de fila automática e pré-fila | Direto | Comandos `autoqueue` (66), `prequeueTech` (72), `prebuyGodPower` (75) |
| Poderes divinos e habilidades | Direto | `useProtoPower` (12) |
| Ritmo: APM, eAPM, intervalo entre ações | Direto | Contagem por tick, excluindo comandos "ruidosos" como faz o restoration |
| Seleção de aldeões ociosos, câmera, "ir para" | Estimado | Não aparecem no replay; só podem ser estimados pelo que vem logo depois (por exemplo, uma tarefa para um aldeão que estava parado) |

## O que não dá para medir

- **Qual tecla foi pressionada.** Se o jogador remapeou atalhos, o replay não diz.
- **Movimento de câmera e cliques que não geram comando.**
- **Seleções que não viram comando.** Uma seleção só aparece se vier junto com um lote de comandos **(incerto: falta confirmar se o lote grava a seleção mesmo quando não há comando)**.

## Plano de validação

Antes de publicar qualquer métrica "Inferida", vamos gravar **replays de calibração**: partidas curtas contra a IA em que se faz uma sequência conhecida (por exemplo, "Ctrl+1 em 5 hoplitas, clicar fora, tecla 1, mover"), e conferir que o AOM Parse reconstrói a sequência. Esses replays ficam no repositório como fixtures de teste, com um arquivo `.json` descrevendo o que foi feito.

## Comparação com Warcraft 3

| | Warcraft 3 (w3gjs) | AoM Retold (AOM Parse) |
| --- | --- | --- |
| Atribuir grupo | Ação 0x17 | Comando 37, um evento por unidade |
| Selecionar grupo | Ação 0x18 | Inferido pela seleção do lote |
| Mudança de seleção | Ação 0x16 | Lista de seleção do lote (`entryType & 128`) |
| Hotkeys de habilidade | Ação com id da habilidade | Comando com id do proto/poder |
| Tempo | ms por bloco TimeSlot | Índice do lote / 20 |

## Confirmado nos replays de teste (dez/2026)

- **Ctrl+N (comando 37):** byte 8 do payload = 1 adiciona, 0 remove; `int32` no byte 9 = número do grupo (1 a 9; 0 para a tecla 0). Reatribuir um grupo gera "remove, remove, adiciona" no mesmo tick.
- **Shift:** o bit `0x02` do primeiro byte de pré-argumento marca ordens (`task`) e construções (`build`) enfileiradas.
- **Clique no chão vs. em alvo:** o bit `0x01` do mesmo byte; bate com o `targetId = -1` do payload de `task`.
- **Seleção do lote (`entryType & 128`):** aparece quase sempre em lotes sem comando e com valores que não parecem ids de unidade. Ainda não é usada **(incerto)**.

Essas métricas alimentam o [Smurf Detector](../apps/web/src/pages/SmurfDetector.tsx), que compara hábitos entre contas.
