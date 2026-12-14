-- Banco de histórico (Cloudflare D1). Aplicado pelo workflow "Deploy proxy"; todo comando é idempotente.

-- Contas acompanhadas pelo coletor.
-- source, em ordem de prioridade: 'seed' (collector/tracked.json), 'site' (alguém analisou a conta no Smurf Detector),
-- 'country' (brasileiro ativo no dump semanal do aomstats) ou 'opponent' (adversário/aliado de uma conta acompanhada).
-- last_played: última partida conhecida (unix), para não gastar requisições com contas paradas.
CREATE TABLE IF NOT EXISTS tracked (
  profile_id INTEGER PRIMARY KEY,
  name TEXT,
  source TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  last_checked INTEGER,
  last_played INTEGER
);
CREATE INDEX IF NOT EXISTS tracked_check ON tracked (source, last_checked);

-- Estado do coletor (ex.: checksum do último dump de ranking lido).
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Uma linha por partida já processada.
-- status: 'parsed' (impressões digitais guardadas), 'no_replay' (o aomstats não tem o replay) ou 'error'.
-- players: JSON [{profileId, name, god, team, win}] como o aomstats lista.
CREATE TABLE IF NOT EXISTS matches (
  match_id INTEGER PRIMARY KEY,
  start INTEGER NOT NULL,
  map TEXT,
  duration INTEGER,
  leaderboard INTEGER,
  players TEXT NOT NULL,
  replay_file TEXT,
  status TEXT NOT NULL,
  error TEXT,
  build INTEGER,
  summary TEXT,
  collected_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS matches_start ON matches (start);

-- Impressão digital de cada jogador de cada partida (ReplayFingerprint em JSON, na versão FINGERPRINT_VERSION).
CREATE TABLE IF NOT EXISTS fingerprints (
  match_id INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  profile_id INTEGER,
  name TEXT,
  civ_id INTEGER,
  god TEXT,
  minutes REAL,
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (match_id, slot)
);
CREATE INDEX IF NOT EXISTS fingerprints_profile ON fingerprints (profile_id, match_id);

-- Relatórios salvos pelo site (análise de replay e Smurf Detector), já calculados, para o link #/relatorio/<id>.
-- id: os primeiros 12 caracteres (base 32) do SHA-256 de kind + data, então o mesmo relatório tem sempre o mesmo id.
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  size INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reports_created ON reports (created_at);

-- Uma linha por execução do coletor, para a aba "Coletas" do site.
-- status: 'running', 'ok' ou 'error'. db_bytes: tamanho do banco segundo a API da Cloudflare ao fim da execução.
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL,
  profiles INTEGER,
  parsed INTEGER,
  fingerprints INTEGER,
  no_replay INTEGER,
  errors INTEGER,
  opponents_added INTEGER,
  pending INTEGER,
  country TEXT,
  db_bytes INTEGER,
  run_url TEXT,
  error_log TEXT
);
