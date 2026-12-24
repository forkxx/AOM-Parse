# Histórico de jogadores (banco próprio)

O aomstats.io apaga os replays quando sai um patch do jogo. Sem eles, o Smurf Detector não teria com o que comparar
uma conta nova. Por isso o AOM Parse guarda, por conta própria, a **impressão digital de hábitos** de cada jogador
(e um resumo da partida) assim que o replay aparece no aomstats.

```
GitHub Actions (a cada 4 h)                 Cloudflare (plano grátis)
┌──────────────────────────────┐            ┌──────────────────────────────────┐
│ collector/ (Node)            │  API REST  │ D1 "aom-parse-history"           │
│  aomstats → replay → parser  │ ─────────▶ │  tracked, matches, fingerprints  │
│  → resumo + impressão digital│            └──────────────▲───────────────────┘
└──────────────────────────────┘                           │ binding DB
                                            ┌──────────────┴───────────────────┐
           site (Smurf Detector) ─────────▶ │ Worker aom-parse-proxy /history/* │
                                            └──────────────────────────────────┘
```

## O que é guardado

| Tabela | Conteúdo |
| --- | --- |
| `tracked` | Contas acompanhadas, em ordem de prioridade: `seed` = [`collector/tracked.json`](../collector/tracked.json); `site` = alguém analisou a conta no Smurf Detector; `country` = brasileiro ativo no dump semanal do ranking; `opponent` = adversário ou aliado de uma conta `seed`/`site`. `last_played` evita gastar requisições com contas paradas. |
| `matches` | Uma linha por partida processada: data, mapa, duração, ranking, jogadores (como o aomstats lista), build do jogo e o resumo (`summarizeReplay`, ~5 KB). `status` = `parsed`, `no_replay` ou `error`. |
| `reports` | Relatórios salvos pelo site (análise de replay e Smurf Detector), já calculados, para o link permanente `#/relatorio/<id>`. |
| `meta` | Estado do coletor (checksum do último dump de ranking lido). |
| `fingerprints` | A `ReplayFingerprint` de **cada jogador** de cada partida, em JSON (~3 KB), com a versão do formato (`FINGERPRINT_VERSION`). |

O replay em si **não** é guardado: só o resultado do parser, poucos KB por partida. O esquema está em
[`collector/schema.sql`](../collector/schema.sql).

Limites do plano grátis do D1 (500 MB por banco, 100 mil linhas gravadas por dia): cada partida grava ~15 linhas, então cabem
centenas de milhares de partidas e a coleta fica muito abaixo do limite diário.

## Coletor

Workflow **Coletar histórico** ([`.github/workflows/collector.yml`](../.github/workflows/collector.yml)), a cada hora:
cada execução, no último passo, espera completar 1 hora desde o próprio início e dispara a próxima (se não houver outra na
fila). O agendamento do GitHub fica só de reserva, a cada 3 horas, porque atrasa e pula execuções (em dez/2026 rodou uma
vez em 24 h). Também roda manualmente (Actions → Coletar histórico → Run workflow, com ids extras opcionais). Em cada execução:

1. Garante as contas de `tracked.json` como `seed`.
2. **Brasileiros:** lê o dump semanal do ranking do aomstats (`/api/db_dumps`, gerado aos domingos) só quando o
   checksum muda, e acompanha todo jogador com `country = br` que jogou nos últimos 30 dias (`COUNTRY` e
   `COUNTRY_ACTIVE_DAYS` mudam isso).
3. Lista as partidas recentes (três rankings) de até 200 contas: semente e site sempre; brasileiros e adversários
   depois de 20 h sem verificação e só se jogaram nos últimos 45 dias. Usa no máximo metade do tempo da execução.
4. Baixa até 300 replays novos, **partidas 1v1 primeiro (ranqueadas ou Custom)**, depois equipes ranqueadas e por último equipes Custom, das mais recentes para as mais
   antigas; roda o parser e grava o resumo e as impressões digitais de todos os jogadores. O que não couber fica para a
   próxima execução.
