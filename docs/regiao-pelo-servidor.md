# Região estimada pelo servidor

Pedido do Max (14/12/2026): cruzar o país dos adversários com o servidor de cada partida para estimar de onde a conta
realmente joga e conferir se isso bate com a bandeira dela.

## O que o replay e o aomstats dão

- **Servidor da partida:** o replay grava o endereço do relay do PlayFab Party, e dele sai a região do Azure
  (`brazilsouth`, `southcentralus`, `westeurope`…; `setup.server` no parser). É **um servidor para a partida inteira**.
- **País de cada jogador:** a bandeira da conta, do dump semanal do ranking do aomstats (`country`, 550 mil contas).
  É o que a conta declara, não o lugar de onde ela joga.
- Não há ping, IP nem latência no replay.

## Como o jogo escolhe o servidor

A Microsoft não publica como o AoM Retold escolhe. O que é público é o comportamento do PlayFab Party: a rede é criada na
região do Azure de **menor latência medida pelo aparelho que cria a partida**, ou numa lista de regiões preferidas que o
jogo passa a partir dessas medições ([PlayFab Party QoS measurements](https://learn.microsoft.com/en-us/gaming/playfab/features/multiplayer/networking/concepts-regions)).
Jogadores relatam que nos jogos Age o servidor nem sempre é o melhor para todos (ex.: partidas com um sul-americano indo
para o Brasil, [fórum do AoE](https://forums.ageofempires.com/t/server-issues-and-preferences/234186)).

Por isso a estimativa **não supõe** um algoritmo ("o servidor fica no meio", "do anfitrião" etc.) e usa só o caso que
não depende dele:

> Se o servidor fica num continente em que **nenhum outro jogador** da partida está, ele quase certamente foi escolhido
> por causa desta conta. Ex.: partida contra um alemão no servidor do Brasil → a conta provavelmente está na América do
> Sul.

Essas são as **partidas informativas**. Partidas em que o servidor fica no continente de algum outro jogador (o caso
comum, BR contra BR no `brazilsouth`) não contam: são explicadas pelo outro jogador.

## O cálculo

Para cada conta, com todas as partidas guardadas no banco ([`packages/parser/src/region.ts`](../packages/parser/src/region.ts)):

1. Servidor → continente (América do Sul, América do Norte e Central, Europa, Ásia, Oceania).
2. País de cada outro jogador → continente. Partidas com algum país desconhecido são ignoradas.
3. Cada partida informativa é um voto para o continente do servidor.
4. Continente estimado = o mais votado. Confiança:

| Confiança | Partidas informativas | Votos no vencedor |
| --- | --- | --- |
| alta | 4 ou mais | 75% ou mais |
| média | 2 ou mais | 66% ou mais |
| baixa | 1 ou mais | qualquer |

5. Compara com o continente da bandeira: **bate** ou **não bate**.

Calculado uma vez por dia junto com as semelhanças (workflow **Calcular semelhanças**, tabela `regions`). O dump do
ranking fica em cache pelo checksum, para não baixar o mesmo arquivo duas vezes.

## Quantas partidas precisa

O que conta são as partidas **informativas**, não o total. Precisa de **2 para um indício (confiança média)** e **4 para
confiança alta**. Quantas partidas totais isso exige depende de com quem a conta joga:

- quem enfrenta gente de outros continentes com frequência (ranqueada nos horários de pouco movimento, Custom
  internacional) junta 4 informativas em 10 a 20 partidas;
- um brasileiro que só joga contra brasileiros no servidor do Brasil pode ter **zero** informativas em qualquer número
  de partidas. Nesse caso a tela diz "sem partidas informativas", o que não é um indício contra nem a favor.

## Onde aparece

- **Buscar no banco:** linha "Região estimada pelo servidor" no cartão da conta, com a bandeira e se bate.
- **Detalhe do par:** linha nova na tabela "Conexão e configuração". "Bate" quando as duas contas têm estimativa média ou
  alta no mesmo continente.
- **Não entra na nota de hábitos.** É um indício separado.

## Limites

- A bandeira é declarada pela conta. "Não bate" pode ser uma bandeira trocada, uma viagem ou uma VPN, e não prova smurf.
- Estimativa por continente, não por país: Brasil e Argentina caem no mesmo servidor.
- Se o jogo usar outro critério (preferência do anfitrião, sorteio), as partidas informativas continuam válidas na maior
  parte das vezes, mas não sempre. Por isso a confiança exige vários votos.
