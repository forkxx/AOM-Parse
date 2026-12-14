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
- [ ] Log de comandos: lotes por tick, cabeçalho comum de comando, seleção do lote
- [ ] Todos os tipos de comando conhecidos pelo restoration, mais registro de desconhecidos sem abortar
- [ ] Tabela de layouts por build
- [ ] Teste de oráculo contra o restoration
- [ ] Publicar `@aom-parse/parser` no npm

## Fase 2: análise de hotkeys e página do replay

- [ ] Replays de calibração gravados com sequências conhecidas
- [ ] `@aom-parse/analysis`: grupos de controle, seleção por grupo, treino sem seleção, lote, APM/eAPM
- [ ] Página do replay: linha do tempo de comandos por jogador, filtros por tipo, mapa de calor de hotkeys, uso de grupos de controle
- [ ] Exportar JSON

## Fase 3: perfis do AOM Stats

- [ ] **Teste exploratório**: `getReplayFiles` funciona para AoM Retold? Qual host e `title`?
- [ ] `apps/api` (Cloudflare Workers ou Node): perfil → partidas → replays, com cache
- [ ] Página do jogador: evolução das métricas ao longo das partidas, comparação entre jogadores
- [ ] Contato com o autor do aomstats.io sobre integração

## Fase 4: comunidade

- [ ] Comparar jogadores e profissionais (pacotes de replays de torneios)
- [ ] Devolver descobertas do formato para o restoration
- [ ] Internacionalização do site (pt-BR e en)

## Questões em aberto

1. **Download de replays para perfis.** O AOM Stats não oferece download de replays e não há API em tempo real. Falta confirmar se a API da Relic (`getReplayFiles`) atende o AoM Retold e com quais parâmetros. Sem isso, a fase 3 depende do upload manual ou de parceria com o aomstats.io.
2. **Seleção no replay.** O lote grava a seleção mesmo quando não há comando no tick? Isso define a precisão de "selecionar grupo N".
3. **Replays antigos.** Até quantos patches para trás vale a pena suportar?
4. **Hospedagem.** GitHub Pages (simples, já configurado no workflow) ou Cloudflare Pages (melhor se o backend for em Workers)?
5. **Licença do projeto.** Sugestão: MIT, a mesma do restoration, para facilitar troca de código com a comunidade.
6. **Nome e domínio** do site.