5. **World's Edge:** os replays são baixados primeiro da API oficial do jogo e só do aomstats quando ela não tem ou falha
   (o link dela expira em minutos; se expirou, pede outro). Também são procuradas lá as partidas sem replay no aomstats (Custom, que o aomstats guarda por ~1 dia; replays acima de
   10 MB, que ele não guarda; arquivos já apagados) são procuradas na API oficial do jogo, a mesma de onde vem o botão
   "Download replay" do aom.gg (veja [fontes-de-dados.md](fontes-de-dados.md#3-api-da-relic-link--worlds-edge)).
   Ela guarda os replays por meses. As consultas vão em lotes de 10 partidas, com 1 s entre requisições. Partidas
   antigas marcadas `no_replay` antes disso (com `error` vazio) são procuradas de novo, 300 por execução.
6. Partidas sem replay em nenhuma das duas fontes há mais de 2 dias viram `no_replay` (com `error` = "Sem replay no
   aomstats nem na World's Edge") e não são olhadas de novo.
7. **Correções do parser:** cada partida processada grava a versão do parser em `match_parser`. Quando uma correção
   muda a leitura de builds antigos, sobe `PARSER_VERSION` e entra uma linha em `PARSER_CHANGES`
   (`packages/parser/src/version.ts`); o coletor baixa de novo (aomstats ou World's Edge) e reprocessa até 100 dessas
   partidas por execução, antes das novas. Se o replay não existe mais, fica a leitura antiga com uma nota em
   `match_parser.note`. Versão 2: builds antes do 601511 (o `prequeueTech` tinha 13 bytes e o resto da partida se perdia).
8. Adversários e aliados das contas `seed` e `site` passam a ser acompanhados (até 1.500).

Tudo roda em série, com 1 s entre requisições e nova tentativa espaçada em 429/5xx. Sem a permissão do D1 no token, a
execução só avisa e termina sem erro.

### Números (medidos em 14/12/2026)

| | |
| --- | --- |
| Contas brasileiras no ranking do aomstats | 31.183 (1.369 ativas em 7 dias, 2.747 em 30 dias, 5.331 em 90 dias) |
| Partidas com pelo menos um brasileiro | ~1.550 por dia (de ~6.500 no total), ~3,4 jogadores por partida |
| Espaço no D1 | ~15 KB por partida em texto; comprimida (desde 22/12/2026), estimativa de ~4 KB. O limite grátis é **500 MB por banco** (veja "Espaço no banco") |
| Download | replays de 5 a 13 MB. A World's Edge (Microsoft) é a fonte preferida; o aomstats, site da comunidade, fica de reserva. Até 300 replays por hora |
| GitHub Actions | repositório público: minutos ilimitados |

A aba **Coletas** do site (`#/coletas`, lida de `GET /history/collector`) mostra a coleta atual ou a última, a próxima,
os totais do banco, a cobertura dos brasileiros ativos, o uso dos 500 MB grátis, as execuções recentes (tabela `runs`) e
os erros recentes.

Rodar localmente: `CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npm run collect -w @aom-parse/collector`
(variáveis opcionais em `collector/src/main.ts`).

## Worker

O proxy ganhou o binding `DB` e estas rotas:

- `GET /history/profile/{id}?limit=N`: as N partidas guardadas mais recentes da conta (até 50), com a impressão digital
  de todos os jogadores de cada uma;
- `GET /history/profile/{id}?limit=N&after=<unix>`: só as partidas depois dessa data, mais `ids` com todas as guardadas,
  para o site completar a cópia que tem no aparelho.
- `GET /history/we/replays?profile={id}&ids=...`: até 60 partidas procuradas na World's Edge de uma vez. As que têm mais de
  7 dias e não têm replay ficam na tabela `we_absent` e voltam em `absent` no `/history/profile`, para não perguntar de novo.
- `GET /history/names/{id}`: todos os nomes que a conta usou nas partidas guardadas (até 1.000), com a contagem e a primeira e a
  última partida de cada um, e o nome atual. O nome vem do replay, que guarda o do dia da partida; o aomstats só mostra o atual.
- `GET /history/stats`: tamanho do banco;
- `POST /history/track/{id}`: passa a acompanhar a conta (o Smurf Detector chama ao analisar; até 3.000 contas).

E os relatórios salvos:

- `POST /reports?kind=replay|smurf&title=...`: grava o relatório já calculado (JSON no corpo; com gzip, até 6 MB de texto se couber em 1,8 MB comprimido) e devolve o
  `id` (12 caracteres do SHA-256 do conteúdo: o mesmo relatório sempre ganha o mesmo link). Até 20.000 relatórios.
- `GET /reports/{id}`: o relatório;
- `GET /reports?before=<unix>`: os 50 mais recentes, sem o conteúdo;
- `GET /reports/check`: `{ ok: true }` se a senha confere.

Os três `GET` exigem `Authorization: Bearer <chave>`, com a chave = SHA-256 (hex) de `relatorios:` + senha. Sem ela, ou com
a senha errada, a resposta é 401; mais de 30 leituras por minuto do mesmo IP, 429. Salvar continua aberto.

### Trocar a senha dos relatórios

Há uma senha só para todos os relatórios. O código guarda apenas o hash da senha inicial, que foi sorteada (80 bits). Para
trocar, crie o secret `REPORTS_PASSWORD` em Settings > Secrets and variables > Actions e rode o workflow "Deploy proxy". O
hash dela não aparece em lugar nenhum, mas use uma senha longa mesmo assim. Quem já tinha desbloqueado precisa digitar a nova.

## Relatórios salvos (links permanentes)

Uma análise de replay (páginas Analisar e Perfil) ou um resultado do Smurf Detector é salvo quando a pessoa pede o link
permanente (`…/relatorio.html#/relatorio/<id>`; os links antigos, `…/#/relatorio/<id>`, continuam valendo). O link abre o
relatório já calculado, sem baixar o replay, então continua funcionando depois de um patch, e pede a senha. O relatório na
tela, o PDF, as imagens e a prévia do link não mostram o nome do site (o endereço, sim). A página
[`#/relatorios`](https://forkxx.github.io/AOM-Parse/#/relatorios) lista os salvos neste aparelho (localStorage) e os
mais recentes de todo mundo, também com a senha. O arquivo do replay continua sem sair do navegador: só o resultado é enviado.

## No Smurf Detector

Ao analisar uma conta, o site busca ao mesmo tempo as partidas no aomstats e o histórico guardado. Entre as N partidas
mais recentes, usa a impressão digital guardada quando existe (e nem baixa o replay) e baixa do aomstats as que ainda
não foram guardadas. Partidas cujo replay já sumiu do aomstats entram pelo histórico. Se o aomstats estiver fora do ar,
a análise segue só com o histórico.

## Mudou o formato da impressão digital?

Aumente `FINGERPRINT_VERSION` em `packages/parser/src/fingerprint.ts` sempre que mudar o significado ou o formato de um
campo de `Features`. O site só usa impressões digitais guardadas na versão atual (as antigas ficam no banco, mas não se
misturam com as novas). Mudar só pesos ou limiares da comparação não precisa de nova versão.

## Configuração (uma vez)

O workflow **Deploy proxy** cria o banco `aom-parse-history`, aplica o esquema e liga o banco ao Worker. Para isso o
token do secret `CLOUDFLARE_API_TOKEN` precisa da permissão **Account → D1 → Edit**, além das de Workers do modelo
"Edit Cloudflare Workers". Para adicionar: Cloudflare → My Profile → API Tokens → editar o token → Permissions →
"+ Add more" → Account / D1 / Edit → salvar (o valor do token não muda). Sem ela, o proxy continua publicado sem o
histórico e o workflow mostra um aviso.

## Replays brutos (opcional, ainda não ativado)

Guardar os arquivos também (5 a 13 MB cada) permitiria reprocessar partidas antigas quando o parser melhorar. O lugar
natural é o Cloudflare R2 (10 GB grátis, ~1.000 replays), mas ativar o R2 pede um cartão cadastrado na conta da
Cloudflare. Fica para quando valer a pena, de preferência só para os casos suspeitos.

### Sem replays e continuação

- Se uma conta pedida no Smurf Detector não tem nenhum replay (nem no banco, nem no aomstats), a tela avisa e **não
  salva o relatório** até o jogador enviar replays dela; com os replays, o relatório é gerado e salvo.
- Um relatório salvo pode ser continuado: ao abrir o link, dá para colar mais contas ou enviar mais replays. A nova
  análise é salva com **outro link** (campo `parent` aponta para o anterior), e o link antigo continua valendo.

## Espaço no banco (500 MB)

O plano grátis dá 5 GB por conta, mas só **500 MB por banco**. Em 22/12/2026 o banco encheu com 27 mil partidas: toda
gravação que precisava de espaço falhava com "7500 Exceeded maximum DB size". 221 MB eram `fingerprints.data` e 123 MB
`matches.summary`, em texto, e cada impressão digital ocupava uma página inteira de 4 KB. Desde então:

- as impressões digitais e o resumo das partidas novas ficam em **bancos separados**, `aom-parse-prints-1` a `-8`
  (`collector/schema-prints.sql`), de 500 MB cada. O coletor grava no último ativo e ativa o próximo em 460 MB
  (`collector/src/prints.ts`); o Worker os lê como `P1` a `P8`. O workflow **Deploy proxy** cria os bancos;
- cada partida é uma linha **comprimida, sem perda** (`proxy/pack.js`), com um dicionário de exemplo. Os dicionários em
  uso nunca podem mudar. Uma partida gasta ~10 linhas escritas, em vez de ~15;
- o workflow **Mudar impressões digitais de banco** leva as antigas (tabela `fingerprints` do banco principal) para o
  novo, em partes que cabem na cota do dia. Até lá os dois são lidos (meta `prints_cursor`);
- a coleta para em 480 MB no banco principal, para o cálculo diário e o site continuarem gravando, e a falha abre uma issue;
- o workflow **Uso do D1** mostra quanto cada tabela de cada banco ocupa.

## Cota diária do D1 (plano grátis)

O D1 grátis aceita **100 mil linhas escritas** e 5 milhões de linhas lidas por dia, somando todos os bancos da conta (cada índice conta como mais uma linha escrita). Em 16/12/2026 o banco bateu o limite e as coletas pararam até a meia-noite UTC. Desde então:

- o cálculo diário de semelhanças grava **só as linhas que mudaram** (`diffSql` em `collector/src/similarity.ts`) em vez de apagar e regravar as tabelas;
- o coletor mede o uso do dia pela API de analytics da Cloudflare antes de começar e baixa menos replays acima de 80% (pula a execução acima de 95%). Para isso o token `CLOUDFLARE_API_TOKEN` precisa também da permissão **Account > Account Analytics > Read**; sem ela, o coletor segue sem o freio;
- a coleta pergunta antes à World's Edge, 10 contas por pedido, quem jogou partida nova, e só lista no aomstats essas contas;
- os totais da aba Coletas ficam guardados em `meta` (`collector_totals`), em vez de contados a cada visita;
- quando a cota acaba, o Worker responde 503 com `full: true` e o site avisa que as análises não ficam guardadas até as 21h (Brasília).

Em 20/12/2026 a leitura estourou (10,8 milhões de linhas) e vieram mais cinco ciclos de economia:

1. **Nenhuma consulta de hora em hora varre a tabela de partidas.** O reprocessamento anda por um cursor em `meta`
   (`reparse_cursor`) pelo índice de `start` e marca quando acaba para a versão do parser; o backlog "sem replay" antigo
   tem o índice parcial `matches_no_replay_old`. Antes, ~32 mil linhas lidas por execução.
2. **Reprocessar não regrava índices.** `matches`, `fingerprints`, `match_parser` e `match_guids` usam UPSERT (`ON
   CONFLICT DO UPDATE`) em vez de `INSERT OR REPLACE`, que apagava e inseria de novo (a linha e cada índice contados duas
   vezes): ~36 escritas por partida reprocessada caíram para ~6. O índice de `tracked` ficou só com `source`, então a
   verificação de cada conta escreve 1 linha em vez de 2. O cálculo diário
   acha as partidas novas e as reprocessadas por `prints.saved_at` (`collector/src/load-rows.ts`).
3. **O cálculo diário não relê as tabelas calculadas.** O estado gravado fica no cache do workflow, com a marca
   `meta.tables_state_at`; só quando a marca não bate as tabelas são lidas do banco (~95 mil linhas por dia antes).
4. **Contas a verificar pelo índice de origem.** Semente e site primeiro, e as outras só se sobrar vaga; o Worker não conta
   as contas do site quando a conta analisada já é acompanhada.
5. **Medição e teto por execução.** O coletor e o cálculo somam as linhas lidas e escritas que o D1 informa em cada
   resposta e mostram no log ("Custo no D1"). O coletor para de baixar replays quando chega ao que falta para o freio do
   dia (80% da leitura, 95% da escrita), em vez de só olhar o uso no começo.

## Coleta de hora em hora pelo Cron Trigger do Worker

O Worker tem um Cron Trigger (`proxy/wrangler.toml`) que dispara o workflow "Coletar histórico" de hora em hora, sem deixar uma máquina do GitHub parada em `sleep`. Para ligar:

1. crie um token fine-grained do GitHub só para este repositório, com **Actions: Read and write**;
2. salve como secret do repositório `COLLECTOR_DISPATCH_TOKEN` e rode o workflow "Deploy proxy" (ele passa o token ao Worker);
3. crie a variável do repositório `WORKER_CRON = true`, que desliga o passo de agendamento antigo do workflow.

Sem o token, tudo continua como antes.
