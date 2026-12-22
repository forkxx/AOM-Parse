/**
 * Coleta: passa pelas contas acompanhadas, baixa os replays novos do aomstats, roda o parser e guarda só o resumo e a
 * impressão digital de cada jogador. Assim o Smurf Detector compara com o histórico mesmo depois que um patch do jogo
 * faz o aomstats apagar os replays.
 */
import {
  FINGERPRINT_VERSION,
  fingerprintReplay,
  needsReparse,
  PARSER_CHANGES,
  PARSER_VERSION,
  encodeFingerprint,
  readBuildNumber,
  readReplay,
  summarizeReplay,
} from '@aom-parse/parser'
import type { AomstatsClient, Match } from './aomstats.js'
import { insertMany, type Db, type Param } from './db.js'
import { packHex, SUMMARY } from './pack.js'
import { WE_BATCH, type WeReplay, type WorldsEdgeClient } from './worldsedge.js'

export interface CollectOptions {
  /** Contas que sempre são acompanhadas (collector/tracked.json). */
  seeds: number[]
  /** Contas verificadas por execução. */
  maxProfiles: number
  /** Replays baixados por execução. */
  maxReplays: number
  /** Limite de adversários acompanhados (a base cresce a partir deles). */
  maxOpponents: number
  /** Partidas sem replay mais velhas que isso são marcadas como "sem replay" e não são mais olhadas. */
  noReplayAfterSecs: number
  /** Brasileiros e adversários são verificados de novo só depois desse tempo; semente e site, a cada execução. */
  opponentRecheckSecs: number
  /** Para de buscar coisas novas depois deste instante (ms desde 1970). */
  deadline: number
  /**
   * Segunda fonte de replays (a API oficial do jogo). Com ela, partidas sem replay no aomstats (Custom, replays acima
   * de 10 MB, apagados depois de poucos dias) são procuradas lá antes de virar "sem replay".
   */
  worldsEdge?: WorldsEdgeClient
  /** Partidas antigas "sem replay" (de antes da World's Edge) procuradas de novo por execução. */
  backlog?: number
  /** Partidas processadas por uma versão antiga do parser (com erro corrigido depois) baixadas de novo por execução. */
  reparse?: number
  /** Teto de linhas lidas e escritas nesta execução (db.spent): ao passar, para de baixar replays como no fim do tempo. */
  ioBudget?: { rowsRead: number; rowsWritten: number }
  now?: () => number
  log?: (line: string) => void
}

export interface CollectReport {
  profiles: number
  parsed: number
  fingerprints: number
  noReplay: number
  errors: number
  opponentsAdded: number
  /** Partidas com replay que ficaram para a próxima execução (limite de replays ou de tempo). */
  pending: number
  /** Replays baixados da World's Edge (a fonte preferida; o aomstats é a reserva). */
  worldsEdge: number
  /** Partidas processadas de novo por causa de uma correção do parser. */
  reparsed: number
  /** As primeiras mensagens de erro (para a aba "Coletas"). */
  errorLines: string[]
  /** Contas que a World's Edge mostrou sem partida nova (não listadas no aomstats). */
  quiet?: number
  /** A execução parou de baixar replays por ter chegado ao teto de leitura/escrita (ioBudget). */
  overBudget?: boolean
}

/** Margem por replay (~20 linhas escritas, ~60 lidas): para antes do teto, não depois. */
const REPLAY_IO = { rowsRead: 200, rowsWritten: 40 }

function overBudget(db: Db, budget: CollectOptions['ioBudget']): boolean {
  const s = budget && db.spent?.()
  if (!s) return false
  return s.rowsRead + REPLAY_IO.rowsRead > budget!.rowsRead || s.rowsWritten + REPLAY_IO.rowsWritten > budget!.rowsWritten
}

/** Contas por pedido de partidas recentes à World's Edge. */
export const WE_HISTORY_BATCH = 10

