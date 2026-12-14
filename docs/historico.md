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
| `tracked` | Contas acompanhadas. `seed` = [`collector/tracked.json`](../collector/tracked.json); `site` = alguém analisou a conta no Smurf Detector; `opponent` = adversário ou aliado de uma conta `seed`/`site`. |
| `matches` | Uma linha por partida processada: data, mapa, duração, ranking, jogadores (como o aomstats lista), build do jogo e o resumo (`summarizeReplay`, ~5 KB). `status` = `parsed`, `no_replay` ou `error`. |
| `fingerprints` | A `ReplayFingerprint` de **cada jogador** de cada partida, em JSON (~3 KB), com a versão do formato (`FINGERPRINT_VERSION`). |

O replay em si **não** é guardado: só o resultado do parser, poucos KB por partida. O esquema está em
[`collector/schema.sql`](../collector/schema.sql).

Limites do plano grátis do D1 (5 GB, 100 mil linhas gravadas por dia): cada partida grava ~15 linhas, então cabem
centenas de milhares de partidas e a coleta fica muito abaixo do limite diário.

## Coletor

Workflow **Coletar histórico** ([`.github/workflows/collector.yml`](../.github/workflows/collector.yml)), a cada 4 horas
e manualmente (Actions → Coletar histórico → Run workflow, com ids extras opcionais). Em cada execução:

1. Garante as contas de `tracked.json` como `seed`.
2. Pega até 40 contas, as que estão há mais tempo sem verificação (adversários só a cada 20 h).
3. Para cada conta, lista as partidas recentes dos três rankings no aomstats.
4. Partidas novas com replay: baixa o primeiro replay, roda o parser e grava o resumo e as impressões digitais de todos
   os jogadores. Até 60 replays por execução; o resto fica para a próxima.
5. Partidas sem replay há mais de 2 dias viram `no_replay` e não são olhadas de novo.
6. Adversários e aliados das contas `seed` e `site` passam a ser acompanhados (até 1.500), e a base cresce sozinha.

Para ser gentil com o aomstats, tudo roda em série, com 1,5 s entre requisições e nova tentativa espaçada em 429/5xx.

Rodar localmente: `CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npm run collect -w @aom-parse/collector`
(variáveis opcionais em `collector/src/main.ts`).

## Worker

O proxy ganhou o binding `DB` e três rotas:

- `GET /history/profile/{id}?limit=N`: as N partidas guardadas mais recentes da conta (até 50), com a impressão digital
  de todos os jogadores de cada uma;
- `GET /history/stats`: tamanho do banco;
- `POST /history/track/{id}`: passa a acompanhar a conta (o Smurf Detector chama ao analisar; até 3.000 contas).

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
