import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { encodeFingerprint, fingerprintReplay, readReplay } from '@aom-parse/parser'
import type { Db } from '../src/db.js'
import { loadRows } from '../src/load-rows.js'
import { finishMove, movePrints } from '../src/move-prints.js'
import { FINGERPRINT, packHex, SUMMARY } from '../src/pack.js'
import { countPrints, removePrints, savePrints } from '../src/prints.js'
import { dicts } from '../../proxy/pack.js'
// @ts-expect-error: o Worker é JavaScript puro, sem tipos.
import worker from '../../proxy/aomstats-worker.js'

const sql = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')

function open(schema: string) {
  const raw = new DatabaseSync(':memory:')
  raw.exec(schema)
  const db: Db = {
    async query(q, params = []) {
      if (/^DROP/.test(q)) return (raw.exec(q), [])
      const s = raw.prepare(q)
      return /^\s*SELECT/i.test(q) ? (s.all(...params) as Record<string, unknown>[]) : (s.run(...params), [])
    },
  }
  const binding = {
    batch: (stmts: { all: () => Promise<unknown> }[]) => Promise.all(stmts.map((s) => s.all())),
    prepare(q: string) {
      let p: never[] = []
      const stmt = {
        bind: (...x: never[]) => ((p = x), stmt),
        all: async () => ({ results: raw.prepare(q).all(...p) }),
        first: async () => raw.prepare(q).get(...p) ?? null,
        run: async () => ({ meta: { changes: Number(raw.prepare(q).run(...p).changes) } }),
      }
      return stmt
    },
  }
  return { raw, db, binding }
}

describe('impressões digitais em bancos separados', () => {
  it('os dicionários em uso não mudaram (as linhas gravadas dependem deles)', () => {
    const sha = (n: number) => createHash('sha256').update(dicts.get(n)!).digest('hex').slice(0, 16)
    expect([sha(FINGERPRINT), sha(SUMMARY)]).toEqual(['d7e3a4594ff351a7', '21bd1fd85e2d9ec8'])
  })

  it('o site e o cálculo leem o mesmo antes, durante e depois da mudança de banco', async () => {
    const main = open(sql('schema.sql'))
    const p1 = open(sql('schema-prints.sql'))
    const p2 = open(sql('schema-prints.sql'))
    const shards = [p1.db, p2.db]
    const file = new Uint8Array(readFileSync(new URL('../../packages/parser/fixtures/alfheim-2v2-gdm-zapata.mythrec', import.meta.url)))
    const prints = fingerprintReplay(await readReplay(file))
    // 9 partidas: duas enviadas pelo site (id negativo), parte em texto e parte já comprimida.
    for (const [i, id] of [-20, -10, 1, 2, 3, 4, 5, 6, 7].entries()) {
      main.raw
        .prepare("INSERT INTO matches (match_id, start, map, players, replay_file, status, collected_at) VALUES (?, ?, 'oasis', '[]', ?, 'parsed', 1)")
        .run(id, 1_797_000_000 + i, id < 0 ? 'upload' : 'worldsedge')
      prints.forEach((f, k) => {
        const text = encodeFingerprint({ ...f, minutes: i })
        main.raw
          .prepare(`INSERT INTO fingerprints (match_id, slot, profile_id, name, civ_id, god, version, data) VALUES (?, ?, ?, ?, ?, 'Odin', 1, ${i % 2 ? 'unhex(?)' : '?'})`)
          .run(id, k + 1, f.profileId, f.name, f.civId, i % 2 ? packHex(text) : text)
      })
    }
    // Sobra de uma coleta interrompida: impressão digital sem a linha em matches. Ninguém lê, e a mudança passa por cima.
    main.raw.exec("INSERT INTO fingerprints (match_id, slot, profile_id, version, data) VALUES (5000, 1, 1, 1, '{}')")
    const env = () => ({ DB: main.binding, P1: p1.binding, P2: p2.binding })
    const pid = prints[0]!.profileId!
    type Print = { match_id: number; slot: number }
    const site = async () => {
      const get = async (path: string) => (await worker.fetch(new Request(`https://x/history/${path}`), env())).json()
      const h = await get(`profile/${pid}?limit=8`)
      h.fingerprints.sort((a: Print, b: Print) => a.match_id - b.match_id || a.slot - b.slot)
      return { h, byId: await get(`search?q=${pid}`), byName: await get(`search?q=${encodeURIComponent(prints[1]!.name)}`), similar: await get(`similar/${pid}`) }
    }
    const calc = async () => (await loadRows(main.db, shards, undefined, 1)).rows
    const before = await site()
    expect(before.h.matches).toHaveLength(8)
    expect(before.h.fingerprints).toHaveLength(32)
    expect(before.byId.results).toMatchObject([{ profile_id: pid, replays: 9, name: prints[0]!.name }])
    expect(before.similar).toMatchObject({ storedReplays: 9, name: prints[0]!.name })
    expect(before.byName.results).toMatchObject([{ profile_id: prints[1]!.profileId, replays: 2 }])
    const rowsBefore = await calc()
    expect(rowsBefore).toHaveLength(36)

    const part = await movePrints(main.db, p1.db, 1, { batch: 4 })
    expect(part).toMatchObject({ matches: 4, prints: 16, done: false })
    expect(await site()).toEqual(before)
    expect(await calc()).toEqual(rowsBefore)
    expect((await countPrints(main.db, shards)).fingerprints).toBe(36 + 1) // a sobra conta até o cursor passar dela
    await expect(finishMove(main.db, shards)).rejects.toThrow(/por mover/)

    // O coletor grava no segundo banco enquanto a mudança continua, e reprocessa a partida 7 antes de ela ser movida.
    main.raw.exec("INSERT INTO meta (key, value) VALUES ('prints_shards', '2')")
    await removePrints(main.db, shards, 7)
    const players = prints.map((f, k) => ({ slot: k + 1, profileId: f.profileId, god: 'Odin', text: encodeFingerprint({ ...f, minutes: 8 }) }))
    await savePrints(p2.db, { matchId: 7, start: 1_797_000_008, upload: false, version: 1, savedAt: 5, players })
    expect(await movePrints(main.db, p1.db, 1000, { batch: 4 })).toMatchObject({ done: true, orphans: [5000] })
    expect(await site()).toEqual(before)
    expect(await calc()).toEqual(rowsBefore)

    // Uma partida que sumiu do banco novo impede que a tabela antiga seja esvaziada.
    p1.raw.exec('CREATE TABLE guarda AS SELECT * FROM prints WHERE match_id = 3; DELETE FROM prints WHERE match_id = 3')
    await expect(finishMove(main.db, shards)).rejects.toThrow(/nada foi apagado/)
    p1.raw.exec('INSERT INTO prints SELECT * FROM guarda')
    expect(await finishMove(main.db, shards)).toEqual({ checked: 8, kept: 1 })
    expect(main.raw.prepare('SELECT COUNT(*) AS n FROM fingerprints').get()).toEqual({ n: 1 })
    expect(await site()).toEqual(before)
    expect(await calc()).toEqual(rowsBefore)
    expect((await countPrints(main.db, shards)).profiles.size).toBe(4)

    await removePrints(main.db, shards, 7)
    expect(p2.raw.prepare('SELECT (SELECT COUNT(*) FROM prints) + (SELECT COUNT(*) FROM players) AS n').get()).toEqual({ n: 0 })
  })
})
