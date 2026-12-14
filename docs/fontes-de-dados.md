# Fontes de dados

## 1. Upload manual

O caminho mais simples e o primeiro a ser entregue.

- O usuário arrasta um ou mais `.mythrec` (ou `.mythrec.gz`) para o site.
- O parser roda **no navegador** (nada é enviado a servidor), então não há custo de hospedagem nem questão de privacidade.
- Onde ficam os replays no PC: `C:\Users\<usuário>\Games\Age of Mythology Retold\<id>\replays` **(incerto: confirmar o caminho exato no Steam e no Xbox/Game Pass)**.

## 2. AOM Stats (aomstats.io)

O [aomstats.io](https://aomstats.io) é mantido pelo mesmo autor do aoestats e do restoration. O que se sabe em dezembro de 2026:

| Recurso | Situação |
| --- | --- |
| API em tempo real | **Não existe.** A [página da API](https://aomstats.io/api) diz isso explicitamente. |
| Dumps semanais | CSV gzip, gerados todo domingo às 04:00 UTC, com checksum. Uma linha por jogador por partida. |
| Campos do dump de partidas | `match_id`, `matchtype_id`, `leaderboard_id`, `profile_id`, `old_elo`, `elo`, `mapname`, `startgametime`, `completiontime`, `duration`, `resulttype`, `patch`, `win`, `god`, `team`, entre outros |
| Dump do ranking | `profile_id`, `alias`, `rating`, `rank`, `wins`, `losses`, `country`, etc. |
| Páginas | `/profile/{profile_id}`, `/match/{match_id}`, `/replays` |
| Download de replay | **Nenhum link de download** nas páginas de perfil, partida ou replays. |
| Regra de uso | Não baixar um dump mais de uma vez se o checksum não mudou. |

O que isso significa para nós: **o AOM Stats resolve a lista de partidas de um perfil, mas não entrega o arquivo do replay.** O fluxo proposto é:

```
perfil AOM Stats (profile_id)
   └─ lista de match_id do jogador   (dump semanal do AOM Stats, ou API da Relic para partidas recentes)
        └─ arquivo .mythrec de cada partida   (API da Relic/World's Edge, veja abaixo)
             └─ AOM Parse
```

Como o `profile_id` do AOM Stats é o mesmo id de perfil da Relic Link, aceitar uma URL do tipo `https://aomstats.io/profile/1073767491` e extrair o id é trivial.

**Melhor caminho a médio prazo:** conversar com o autor do aomstats. Ele já baixa e parseia replays com o restoration para calcular eAPM e deuses menores, então pode haver interesse em expor os replays ou em integrar as nossas métricas de hotkeys.

## 3. API da Relic Link / World's Edge

Os jogos da série Age usam o backend "Relic Link". A comunidade documenta os endpoints no [wiki do LibreMatch](https://librematch.github.io/wiki/). Para a série Age of Empires o host é `aoe-api.worldsedgelink.com` e existem:

- `community/leaderboard/getRecentMatchHistory`: partidas recentes por `profile_ids`;
- `community/leaderboard/getReplayFiles`: recebe `matchIDs` (até ~10) e devolve **URLs assinadas e temporárias** (Azure Blob Storage) para o replay de cada jogador da partida. `size = -1` significa que o jogador não enviou o replay. Limite reportado de ~120 requisições por minuto.

O AoM Retold usa o mesmo backend com o codinome **Athens** (o build do jogo aparece como `//stream/Athens/...`). Porém:

- a documentação pública só lista `title=age1..age4`, **não confirma** um host ou `title` para o AoM Retold;
- não encontramos confirmação pública de que `getReplayFiles` funcione para partidas do AoM Retold;
- o código do aom.gg tem um comentário dizendo que a integração com `worldsedgelink.com` "ainda não funciona".

Isso fica como **questão em aberto número 1** do projeto (veja o [roadmap](roadmap.md)). O primeiro passo da fase 3 é um teste exploratório com um `match_id` conhecido.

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
