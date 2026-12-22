/**
 * Leitura das impressões digitais para o cálculo diário, de forma incremental: as linhas já lidas ficam num arquivo
 * (guardado pelo cache do GitHub Actions) e o D1 só entrega as partidas gravadas depois (prints.saved_at). As movidas do
 * banco principal têm saved_at 0: já estão no cache. Partidas apagadas só somem do cache na leitura completa, feita
 * quando o cache tem mais de 7 dias, mudou de versão ou não existe.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { decodeFingerprint, FINGERPRINT_VERSION } from '@aom-parse/parser'
import type { Db } from './db.js'
import { unpackPlayers, unpackText } from '../../proxy/pack.js'
import { NOT_MOVED } from './prints.js'
import type { StoredRow } from './similarity.js'

/** [match_id, slot, profile_id, start, upload (0/1), data (texto, já descomprimido)] */
type CachedRow = [number, number, number, number, number, string]
interface CacheFile {
  format: 2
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
    if (c.format !== 2 || c.version !== FINGERPRINT_VERSION || now - c.fullAt > FULL_READ_EVERY_SECS) return null
    return c
  } catch {
    return null
  }
}

export async function loadRows(db: Db, shards: Db[], cachePath: string | undefined, now = Math.floor(Date.now() / 1000), forceFull = false): Promise<LoadResult> {
  const cached = forceFull ? null : readCache(cachePath, now)
  const byMatch = new Map<number, CachedRow[]>()
  for (const r of cached?.rows ?? []) byMatch.set(r[0], [...(byMatch.get(r[0]) ?? []), r])
  let fetched = 0
  if (!cached) {
    // Leitura completa: primeiro o que ainda não foi movido do banco principal, que não recebe mais partidas novas.
    let last = [-Number.MAX_SAFE_INTEGER, 0]
    for (;;) {
      const page = await db.query(
        `SELECT f.match_id, f.slot, f.profile_id, f.data, m.start, m.replay_file
         FROM fingerprints f JOIN matches m ON m.match_id = f.match_id
         WHERE (f.match_id, f.slot) > (?, ?) AND f.match_id ${NOT_MOVED} AND f.version = ? AND f.profile_id IS NOT NULL
         ORDER BY f.match_id, f.slot LIMIT 1000`,
        [last[0]!, last[1]!, FINGERPRINT_VERSION],
      )
      fetched += page.length
      for (const r of page) {
        const id = Number(r.match_id)
        const row: CachedRow = [id, Number(r.slot), Number(r.profile_id), Number(r.start), r.replay_file === 'upload' ? 1 : 0, unpackText(r.data as string | number[])]
        byMatch.set(id, [...(byMatch.get(id) ?? []), row])
      }
      if (page.length < 1000) break
      const end = page[page.length - 1]!
      last = [Number(end.match_id), Number(end.slot)]
    }
  }
  // Uma hora de folga para uma coleta que estava gravando enquanto o cache era lido. saved_at não tem índice de propósito:
  // a varredura uma vez por dia custa 1 leitura por partida, e o índice custaria 1 escrita por partida.
  const since = cached ? cached.savedAt - 3600 : -1
  for (const shard of shards) {
    let last = -Number.MAX_SAFE_INTEGER
    for (;;) {
      const page = await shard.query(
        'SELECT match_id, start, upload, version, hex(data) AS data FROM prints WHERE match_id > ? AND saved_at > ? ORDER BY match_id LIMIT 400',
        [last, since],
      )
      for (const m of page) {
        const id = Number(m.match_id)
        // A partida inteira é trocada: posições que a leitura nova não tem mais (ou de outra versão) saem.
        const rows: CachedRow[] = []
        if (Number(m.version) === FINGERPRINT_VERSION)
          for (const p of unpackPlayers(String(m.data)))
            if (p.profileId != null) rows.push([id, p.slot, p.profileId, Number(m.start), Number(m.upload), p.text])
        fetched += rows.length
        byMatch.set(id, rows)
      }
      if (page.length < 400) break
      last = Number(page[page.length - 1]!.match_id)
    }
  }
  const all = [...byMatch.values()].flat().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cache: CacheFile = { format: 2, version: FINGERPRINT_VERSION, savedAt: now, fullAt: cached?.fullAt ?? now, rows: all }
  const rows: StoredRow[] = all.map((r) => ({ match_id: r[0], profile_id: r[2], start: r[3], upload: r[4] === 1, data: decodeFingerprint(r[5]) }))
  return { rows, fetched, full: !cached, cache }
}

export function saveCache(path: string | undefined, cache: CacheFile): void {
  if (!path) return
  writeFileSync(path, gzipSync(JSON.stringify(cache), { level: 6 }))
}