export const DEFAULTS = {
  maxProfiles: 200,
  maxReplays: 300,
  maxOpponents: 1500,
  noReplayAfterSecs: 2 * 86400,
  opponentRecheckSecs: 20 * 3600,
  backlog: 300,
  reparse: 100,
} as const

/** Erro gravado em partidas sem replay em nenhuma das fontes. Linhas "sem replay" com erro vazio são de antes da
 * World's Edge e são procuradas lá de novo. */
export const NO_REPLAY_ERROR = "Sem replay no aomstats nem na World's Edge"
/** Replays maiores que isso não são baixados (os maiores vistos têm poucas dezenas de MB). */
const MAX_REPLAY_BYTES = 80 * 1024 * 1024

const SUMMARY_MAX_CHARS = 200_000

export type Source = 'seed' | 'site' | 'country' | 'opponent'

/** Prioridade de cada origem (menor = mais importante). Uma conta só sobe de prioridade, nunca desce. */
const RANK_SQL = (col: string) => `CASE ${col} WHEN 'seed' THEN 0 WHEN 'site' THEN 1 WHEN 'country' THEN 2 ELSE 3 END`

/** Grava ou atualiza contas acompanhadas. `lastPlayed` (unix) é opcional, uma por id. */
export async function track(db: Db, ids: number[], source: Source, now: number, lastPlayed?: Map<number, number>): Promise<void> {
  const rows: Param[][] = [...new Set(ids)]
    .filter((id) => Number.isSafeInteger(id) && id > 0)
    .map((id) => [id, source, now, lastPlayed?.get(id) ?? null])
  const tuple = '(?, ?, ?, ?)'
  for (let i = 0; i < rows.length; i += 25) {
    const chunk = rows.slice(i, i + 25)
    await db.query(
      `INSERT INTO tracked (profile_id, source, added_at, last_played) VALUES ${chunk.map(() => tuple).join(', ')}
       ON CONFLICT (profile_id) DO UPDATE SET
         source = CASE WHEN ${RANK_SQL('excluded.source')} < ${RANK_SQL('tracked.source')} THEN excluded.source ELSE tracked.source END,
         last_played = MAX(COALESCE(tracked.last_played, 0), COALESCE(excluded.last_played, 0))
       -- Só regrava quando algo muda: no D1 grátis cada linha escrita conta para o limite diário.
       WHERE ${RANK_SQL('excluded.source')} < ${RANK_SQL('tracked.source')}
          OR COALESCE(excluded.last_played, 0) > COALESCE(tracked.last_played, 0)`,
      chunk.flat(),
    )
  }
}

const FINGERPRINT_UPSERT = `ON CONFLICT (match_id, slot) DO UPDATE SET profile_id = excluded.profile_id, name = excluded.name,
  civ_id = excluded.civ_id, god = excluded.god, minutes = excluded.minutes, version = excluded.version, data = excluded.data`
const PARSER_UPSERT = `ON CONFLICT (match_id) DO UPDATE SET version = excluded.version, checked_at = excluded.checked_at,
  note = excluded.note, note_version = excluded.note_version`

async function knownMatches(db: Db, ids: number[]): Promise<Set<number>> {
  const known = new Set<number>()
  for (let i = 0; i < ids.length; i += 90) {
    const chunk = ids.slice(i, i + 90)
    const rows = await db.query(`SELECT match_id FROM matches WHERE match_id IN (${chunk.map(() => '?').join(', ')})`, chunk)
    for (const r of rows) known.add(Number(r.match_id))
  }
  return known
}

