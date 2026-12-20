import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { FINGERPRINT_VERSION } from '@aom-parse/parser'
import type { Db } from '../src/db.js'
import { loadRows, saveCache } from '../src/load-rows.js'

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')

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

function addMatch(db: DatabaseSync, id: number, slots: number[], tag: string, checkedAt: number) {
  db.prepare("INSERT INTO matches (match_id, start, players, status, collected_at) VALUES (?, ?, '[]', 'parsed', ?)").run(id, NOW - id, checkedAt)
  for (const slot of slots)
    db.prepare('INSERT INTO fingerprints (match_id, slot, profile_id, name, version, data) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      slot,
      id * 10 + slot,
      'x',
      FINGERPRINT_VERSION,
      fp(tag),
    )
  db.prepare('INSERT INTO match_parser (match_id, version, checked_at) VALUES (?, 1, ?)').run(id, checkedAt)
}

describe('leitura incremental das impressões digitais', () => {
  it('acha as partidas reprocessadas no lugar (mesmo rowid) pelo match_parser e não relê as novas', async () => {
    const db = memoryDb()
    const cachePath = join(mkdtempSync(join(tmpdir(), 'rows-')), 'cache.json.gz')
    addMatch(db.raw, 1, [1, 2], 'velho', NOW - 86400 * 3)
    addMatch(db.raw, 2, [1, 2], 'velho', NOW - 86400 * 3)
    const first = await loadRows(db, cachePath, NOW - 86400 * 2)
    expect(first.full).toBe(true)
    saveCache(cachePath, first.cache)

    // Reprocessamento da partida 1 como o coletor faz agora (UPSERT: mesmo rowid), lendo só a posição 1.
    db.raw.exec(`UPDATE fingerprints SET data = '${fp('novo')}' WHERE match_id = 1 AND slot = 1`)
    db.raw.exec('DELETE FROM fingerprints WHERE match_id = 1 AND slot = 2')
    db.raw.exec(`UPDATE match_parser SET checked_at = ${NOW - 3600} WHERE match_id = 1`)
    // Partida nova do dia: vem pelo rowid e não deve ser lida de novo pelo match_parser.
    addMatch(db.raw, 3, [1, 2, 3], 'nova', NOW - 3600)

    db.reads = 0
    const second = await loadRows(db, cachePath, NOW)
    expect(second.full).toBe(false)
    const byMatch = (id: number) => second.rows.filter((r) => r.match_id === id)
    expect(byMatch(1).map((r) => (r.data as unknown as { tag: string }).tag)).toEqual(['novo'])
    expect(byMatch(2)).toHaveLength(2)
    expect(byMatch(3)).toHaveLength(3)
    expect(second.refreshed).toBe(1)
    // 3 da partida nova + 2 linhas de match_parser (1 e 3) + 1 da reprocessada.
    expect(second.fetched).toBe(4)
    expect(db.reads).toBe(6)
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
