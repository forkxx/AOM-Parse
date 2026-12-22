/**
 * Totais da aba "Coletas", calculados uma vez por coleta e guardados em meta ('collector_totals'). Antes o Worker fazia
 * COUNT(*) nas tabelas grandes a cada visita, e no D1 cada linha percorrida conta como linha lida.
 */
import type { Db } from './db.js'
import { countPrints } from './prints.js'

export const TOTALS_SQL = `SELECT (SELECT COUNT(*) FROM matches WHERE status = 'parsed') AS replays,
  (SELECT COUNT(*) FROM matches WHERE status = 'no_replay') AS no_replay,
  (SELECT COUNT(*) FROM matches WHERE status = 'error') AS errors,
  (SELECT COUNT(*) FROM reports) AS reports,
  (SELECT COUNT(*) FROM tracked) AS tracked,
  (SELECT MIN(start) FROM matches WHERE status = 'parsed') AS oldest_match,
  (SELECT MAX(start) FROM matches WHERE status = 'parsed') AS newest_match,
  (SELECT MAX(collected_at) FROM matches) AS last_collected`

/** Contas acompanhadas por origem, com quantas já foram verificadas e quantas têm partidas no banco. */
async function sourceCounts(db: Db, profiles: Set<number>): Promise<{ source: string; accounts: number; checked: number; with_data: number }[]> {
  const by = new Map<string, { source: string; accounts: number; checked: number; with_data: number }>()
  for (const t of await db.query('SELECT profile_id, source, last_checked IS NOT NULL AS checked FROM tracked')) {
    const source = String(t.source)
    const c = by.get(source) ?? { source, accounts: 0, checked: 0, with_data: 0 }
    c.accounts++
    c.checked += Number(t.checked)
    if (profiles.has(Number(t.profile_id))) c.with_data++
    by.set(source, c)
  }
  return [...by.values()].sort((a, b) => a.source.localeCompare(b.source))
}

/** Recontagem completa dos totais no máximo uma vez por dia; nas outras coletas, só soma o que a execução fez. */
export const FULL_TOTALS_SECS = 86400

/** O que uma execução da coleta mudou (os campos de CollectReport que entram nos totais). */
export interface TotalsDelta {
  parsed: number
  reparsed: number
  fingerprints: number
  noReplay: number
  errors: number
  opponentsAdded: number
}

interface Saved {
  totals: Record<string, number | null>
  sources: unknown[]
  fullAt?: number
}

/**
 * Guarda os totais da aba Coletas. A recontagem completa varre matches e fingerprints (~220 mil linhas lidas); feita a
 * cada hora, sozinha gastava ~5 dos 5 milhões de linhas lidas por dia do D1 grátis. Por isso ela roda uma vez por dia
 * (ou sem totais anteriores) e, entre uma e outra, os totais são atualizados com os números da própria execução.
 */
export async function saveTotals(db: Db, prints: Db[], now: number, usage: unknown, delta?: TotalsDelta): Promise<'full' | 'delta'> {
  let prev: Saved | null = null
  if (delta) {
    const [row] = await db.query("SELECT value FROM meta WHERE key = 'collector_totals'")
    try {
      prev = row ? (JSON.parse(String(row.value)) as Saved) : null
    } catch {
      prev = null
    }
  }
  if (delta && prev?.fullAt && now - prev.fullAt < FULL_TOTALS_SECS) {
    const t = { ...prev.totals }
    const add = (k: string, n: number) => (t[k] = (Number(t[k]) || 0) + n)
    const fresh = Math.max(0, delta.parsed - delta.reparsed)
    add('replays', fresh)
    // Reprocessadas substituem as impressões digitais que já existiam: só as partidas novas somam.
    add('fingerprints', delta.parsed ? Math.round((delta.fingerprints * fresh) / delta.parsed) : 0)
    add('no_replay', delta.noReplay)
    add('errors', delta.errors)
    add('tracked', delta.opponentsAdded)
    t.last_collected = now
    await db.query("INSERT OR REPLACE INTO meta (key, value) VALUES ('collector_totals', ?)", [
      JSON.stringify({ totals: t, sources: prev.sources, usage, at: now, fullAt: prev.fullAt }),
    ])
    return 'delta'
  }
  const [totals] = await db.query(TOTALS_SQL)
  const { fingerprints, profiles } = await countPrints(db, prints)
  const sources = await sourceCounts(db, profiles)
  await db.query("INSERT OR REPLACE INTO meta (key, value) VALUES ('collector_totals', ?)", [
    JSON.stringify({ totals: { ...totals, fingerprints, players: profiles.size }, sources, usage, at: now, fullAt: now }),
  ])
  return 'full'
}
