import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { compact } from '../src/compact.js'
import type { Db } from '../src/db.js'
import { FINGERPRINT, packHex, SUMMARY, unpackText } from '../src/pack.js'
import { dicts } from '../../proxy/pack.js'

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')

function memoryDb(): Db & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:')
  raw.exec(schema)
  return {
    raw,
    async query(sql, params = []) {
      const s = raw.prepare(sql)
      return /^\s*SELECT/i.test(sql) ? (s.all(...params) as Record<string, unknown>[]) : (s.run(...params), [])
    },
  }
}

describe('compressão das colunas do banco', () => {
  it('os dicionários em uso não mudaram (as linhas gravadas dependem deles)', () => {
    const sha = (n: number) => createHash('sha256').update(dicts.get(n)!).digest('hex').slice(0, 16)
    expect([sha(FINGERPRINT), sha(SUMMARY)]).toEqual(['d7e3a4594ff351a7', '21bd1fd85e2d9ec8'])
  })

  it('compacta sem perda, em partes, e não toca no que já está comprimido', async () => {
    const db = memoryDb()
    const text = (i: number) => JSON.stringify({ name: `Jogador ção 🏛 ${i}`, features: { mix: [0.1 * i, 0.5], eapm: i } })
    for (let i = 1; i <= 5; i++) {
      db.raw.prepare("INSERT INTO matches (match_id, start, players, status, summary, collected_at) VALUES (?, 1, '[]', 'parsed', ?, 1)").run(i === 5 ? -5 : i, i === 3 ? null : text(i))
      db.raw.prepare('INSERT INTO fingerprints (match_id, slot, version, data) VALUES (?, 1, 1, ?)').run(i, text(i))
    }
    db.raw.prepare('UPDATE fingerprints SET data = unhex(?) WHERE match_id = 2').run(packHex('já comprimida'))

    const first = await compact(db, 6, { batch: 2 })
    expect(first).toMatchObject({ done: false, rows: { matches: 4, fingerprints: 2 } })
    const second = await compact(db, 100, { batch: 2 })
    expect(second).toMatchObject({ done: true, rows: { matches: 0, fingerprints: 2 } })

    const prints = db.raw.prepare('SELECT match_id, data, typeof(data) AS t FROM fingerprints ORDER BY match_id').all() as { match_id: number; data: Uint8Array; t: string }[]
    expect(prints.every((r) => r.t === 'blob')).toBe(true)
    expect(prints.map((r) => unpackText(r.data))).toEqual([1, 2, 3, 4, 5].map((i) => (i === 2 ? 'já comprimida' : text(i))))
    // O D1 devolve BLOB como lista de números.
    expect(unpackText([...prints[0]!.data])).toBe(text(1))
    const sums = db.raw.prepare('SELECT match_id, summary FROM matches ORDER BY match_id').all() as { match_id: number; summary: Uint8Array | null }[]
    expect(sums.map((r) => r.summary && unpackText(r.summary))).toEqual([text(5), text(1), text(2), null, text(4)])
  })

  it('não grava por cima de uma linha que mudou entre a leitura e a gravação', async () => {
    const db = memoryDb()
    db.raw.exec("INSERT INTO fingerprints (match_id, slot, version, data) VALUES (1, 1, 1, 'antiga')")
    const query = db.query.bind(db)
    db.query = async (sql, params) => {
      if (/^UPDATE/.test(sql)) db.raw.exec("UPDATE fingerprints SET data = 'reprocessada'")
      return query(sql, params)
    }
    await compact(db, 10)
    expect(db.raw.prepare('SELECT data FROM fingerprints').get()!.data).toBe('reprocessada')
  })
})
