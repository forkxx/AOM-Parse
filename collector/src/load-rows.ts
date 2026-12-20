/**
 * Leitura das impressões digitais para o cálculo diário, de forma incremental: as linhas já lidas ficam num arquivo
 * (guardado pelo cache do GitHub Actions) e o D1 só entrega as novas (rowid maior que o último lido). Em 19/12/2026 o
 * cálculo lia as 54.091 linhas todo dia (~150 MB de JSON); com o cache, só as do último dia.
 *
 * Uma reescrita (INSERT OR REPLACE) ganha rowid novo e chega como linha nova: fica a de rowid maior para cada
 * (partida, posição). Linhas apagadas no banco só somem do cache na leitura completa, feita quando o cache tem mais de
 * 7 dias, mudou de versão ou não existe.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { decodeFingerprint, FINGERPRINT_VERSION } from '@aom-parse/parser'
import type { Db } from './db.js'
import type { StoredRow } from './similarity.js'

/** [rowid, match_id, slot, profile_id, start, upload (0/1), data (texto como no banco)] */
type CachedRow = [number, number, number, number, number, number, string]
interface CacheFile {
  format: 1
  version: number
  savedAt: number
  fullAt: number
  rows: CachedRow[]
}

export const FULL_READ_EVERY_SECS = 7 * 86400

export interface LoadResult {
  rows: StoredRow[]
  /** Linhas lidas do D1 nesta execução. */
  fetched: number
  full: boolean
  cache: CacheFile
}

function readCache(path: string | undefined, now: number): CacheFile | null {
  if (!path || !existsSync(path)) return null
  try {
    const c = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8')) as CacheFile
    if (c.format !== 1 || c.version !== FINGERPRINT_VERSION || now - c.fullAt > FULL_READ_EVERY_SECS) return null
    return c
  } catch {
    return null
  }
}

export async function loadRows(db: Db, cachePath: string | undefined, now = Math.floor(Date.now() / 1000), forceFull = false): Promise<LoadResult> {
  const cached = forceFull ? null : readCache(cachePath, now)
  const byKey = new Map<string, CachedRow>()
  for (const r of cached?.rows ?? []) byKey.set(`${r[1]}:${r[2]}`, r)
  let after = cached ? cached.rows.reduce((m, r) => Math.max(m, r[0]), 0) : 0
  let fetched = 0
  for (;;) {
    const page = await db.query(
      `SELECT f.rowid AS rid, f.match_id, f.slot, f.profile_id, f.data, m.start, m.replay_file
       FROM fingerprints f JOIN matches m ON m.match_id = f.match_id
       WHERE f.rowid > ? AND f.version = ? AND f.profile_id IS NOT NULL
       ORDER BY f.rowid LIMIT 1000`,
      [after, FINGERPRINT_VERSION],
    )
    if (!page.length) break
    fetched += page.length
    for (const r of page) {
      const row: CachedRow = [
        Number(r.rid),
        Number(r.match_id),
        Number(r.slot),
        Number(r.profile_id),
        Number(r.start),
        r.replay_file === 'upload' ? 1 : 0,
        String(r.data),
      ]
      const key = `${row[1]}:${row[2]}`
      const prev = byKey.get(key)
      if (!prev || prev[0] < row[0]) byKey.set(key, row)
    }
    after = Number(page[page.length - 1]!.rid)
  }
  const all = [...byKey.values()].sort((a, b) => a[0] - b[0])
  const cache: CacheFile = { format: 1, version: FINGERPRINT_VERSION, savedAt: now, fullAt: cached?.fullAt ?? now, rows: all }
  const rows: StoredRow[] = all.map((r) => ({ match_id: r[1], profile_id: r[3], start: r[4], upload: r[5] === 1, data: decodeFingerprint(r[6]) }))
  return { rows, fetched, full: !cached, cache }
}

export function saveCache(path: string | undefined, cache: CacheFile): void {
  if (!path) return
  writeFileSync(path, gzipSync(JSON.stringify(cache), { level: 6 }))
}
