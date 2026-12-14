/**
 * Coleta: passa pelas contas acompanhadas, baixa os replays novos do aomstats, roda o parser e guarda só o resumo e a
 * impressão digital de cada jogador. Assim o Smurf Detector compara com o histórico mesmo depois que um patch do jogo
 * faz o aomstats apagar os replays.
 */
import { FINGERPRINT_VERSION, fingerprintReplay, readReplay, summarizeReplay } from '@aom-parse/parser'
import type { AomstatsClient, Match } from './aomstats.js'
import { insertMany, type Db, type Param } from './db.js'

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
  /** As primeiras mensagens de erro (para a aba "Coletas"). */
  errorLines: string[]
}

export const DEFAULTS = {
  maxProfiles: 200,
  maxReplays: 150,
  maxOpponents: 1500,
  noReplayAfterSecs: 2 * 86400,
  opponentRecheckSecs: 20 * 3600,
} as const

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
         last_played = MAX(COALESCE(tracked.last_played, 0), COALESCE(excluded.last_played, 0))`,
      chunk.flat(),
    )
  }
}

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
    `INSERT OR REPLACE INTO matches (match_id, start, map, duration, leaderboard, players, replay_file, status, error, build, summary, collected_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      extra.summary ?? null,
      now,
    ],
  )
}

/** Baixa e processa um replay. Devolve quantas impressões digitais foram guardadas. */
async function parseAndStore(db: Db, client: AomstatsClient, m: Match, file: string, now: number): Promise<number> {
  const replay = await readReplay(await client.replay(file))
  const prints = fingerprintReplay(replay)
  const rows: Param[][] = []
  for (const f of prints) {
    const player = replay.players.find((p) => (f.profileId != null ? p.profileId === f.profileId : p.name === f.name))
    if (!player) continue
    const god = m.players.find((p) => p.profileId === f.profileId)?.god || null
    rows.push([m.id, player.id, f.profileId, f.name, f.civId, god, Math.round(f.minutes * 100) / 100, FINGERPRINT_VERSION, JSON.stringify(f)])
  }
  let summary: string | null = null
  try {
    summary = JSON.stringify(summarizeReplay(replay))
    if (summary.length > SUMMARY_MAX_CHARS) summary = null
  } catch {
    summary = null
  }
  // As impressões digitais primeiro: se algo falhar no meio, a partida não fica marcada como processada.
  await insertMany(db, 'INSERT OR REPLACE INTO fingerprints (match_id, slot, profile_id, name, civ_id, god, minutes, version, data) VALUES', rows)
  await saveMatch(db, m, 'parsed', now, { replayFile: file, build: replay.build?.number ?? null, summary })
  const guid = replay.settings?.gameGuid
  if (guid) {
    // Se a partida já tinha vindo de um replay enviado pelo site (id negativo), fica só a versão do coletor.
    const [old] = await db.query('SELECT match_id FROM match_guids WHERE guid = ?', [guid])
    if (old && Number(old.match_id) < 0) {
      await db.query('DELETE FROM fingerprints WHERE match_id = ?', [Number(old.match_id)])
      await db.query('DELETE FROM matches WHERE match_id = ?', [Number(old.match_id)])
    }
    await db.query('INSERT OR REPLACE INTO match_guids (guid, match_id) VALUES (?, ?)', [guid, m.id])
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
  const report: CollectReport = { profiles: 0, parsed: 0, fingerprints: 0, noReplay: 0, errors: 0, opponentsAdded: 0, pending: 0, errorLines: [] }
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
  const due = await db.query(
    `SELECT profile_id, source FROM tracked
     WHERE source IN ('seed', 'site')
        OR ((last_checked IS NULL OR last_checked < ?) AND (last_played IS NULL OR last_played > ?))
     ORDER BY CASE WHEN source IN ('seed', 'site') THEN 0 ELSE 1 END, COALESCE(last_checked, 0)
     LIMIT ?`,
    [now() - opts.opponentRecheckSecs, now() - 45 * 86400, opts.maxProfiles],
  )
  const [{ n: opponentCount = 0 } = {}] = await db.query(`SELECT COUNT(*) AS n FROM tracked WHERE source = 'opponent'`)
  let opponentRoom = Math.max(0, opts.maxOpponents - Number(opponentCount))

  const candidates = new Map<number, Match>()
  for (const row of due) {
    if (Date.now() > listDeadline) break
    const profileId = Number(row.profile_id)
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
      if (m.replays.length) {
        candidates.set(m.id, m)
        fresh++
      } else if (now() - m.start > opts.noReplayAfterSecs) {
        await saveMatch(db, m, 'no_replay', now())
        report.noReplay++
      }
    }
    log(`Perfil ${profileId}${me ? ` (${me.name})` : ''}: ${matches.length} partidas, ${fresh} replays novos.`)
  }

  const queue = [...candidates.values()].sort(
    (a, b) => downloadPriority(a) - downloadPriority(b) || b.start - a.start,
  )
  for (const [i, m] of queue.entries()) {
    if (i >= opts.maxReplays || Date.now() > opts.deadline) {
      report.pending = queue.length - i
      break
    }
    const file = m.replays[0]!
    try {
      report.fingerprints += await parseAndStore(db, client, m, file, now())
      report.parsed++
    } catch (err) {
      fail(`Partida ${m.id}: ${describe(err)}`)
      await saveMatch(db, m, 'error', now(), { replayFile: file, error: describe(err).slice(0, 500) }).catch(() => {})
    }
  }
  return report
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
