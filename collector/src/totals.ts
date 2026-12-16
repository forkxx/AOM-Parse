/**
 * Totais da aba "Coletas", calculados uma vez por coleta e guardados em meta ('collector_totals'). Antes o Worker fazia
 * COUNT(*) nas tabelas grandes a cada visita, e no D1 cada linha percorrida conta como linha lida.
 */
import type { Db } from './db.js'

export const TOTALS_SQL = `SELECT (SELECT COUNT(*) FROM matches WHERE status = 'parsed') AS replays,
  (SELECT COUNT(*) FROM matches WHERE status = 'no_replay') AS no_replay,
  (SELECT COUNT(*) FROM matches WHERE status = 'error') AS errors,
  (SELECT COUNT(*) FROM fingerprints) AS fingerprints,
  (SELECT COUNT(DISTINCT profile_id) FROM fingerprints) AS players,
  (SELECT COUNT(*) FROM reports) AS reports,
  (SELECT COUNT(*) FROM tracked) AS tracked,
  (SELECT MIN(start) FROM matches WHERE status = 'parsed') AS oldest_match,
  (SELECT MAX(start) FROM matches WHERE status = 'parsed') AS newest_match,
  (SELECT MAX(collected_at) FROM matches) AS last_collected`

export const SOURCES_SQL = `SELECT source, COUNT(*) AS accounts, SUM(last_checked IS NOT NULL) AS checked,
  SUM(EXISTS (SELECT 1 FROM fingerprints f WHERE f.profile_id = t.profile_id)) AS with_data
  FROM tracked t GROUP BY source`

export async function saveTotals(db: Db, now: number, usage: unknown): Promise<void> {
  const [totals] = await db.query(TOTALS_SQL)
  const sources = await db.query(SOURCES_SQL)
  await db.query("INSERT OR REPLACE INTO meta (key, value) VALUES ('collector_totals', ?)", [
    JSON.stringify({ totals: totals ?? {}, sources, usage, at: now }),
  ])
}
