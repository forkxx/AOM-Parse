# Smurf Detector pelo banco de dados

Pedido do Max (14/12/2026): depois que a coleta estiver rodando, a análise principal do Smurf Detector passa a ser
**contra o nosso banco**, e não só entre as contas que alguém colou. Colar links de perfis do aomstats vira opcional, e
enviar replays novos vira um bônus que também alimenta o banco.

## Como fica a tela

1. **Escolha um jogador do banco** (padrão). Busca por nome ou id entre as contas que já têm impressão digital
   guardada. O resultado é a lista das contas **mais parecidas com ele entre todas as do banco**, com a nota, o número
   de partidas de cada uma e o link para o detalhe do par (o mesmo painel de hoje: grupos, teclas, radar, histórico).
2. **Comparar contas específicas** (opcional). O fluxo de hoje: colar links do aomstats e cruzar só essas contas. As
   impressões digitais vêm do banco quando existem, e o que faltar é baixado do aomstats na hora.
3. **Enviar replays** (bônus). O arquivo é lido no navegador, como hoje. Além de entrar na análise da tela, a
   impressão digital de cada jogador é enviada ao banco (o arquivo não), e a partida passa a contar para todo mundo.

Todo resultado continua salvo com link permanente (`#/relatorio/<id>`, veja [historico.md](historico.md)).

## De onde vêm os números

```
coletor (a cada 2 h)          ──▶ fingerprints (uma por jogador por partida)
uploads do site e análises ao vivo (bônus) ──▶ fingerprints (origem "upload")
                                        │
cálculo diário (GitHub Actions)         ▼
  1. agrega por conta  ──▶ profiles  (impressão digital média da conta, deuses, nº de partidas, última partida)
  2. compara todas     ──▶ similar   (as 20 contas mais parecidas com cada conta, com a nota)
                                        │
Worker /history/*                       ▼
  GET /history/search?q=     contas do banco por nome ou id
  GET /history/similar/{id}  as mais parecidas (pré-calculadas) + a impressão digital agregada
  GET /history/profile/{id}  as partidas da conta (já existe), para o detalhe do par
  POST /history/upload       impressões digitais de um replay enviado
```

- **Por que pré-calcular:** o Worker grátis tem 10 ms de CPU por requisição, pouco para comparar uma conta com
  milhares. O GitHub Actions (minutos ilimitados, o repositório é público) agrega e compara todo mundo uma vez por dia
  com o mesmo código do site (`aggregateFingerprints` e `compareProfiles` do parser), e o Worker só lê o resultado.
- **Custo:** com ~3.000 contas são ~4,5 milhões de pares; a comparação leva dezenas de microssegundos, então alguns
  minutos por dia. Gravamos só as 20 melhores de cada conta (~60 mil linhas por dia, abaixo do limite de 100 mil
  gravações do D1 grátis). Se a base crescer além disso, o cálculo passa a comparar só as contas que mudaram.
- **Quem entra:** contas com pelo menos 3 partidas guardadas (com menos, a impressão digital é instável; a calibração
  mostra que uma partida só dá notas altas por acaso). O "ele mesmo" (quanto as partidas da conta se parecem entre si)
  também é calculado, como referência.
- **Versão:** só entram impressões digitais na `FINGERPRINT_VERSION` atual. Pesos e limiares novos (recalibração) valem
  no cálculo seguinte, sem recoletar nada.

## Replays enviados (bônus)

- O navegador lê o replay, calcula a impressão digital de cada jogador e envia só isso (poucos KB), junto com o
  `gameguid` da partida.
- O banco usa o `gameguid` para não contar a mesma partida duas vezes (a do coletor e a do upload, ou dois uploads do
  mesmo jogo). Partidas enviadas ganham um id próprio (negativo) e a origem `upload`.
- Além dos arquivos arrastados, todo replay que o site baixa e lê (Smurf Detector, Perfil, comparação com conta) manda as
  impressões digitais do mesmo jeito, junto com o id da partida no jogo (tabela `upload_matches`). Na próxima análise
  da conta, essas partidas e as do coletor saem do banco (até 1000 por conta) e não são baixadas de novo. Quando o
  coletor pega a mesma partida, a versão dele substitui a do site.
- Risco: qualquer um pode enviar dados. Por isso a origem fica guardada, cada envio é limitado (uma partida por vez,
  até 12 jogadores, tamanho máximo) e a tela mostra quantas partidas de cada conta vieram de upload. Se aparecer abuso,
  dá para filtrar ou apagar por origem sem afetar o que o coletor trouxe.

## Antes de a coleta terminar

A coleta é contínua; o que muda é o tamanho da base. Enquanto o primeiro cálculo diário não tiver rodado, ou se o
jogador buscado tiver menos de 3 partidas guardadas, a tela avisa ("banco em formação: N contas, M partidas") e oferece
o modo de hoje (colar links e comparar ao vivo). A primeira coleta grande (os ~2.700 brasileiros ativos) leva alguns
dias, porque cada execução baixa no máximo 150 replays.

## Onde está no código

| Parte | Arquivo |
| --- | --- |
| Tabelas `profiles`, `similar`, `match_guids` | [`collector/schema.sql`](../collector/schema.sql) |
| Cálculo diário | [`collector/src/similarity.ts`](../collector/src/similarity.ts), [`collector/src/similar-main.ts`](../collector/src/similar-main.ts), workflow **Calcular semelhanças** (06:40 UTC, ou Run workflow) |
| Rotas `search`, `similar`, `upload` | [`proxy/aomstats-worker.js`](../proxy/aomstats-worker.js) |
| Tela | [`apps/web/src/SmurfDbSearch.tsx`](../apps/web/src/SmurfDbSearch.tsx) (busca no banco) e `pages/SmurfDetector.tsx` (contas específicas e envio de replays) |

Clicar numa conta parecida carrega as duas contas na análise detalhada de baixo (impressões digitais do banco
primeiro, aomstats para completar) e abre o painel do par; esse resultado é salvo com link permanente como qualquer
outro.

## Padrão de hotkeys mais parecido

No relatório de replay, embaixo de cada teclado de "Teclas de grupo de controle", o botão "Buscar no banco os 5
padrões mais parecidos" lista as contas do banco com o padrão de grupos de controle mais próximo do jogador.

- O cálculo diário grava em `hotkeys` os campos de grupos de controle (`hotkeyFeatures`) de cada conta comparável que
  usa Ctrl+N. O site baixa a lista uma vez (`GET /history/hotkeys`, cache de 10 min) e compara no navegador.
- A nota é `hotkeySimilarity` (parser): as medidas dos grupos "Grupos de controle" (peso 3) e "Uso dos grupos" (peso 2)
  do Smurf Detector; medidas que faltam de um lado são puladas.
- A busca usa sempre o padrão desta partida, não o da conta no banco (com o replay aberto, a impressão digital
  completa; num relatório salvo, só as teclas do Ctrl+N e a frequência). A própria conta fica de fora.
- "comparar" abre o Smurf Detector já com as duas contas (`#/smurf-detector?contas=a,b`).
