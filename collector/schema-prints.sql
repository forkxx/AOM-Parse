-- Bancos das impressões digitais (aom-parse-prints-1 a -8). O plano grátis do D1 dá 500 MB por banco e 10 bancos por conta:
-- o banco principal (schema.sql) fica com as partidas e as contas, e estes guardam o que ocupa espaço. O coletor grava no
-- último banco ativo (meta 'prints_shards' do principal) e ativa o próximo quando ele enche. Todo comando é idempotente.

-- Uma linha por partida. data: jogadores e impressões digitais comprimidas (packPlayers em proxy/pack.js).
-- summary: resumo da partida comprimido (collector/src/pack.ts); vazio nas partidas movidas do banco principal, que
-- continuam com o resumo em matches.summary. saved_at: quando foi gravada (0 = movida), para a leitura incremental.
CREATE TABLE IF NOT EXISTS prints (
  match_id INTEGER PRIMARY KEY,
  start INTEGER NOT NULL,
  upload INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL,
  saved_at INTEGER NOT NULL,
  data BLOB NOT NULL,
  summary BLOB
);

-- Partidas de cada conta. Sem rowid: a chave é a própria tabela, 1 linha escrita por jogador (eram 3).
-- name: só nos envios do site, para a busca por nome de contas que o coletor não acompanha.
CREATE TABLE IF NOT EXISTS players (
  profile_id INTEGER NOT NULL,
  start INTEGER NOT NULL,
  match_id INTEGER NOT NULL,
  name TEXT,
  PRIMARY KEY (profile_id, start, match_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS players_upload_name ON players (name) WHERE name IS NOT NULL;
