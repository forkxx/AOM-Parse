import { describe, expect, it } from 'vitest'
import { groupMatches, mapName, type MatchRow } from '../src/aomstats'

const we = (r: Partial<MatchRow>): MatchRow => ({ match_id: 1, profile_id: 10, startgametime: 100, source: 'worldsedge', ...r })

describe('groupMatches com aomstats e World\'s Edge', () => {
  it('partida só da World\'s Edge fica marcada e usa o id do deus', () => {
    const [m] = groupMatches([we({ civ_id: 8, team: 0, win: true, mapname: 'rm_oasis.xs' }), we({ profile_id: 11, civ_id: 999, team: 1, win: false })])
    expect(m!.aomstats).toBe(false)
    expect(m!.map).toBe('rm_oasis')
    expect(m!.players.map((p) => p.god)).toEqual(['Odin', ''])
    expect(m!.replays).toEqual([])
  })

  it('quando as duas têm a partida, valem os dados do aomstats', () => {
    const rows: MatchRow[] = [
      we({ civ_id: 8, mapname: 'x', duration: 5 }),
      { match_id: 1, profile_id: 10, startgametime: 100, god: 'Thor', mapname: 'rm_giza', duration: 900, leaderboard_id: 1, replay_file: 'a.mythrec.gz' },
      we({ profile_id: 11, civ_id: 6 }),
      { match_id: 1, profile_id: 11, startgametime: 100, god: 'Fuxi' },
    ]
    const [m] = groupMatches(rows)
    expect(m!.aomstats).toBe(true)
    expect(m!.map).toBe('rm_giza')
    expect(m!.duration).toBe(900)
    expect(m!.leaderboard).toBe(1)
    expect(m!.players.map((p) => [p.profileId, p.god])).toEqual([
      [10, 'Thor'],
      [11, 'Fuxi'],
    ])
    expect(m!.players.every((p) => p.fromAomstats)).toBe(true)
    expect(m!.replays).toEqual(['a.mythrec.gz'])
  })

  it('mapName tira caminho e extensão', () => {
    expect(mapName('rm_oasis')).toBe('rm_oasis')
    expect(mapName('maps/rm_blue_lagoon.xs')).toBe('rm_blue_lagoon')
  })
})

describe('withRealIds', () => {
  it('troca o id negativo de um envio pelo id real da partida, sem duplicar', async () => {
    const { withRealIds } = await import('../src/aomstats')
    const m = (match_id: number, real_id: number | null = null) => ({ match_id, start: 1, map: 'x', duration: null, leaderboard: null, players: [], real_id })
    const f = (match_id: number) => ({ match_id, slot: 1, profile_id: 1, name: 'a', civ_id: 1, god: null, version: 1, data: {} }) as never
    const h = withRealIds({ profileId: 1, matches: [m(-5, 77), m(-6, 88), m(88)], fingerprints: [f(-5), f(-6), f(88)] })
    expect(h.matches.map((x) => x.match_id)).toEqual([77, -6, 88])
    expect(h.fingerprints.map((x) => x.match_id)).toEqual([77, -6, 88])
  })
})
