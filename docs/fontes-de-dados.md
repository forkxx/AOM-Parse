# Fontes de dados

## 1. Upload manual

O caminho mais simples e o primeiro a ser entregue.

- O usuário arrasta um ou mais `.mythrec` (ou `.mythrec.gz`) para o site.
- O parser roda **no navegador** (nada é enviado a servidor), então não há custo de hospedagem nem questão de privacidade.
- Onde ficam os replays no PC: `C:\Users\<usuário>\Games\Age of Mythology Retold\<id>\replays` **(incerto: confirmar o caminho exato no Steam e no Xbox/Game Pass)**.

## 2. AOM Stats (aomstats.io)

O [aomstats.io](https://aomstats.io) é mantido pelo mesmo autor do aoestats e do restoration. Ele **guarda os replays** das partidas: na lista "Recent matches" de cada perfil há um botão "download replay" com um número ao lado (quantos jogadores daquela partida enviaram o replay).

> Correção (dezembro de 2026): uma versão anterior deste documento dizia que o AOM Stats não tinha download de replays. Estava errado.

| Recurso | Situação |
| --- | --- |
| Partidas de um perfil | `GET https://aomstats.io/api/profile/{profile_id}/matches?leaderboard={id}&before={unix}`. Lista JSON com uma linha por jogador por partida, das mais recentes para as mais antigas; `before` pagina para trás. **Um ranking por chamada**: `0` = não ranqueada/personalizada, `1` = 1v1 ranqueada, `2` = equipes ranqueada. O site busca os três e junta. |
| Campos usados | `match_id`, `profile_id`, `startgametime`, `mapname`, `duration`, `description`, `resulttype`, `team`, `god`, `win`, `replay_file` |
| Arquivo do replay | `GET https://aomstats.io/static/replays/{replay_file}`. Nome no formato `AAAA-MM-DD-{match_id}-{mapa}-{jogadores}.mythrec.gz`. `replay_file` vazio significa que não há replay. |
| Dumps semanais | CSV gzip, gerados todo domingo às 04:00 UTC, com checksum. Uma linha por jogador por partida. Regra de uso: não baixar de novo se o checksum não mudou. |
| Páginas | `/profile/{profile_id}`, `/match/{match_id}`, `/replays`, `/api` |

Esses endpoints **não estão documentados oficialmente**: foram tirados de código público que consome o aomstats (o [aomstats-crawler](https://github.com/pierodelvalle/aomstats-crawler)). Podem mudar sem aviso. Seja gentil com o servidor: buscar sob demanda, sem varreduras em massa.

Fluxo no AOM Parse (página "Perfil AOM Stats"):

```
URL do perfil (profile_id)
   └─ /api/profile/{id}/matches          lista de partidas, agrupadas por match_id
        └─ /static/replays/{replay_file}  .mythrec.gz de cada partida (um por jogador que enviou)
             └─ @aom-parse/parser no navegador
```

O `profile_id` do AOM Stats é o mesmo id de perfil da Relic Link.

### CORS e proxy

Tudo roda no navegador, e **o aomstats.io não libera CORS** (confirmado em dezembro de 2026 no site publicado: o navegador bloqueia a leitura das respostas). Por isso o site passa por um proxy pequeno, [`proxy/aomstats-worker.js`](../proxy/aomstats-worker.js), publicado como Cloudflare Worker (plano gratuito). Ele só repassa `GET` em `/api/...` e `/static/replays/...` e adiciona `Access-Control-Allow-Origin`.

- Publicação: workflow **Deploy proxy** (`.github/workflows/proxy.yml`), a cada mudança em `proxy/` na main ou manualmente. Usa os secrets do repositório `CLOUDFLARE_API_TOKEN` (token com o modelo "Edit Cloudflare Workers") e `CLOUDFLARE_ACCOUNT_ID`. Sem eles, o workflow só avisa e não faz nada.
- O site usa a URL do proxy definida em `apps/web/src/aomstats.ts` (pode ser trocada no build com `VITE_AOMSTATS_PROXY`). Sem proxy, ele cai no aviso com link direto do replay.
- Alternativa sem proxy: pedir ao autor do aomstats para liberar CORS nesses caminhos.

## 3. API da Relic Link / World's Edge

Os jogos da série Age usam o backend "Relic Link". A comunidade documenta os endpoints no [wiki do LibreMatch](https://librematch.github.io/wiki/). Para a série Age of Empires o host é `aoe-api.worldsedgelink.com` e existem:

- `community/leaderboard/getRecentMatchHistory`: partidas recentes por `profile_ids`;
- `community/leaderboard/getReplayFiles`: recebe `matchIDs` (até ~10) e devolve **URLs assinadas e temporárias** (Azure Blob Storage) para o replay de cada jogador da partida. `size = -1` significa que o jogador não enviou o replay. Limite reportado de ~120 requisições por minuto.

O AoM Retold usa o mesmo backend com o codinome **Athens**. Testado em dezembro de 2026 a partir do GitHub Actions:

- host `athens-live-api.worldsedgelink.com`, `title=athens` (`aom` e `age4` dão 404);
- `getReplayFiles?title=athens&matchIDs=[id1,id2,...]` funciona com vários ids e devolve `{result, expiryUnix, replayFiles: [{profile_id, matchhistory_id, url, size, datatype}]}`;
- os replays ficam por **meses**: uma partida de 11/07/2026 (id 40525935, build 606844) ainda baixava em 14/12/2026 e foi lida pelo parser atual sem erro. Partidas que ela não conhece respondem `code 2` (não encontrado). Ainda não sabemos até quantos meses ela guarda;
- inclui partidas personalizadas (Custom) e replays acima de 10 MB.

O **aom.gg** usa essa mesma API no botão "Download replay" (`/replays/{matchId}/download?...`). O site do aom.gg fica atrás de um bloqueio anti-robô (Vercel Security Checkpoint), então o coletor fala direto com a World's Edge, e não com o aom.gg.

O coletor ([historico.md](historico.md)) usa essa API como fonte preferida. O Smurf Detector também: as partidas da conta sem replay no aomstats são procuradas lá pelo nosso Worker (`/history/we/replays?ids=` e `/history/we/replay/{id}`), porque os arquivos ficam num Azure Blob sem CORS.

A página Perfil também junta as duas fontes: além das partidas do aomstats, pede ao Worker `/history/we/matches/{perfil}`, que chama `getRecentMatchHistory?title=athens&profile_ids=[perfil]` (a lista de partidas recentes que o aom.gg mostra) e devolve uma linha por jogador no formato das linhas do aomstats (`source: 'worldsedge'`, com `civ_id` no lugar do nome do deus). Quando a mesma partida está nas duas, valem os dados do aomstats. As partidas sem replay no aomstats são procuradas em `/history/we/replays`, e a página lê os replays mais recentes (banco, aomstats ou World's Edge) para montar o perfil do jogador: heatmap de hotkeys, hábitos de comando e o cartão em PNG.

O aom.gg e o aomstats usam o mesmo id de perfil (o da Relic/World's Edge). Por isso o Smurf Detector, o Perfil e a busca no banco aceitam links de perfil dos dois sites (`apps/web/src/profileId.ts`) e tratam como a mesma conta. Links de partida ou de download de replay do aom.gg têm o id da partida e são recusados.

Outras observações:

- Essas APIs não são oficiais nem documentadas pela Microsoft; podem mudar ou bloquear acesso sem aviso.
- O navegador provavelmente vai ser barrado por CORS, então a busca de replays precisa de um backend leve (veja [arquitetura.md](arquitetura.md)).
- Os links de download expiram: baixar e guardar no cache imediatamente.

## 4. Outras fontes

| Fonte | Observação |
| --- | --- |
| [aom.gg](https://aom.gg) | Tem uma seção de replays enviados por usuários. Não há API pública documentada. |
| `api.ageofempires.com/api/agemyth/Leaderboard` | Ranking oficial usado pelo aom.gg. Útil para buscar jogadores por nome. |
| Torneios | Pacotes de replays publicados por organizadores; ótimos para fixtures de teste e para comparar profissionais. |
