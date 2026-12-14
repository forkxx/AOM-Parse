# Roadmap

## Fase 0: fundação (este PR)

- [x] Pesquisa do que existe publicamente (formato, parsers, AOM Stats, API da Relic)
- [x] Documentação: arquitetura, formato, hotkeys, fontes de dados
- [x] Monorepo TypeScript, CI
- [x] Parser: descompressão (gzip, l33t/zlib) e árvore do cabeçalho
- [x] Esqueleto do site com upload que já mostra a árvore do cabeçalho do replay

## Fase 1: parser completo

- [x] Metadados da partida (`BG/MP/ST`): jogadores, deuses (id), mapa, semente, build
- [x] Envelope RG e localização do log de comandos
- [x] Fixtures reais (3 replays ranqueados, build 608707)
- [ ] Leitor de XMB e tradução de IDs (unidades, tecnologias, poderes)
- [x] Log de comandos: lotes por tick, cabeçalho comum de comando, seleção do lote (`src/commands.ts`, portado do restoration)
- [x] Todos os tipos de comando conhecidos pelo restoration; um tipo desconhecido para a leitura e devolve o que foi lido até ali
- [x] Payloads confirmados nos fixtures: tecla do grupo de controle (37), bit de Shift e de clique no chão no primeiro byte de pré-argumento
- [ ] Tabela de layouts por build
- [ ] Teste de oráculo contra o restoration
- [ ] Publicar `@aom-parse/parser` no npm

## Fase 2: análise de hotkeys e página do replay

- [ ] Replays de calibração gravados com sequências conhecidas
- [ ] `@aom-parse/analysis`: grupos de controle, seleção por grupo, treino sem seleção, lote, APM/eAPM
- [ ] Página do replay: linha do tempo de comandos por jogador, filtros por tipo, mapa de calor de hotkeys, uso de grupos de controle
- [ ] Exportar JSON

## Fase 3: perfis do AOM Stats

- [x] Fonte dos replays: o próprio aomstats.io (`/api/profile/{id}/matches` + `/static/replays/{arquivo}`), veja [fontes de dados](fontes-de-dados.md)
- [x] Página "Perfil AOM Stats": lista as partidas e analisa o replay de cada uma no navegador
- [x] CORS do aomstats.io: bloqueado no navegador
- [x] Proxy publicado em `aom-parse-proxy.smurfdoforkao.workers.dev` e ligado ao site
- [ ] Página do jogador: evolução das métricas ao longo das partidas, comparação entre jogadores
- [ ] Contato com o autor do aomstats.io sobre integração

## Smurf Detector

- [x] Aba SMURF DETECTOR (`#/smurf-detector`): cruza contas do aomstats.io ou replays enviados e compara hábitos
- [x] Impressão digital por jogador (`src/fingerprint.ts`): grupos de controle, uso de grupos (inferido), mix de comandos, ritmo/APM, Shift e filas, cliques, abertura, deuses
- [x] Similaridade por grupo de métricas, nota ponderada, ranking contra todos os jogadores carregados e referência "ele mesmo"
- [x] 20 ciclos de auditoria do algoritmo, com pesquisa e bancada de testes ([smurf-detector.md](smurf-detector.md))
- [x] Indícios do histórico do aomstats: partidas simultâneas, partidas juntas, horários, derrotas curtas
- [ ] Calibrar pesos e limiares com muitos replays (pares conhecidos de smurf/conta principal)
- [ ] Usar os nomes das unidades/tecnologias (XMB) para comparar ordem de construção e composição dos grupos
- [ ] Banco de impressões digitais para buscar "com quem esta conta mais se parece" sem precisar informar os suspeitos

## Fase 4: comunidade

- [ ] Comparar jogadores e profissionais (pacotes de replays de torneios)
- [ ] Devolver descobertas do formato para o restoration
- [ ] Internacionalização do site (pt-BR e en)

## Questões em aberto

1. **Proxy do aomstats.io.** O aomstats não libera CORS, então dependemos de um Cloudflare Worker (gratuito). Vale pedir ao autor do aomstats para liberar CORS e dispensar o proxy.
2. **Seleção no replay.** O lote grava a seleção mesmo quando não há comando no tick? Isso define a precisão de "selecionar grupo N".
3. **Replays antigos.** Até quantos patches para trás vale a pena suportar?
4. **Hospedagem.** GitHub Pages (simples, já configurado no workflow) ou Cloudflare Pages (melhor se o backend for em Workers)?
5. **Licença do projeto.** Sugestão: MIT, a mesma do restoration, para facilitar troca de código com a comunidade.
6. **Nome e domínio** do site.
