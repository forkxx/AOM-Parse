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
-- Só a origem no índice: com last_checked junto, cada verificação de conta (~200 por hora) regravava também a entrada do
-- índice, e no D1 cada índice tocado conta mais uma linha escrita. A lista de contas a verificar lê a tabela inteira de
-- qualquer jeito (o filtro por last_played não usa índice).
CREATE INDEX IF NOT EXISTS tracked_source ON tracked (source);
DROP INDEX IF EXISTS tracked_check;

-- Estado do coletor (ex.: checksum do último dump de ranking lido).
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Uma linha por partida já processada.
-- status: 'parsed' (impressões digitais guardadas), 'no_replay' (o aomstats não tem o replay) ou 'error'.
-- summary: só nas partidas antigas (JSON comprimido, collector/src/pack.ts); o das novas fica em prints.summary.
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
-- Só as partidas com erro (poucas): a lista de erros da aba Coletas e a nova tentativa do coletor liam a tabela inteira
-- a cada chamada (~25 mil linhas), e no D1 cada linha percorrida conta para a cota de leitura do dia.
CREATE INDEX IF NOT EXISTS matches_error ON matches (collected_at) WHERE status = 'error';
-- Partidas antigas "sem replay" de antes da World's Edge (erro vazio), que o coletor procura de novo a cada execução:
-- sem este índice a consulta descia o índice de start pela tabela inteira (~23 mil linhas lidas por execução).
CREATE INDEX IF NOT EXISTS matches_no_replay_old ON matches (start) WHERE status = 'no_replay' AND error IS NULL;

-- Tabela antiga: as impressões digitais novas ficam em outros bancos (schema-prints.sql), e as daqui são movidas para lá.
-- Impressão digital de cada jogador de cada partida (ReplayFingerprint em JSON, na versão FINGERPRINT_VERSION).
-- data: BLOB comprimido (proxy/pack.js); em texto nas linhas antigas.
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

-- Id único da partida gravado no replay (gameguid): evita contar duas vezes a mesma partida vinda do coletor e de um
-- replay enviado pelo site. Partidas enviadas pelo site ganham match_id negativo e replay_file 'upload'.
CREATE TABLE IF NOT EXISTS match_guids (
  guid TEXT PRIMARY KEY,
  match_id INTEGER NOT NULL
);

-- Partidas enviadas pelo site (id negativo) com o id delas no jogo, quando o site sabe (análise ao vivo).
CREATE TABLE IF NOT EXISTS upload_matches (
  match_id INTEGER PRIMARY KEY,
  real_id INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS upload_matches_real ON upload_matches (real_id);

-- Calculado uma vez por dia pelo workflow "Calcular semelhanças" (docs/analise-pelo-banco.md).
-- profiles: uma linha por conta com impressão digital guardada (replays = partidas usadas, até as 30 mais recentes).
CREATE TABLE IF NOT EXISTS profiles (
  profile_id INTEGER PRIMARY KEY,
  name TEXT,
  replays INTEGER NOT NULL,
  uploads INTEGER NOT NULL DEFAULT 0,
  last_match INTEGER,
  civs TEXT,
  self_score REAL,
  computed_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS profiles_name ON profiles (name);

-- As contas mais parecidas com cada conta (só contas com pelo menos 3 partidas). together = partidas em que as duas
-- estavam juntas (contra ou no mesmo time), o que pesa contra serem a mesma pessoa.
CREATE TABLE IF NOT EXISTS similar (
  profile_id INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  other_id INTEGER NOT NULL,
  score REAL NOT NULL,
  together INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (profile_id, rank)
);

-- Região estimada de cada conta pelo servidor das partidas e o país dos outros jogadores (docs/regiao-pelo-servidor.md).
-- Calculada junto com as semelhanças. votes: JSON {continente: votos fortes}.
-- Mais parecidas de cada conta, por par (substitui `similar`, que tinha a posição na chave e regravava a lista inteira
-- quando uma conta subia). WITHOUT ROWID: a chave é a própria tabela, então cada linha gravada conta uma vez só.
CREATE TABLE IF NOT EXISTS similar_pairs (
  profile_id INTEGER NOT NULL,
  other_id INTEGER NOT NULL,
  score REAL NOT NULL,
  together INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (profile_id, other_id)
) WITHOUT ROWID;

-- Mais parecidas de cada conta, uma linha por conta (substitui similar_pairs, que fica de reserva até o primeiro cálculo).
-- data: JSON [[outra conta, nota, partidas juntas], ...], da mais parecida para a menos.
CREATE TABLE IF NOT EXISTS similar_lists (
  profile_id INTEGER PRIMARY KEY,
  data TEXT NOT NULL
);

-- Arquivos gerados pelo cálculo diário, em pedaços de texto (base64) que cabem num comando da API do D1. Hoje: o índice
-- de comportamento em binário (name = 'behavior'), servido pelo Worker em /history/behavior.bin.
CREATE TABLE IF NOT EXISTS blobs (
  name TEXT NOT NULL,
  part INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (name, part)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS regions (
  profile_id INTEGER PRIMARY KEY,
  country TEXT,
  flag_zone TEXT,
  zone TEXT,
  confidence TEXT NOT NULL,
  usable INTEGER NOT NULL,
  informative INTEGER NOT NULL,
  votes TEXT,
  consistent INTEGER
);

-- Versão do parser (PARSER_VERSION do pacote do parser) com que cada partida foi processada. Sem linha = versão 1.
-- Quando uma correção do parser afeta builds antigos, o coletor baixa e processa de novo essas partidas; se o replay
-- não existe mais em nenhuma fonte, `note` explica e a partida não é tentada de novo até a próxima versão.
CREATE TABLE IF NOT EXISTS match_parser (
  match_id INTEGER PRIMARY KEY,
  version INTEGER NOT NULL,
  checked_at INTEGER NOT NULL,
  note TEXT,
  note_version INTEGER
);

-- Impressão digital completa de comportamento de cada conta com partidas suficientes (Features agregadas, sem os
-- deuses), refeita pelo cálculo diário. O Smurf Detector com uma conta só compara a análise ao vivo com todas elas.
CREATE TABLE IF NOT EXISTS behavior (
  profile_id INTEGER PRIMARY KEY,
  name TEXT,
  replays INTEGER NOT NULL,
  data TEXT NOT NULL
);

-- Padrão de hotkeys (grupos de controle) de cada conta com partidas suficientes, refeito pelo cálculo diário. O site
-- baixa esta lista para achar as contas com o padrão mais parecido com o de um jogador (relatório de replay).
CREATE TABLE IF NOT EXISTS hotkeys (
  profile_id INTEGER PRIMARY KEY,
  name TEXT,
  replays INTEGER NOT NULL,
  data TEXT NOT NULL
);

-- Saúde do site (aba Coletas): Web Vitals amostrados dos visitantes (10%), em histogramas por dia, e erros de
-- JavaScript por mensagem. metric = 'lcp:mobile', 'inp:desktop'...; bucket = valor arredondado (ms).
CREATE TABLE IF NOT EXISTS vitals (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric, bucket)
);
CREATE TABLE IF NOT EXISTS site_errors (
  day TEXT NOT NULL,
  message TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, message)
);
