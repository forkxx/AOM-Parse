# Perfis de pesos da % (20/12/2026)

> Desde 22/12/2026 o Padrão soma a constância à média dos hábitos ([smurf-detector.md](smurf-detector.md#constância-e-chance-corrigida-22122026)). A escala dos outros perfis continua ajustada à nota antiga do Padrão: a mesma % no Padrão é um indício mais forte.

O Smurf Detector soma blocos de comparação (grupos de controle, uso dos grupos, mix de comandos, ritmo, filas, ordens e
cliques, seleção, abertura e deuses) numa média ponderada. Os **perfis de pesos** são cinco maneiras de fazer essa
soma, cada uma valorizando um tipo de comportamento. As medidas, o desconto por poucos eventos, o alinhamento por modo de
jogo e a regra de quem não usa grupos são os mesmos em todos.

Os cinco primeiros mudam os pesos; o sexto, Combinado, tira a média deles (ciclo 11). O perfil é escolhido no site ("Como calcular a %") e vale para a página inteira: matriz, par mais parecido, relatório do
par, "mais parecidos com cada conta", "jogadores com o padrão mais parecido" e a busca no banco. A escolha fica guardada
no aparelho. O código está em `packages/parser/src/weightProfiles.ts` (`CompareOptions.profile`).

| Perfil | Valoriza | Pesos principais |
| --- | --- | --- |
| **Padrão** | todos os blocos (a nota de sempre) | grupos 3, uso dos grupos 2, ritmo 2, micro 2, seleção 2, o resto 1 |
| **Teclado** | atalhos: teclas do Ctrl+N, o que vai em cada grupo, uso dos grupos, seleção | grupos + uso + seleção com 70% do peso |
| **Mãos** | jeito de clicar: eAPM, intervalo entre ações, ordens repetidas, pontos de encontro | ritmo + ordens e cliques com 50% |
| **Macro** | economia: Shift e filas, fila automática, eras, abertura, tipos de comando | filas 2,5, abertura 1,25, mix 1,25 (50%); Mítica e 1ª construção com meio peso |
| **Conta nova** | smurfs: o que a pessoa não troca ao abrir outra conta | sem deuses, sem abertura, mix 0,5; os 10 primeiros minutos valem 70% da nota |
| **Combinado** | não depender de um jeito só de pesar | média das notas dos 5 perfis acima; o relatório do par mostra a nota de cada um |

Cada perfil tem um **ajuste de escala** (`scale`): a nota é levada para a escala do Padrão, de forma que a mediana e o
99º percentil das notas de contas de pessoas diferentes fiquem iguais às do Padrão. Assim 60% e 70% querem dizer a mesma
coisa em todos os perfis.

Na busca no banco, a lista do Padrão continua vindo do cálculo diário. Com outro perfil, o site refaz a lista no
navegador a partir do índice de comportamento que ele já baixa (`behavior.bin`), sem ler nada a mais do banco. Esse
índice não guarda os deuses nem o trecho dos 10 primeiros minutos, então ali a comparação é só da partida inteira.

## O estudo: 10 ciclos com 59 replays

Bancada: os 59 replays do projeto (240 jogadores, 4 pares reais de contas da mesma pessoa: Cafeína, Zapata, Klaus e
Phantom/Oyarzabal), com a nota real do parser (`scoreProfiles` com `opts.profile`). Os testes são os da auditoria dos
20 ciclos: replay × replay (AUC), contas diferentes da mesma pessoa (AUC "cross"), metades da mesma conta (a outra
metade em 1º) e conta × conta (posição dos pares reais e pares falsos com 60% e 70% ou mais). Os scripts ficaram na pasta
do projeto em `auditoria-perfis-de-pesos/bancada`.

1. **Cada bloco sozinho.** Grupos de controle (AUC 0,908) e uso dos grupos (0,888) são de longe os mais fortes; ritmo
   (0,770), mix (0,764), filas (0,720) e micro (0,713) vêm depois; abertura, seleção e deuses ficam em 0,62 a 0,66.
   Nenhum bloco sozinho chega perto da nota completa (0,912), então nenhum perfil pode zerar os outros.
2. **Quais blocos andam juntos** (correlação de Spearman entre as parecenças). Saem três famílias: teclado (grupos, uso
   dos grupos e seleção, 0,65 a 0,73 entre si), mãos (ritmo, micro e mix, 0,17 a 0,33) e macro (filas, abertura e mix).
   Os deuses não andam com nada (até 0,11). Daí os perfis Teclado, Mãos e Macro, mais um que tira o que a pessoa troca.
3. **Teclado.** Família com 50% a 90% do peso: o ganho para em 70% (AUC 0,923, cross 0,890, metades 88% em 1º, os 4
   pares reais em 1º). Com 80% ou mais um dos pares reais cai para 3º e os pares falsos com 70% chegam a 18.
4. **Mãos.** Ritmo + micro com 40% a 70%: a partir de 60% a outra metade da conta deixa de ficar em 1º com frequência
   (79%). Ficou em 50% (AUC 0,888, os 4 pares reais em 1º). Dar mais peso ao intervalo entre ações ou religar as medidas
   de clique zeradas não ajudou.
5. **Macro.** Filas + abertura + mix com 30% a 60%: ficou em 50% com filas valendo o dobro (metades 0,998, os 4 pares
   reais em 1º). A passagem para a Mítica e a 1ª construção voltam com meio peso só aqui.
6. **Sem o que a pessoa troca.** Tirar os deuses sobe a nota de todos os pares reais (o mais baixo, de 68% para até 74%), mas
   também sobe os falsos. Tirar a abertura e dar mais peso aos 10 primeiros minutos melhora as contas diferentes da
   mesma pessoa (cross 0,878 para 0,891).
7. **Quem não usa Ctrl+N.** Em 161 pares em que nenhum dos dois usa grupos, o Teclado espreme as notas (desvio de 0,037
   contra 0,061 do Padrão): diz pouco. O site avisa no relatório do par quando isso acontece no perfil Teclado.
8. **Os perfis são diferentes mesmo?** Entre os 1.830 pares de contas, a correlação com o Padrão fica entre 0,90 e 0,95,
   e só 67% a 78% das 5 contas mais parecidas de cada conta se repetem. Entre Teclado e Mãos ficam 55%.
9. **Conta nova mais distinta.** Com os 10 primeiros minutos em 70% da nota: cross 0,894 (o melhor dos cinco), metades
   91% em 1º e 68% das 5 mais parecidas em comum com o Padrão (eram 74% com 50%).
10. **Mesma escala.** Sem ajuste, cada perfil espalha as notas de um jeito (os pares falsos com 60% ou mais iam de 63 no
    Padrão a 224 no Conta nova). Com o ajuste linear, ficam entre 63 e 83, e os pares com 70% ou mais entre 0 e 3.

### Resultado final (59 replays, com o ajuste de escala)

| Perfil | Replay × replay | Contas da mesma pessoa | Metades em 1º | Falsos com 60%+ / 70%+ | Pares reais (posição) |
| --- | --- | --- | --- | --- | --- |
| Padrão | 0,912 | 0,878 | 85% | 63 / 0 | 71%, 83%, 71%, 68% (todos em 1º) |
| Teclado | 0,923 | 0,890 | 88% | 83 / 2 | 72%, 79%, 70%, 66% (todos em 1º) |
| Mãos | 0,889 | 0,863 | 85% | 70 / 0 | 67%, 82%, 70%, 67% (todos em 1º) |
| Macro | 0,894 | 0,852 | 88% | 82 / 3 | 71%, 88%, 70%, 71% (todos em 1º) |
| Conta nova | 0,913 | 0,894 | 91% | 82 / 0 | 71%, 80%, 68%, 71% (todos em 1º) |

O Padrão continua sendo o mais equilibrado e segue como escolha inicial. Teclado e Conta nova separam um pouco melhor
nesta amostra, mas com só 4 pares reais a diferença não basta para trocar o padrão. Mãos e Macro separam menos: servem
para ver quem se parece num tipo de hábito, não como prova sozinhos.

## Ciclo 11: um perfil Combinado (20/12/2026)

Pedido: juntar os 5 perfis num só. Mesma bancada (59 replays), com as notas já na escala do Padrão:

| Jeito de juntar | Replay × replay | Contas da mesma pessoa | Metades em 1º | Par falso mais alto | Falsos 60%+ / 70%+ | Pares reais |
| --- | --- | --- | --- | --- | --- | --- |
| Padrão (referência) | 0,912 | 0,878 | 85% | 69% | 63 / 0 | 71, 83, 71, 68 (todos em 1º) |
| **Média dos 5** | 0,913 | 0,880 | 91% | 67% | 63 / 0 | 71, 82, 70, 69 (todos em 1º) |
| Mediana dos 5 | 0,915 | 0,881 | 85% | 69% | 62 / 0 | todos em 1º |
| Média geométrica | 0,912 | 0,879 | 91% | 67% | 61 / 0 | todos em 1º |
| Máximo dos 5 | 0,914 | 0,884 | 91% | 74% | 164 / 5 | todos em 1º |
| Mínimo dos 5 | 0,898 | 0,863 | 91% | 64% | 22 / 0 | todos em 1º, notas mais baixas |
| Média sem o pior | 0,915 | 0,883 | 88% | 69% | 75 / 0 | todos em 1º |
| Padrão + Teclado + Conta nova | 0,919 | 0,890 | 88% | 69% | 68 / 0 | todos em 1º |
| Teclado + Conta nova | 0,921 | 0,894 | 85% | 69% | 70 / 0 | todos em 1º |

Juntar não traz informação nova: os 5 perfis somam os mesmos blocos, só com pesos diferentes, então a média é quase um
sexto jeito de pesar. O ganho em AUC fica abaixo de 0,01, dentro do que 4 pares reais conseguem medir. O que a média
dos 5 melhora é a estabilidade: a outra metade da conta fica em 1º em 91% das vezes (85% no Padrão) e o par falso mais
alto cai de 69% para 67%. O máximo infla os falsos e o mínimo derruba os reais. Por isso o Combinado é a média dos 5, e o
relatório do par mostra a nota de cada perfil e em quantos deles o par passa de 60%, que é o que mais ajuda a ler um par
duvidoso.

## Ciclo 12: o par SoniC / Excalibur e o peso do 1º Ctrl+N (20/12/2026)

Entraram mais duas contas da mesma pessoa, **G3N SoniC** (1073751562, também jogou como IamBack) e **Excalibur**
(1076841679), com 12 replays de cada uma baixados pelo proxy do aomstats e da World's Edge (sem ler o banco). A bancada
foi para 83 replays e 5 pares reais (`smurf-labels.json`). O par novo ficou em 1º lugar em todos os perfis.

A análise de 97 contas (`docs/parametros-entre-contas.md`) apontou o segundo do primeiro Ctrl+N como uma das medidas
que mais separam pessoas, e Shift e filas perto do acaso. Na bancada:

| Mudança no Padrão | Replay × replay | Metades em 1º | Falsos 60%+ / 70%+ |
| --- | --- | --- | --- |
| nenhuma | 0,944 | 81% | 93 / 1 |
| **1º Ctrl+N com peso cheio (era 0,5)** | 0,946 | 86% | 80 / 0 |
| Ctrl+N nos 5 primeiros minutos com peso cheio | 0,944 | 81% | 96 / 1 |
| Shift com meio peso | 0,944 | 81% | 96 / 1 |
| Shift fora | 0,943 | 81% | 108 / 1 |

Só o 1º Ctrl+N ajudou, e ele passou a ter peso cheio em todos os perfis. Tirar peso do Shift não melhorou nada (com peso
zero, os falsos com 60% ou mais subiram), então o Shift ficou como estava. As escalas dos perfis foram recalculadas.

### Resultado com 83 replays e 5 pares reais

| Perfil | Replay × replay | Contas da mesma pessoa | Metades em 1º | Falsos 60%+ / 70%+ | Pares reais |
| --- | --- | --- | --- | --- | --- |
| Padrão | 0,946 | 0,942 | 86% | 80 / 0 | todos em 1º |
| Teclado | 0,952 | 0,948 | 88% | 83 / 1 | todos em 1º |
| Mãos | 0,929 | 0,933 | 83% | 82 / 1 | todos em 1º |
| Macro | 0,933 | 0,930 | 86% | 89 / 2 | todos em 1º |
| Conta nova | 0,947 | 0,950 | 90% | 85 / 1 | todos em 1º |
| Combinado | 0,947 | 0,944 | 88% | 67 / 0 | todos em 1º |

Com o par novo, o Combinado ficou com menos pares falsos acima de 60% que qualquer outro perfil (67) e nenhum acima de
70%, com a mesma separação do Padrão.

## Ciclos 13 e 14: as sugestões da análise entre contas (20/12/2026)

Mesma bancada (83 replays, 5 pares reais). Regra: fica só o que melhora sem aumentar os pares falsos.

| Sugestão | Resultado | Ficou? |
| --- | --- | --- |
| Ctrl+N nos 5 primeiros minutos com peso cheio | metades em 1º iguais (81%), falsos 60%+ de 93 para 96 | não |
| Macro: Shift e treino em rajada com meio peso | falsos 70%+ de 2 para 4 | não |
| Macro: 1ª pesquisa e Clássica com peso 2 | pares reais um pouco mais baixos, falsos 70%+ de 2 para 3 | não |
| Combinado com peso 1 em Padrão, Teclado e Conta nova e 0,5 em Mãos e Macro | AUC 0,949 contra 0,947, mas falsos 60%+ de 67 para 70 | não |
| **Teclas de grupo pesadas pela raridade** | falsos 60%+ de 80 para 57 no Padrão e de 67 para 42 no Combinado; pares reais iguais e em 1º | **sim** |

A raridade vale para "Teclas usadas no Ctrl+N", "Ctrl+N nos primeiros 5 min" e "Grupo que recebe as ordens": cada tecla
pesa −log da parte dela nos Ctrl+N das 92 contas (Ctrl+1 47%, Ctrl+2 23%, Ctrl+3 13%, do Ctrl+4 em diante 5% ou menos),
então coincidir em Ctrl+7 conta muito mais que coincidir em Ctrl+1 (`rarityCosineSimilarity`). O ganho se repetiu com
1/√parte (61 e 48 falsos). As escalas dos perfis foram recalculadas.

| Perfil (83 replays) | Replay × replay | Contas da mesma pessoa | Metades em 1º | Falsos 60%+ / 70%+ | Pares reais |
| --- | --- | --- | --- | --- | --- |
| Padrão | 0,950 | 0,946 | 86% | 57 / 0 | todos em 1º |
| Teclado | 0,957 | 0,952 | 90% | 56 / 1 | todos em 1º |
| Mãos | 0,933 | 0,937 | 81% | 57 / 1 | todos em 1º |
| Macro | 0,938 | 0,934 | 88% | 58 / 2 | todos em 1º |
| Conta nova | 0,952 | 0,954 | 90% | 58 / 1 | todos em 1º |
| Combinado | 0,951 | 0,947 | 88% | 42 / 0 | todos em 1º |

## Ciclos 15 a 17: contas sem Ctrl+N, raridade pelo banco e valores típicos (22/12/2026)

Três ajustes propostos a partir da análise das 3.598 contas do banco (`docs/parametros-entre-contas.md`). Regra de
sempre: fica só o que melhora sem aumentar os pares falsos.

**Ciclo 15: contas sem Ctrl+N.** A bancada tinha só 18 contas assim, então baixei mais 90 replays delas pelo proxy
(aomstats e World's Edge, sem ler o banco). A bancada grande ficou com 167 replays, 221 jogadores sem Ctrl+N, 24.079
pares entre eles e 274 pares da mesma conta. Hoje, quando nenhum dos dois usa grupos, os grupos de controle entram com o
valor típico de pessoas diferentes (0,43) e não sobem a nota. Comparei com os falsos fixos nos 15 da regra atual:

| Regra para "nenhum dos dois usa Ctrl+N" | AUC | Partidas da mesma conta acima do corte |
| --- | --- | --- |
| **atual (grupos no valor típico)** | 0,942 | **28,8%** |
| grupos fora da nota | 0,942 | 28,8% (mas 1,2% dos pares diferentes passam de 60%, contra 0,1%) |
| grupos com peso 1 + 1 | 0,942 | 28,8% |
| ritmo com peso 4 | 0,948 | 26,3% |
| ritmo 4, grupos 1 + 1 | 0,948 | 26,3% |
| ritmo 4, intervalo entre ações 3, grupos 1 + 1 | 0,950 | 26,6% |
| ritmo 4, ordens e cliques 3, grupos 1 + 1 | 0,944 | 24,5% |

Dar mais peso ao ritmo sobe a AUC, mas na faixa que importa (acima de 60%) acerta menos partidas da mesma conta com os
mesmos falsos. A regra atual ficou. O que mudou: o relatório do par agora avisa, em **todos** os perfis, que a confiança
é menor quando nenhuma das duas contas usa Ctrl+N (antes só no perfil Teclado).

**Ciclo 16: raridade das teclas pelo banco.** No banco, Ctrl+1 é 54% dos Ctrl+N e cada tecla de 6 a 0 fica perto de 1%
(na bancada iam até 5%). Com a tabela do banco e piso de 0,005, os falsos com 60% ou mais no Padrão foram de 57 para 52 e
a outra metade da conta em 1º de 86% para 88%; o Combinado ficou igual (42). **Entrou.**

**Ciclo 17: valores típicos valem menos.** O peso de cada medida caía quando o meio dos dois valores ficava perto da
mediana do banco (fator 1 − k × tipicidade). Testado nas eras, 1ª pesquisa e ordens repetidas, e em todas as 32 medidas
com quartis no banco, com k de 0,3 a 0,8: os falsos com 60% ou mais subiram em todos os casos (Padrão de 57 para 59 a
94). Tirar peso de quem coincide num valor comum também tira peso de quem difere nele, então a nota perde informação.
**Não entrou.**

| Perfil (83 replays, 5 pares reais) | Replay × replay | Contas da mesma pessoa | Metades em 1º | Falsos 60%+ / 70%+ | Pares reais |
| --- | --- | --- | --- | --- | --- |
| Padrão | 0,951 | 0,947 | 88% | 52 / 0 | todos em 1º |
| Teclado | 0,958 | 0,953 | 90% | 52 / 1 | todos em 1º |
| Mãos | 0,934 | 0,937 | 83% | 55 / 1 | todos em 1º |
| Macro | 0,939 | 0,935 | 88% | 55 / 2 | todos em 1º |
| Conta nova | 0,953 | 0,956 | 90% | 57 / 1 | todos em 1º |
| Combinado | 0,952 | 0,949 | 88% | 42 / 0 | todos em 1º |