async function saveMatch(
  db: Db,
  m: Match,
  status: 'parsed' | 'no_replay' | 'error',
  now: number,
  extra: { replayFile?: string; error?: string; build?: number | null; summary?: string | null } = {},
): Promise<void> {
  await db.query(
    // UPSERT em vez de INSERT OR REPLACE: numa partida que já existe (reprocessamento, "sem replay" que achou o arquivo),
    // o REPLACE apaga e insere de novo, e no D1 isso conta a linha e cada índice duas vezes; o UPDATE no lugar conta 1.
    `INSERT INTO matches (match_id, start, map, duration, leaderboard, players, replay_file, status, error, build, summary, collected_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, unhex(?), ?)
     ON CONFLICT (match_id) DO UPDATE SET start = excluded.start, map = excluded.map, duration = excluded.duration,
       leaderboard = excluded.leaderboard, players = excluded.players, replay_file = excluded.replay_file,
       status = excluded.status, error = excluded.error, build = excluded.build, summary = excluded.summary,
       collected_at = excluded.collected_at`,
    [
      m.id,
      m.start,
      m.map,
      m.duration,
      m.leaderboard,
      JSON.stringify(m.players),
      extra.replayFile ?? null,
      status,
      extra.error ?? null,
      extra.build ?? null,
      extra.summary ? packHex(extra.summary, SUMMARY) : null,
      now,
    ],
  )
}

/** Baixa e processa um replay. Devolve quantas impressões digitais foram guardadas. */
async function parseAndStore(db: Db, bytes: Uint8Array, m: Match, file: string, now: number): Promise<number> {
  const replay = await readReplay(bytes)
  const prints = fingerprintReplay(replay)
  const rows: Param[][] = []
  for (const f of prints) {
    const player = replay.players.find((p) => (f.profileId != null ? p.profileId === f.profileId : p.name === f.name))
    if (!player) continue
    const god = m.players.find((p) => p.profileId === f.profileId)?.god || null
    // Contexto que só o coletor sabe: ranqueada (leaderboard 1 = 1x1, 2 = equipes; 0 = personalizada) e hora UTC.
    f.context = { ...f.context, ranked: m.leaderboard !== 0, hourUtc: new Date(m.start * 1000).getUTCHours() }
    rows.push([m.id, player.id, f.profileId, f.name, f.civId, god, Math.round(f.minutes * 100) / 100, FINGERPRINT_VERSION, packHex(encodeFingerprint(f))])
  }
  let summary: string | null = null
  try {
    summary = JSON.stringify(summarizeReplay(replay))
    if (summary.length > SUMMARY_MAX_CHARS) summary = null
  } catch {
    summary = null
  }
  // As impressões digitais primeiro: se algo falhar no meio, a partida não fica marcada como processada.
  // UPSERT: no reprocessamento só a linha muda (o índice de profile_id fica igual), 1 escrita em vez de 6. A linha mantém o
  // rowid, então o cálculo diário acha as reprocessadas por match_parser.checked_at (load-rows.ts), não pelo rowid.
  await insertMany(db, 'INSERT INTO fingerprints (match_id, slot, profile_id, name, civ_id, god, minutes, version, data) VALUES', rows, FINGERPRINT_UPSERT, '(?, ?, ?, ?, ?, ?, ?, ?, unhex(?))')
  // Num reprocessamento, jogadores que a versão antiga leu e a nova não lê mais saem.
  await db.query(
    `DELETE FROM fingerprints WHERE match_id = ?${rows.length ? ` AND slot NOT IN (${rows.map(() => '?').join(', ')})` : ''}`,
    [m.id, ...rows.map((r) => r[1]!)],
  )
  await saveMatch(db, m, 'parsed', now, { replayFile: file, build: replay.build?.number ?? null, summary })
  await db.query(`INSERT INTO match_parser (match_id, version, checked_at, note, note_version) VALUES (?, ?, ?, NULL, NULL) ${PARSER_UPSERT}`, [
    m.id,
    PARSER_VERSION,
    now,
  ])
  const guid = replay.settings?.gameGuid
  if (guid) {
    // Se a partida já tinha vindo de um replay enviado pelo site (id negativo), fica só a versão do coletor.
    const [old] = await db.query('SELECT match_id FROM match_guids WHERE guid = ?', [guid])
    if (old && Number(old.match_id) < 0) {
      await db.query('DELETE FROM fingerprints WHERE match_id = ?', [Number(old.match_id)])
      await db.query('DELETE FROM matches WHERE match_id = ?', [Number(old.match_id)])
      await db.query('DELETE FROM upload_matches WHERE match_id = ?', [Number(old.match_id)])
    }
    // Reprocessamento: a linha já está certa e não é regravada (o REPLACE apagava e inseria de novo, 4 escritas).
    await db.query(
      'INSERT INTO match_guids (guid, match_id) VALUES (?, ?) ON CONFLICT (guid) DO UPDATE SET match_id = excluded.match_id WHERE match_guids.match_id != excluded.match_id',
      [guid, m.id],
    )
  }
  return rows.length
}

