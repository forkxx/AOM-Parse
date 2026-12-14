-- Banco de histórico (Cloudflare D1). Aplicado pelo workflow "Deploy proxy"; todo comando é idempotente.

-- Contas acompanhadas pelo coletor.
-- source: 'seed' (collector/tracked.json), 'site' (alguém analisou a conta no Smurf Detector) ou 'opponent'
-- (adversário/aliado de uma conta acompanhada).
CREATE TABLE IF NOT EXISTS tracked (
  profile_id INTEGER PRIMARY KEY,
  name TEXT,
  source TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  last_checked INTEGER
);
CREATE INDEX IF NOT EXISTS tracked_check ON tracked (source, last_checked);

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
