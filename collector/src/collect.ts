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
  /** Adversários são verificados de novo só depois desse tempo; contas semente e do site, a cada execução. */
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
}

export const DEFAULTS = {
  maxProfiles: 40,
  maxReplays: 60,
  maxOpponents: 1500,
  noReplayAfterSecs: 2 * 86400,
  opponentRecheckSecs: 20 * 3600,
} as const

const SUMMARY_MAX_CHARS = 200_000

/** Grava ou atualiza contas acompanhadas. Semente e site nunca viram "adversário". */
export async function track(db: Db, ids: number[], source: 'seed' | 'site' | 'opponent', now: number): Promise<void> {
  const rows: Param[][] = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0).map((id) => [id, source, now])
  if (!rows.length) return
  const head = 'INSERT INTO tracked (profile_id, source, added_at) VALUES'
  const tuple = '(?, ?, ?)'
  for (let i = 0; i < rows.length; i += 33) {
    const chunk = rows.slice(i, i + 33)
    const conflict =
      source === 'opponent'
        ? 'ON CONFLICT (profile_id) DO NOTHING'
        : `ON CONFLICT (profile_id) DO UPDATE SET source = excluded.source WHERE tracked.source = 'opponent' OR excluded.source = 'seed'`
    await db.query(`${head} ${chunk.map(() => tuple).join(', ')} ${conflict}`, chunk.flat())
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
  return rows.length
}

export async function collect(db: Db, client: AomstatsClient, opts: CollectOptions): Promise<CollectReport> {
  const now = opts.now ?? (() => Math.floor(Date.now() / 1000))
  const log = opts.log ?? (() => {})
  const report: CollectReport = { profiles: 0, parsed: 0, fingerprints: 0, noReplay: 0, errors: 0, opponentsAdded: 0, pending: 0 }

  await track(db, opts.seeds, 'seed', now())

  // Quem verificar: as contas há mais tempo sem verificação; adversários só depois de `opponentRecheckSecs`.
  const due = await db.query(
    `SELECT profile_id, source FROM tracked
     WHERE source != 'opponent' OR last_checked IS NULL OR last_checked < ?
     ORDER BY COALESCE(last_checked, 0) + CASE source WHEN 'opponent' THEN ? ELSE 0 END
     LIMIT ?`,
    [now() - opts.opponentRecheckSecs, opts.opponentRecheckSecs, opts.maxProfiles],
  )
  const [{ n: opponentCount = 0 } = {}] = await db.query(`SELECT COUNT(*) AS n FROM tracked WHERE source = 'opponent'`)
  let opponentRoom = Math.max(0, opts.maxOpponents - Number(opponentCount))
  let replayBudget = opts.maxReplays

  for (const row of due) {
    if (Date.now() > opts.deadline) break
    const profileId = Number(row.profile_id)
    let matches: Match[]
    try {
      matches = await client.matches(profileId)
    } catch (err) {
      report.errors++
      log(`Perfil ${profileId}: ${describe(err)}`)
      continue
    }
    report.profiles++
    const me = matches.flatMap((m) => m.players).find((p) => p.profileId === profileId)
    await db.query('UPDATE tracked SET last_checked = ?, name = COALESCE(?, name) WHERE profile_id = ?', [now(), me?.name ?? null, profileId])

    // A base cresce pelos adversários e aliados das contas semente e das analisadas no site.
    if (row.source !== 'opponent' && opponentRoom > 0) {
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
    let parsedHere = 0
    for (const m of matches) {
      if (known.has(m.id)) continue
      if (!m.replays.length) {
        if (now() - m.start > opts.noReplayAfterSecs) {
          await saveMatch(db, m, 'no_replay', now())
          report.noReplay++
        }
        continue
      }
      if (replayBudget <= 0 || Date.now() > opts.deadline) {
        report.pending++
        continue
      }
      replayBudget--
      const file = m.replays[0]!
      try {
        report.fingerprints += await parseAndStore(db, client, m, file, now())
        report.parsed++
        parsedHere++
      } catch (err) {
        report.errors++
        log(`Partida ${m.id}: ${describe(err)}`)
        await saveMatch(db, m, 'error', now(), { replayFile: file, error: describe(err).slice(0, 500) }).catch(() => {})
      }
    }
    log(`Perfil ${profileId}${me ? ` (${me.name})` : ''}: ${matches.length} partidas, ${parsedHere} replays novos guardados.`)
  }
  return report
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