/**
 * Ordem de download. Partidas 1v1 primeiro, ranqueadas ou personalizadas (Custom), porque mostram os hábitos de uma
 * pessoa só e smurfs costumam jogar Custom; depois equipes ranqueadas; por último equipes personalizadas. Dentro de cada
 * faixa, as mais recentes primeiro.
 */
export function downloadPriority(m: Match): number {
  if (m.players.length <= 2) return 0
  return m.leaderboard === 2 ? 1 : 2
}

export async function collect(db: Db, client: AomstatsClient, opts: CollectOptions): Promise<CollectReport> {
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000))
  const log = opts.log ?? (() => {})
  const we = opts.worldsEdge
  const report: CollectReport = {
    profiles: 0,
    parsed: 0,
    fingerprints: 0,
    noReplay: 0,
    errors: 0,
    opponentsAdded: 0,
    pending: 0,
    worldsEdge: 0,
    reparsed: 0,
    errorLines: [],
  }
  const fail = (line: string) => {
    report.errors++
    if (report.errorLines.length < 20) report.errorLines.push(line)
    log(line)
  }
  const started = Date.now()
  // A primeira fase (listar partidas) usa no máximo metade do tempo; o resto é para baixar replays.
  const listDeadline = started + (opts.deadline - started) / 2

  await track(db, opts.seeds, 'seed', now())

  // Quem verificar: semente e site a cada execução; brasileiros e adversários depois de `opponentRecheckSecs`, e só os
  // que jogaram nos últimos 45 dias (ou que ainda não sabemos). As que estão há mais tempo sem verificação primeiro.
  // Em duas consultas: semente e site pelo índice de origem (só as linhas delas) e, se ainda sobrar vaga, as outras. A
  // consulta única com OR lia a tabela inteira de contas (~7 mil linhas) a cada hora, mesmo quando semente e site já
  // enchiam todas as vagas.
  const due = await db.query(
    `SELECT profile_id, source, last_played FROM tracked WHERE source IN ('seed', 'site')
     ORDER BY COALESCE(last_checked, 0) LIMIT ?`,
    [opts.maxProfiles],
  )
  if (due.length < opts.maxProfiles) {
    due.push(
      ...(await db.query(
        `SELECT profile_id, source, last_played FROM tracked
         WHERE source NOT IN ('seed', 'site') AND (last_checked IS NULL OR last_checked < ?) AND (last_played IS NULL OR last_played > ?)
         ORDER BY COALESCE(last_checked, 0) LIMIT ?`,
        [now() - opts.opponentRecheckSecs, now() - 45 * 86400, opts.maxProfiles - due.length],
      )),
    )
  }
  const [{ n: opponentCount = 0 } = {}] = await db.query(`SELECT COUNT(*) AS n FROM tracked WHERE source = 'opponent'`)
  let opponentRoom = Math.max(0, opts.maxOpponents - Number(opponentCount))

  // Pergunta antes à World's Edge, 10 contas por pedido, quem jogou depois da última partida conhecida: as outras não
  // precisam ser listadas no aomstats (3 pedidos por conta). Numa coleta típica, 2 de cada 3 contas não tinham nada novo.
  const quiet = new Set<number>()
  if (we?.recentStarts) {
    const known = due.filter((r) => r.last_played != null)
    let weFails = 0
    for (let i = 0; i < known.length && weFails < 3; i += WE_HISTORY_BATCH) {
      if (Date.now() > listDeadline) break
      const chunk = known.slice(i, i + WE_HISTORY_BATCH)
      try {
        const latest = await we.recentStarts(chunk.map((r) => Number(r.profile_id)))
        for (const r of chunk) {
          const id = Number(r.profile_id)
          if ((latest.get(id) ?? 0) <= Number(r.last_played)) quiet.add(id)
        }
      } catch (err) {
        weFails++
        log(`World's Edge (partidas recentes): ${describe(err)}`)
      }
    }
    if (quiet.size) {
      const ids = [...quiet]
      for (let i = 0; i < ids.length; i += 90) {
        const chunk = ids.slice(i, i + 90)
        await db.query(`UPDATE tracked SET last_checked = ? WHERE profile_id IN (${chunk.map(() => '?').join(', ')})`, [now(), ...chunk])
      }
      report.profiles += quiet.size
      report.quiet = quiet.size
      log(`${quiet.size} contas sem partida nova desde a última verificação (World's Edge): não listadas no aomstats.`)
    }
  }

  const candidates = new Map<number, Match>()
  for (const row of due) {
    if (Date.now() > listDeadline) break
    const profileId = Number(row.profile_id)
    if (quiet.has(profileId)) continue
    let matches: Match[]
    try {
      matches = await client.matches(profileId)
    } catch (err) {
      fail(`Perfil ${profileId}: ${describe(err)}`)
      continue
    }
    report.profiles++
    const me = matches.flatMap((m) => m.players).find((p) => p.profileId === profileId)
    const lastPlayed = matches.length ? Math.max(...matches.map((m) => m.start)) : null
    await db.query(
      'UPDATE tracked SET last_checked = ?, name = COALESCE(?, name), last_played = MAX(COALESCE(last_played, 0), COALESCE(?, 0)) WHERE profile_id = ?',
      [now(), me?.name ?? null, lastPlayed, profileId],
    )

    // A base cresce pelos adversários e aliados das contas semente e das analisadas no site.
    if ((row.source === 'seed' || row.source === 'site') && opponentRoom > 0) {
      const others = [...new Set(matches.flatMap((m) => m.players.map((p) => p.profileId)))].filter((id) => id !== profileId)
      const existing = new Set<number>()
      for (let i = 0; i < others.length; i += 90) {
        const chunk = others.slice(i, i + 90)
        const rows = await db.query(`SELECT profile_id FROM tracked WHERE profile_id IN (${chunk.map(() => '?').join(', ')})`, chunk)
        rows.forEach((r) => existing.add(Number(r.profile_id)))
      }
      const fresh = others.filter((id) => !existing.has(id)).slice(0, opponentRoom)
      await track(db, fresh, 'opponent', now())
      opponentRoom -= fresh.length
      report.opponentsAdded += fresh.length
    }

    const known = await knownMatches(db, matches.map((m) => m.id))
    let fresh = 0
    for (const m of matches) {
      if (known.has(m.id) || candidates.has(m.id)) continue
      if (m.replays.length || we) {
        // Sem replay no aomstats: com a World's Edge, a decisão fica para a segunda fase.
        candidates.set(m.id, m)
        if (m.replays.length) fresh++
      } else if (now() - m.start > opts.noReplayAfterSecs) {
        await saveMatch(db, m, 'no_replay', now(), { error: 'Sem replay no aomstats' })
        report.noReplay++
      }
    }
    log(`Perfil ${profileId}${me ? ` (${me.name})` : ''}: ${matches.length} partidas, ${fresh} replays novos.`)
  }

  const fromRow = (r: Record<string, unknown>, replays: string[]): Match => {
    let players: Match['players'] = []
    try {
      players = JSON.parse(String(r.players)) as Match['players']
    } catch {}
    return {
      id: Number(r.match_id),
      start: Number(r.start),
      map: String(r.map ?? ''),
      duration: r.duration == null ? null : Number(r.duration),
      leaderboard: Number(r.leaderboard),
      players,
      replays,
    }
  }

  // Partidas processadas por uma versão do parser que lia errado o build delas: baixa e processa de novo (antes de
  // tudo, são poucas). Os replays enviados pelo site (id negativo) não têm de onde ser baixados.
  const reparse = new Map<number, number>() // match_id → versão com que foi processada
  const reparseQueue: Match[] = []
  const reparseLimit = opts.reparse ?? DEFAULTS.reparse
  // Cursor do reprocessamento (meta 'reparse_cursor'): a consulta anda pelo índice de start a partir de onde a execução
  // anterior parou, em vez de varrer a tabela de partidas inteira a cada hora (~9 mil linhas lidas por execução). Quando
  // não sobra nada para esta versão do parser, fica marcado como concluído e a consulta nem roda.
  let cursor: ReparseCursor = { version: PARSER_VERSION, before: null, done: false }
  const reparseRows: { id: number; start: number; queued: boolean }[] = []
  if (reparseLimit > 0 && PARSER_CHANGES.length) {
    const [saved] = await db.query('SELECT value FROM meta WHERE key = ?', [REPARSE_CURSOR_KEY])
    cursor = parseCursor(saved?.value)
  }
  const savedCursor = JSON.stringify(cursor)
  if (reparseLimit > 0 && PARSER_CHANGES.length && !cursor.done) {
    const before = PARSER_CHANGES.every((c) => c.buildsBefore != null) ? Math.max(...PARSER_CHANGES.map((c) => c.buildsBefore!)) : null
    // O + em match_id impede o SQLite de trocar o índice de start pela chave primária (que percorreria todas as linhas).
    const rows = await db.query(
      `SELECT m.match_id, m.start, m.map, m.duration, m.leaderboard, m.players, m.replay_file, m.build, p.version
       FROM matches m LEFT JOIN match_parser p ON p.match_id = m.match_id
       WHERE m.status = 'parsed' AND +m.match_id > 0 AND m.start <= ?
         AND COALESCE(p.version, 1) < ? AND COALESCE(p.note_version, 0) < ?
         ${before == null ? '' : 'AND m.build < ?'}
       ORDER BY m.start DESC LIMIT ?`,
      [cursor.before ?? Number.MAX_SAFE_INTEGER, PARSER_VERSION, PARSER_VERSION, ...(before == null ? [] : [before]), reparseLimit],
    )
    for (const r of rows) {
      const version = r.version == null ? null : Number(r.version)
      const queued = needsReparse(version, r.build == null ? null : Number(r.build))
      reparseRows.push({ id: Number(r.match_id), start: Number(r.start), queued })
      if (!queued) continue
      const file = String(r.replay_file ?? '')
      const m = fromRow(r, file && file !== 'worldsedge' && file !== 'upload' ? [file] : [])
      candidates.delete(m.id)
      reparse.set(m.id, version ?? 1)
      reparseQueue.push(m)
    }
    if (!rows.length) cursor = { ...cursor, done: true }
  }

  // Partidas antigas marcadas "sem replay" antes da World's Edge existir no coletor (erro vazio): procura de novo.
  if (we && (opts.backlog ?? DEFAULTS.backlog) > 0) {
    const rows = await db.query(
      `SELECT match_id, start, map, duration, leaderboard, players FROM matches
       WHERE status = 'no_replay' AND error IS NULL ORDER BY start DESC LIMIT ?`,
      [opts.backlog ?? DEFAULTS.backlog],
    )
    for (const r of rows) {
      const id = Number(r.match_id)
      if (!candidates.has(id) && !reparse.has(id)) candidates.set(id, fromRow(r, []))
    }
  }

  // Partidas de 2024 (envelope 5) que o parser recusava com 'Esperado nó raiz "BG"': desde a versão 4 do parser ele lê
  // esse formato, então baixa e processa de novo.
  if (reparseLimit > 0) {
    const rows = await db.query(
      `SELECT match_id, start, map, duration, leaderboard, players, replay_file FROM matches
       WHERE status = 'error' AND error LIKE 'Esperado nó raiz%' ORDER BY start DESC LIMIT ?`,
      [reparseLimit],
    )
    for (const r of rows) {
      const file = String(r.replay_file ?? '')
      const m = fromRow(r, file && file !== 'worldsedge' && file !== 'upload' ? [file] : [])
      if (!candidates.has(m.id) && !reparse.has(m.id)) candidates.set(m.id, m)
    }
  }

  const queue = [
    ...reparseQueue,
    ...[...candidates.values()].sort((a, b) => downloadPriority(a) - downloadPriority(b) || b.start - a.start),
  ]

  // Consultas à World's Edge em lotes: ao chegar numa partida sem resposta, pergunta por ela e pelas próximas da fila.
  // Os links dela expiram em poucos minutos, por isso a consulta é feita perto do download, e de novo se o link expirou.
  const weFound = new Map<number, WeReplay | null>()
  async function weLookup(from: number): Promise<void> {
    const ids: number[] = []
    for (let j = from; j < queue.length && ids.length < WE_BATCH; j++) if (!weFound.has(queue[j]!.id)) ids.push(queue[j]!.id)
    const found = await we!.replayFiles(ids)
    for (const id of ids) weFound.set(id, found.get(id) ?? null)
  }
  async function fromWorldsEdge(i: number): Promise<Uint8Array | null> {
    const id = queue[i]!.id
    if (!weFound.has(id)) await weLookup(i)
    let r = weFound.get(id)
    if (!r) return null
    if (r.size > MAX_REPLAY_BYTES) throw new Error(`Replay grande demais na World's Edge (${Math.round(r.size / 1048576)} MB)`)
    try {
      return await we!.download(r.url)
    } catch {
      // Link expirado (403): pede um novo só para esta partida.
      r = (await we!.replayFiles([id])).get(id) ?? null
      if (!r) return null
      return we!.download(r.url)
    }
  }

  /** Partida que não deu para reprocessar: mantém a leitura antiga e só tenta de novo numa versão nova do parser. */
  async function keepOld(m: Match, note: string): Promise<void> {
    await db.query(
      `INSERT INTO match_parser (match_id, version, checked_at, note, note_version) VALUES (?, ?, ?, ?, ?) ${PARSER_UPSERT}`,
      [m.id, reparse.get(m.id) ?? 1, now(), note, PARSER_VERSION],
    )
  }

  let downloads = 0
  const attempted = new Set<number>()
  for (const [i, m] of queue.entries()) {
    if (downloads >= opts.maxReplays || Date.now() > opts.deadline || overBudget(db, opts.ioBudget)) {
      if (overBudget(db, opts.ioBudget)) {
        report.overBudget = true
        log('Teto de leitura/escrita do D1 desta execução atingido: o resto fica para a próxima.')
      }
      report.pending = queue.slice(i).filter((q) => q.replays.length).length
      break
    }
    // Toda tentativa de reprocessar termina gravada (versão nova ou nota em match_parser), então o cursor pode passar dela.
    if (reparse.has(m.id)) attempted.add(m.id)
    let file = m.replays[0] ?? 'worldsedge'
    // Fora do try: no erro, o build do replay vai junto (alarme de patch novo, por versão do jogo).
    let bytes: Uint8Array | null = null
    try {
      // A World's Edge primeiro (é a API oficial do jogo e poupa o aomstats, um site da comunidade); o aomstats fica de
      // reserva para o que ela não tem ou quando ela falha.
      let weError: unknown = null
      if (we) {
        try {
          bytes = await fromWorldsEdge(i)
        } catch (err) {
          weError = err
        }
      }
      if (bytes) {
        file = 'worldsedge'
        report.worldsEdge++
      } else if (m.replays.length) {
        bytes = await client.replay(file)
      } else {
        if (weError) throw weError
        if (reparse.has(m.id)) {
          await keepOld(m, 'Sem replay para reprocessar em nenhuma fonte')
        } else if (now() - m.start > opts.noReplayAfterSecs) {
          await saveMatch(db, m, 'no_replay', now(), { error: NO_REPLAY_ERROR })
          report.noReplay++
        }
        continue
      }
      downloads++
      report.fingerprints += await parseAndStore(db, bytes, m, file, now())
      report.parsed++
      if (reparse.has(m.id)) report.reparsed++
    } catch (err) {
      if (reparse.has(m.id)) {
        // Reprocessamento que falhou: fica a leitura antiga, com a nota.
        log(`Partida ${m.id} (reprocessar): ${describe(err)}`)
        await keepOld(m, describe(err).slice(0, 500)).catch(() => {})
        continue
      }
      fail(`Partida ${m.id}: ${describe(err)}`)
      const build = bytes ? await readBuildNumber(bytes) : null
      await saveMatch(db, m, 'error', now(), { replayFile: file, error: describe(err).slice(0, 500), build }).catch(() => {})
    }
  }
  if (reparseLimit > 0 && PARSER_CHANGES.length) {
    const next = advanceCursor(cursor, reparseRows, attempted)
    if (JSON.stringify(next) !== savedCursor) {
      await db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [REPARSE_CURSOR_KEY, JSON.stringify(next)])
    }
  }
  return report
}

