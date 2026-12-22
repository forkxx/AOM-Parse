import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { FINGERPRINT_VERSION } from '@aom-parse/parser'
import type { Db } from '../src/db.js'
import { loadRows, saveCache } from '../src/load-rows.js'
import { removePrints, savePrints } from '../src/prints.js'

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8') + readFileSync(new URL('../schema-prints.sql', import.meta.url), 'utf8')

function memoryDb(): Db & { raw: DatabaseSync; reads: number } {
  const raw = new DatabaseSync(':memory:')
  raw.exec(schema)
  const db = {
    raw,
    reads: 0,
    async query(sql: string, params: (string | number | null)[] = []) {
      const stmt = raw.prepare(sql)
      if (!/^\s*SELECT/i.test(sql)) return (stmt.run(...params), [])
      const rows = stmt.all(...params) as Record<string, unknown>[]
      db.reads += rows.length
      return rows
    },
  }
  return db
}

const NOW = 1_765_700_000
const fp = (tag: string) => JSON.stringify({ tag })

const shardText = (tag: string, profileId: number) => ({ slot: profileId % 10, profileId, god: null, text: fp(tag) })
const save = (db: Db, id: number, slots: number[], tag: string, savedAt: number) =>
  savePrints(db, { matchId: id, start: NOW - id, upload: false, version: FINGERPRINT_VERSION, savedAt, players: slots.map((s) => shardText(tag, id * 10 + s)) })

describe('leitura incremental das impressões digitais', () => {
  it('lê tudo uma vez e, depois, só as partidas gravadas ou reprocessadas desde o último cálculo', async () => {
    const db = memoryDb()
    const cachePath = join(mkdtempSync(join(tmpdir(), 'rows-')), 'cache.json.gz')
    // Partida 1 ainda na tabela antiga; partida 2 no banco novo.
    db.raw.exec(`INSERT INTO matches (match_id, start, players, status, collected_at) VALUES (1, ${NOW - 1}, '[]', 'parsed', 1)`)
    for (const slot of [1, 2])
      db.raw.prepare('INSERT INTO fingerprints (match_id, slot, profile_id, version, data) VALUES (1, ?, ?, ?, ?)').run(slot, 10 + slot, FINGERPRINT_VERSION, fp('velho'))
    await save(db, 2, [1, 2], 'velho', NOW - 86400 * 3)
    const first = await loadRows(db, [db], cachePath, NOW - 86400 * 2)
    expect(first.full).toBe(true)
    expect(first.rows).toHaveLength(4)
    saveCache(cachePath, first.cache)

    // Reprocessamento da partida 1 (agora só com a posição 1) e uma partida nova.
    await removePrints(db, [db], 1)
    await save(db, 1, [1], 'novo', NOW - 3600)
    await save(db, 3, [1, 2, 3], 'nova', NOW - 3600)

    db.reads = 0
    const second = await loadRows(db, [db], cachePath, NOW)
    expect(second.full).toBe(false)
    const byMatch = (id: number) => second.rows.filter((r) => r.match_id === id)
    expect(byMatch(1).map((r) => (r.data as unknown as { tag: string }).tag)).toEqual(['novo'])
    expect(byMatch(2)).toHaveLength(2)
    expect(byMatch(3)).toHaveLength(3)
    expect(second.fetched).toBe(4)
    expect(db.reads).toBe(2)
  })
})

describe('cache das tabelas calculadas', () => {
  it('só confia no cache quando a marca do banco é a mesma', async () => {
    const { cachedState, readTablesCache, saveTablesCache, stateOf } = await import('../src/tables-cache.js')
    const { diffSql } = await import('../src/similarity.js')
    const path = join(mkdtempSync(join(tmpdir(), 'tables-')), 'tables.json.gz')
    const t = { table: 'hotkeys', cols: ['profile_id', 'name', 'replays', 'data'], pk: 1, rows: [[1, 'a', 3, '{"x":0.5}'], [2, "o'b", 4, '{}']] }
    saveTablesCache(path, '100-1', { hotkeys: stateOf(t) })
    const cache = readTablesCache(path)
    expect(cachedState(cache, '100-1', 'hotkeys')).toHaveLength(2)
    expect(cachedState(cache, 'gravando-100-1', 'hotkeys')).toBeNull()
    expect(cachedState(cache, '100-1', 'profiles')).toBeNull()
    expect(cachedState(cache, undefined, 'hotkeys')).toBeNull()
    // O estado do cache se compara igual ao que foi gravado: nada a regravar no dia seguinte.
    expect(diffSql(t, cachedState(cache, '100-1', 'hotkeys')!).written).toBe(0)
  })
})
