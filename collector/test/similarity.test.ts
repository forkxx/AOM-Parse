import { readFileSync, readdirSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { fingerprintReplay, readReplay } from '@aom-parse/parser'
import { computeSimilarity, diffSql, similaritySql, similarityTables, type StoredRow } from '../src/similarity.js'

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
    expect((raw.prepare('SELECT COUNT(*) AS n FROM similar_lists s, json_each(s.data)').get() as { n: number }).n).toBe(result.similar.length)
    expect(raw.prepare("SELECT value FROM meta WHERE key = 'similarity_computed_at'").get()).toEqual({ value: '123' })
  })

  it('gravação incremental escreve só o que mudou e chega ao mesmo resultado do SQL completo', () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
    const all = (t: string) => raw.prepare(`SELECT * FROM ${t}`).all() as Record<string, unknown>[]
    const apply = (result: ReturnType<typeof computeSimilarity>, now: number) => {
      let written = 0
      for (const t of similarityTables(result, now)) {
        const d = diffSql(t, all(t.table))
        d.sql.forEach((sql) => raw.exec(sql))
        written += d.written + d.deleted
      }
      return written
    }
    const full = computeSimilarity(rows, { minReplays: 2, maxReplays: 30, top: 5 })
    expect(apply(full, 1)).toBeGreaterThan(0)
    // Mesmo cálculo no dia seguinte: nada a gravar.
    expect(apply(full, 2)).toBe(0)
    // Menos contas: as que sumiram são apagadas e o estado bate com o SQL completo.
    const fewer = computeSimilarity(rows.filter((r) => r.profile_id !== rows[0]!.profile_id), { minReplays: 2, maxReplays: 30, top: 5 })
    expect(apply(fewer, 3)).toBeGreaterThan(0)
    const ref = new DatabaseSync(':memory:')
    ref.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
    for (const sql of similaritySql(fewer, 3)) ref.exec(sql)
    for (const t of ['profiles', 'similar_lists', 'hotkeys', 'behavior']) {
      const strip = (r: Record<string, unknown>[]) => r.map(({ computed_at: _c, ...x }) => JSON.stringify(x)).sort()
      expect(strip(all(t))).toEqual(strip(ref.prepare(`SELECT * FROM ${t}`).all() as Record<string, unknown>[]))
    }
  })
})