/**
 * Índices mais novos do schema.sql que o coletor garante sozinho no começo da execução: o schema roda no deploy do proxy,
 * que falha quando a cota de leitura do dia já estourou. CREATE INDEX IF NOT EXISTS não lê nada quando o índice existe.
 */
export const LATE_INDEXES = [
  "CREATE INDEX IF NOT EXISTS matches_no_replay_old ON matches (start) WHERE status = 'no_replay' AND error IS NULL",
  'CREATE INDEX IF NOT EXISTS tracked_source ON tracked (source)',
  'DROP INDEX IF EXISTS tracked_check',
]

export const REPARSE_CURSOR_KEY = 'reparse_cursor'

/** Até onde o reprocessamento já passou: `before` = start da última partida tratada (ordem decrescente). */
export interface ReparseCursor {
  version: number
  before: number | null
  done: boolean
}

/** Cursor guardado em meta; de outra versão do parser (ou ausente) começa do topo. */
export function parseCursor(value: unknown): ReparseCursor {
  try {
    const c = JSON.parse(String(value)) as Partial<ReparseCursor>
    if (c && c.version === PARSER_VERSION) return { version: PARSER_VERSION, before: typeof c.before === 'number' ? c.before : null, done: c.done === true }
  } catch {}
  return { version: PARSER_VERSION, before: null, done: false }
}

/**
 * Novo cursor depois da execução: anda pelas partidas devolvidas (em ordem decrescente de start) enquanto cada uma foi
 * tentada ou nem precisava de reprocessamento, e para na primeira que ficou para depois (limite de replays ou de tempo).
 */
export function advanceCursor(
  cursor: ReparseCursor,
  rows: { id: number; start: number; queued: boolean }[],
  attempted: Set<number>,
): ReparseCursor {
  let before = cursor.before
  for (const r of rows) {
    if (r.queued && !attempted.has(r.id)) break
    before = r.start
  }
  return { ...cursor, before }
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
