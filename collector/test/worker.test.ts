import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
// @ts-expect-error: o Worker é JavaScript puro, sem tipos.
import worker from '../../proxy/aomstats-worker.js'
import { collect, DEFAULTS } from '../src/collect.js'
import type { Db } from '../src/db.js'
import type { Match } from '../src/aomstats.js'
import { readReplayOverview } from '@aom-parse/parser'

const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../packages/parser/fixtures/${name}`, import.meta.url)))

/** Imitação do binding D1 do Worker sobre SQLite. */
function d1Binding(raw: DatabaseSync) {
  return {
    prepare(sql: string) {
      let params: unknown[] = []
      const stmt = {
        bind: (...p: unknown[]) => ((params = p), stmt),
        all: async () => ({ results: raw.prepare(sql).all(...(params as never[])) }),
        first: async () => raw.prepare(sql).get(...(params as never[])) ?? null,
        run: async () => raw.prepare(sql).run(...(params as never[])),
      }
      return stmt
    },
  }
}

describe('Worker /history', () => {
  it('devolve as impressões digitais guardadas e aceita pedidos de acompanhamento', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(schema)
    const db: Db = {
      async query(sql, params = []) {
        const s = raw.prepare(sql)
        return /^\s*SELECT/i.test(sql) ? (s.all(...params) as Record<string, unknown>[]) : (s.run(...params), [])
      },
    }
    const players = (await readReplayOverview(fixture('oasis-odi-vs-fux.mythrec'))).players
    const m: Match = {
      id: 42,
      start: 1_765_000_000,
      map: 'oasis',
      duration: 900,
      leaderboard: 1,
      players: players.map((p) => ({ profileId: p.profileId!, name: p.name, god: 'Odin', team: 0, win: null })),
      replays: ['oasis-odi-vs-fux.mythrec'],
    }
    const id = players[0]!.profileId!
    await collect(db, { matches: async () => [m], replay: async (f) => fixture(f) }, { ...DEFAULTS, seeds: [id], deadline: Date.now() + 60_000 })

    const env = { DB: d1Binding(raw) }
    const res = await worker.fetch(new Request(`https://x/history/profile/${id}`), env)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*')
    const body = await res.json()
    expect(body.matches).toHaveLength(1)
    expect(body.matches[0].players[0].god).toBe('Odin')
    expect(body.fingerprints).toHaveLength(2)
    expect(body.fingerprints[0].data.features.mix.length).toBeGreaterThan(0)
    expect(body.tracked.source).toBe('seed')

    const stats = await (await worker.fetch(new Request('https://x/history/stats'), env)).json()
    expect(stats).toMatchObject({ replays: 1, fingerprints: 2, players: 2 })

    const opponent = players[1]!.profileId!
    expect((await worker.fetch(new Request(`https://x/history/track/${opponent}`, { method: 'POST' }), env)).status).toBe(200)
    await worker.fetch(new Request('https://x/history/track/123', { method: 'POST' }), env)
    await worker.fetch(new Request(`https://x/history/track/${id}`, { method: 'POST' }), env)
    const rows = raw.prepare('SELECT profile_id, source FROM tracked ORDER BY profile_id').all()
    expect(rows).toContainEqual({ profile_id: opponent, source: 'site' })
    expect(rows).toContainEqual({ profile_id: 123, source: 'site' })
    expect(rows).toContainEqual({ profile_id: id, source: 'seed' })

    expect((await worker.fetch(new Request('https://x/history/profile/abc'), env)).status).toBe(404)
    expect((await worker.fetch(new Request('https://x/history/stats'), {})).status).toBe(503)
  })
})
