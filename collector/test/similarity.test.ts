import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { fingerprintReplay, readReplay } from '@aom-parse/parser'
import { computeSimilarity, similaritySql, type StoredRow } from '../src/similarity.js'

const dir = new URL('../../packages/parser/fixtures/', import.meta.url)

describe('semelhanças pelo banco', async () => {
  const rows: StoredRow[] = []
  let matchId = 0
  for (const f of readdirSync(dir)) {
    const replay = await readReplay(new Uint8Array(readFileSync(new URL(f, dir))))
    matchId++
    for (const fp of fingerprintReplay(replay)) {
      if (fp.profileId == null) continue
      rows.push({ match_id: matchId, profile_id: fp.profileId, start: matchId * 1000, upload: false, data: fp })
    }
  }

  it('agrega por conta, compara quem tem partidas suficientes e conta partidas juntas', () => {
    const result = computeSimilarity(rows, { minReplays: 2, maxReplays: 30, top: 5 })
    const counts = new Map<number, number>()
    rows.forEach((r) => counts.set(r.profile_id, (counts.get(r.profile_id) ?? 0) + 1))
    const eligible = [...counts].filter(([, n]) => n >= 2).length
    expect(result.profiles).toHaveLength(counts.size)
    expect(result.compared).toBe(eligible)
    expect(eligible).toBeGreaterThanOrEqual(2)
    for (const s of result.similar) {
      expect(s.score).toBeGreaterThanOrEqual(0)
      expect(s.score).toBeLessThanOrEqual(1)
    }
    const first = result.similar.filter((s) => s.profileId === result.similar[0]!.profileId)
    expect(first.map((s) => s.rank)).toEqual(first.map((_, i) => i))
    expect([...first].sort((a, b) => b.score - a.score)).toEqual(first)
  })

  it('gera SQL que o SQLite aceita e substitui o cálculo anterior', () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
    const result = computeSimilarity(rows, { minReplays: 2, maxReplays: 30, top: 5 })
    for (let k = 0; k < 2; k++) for (const sql of similaritySql(result, 123)) raw.exec(sql)
    expect((raw.prepare('SELECT COUNT(*) AS n FROM profiles').get() as { n: number }).n).toBe(result.profiles.length)
    expect((raw.prepare('SELECT COUNT(*) AS n FROM similar').get() as { n: number }).n).toBe(result.similar.length)
    expect(raw.prepare("SELECT value FROM meta WHERE key = 'similarity_computed_at'").get()).toEqual({ value: '123' })
  })
})
