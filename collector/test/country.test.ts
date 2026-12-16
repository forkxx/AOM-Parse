import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseCsv, playersFromDump } from '../src/country.js'
import { track } from '../src/collect.js'
import type { Db } from '../src/db.js'

const CSV = [
  'leaderboard_id,rank,rating,profile_id,alias,lastmatchdate,social_link,country',
  '1,10,1500,111,"Zé, o ""Brabo""",1000,"https://x.com/a\nb",br',
  '2,11,1400,111,Zé,2000,,br',
  '1,12,1300,222,Velho,10,,br',
  '1,13,1600,333,Gringo,3000,,us',
  '0,-1,900,444,Novo,1500,,BR',
].join('\n')

describe('dump do ranking', () => {
  it('lê campos com aspas, vírgulas e quebras de linha', () => {
    const rows = [...parseCsv(CSV)]
    expect(rows[1]![4]).toBe('Zé, o "Brabo"')
    expect(rows[1]![6]).toBe('https://x.com/a\nb')
    expect(rows).toHaveLength(6)
  })

  it('filtra o país e os ativos, uma linha por perfil com a partida mais recente', () => {
    const players = playersFromDump(CSV, 'br', 500)
    expect(players.map((p) => [p.profileId, p.lastMatch]).sort()).toEqual([
      [111, 2000],
      [444, 1500],
    ])
  })

  it('brasileiro não rebaixa conta do site, mas sobe um adversário', async () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'))
    const db: Db = { query: async (sql, p = []) => (raw.prepare(sql).run(...p), []) }
    await track(db, [1], 'site', 0)
    await track(db, [2], 'opponent', 0)
    await track(db, [1, 2, 3], 'country', 0, new Map([[2, 99]]))
    expect(raw.prepare('SELECT profile_id, source, last_played FROM tracked ORDER BY profile_id').all()).toEqual([
      { profile_id: 1, source: 'site', last_played: null },
      { profile_id: 2, source: 'country', last_played: 99 },
      { profile_id: 3, source: 'country', last_played: null },
    ])
  })
})
