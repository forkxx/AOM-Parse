import { describe, expect, it } from 'vitest'
import { accountSignals, comparePairHistory, type HistoryMatch } from '../src/index.js'

const m = (matchId: number, start: number, duration: number | null, win: boolean | null, players: number[]): HistoryMatch => ({
  matchId,
  start,
  duration,
  win,
  players,
})

describe('histórico de partidas', () => {
  it('acha partidas simultâneas e partidas jogadas juntas', () => {
    const a = [m(1, 1000, 600, true, [10, 99]), m(2, 5000, 600, false, [10, 20]), m(3, 9000, 300, false, [10, 98])]
    const b = [m(4, 1300, 600, true, [20, 97]), m(2, 5000, 600, true, [10, 20]), m(5, 20000, 600, true, [20, 96])]
    const r = comparePairHistory(
      { profileId: 10, matches: a, signals: accountSignals(a, () => 0) },
      { profileId: 20, matches: b, signals: accountSignals(b, () => 0) },
    )
    expect(r.overlapping.map(([x, y]) => [x.matchId, y.matchId])).toEqual([[1, 4]])
    expect(r.together.map((x) => x.matchId)).toEqual([2])
    expect(r.hourSimilarity).toBeNull()
  })

  it('conta derrotas curtas', () => {
    const s = accountSignals([m(1, 0, 200, false, []), m(2, 0, 900, true, []), m(3, 0, 1200, true, []), m(4, 0, 100, true, [])], () => 3)
    expect(s.shortLossFrac).toBeCloseTo(0.25)
    expect(s.longWinRate).toBe(1)
    expect(s.hours[3]).toBe(4)
  })
})
