# Arquitetura

## Visão geral

```
                 ┌────────────────────────── navegador ──────────────────────────┐
 .mythrec ──────▶│  apps/web (React)  ──▶  @aom-parse/parser  ──▶  @aom-parse/analysis │
 (upload)        │        │                     (bytes → comandos)   (comandos → métricas) │
                 └────────┼──────────────────────────────────────────────────────┘
                          │ perfil AOM Stats
                          ▼
                 ┌──────────── aomstats.io ─────────────┐
                 │  /api/profile/{id}/matches            │
                 │  /static/replays/{arquivo}.mythrec.gz │
                 └───────────────────────────────────────┘
                   (direto do navegador; proxy opcional em proxy/ se CORS bloquear)
```

## Módulos

| Módulo | Responsabilidade | Status |
| --- | --- | --- |
| `packages/parser` | Bytes → estrutura: descompressão, árvore do cabeçalho, XMB, metadados, log de comandos. Sem dependências de DOM ou Node. | Descompressão e árvore do cabeçalho prontas |
| `packages/analysis` | Comandos → métricas: grupos de controle, seleção, hotkeys inferidas, APM/eAPM, ordem de construção | A criar (fase 2) |
| `apps/web` | Site: upload, página do replay, página do jogador, documentação | Esqueleto pronto |
| `proxy/` | Proxy (Cloudflare Worker) para o aomstats.io e leitura do histórico guardado (`/history/*`) | Publicado |
| `collector/` | Coletor agendado (GitHub Actions): guarda a impressão digital dos jogadores no D1 antes que o aomstats apague os replays ([historico.md](historico.md)) | Pronto |

A separação entre `parser` e `analysis` segue o w3gjs: o parser entrega **fatos** do arquivo e a análise entrega **interpretações**. Isso permite testar o parser contra o restoration byte a byte e evoluir as heurísticas de hotkeys sem mexer no parser.

## Stack escolhida

**TypeScript em tudo, monorepo com npm workspaces, Vite + React no site, Vitest nos testes.**

Motivos:

1. **O parser roda no navegador.** Upload manual sem servidor, sem custo e sem enviar o replay de ninguém para lugar nenhum. A descompressão usa `DecompressionStream`, que existe no navegador e no Node 18+.
2. **Uma linguagem só** no parser, no site e no futuro backend.
3. **Mesmo modelo do w3gjs**, que é a referência de produto citada.
4. **Site estático** (GitHub Pages ou Cloudflare Pages) até a fase 3.

### Trade-offs considerados

| Alternativa | Vantagem | Por que não agora |
| --- | --- | --- |
| Usar o **restoration (Go) compilado para WebAssembly** | Aproveita na hora um parser maduro e atualizado a cada patch | Binário grande (vários MB) no navegador; ele falha em comandos desconhecidos e só suporta o build atual, e precisaríamos de outra coisa para a análise de seleção, que ele descarta. **Vamos usá-lo como oráculo nos testes** (comparar a saída dos dois parsers). |
| **Contribuir direto no restoration** e só fazer o site | Menos código duplicado, ajuda a comunidade | Bom caminho para correções do formato (vamos devolver o que descobrirmos), mas a análise de hotkeys e o suporte a vários builds fogem do escopo dele. |
| **Python** (como o protótipo do Logg-y) | Ótimo para exploração de dados | Não roda no navegador; obrigaria a ter servidor desde o início. |
| **Next.js** em vez de Vite | Rotas de API no mesmo projeto | Desnecessário enquanto o site for estático; dá para migrar na fase 3 se fizer sentido. |

## Modelo de dados do parser (alvo)

```ts
interface Replay {
  build: { exe: string; number: number; branch: string }
  game: { map: string; seed: number; durationSecs: number; options: Record<string, unknown> }
  players: Player[]          // id, nome, profileId, deus maior, deuses menores, cor, time, vencedor
  commands: Command[]        // em ordem de tick
  selections: Selection[]    // mudanças de seleção por tick e jogador
  unknown: UnknownCommand[]  // tipos não decodificados, com bytes crus, para pesquisa
}

interface Command {
  tick: number               // tempo = tick / 20
  playerId: number
  type: number
  name: string               // "train", "changeControlGroup", ...
  sourceUnits: number[]
  sourceVectors: { x: number; y: number; z: number }[]
  payload: Record<string, unknown>   // específico do tipo, com IDs já traduzidos via XMB
}
```

## Versionamento por build

Diferente do restoration, o AOM Parse precisa ler o **histórico** de um jogador, que atravessa vários patches. Plano:

- ler o número do build no cabeçalho antes de decodificar comandos;
- manter os tamanhos e layouts de cada comando em uma **tabela por faixa de builds** (`layouts/<build>.ts`), em vez de `if` espalhados;
- quando o build não estiver na tabela, usar o layout mais recente e marcar o resultado como "build não verificado";
- nunca abortar por causa de um comando desconhecido: registrar em `unknown` e tentar ressincronizar no próximo rodapé `0x19 00 00 00`.

## Testes

- Testes unitários com bytes sintéticos (já existem para descompressão e árvore do cabeçalho).
- **Fixtures reais** em `packages/parser/fixtures/`: replays curtos de calibração (veja [hotkeys.md](hotkeys.md#plano-de-validação)) e replays de partidas reais de builds diferentes, com a saída esperada em JSON.
- **Teste de oráculo**: rodar o restoration nas mesmas fixtures e comparar tipos de comando, ticks e jogadores.
